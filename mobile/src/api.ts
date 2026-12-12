import { clearRefreshToken, writeRefreshToken } from "@/session";
import type { ApiError } from "@/types";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000";

let accessToken: string | null = null;
let refreshToken: string | null = null;
let onSessionEnded: (() => void) | null = null;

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

export function rememberSession(access: string, refresh: string): void {
  accessToken = access;
  refreshToken = refresh;
}

export async function forgetSession(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  await clearRefreshToken();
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

async function refreshAccess(): Promise<boolean> {
  if (!refreshToken) {
    return false;
  }
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    throw new SessionUnavailable();
  }
  if (response.status === 401) {
    await forgetSession();
    noteSessionEnded();
    return false;
  }
  if (!response.ok) {
    throw new SessionUnavailable();
  }
  const body = (await response.json()) as { access_token: string; refresh_token: string };
  accessToken = body.access_token;
  refreshToken = body.refresh_token;
  await writeRefreshToken(body.refresh_token);
  return true;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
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
  if (response.status === 401 && retry && accessToken) {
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
