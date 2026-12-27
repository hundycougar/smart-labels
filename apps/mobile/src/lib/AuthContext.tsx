import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  confirmForgotPassword as cognitoConfirmForgotPassword,
  confirmSignUp as cognitoConfirmSignUp,
  deleteCognitoUser,
  forgotPassword as cognitoForgotPassword,
  getValidAccessToken,
  loadSession,
  signIn as cognitoSignIn,
  signOut as cognitoSignOut,
  signUp as cognitoSignUp,
  type MobileAuthSession,
} from "./auth";
import { mobileApi } from "./api";

interface AuthContextValue {
  loading: boolean;
  session: MobileAuthSession | null;
  devBypass: boolean;
  signIn: (email: string, password: string) => Promise<MobileAuthSession>;
  signUp: (email: string, password: string) => Promise<{ userConfirmed: boolean }>;
  confirmSignUp: (email: string, code: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  confirmForgotPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const DEV_BYPASS_AUTH = process.env.EXPO_PUBLIC_DEV_BYPASS_AUTH === "true";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(!DEV_BYPASS_AUTH);
  const [session, setSession] = useState<MobileAuthSession | null>(null);

  useEffect(() => {
    if (DEV_BYPASS_AUTH) return;
    let active = true;
    loadSession()
      .then((loaded) => {
        if (active) setSession(loaded);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const next = await cognitoSignIn(email, password);
    setSession(next);
    return next;
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    return cognitoSignUp(email, password);
  }, []);

  const confirmSignUp = useCallback(async (email: string, code: string) => {
    await cognitoConfirmSignUp(email, code);
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    await cognitoForgotPassword(email);
  }, []);

  const confirmForgotPassword = useCallback(
    async (email: string, code: string, newPassword: string) => {
      await cognitoConfirmForgotPassword(email, code, newPassword);
    },
    [],
  );

  const deleteAccount = useCallback(async () => {
    await mobileApi.deleteAccount();
    if (!DEV_BYPASS_AUTH) {
      const accessToken = await getValidAccessToken();
      if (accessToken) {
        await deleteCognitoUser(accessToken);
      }
    }
    await cognitoSignOut();
    setSession(null);
  }, []);

  const signOut = useCallback(async () => {
    await cognitoSignOut();
    setSession(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      session,
      devBypass: DEV_BYPASS_AUTH,
      signIn,
      signUp,
      confirmSignUp,
      forgotPassword,
      confirmForgotPassword,
      deleteAccount,
      signOut,
    }),
    [
      loading,
      session,
      signIn,
      signUp,
      confirmSignUp,
      forgotPassword,
      confirmForgotPassword,
      deleteAccount,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return ctx;
}
