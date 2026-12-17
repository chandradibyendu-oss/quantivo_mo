import { clearRefreshToken, writeRefreshToken } from "@/session";
import type { ApiError, TokenOut } from "@/types";

/** Preview/production bundles must never fall back to localhost (breaks OTP on device). */
export const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? "http://localhost:8000" : "https://qmo-api.dibyenduchandra.com");

let accessToken: string | null = null;
let refreshToken: string | null = null;
/** Wall-clock ms when the current access token should be treated as expired. */
let accessExpiresAtMs = 0;
let onSessionEnded: (() => void) | null = null;
/** One in-flight refresh so concurrent 401s share the new tokens. */
let refreshInFlight: Promise<boolean> | null = null;

/** Renew this many ms before access expiry so the open list does not stampede. */
const ACCESS_SKEW_MS = 60_000;

/** AuthProvider registers so a 401 that clears tokens also clears in-memory userId. */
export function setSessionEndedHandler(handler: (() => void) | null): void {
  onSessionEnded = handler;
}

function noteSessionEnded(): void {
  onSessionEnded?.();
}

export function currentAccessToken(): string | null {
  return accessToken;
}

export function rememberSession(
  access: string,
  refresh: string,
  expiresInSeconds: number = 15 * 60,
): void {
  accessToken = access;
  refreshToken = refresh;
  const ttlMs = Math.max(60, expiresInSeconds) * 1000;
  accessExpiresAtMs = Date.now() + ttlMs;
}

export async function forgetSession(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  accessExpiresAtMs = 0;
  refreshInFlight = null;
  await clearRefreshToken();
}

/** Load the saved refresh token into memory before the first /auth/refresh. */
export function holdRefreshToken(refresh: string): void {
  refreshToken = refresh;
}

export class ApiRequestError extends Error {
  code: string;
  status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class SessionUnavailable extends Error {
  constructor() {
    super("The server could not be reached. Your session is still saved.");
  }
}

function fieldMessage(message: string): string {
  return message.replace(/^Value error,\s*/i, "").trim();
}

async function parseError(response: Response): Promise<ApiRequestError> {
  try {
    const body = (await response.json()) as ApiError;
    const details = (body.error.fields ?? [])
      .map((field) => fieldMessage(field.message ?? ""))
      .filter((message) => message.length > 0);
    const message = details[0] ?? body.error.message;
    return new ApiRequestError(response.status, body.error.code, message);
  } catch {
    return new ApiRequestError(response.status, "request_failed", "The request failed.");
  }
}

function accessNeedsRefresh(): boolean {
  if (!refreshToken) {
    return false;
  }
  if (!accessToken) {
    return true;
  }
  return Date.now() >= accessExpiresAtMs - ACCESS_SKEW_MS;
}

async function refreshAccessOnce(): Promise<boolean> {
  if (!refreshToken) {
    return false;
  }
  const presented = refreshToken;
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: presented }),
    });
  } catch {
    throw new SessionUnavailable();
  }
  if (response.status === 401) {
    // Another tab/request may have already rotated; keep the newer local token.
    if (refreshToken !== presented) {
      return Boolean(accessToken);
    }
    await forgetSession();
    noteSessionEnded();
    return false;
  }
  if (!response.ok) {
    throw new SessionUnavailable();
  }
  const body = (await response.json()) as TokenOut;
  rememberSession(body.access_token, body.refresh_token, body.expires_in_seconds);
  await writeRefreshToken(body.refresh_token);
  return true;
}

async function refreshAccess(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = refreshAccessOnce().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Renew access when it is missing or near expiry. Network blips leave the saved session. */
export async function ensureFreshAccess(): Promise<boolean> {
  if (!refreshToken) {
    return false;
  }
  if (!accessNeedsRefresh()) {
    return true;
  }
  return refreshAccess();
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  if (retry && refreshToken && accessNeedsRefresh()) {
    try {
      await refreshAccess();
    } catch (caught) {
      if (caught instanceof SessionUnavailable && (refreshToken || accessToken)) {
        // Fall through: a still-valid access token may work; otherwise the request fails below.
      } else {
        throw caught;
      }
    }
  }

  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch (caught) {
    if (refreshToken || accessToken) {
      throw new SessionUnavailable();
    }
    throw caught;
  }
  if (response.status === 401 && retry && refreshToken) {
    const renewed = await refreshAccess();
    if (renewed) {
      return api<T>(path, init, false);
    }
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}
