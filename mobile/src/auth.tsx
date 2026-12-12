import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { api, ApiRequestError, forgetSession, rememberSession, setSessionEndedHandler } from "@/api";
import { readRefreshToken, writeRefreshToken } from "@/session";
import type { OtpRequestOut, TokenOut } from "@/types";

type PendingCode = {
  phone: string;
  challengeId: string;
  devOtp: string | null;
};

type AuthValue = {
  ready: boolean;
  userId: string | null;
  unreachable: boolean;
  pending: PendingCode | null;
  requestCode: (phone: string) => Promise<void>;
  verifyCode: (otp: string) => Promise<void>;
  retrySession: () => Promise<void>;
  /** Clear the saved phone session and open the OTP sign-in form (no server required). */
  goToSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [pending, setPending] = useState<PendingCode | null>(null);

  const restore = useCallback(async () => {
    const stored = await readRefreshToken();
    if (!stored) {
      setUnreachable(false);
      setUserId(null);
      return;
    }
    try {
      const tokens = await api<TokenOut>("/api/v1/auth/refresh", {
        method: "POST",
        body: JSON.stringify({ refresh_token: stored }),
      });
      rememberSession(tokens.access_token, tokens.refresh_token);
      await writeRefreshToken(tokens.refresh_token);
      setUserId(tokens.user_id);
      setUnreachable(false);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 401) {
        await forgetSession();
        setUserId(null);
        setUnreachable(false);
        return;
      }
      setUnreachable(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await restore();
      if (!cancelled) {
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restore]);

  useEffect(() => {
    setSessionEndedHandler(() => {
      setUserId(null);
      setUnreachable(false);
      setPending(null);
    });
    return () => setSessionEndedHandler(null);
  }, []);

  const goToSignIn = useCallback(async () => {
    await forgetSession();
    setUserId(null);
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
      rememberSession(tokens.access_token, tokens.refresh_token);
      await writeRefreshToken(tokens.refresh_token);
      setUserId(tokens.user_id);
      setPending(null);
    },
    [pending],
  );

  const signOut = useCallback(async () => {
    try {
      await api<void>("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // The local session still ends if the server is already done with it.
    }
    await forgetSession();
    setUserId(null);
    setUnreachable(false);
  }, []);

  const value = useMemo(
    () => ({
      ready,
      userId,
      unreachable,
      pending,
      requestCode,
      verifyCode,
      retrySession: restore,
      goToSignIn,
      signOut,
    }),
    [ready, userId, unreachable, pending, requestCode, verifyCode, restore, goToSignIn, signOut],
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
