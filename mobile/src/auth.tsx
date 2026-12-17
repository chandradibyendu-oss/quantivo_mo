import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState, type AppStateStatus } from "react-native";

import {
  api,
  ApiRequestError,
  ensureFreshAccess,
  forgetSession,
  holdRefreshToken,
  rememberSession,
  SessionUnavailable,
  setSessionEndedHandler,
} from "@/api";
import {
  biometricStatus,
  promptBiometric,
  readBiometricPreference,
  writeBiometricPreference,
  type BiometricStatus,
} from "@/biometrics";
import { readRefreshToken, writeRefreshToken } from "@/session";
import type { MeOut, OtpRequestOut, TokenOut } from "@/types";

type PendingCode = {
  phone: string;
  challengeId: string;
  devOtp: string | null;
};

type AuthValue = {
  ready: boolean;
  userId: string | null;
  /** True when a session exists but fingerprint / Face ID has not unlocked this open yet. */
  locked: boolean;
  unreachable: boolean;
  pending: PendingCode | null;
  biometric: BiometricStatus;
  biometricEnabled: boolean;
  requestCode: (phone: string) => Promise<void>;
  verifyCode: (otp: string) => Promise<void>;
  retrySession: () => Promise<void>;
  unlockWithBiometric: () => Promise<"ok" | "cancel" | "unavailable">;
  setBiometricEnabled: (enabled: boolean) => Promise<void>;
  /** Clear the saved phone session and open the OTP sign-in form (no server required). */
  goToSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

const emptyBiometric: BiometricStatus = {
  available: false,
  enrolled: false,
  kind: "none",
  label: "Biometrics",
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [pending, setPending] = useState<PendingCode | null>(null);
  const [biometric, setBiometric] = useState<BiometricStatus>(emptyBiometric);
  const [biometricEnabled, setBiometricEnabledState] = useState(false);
  const refreshBiometricState = useCallback(async () => {
    const [status, enabled] = await Promise.all([biometricStatus(), readBiometricPreference()]);
    setBiometric(status);
    const on = enabled && status.available;
    setBiometricEnabledState(on);
    return { status, enabled: on };
  }, []);

  const lockIfNeeded = useCallback(async () => {
    const { enabled } = await refreshBiometricState();
    if (enabled) {
      setLocked(true);
    } else {
      setLocked(false);
    }
  }, [refreshBiometricState]);

  const restore = useCallback(async () => {
    const stored = await readRefreshToken();
    if (!stored) {
      setUnreachable(false);
      setUserId(null);
      setLocked(false);
      return;
    }
    holdRefreshToken(stored);
    try {
      const renewed = await ensureFreshAccess();
      if (!renewed) {
        setUserId(null);
        setLocked(false);
        setUnreachable(false);
        return;
      }
      const me = await api<MeOut>("/api/v1/me");
      setUserId(me.id);
      setUnreachable(false);
      await lockIfNeeded();
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 401) {
        await forgetSession();
        setUserId(null);
        setLocked(false);
        setUnreachable(false);
        return;
      }
      if (caught instanceof SessionUnavailable || !(caught instanceof ApiRequestError)) {
        setUnreachable(true);
        return;
      }
      setUnreachable(true);
    }
  }, [lockIfNeeded]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await refreshBiometricState();
      await restore();
      if (!cancelled) {
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshBiometricState, restore]);

  useEffect(() => {
    setSessionEndedHandler(() => {
      setUserId(null);
      setLocked(false);
      setUnreachable(false);
      setPending(null);
    });
    return () => setSessionEndedHandler(null);
  }, []);

  useEffect(() => {
    let last = (AppState.currentState ?? "active") as AppStateStatus;
    const onChange = (next: AppStateStatus) => {
      // Do not re-lock when switching to another app. Fingerprint is only on cold open
      // (restore → lockIfNeeded). Keep token refresh on return from background.
      if (last === "background" && next === "active") {
        void (async () => {
          try {
            await ensureFreshAccess();
          } catch {
            // Network blip: keep the saved session; the next API call surfaces Reconnecting.
          }
        })();
      }
      last = next;
    };
    const sub = AppState.addEventListener("change", onChange);
    return () => sub.remove();
  }, []);

  const goToSignIn = useCallback(async () => {
    await forgetSession();
    setUserId(null);
    setLocked(false);
    setUnreachable(false);
    setPending(null);
  }, []);

  const requestCode = useCallback(async (phone: string) => {
    const body = await api<OtpRequestOut>("/api/v1/auth/otp/request", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });
    setPending({ phone, challengeId: body.challenge_id, devOtp: body.dev_otp });
  }, []);

  const verifyCode = useCallback(
    async (otp: string) => {
      if (!pending) {
        throw new Error("Request a code first.");
      }
      const tokens = await api<TokenOut>("/api/v1/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({
          phone: pending.phone,
          challenge_id: pending.challengeId,
          otp,
          device_label: "quantivo-mobile",
        }),
      });
      rememberSession(tokens.access_token, tokens.refresh_token, tokens.expires_in_seconds);
      await writeRefreshToken(tokens.refresh_token);
      setUserId(tokens.user_id);
      setPending(null);
      // Fresh OTP already proved possession of the phone for this open.
      setLocked(false);
      await refreshBiometricState();
    },
    [pending, refreshBiometricState],
  );

  const unlockWithBiometric = useCallback(async () => {
    const result = await promptBiometric(`Unlock Quantivo with ${biometric.label}`);
    if (result === "ok") {
      setLocked(false);
    }
    return result;
  }, [biometric.label]);

  const setBiometricEnabled = useCallback(
    async (enabled: boolean) => {
      const status = await biometricStatus();
      setBiometric(status);
      if (!enabled) {
        await writeBiometricPreference(false);
        setBiometricEnabledState(false);
        setLocked(false);
        return;
      }
      if (!status.available) {
        throw new Error(
          status.enrolled === false && status.kind !== "none"
            ? `Add a ${status.label.toLowerCase()} in this phone's settings first.`
            : "This phone has no fingerprint or face unlock.",
        );
      }
      const result = await promptBiometric(`Turn on ${status.label} unlock for Quantivo`);
      if (result !== "ok") {
        throw new Error(
          result === "cancel" ? `${status.label} was cancelled.` : `${status.label} is not available.`,
        );
      }
      await writeBiometricPreference(true);
      setBiometricEnabledState(true);
      setLocked(false);
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await api<void>("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // The local session still ends if the server is already done with it.
    }
    await forgetSession();
    setUserId(null);
    setLocked(false);
    setUnreachable(false);
  }, []);

  const value = useMemo(
    () => ({
      ready,
      userId,
      locked,
      unreachable,
      pending,
      biometric,
      biometricEnabled,
      requestCode,
      verifyCode,
      retrySession: restore,
      unlockWithBiometric,
      setBiometricEnabled,
      goToSignIn,
      signOut,
    }),
    [
      ready,
      userId,
      locked,
      unreachable,
      pending,
      biometric,
      biometricEnabled,
      requestCode,
      verifyCode,
      restore,
      unlockWithBiometric,
      setBiometricEnabled,
      goToSignIn,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("AuthProvider is missing.");
  }
  return value;
}
