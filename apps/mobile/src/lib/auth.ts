import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

export interface MobileAuthSession {
  email: string;
  idToken: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

const STORAGE_KEY = "smartlabels_cognito_session_v1";

const extra = (Constants.expoConfig?.extra ?? {}) as {
  cognitoClientId?: string;
  cognitoRegion?: string;
};

export const COGNITO_CLIENT_ID =
  process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID?.trim() ||
  extra.cognitoClientId ||
  "";

export const COGNITO_REGION =
  process.env.EXPO_PUBLIC_COGNITO_REGION?.trim() ||
  extra.cognitoRegion ||
  "us-east-1";

let memorySession: MobileAuthSession | null = null;

async function cognitoCall<T>(target: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      typeof data.message === "string"
        ? data.message
        : typeof data.__type === "string"
          ? data.__type
          : `Authentication error (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

async function saveSession(session: MobileAuthSession): Promise<void> {
  memorySession = session;
  await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(session));
}

export async function loadSession(): Promise<MobileAuthSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) {
      memorySession = null;
      return null;
    }
    const parsed = JSON.parse(raw) as MobileAuthSession;
    if (!parsed.idToken || !parsed.expiresAt) {
      await SecureStore.deleteItemAsync(STORAGE_KEY);
      memorySession = null;
      return null;
    }
    memorySession = parsed;
    if (parsed.expiresAt <= Date.now() + 60_000) {
      if (parsed.refreshToken) {
        return await refreshSession(parsed);
      }
      await signOut();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function refreshSession(current: MobileAuthSession): Promise<MobileAuthSession | null> {
  if (!current.refreshToken) return null;
  try {
    const res = await cognitoCall<{
      AuthenticationResult?: {
        IdToken?: string;
        AccessToken?: string;
        ExpiresIn?: number;
      };
    }>("InitiateAuth", {
      AuthFlow: "REFRESH_TOKEN_AUTH",
      ClientId: COGNITO_CLIENT_ID,
      AuthParameters: {
        REFRESH_TOKEN: current.refreshToken,
      },
    });
    const auth = res.AuthenticationResult;
    if (!auth?.IdToken || !auth?.AccessToken) {
      await signOut();
      return null;
    }
    const refreshed: MobileAuthSession = {
      email: current.email,
      idToken: auth.IdToken,
      accessToken: auth.AccessToken,
      refreshToken: current.refreshToken,
      expiresAt: Date.now() + (auth.ExpiresIn ?? 3600) * 1000,
    };
    await saveSession(refreshed);
    return refreshed;
  } catch {
    await signOut();
    return null;
  }
}

export async function getValidIdToken(): Promise<string | null> {
  const current = memorySession ?? (await loadSession());
  if (!current) return null;
  if (current.expiresAt <= Date.now() + 60_000) {
    const refreshed = await refreshSession(current);
    return refreshed?.idToken ?? null;
  }
  return current.idToken;
}

export async function getValidAccessToken(): Promise<string | null> {
  const current = memorySession ?? (await loadSession());
  if (!current) return null;
  if (current.expiresAt <= Date.now() + 60_000) {
    const refreshed = await refreshSession(current);
    return refreshed?.accessToken ?? null;
  }
  return current.accessToken;
}

export async function signUp(
  email: string,
  password: string,
): Promise<{ userConfirmed: boolean }> {
  const res = await cognitoCall<{ UserConfirmed?: boolean }>("SignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email,
    Password: password,
    UserAttributes: [{ Name: "email", Value: email }],
  });
  return { userConfirmed: Boolean(res.UserConfirmed) };
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  await cognitoCall("ConfirmSignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email,
    ConfirmationCode: code.trim(),
  });
}

export async function forgotPassword(email: string): Promise<void> {
  await cognitoCall("ForgotPassword", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email,
  });
}

export async function confirmForgotPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await cognitoCall("ConfirmForgotPassword", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email,
    ConfirmationCode: code.trim(),
    Password: newPassword,
  });
}

export async function deleteCognitoUser(accessToken: string): Promise<void> {
  await cognitoCall("DeleteUser", {
    AccessToken: accessToken,
  });
}

export async function signIn(email: string, password: string): Promise<MobileAuthSession> {
  const res = await cognitoCall<{
    AuthenticationResult?: {
      IdToken?: string;
      AccessToken?: string;
      RefreshToken?: string;
      ExpiresIn?: number;
    };
  }>("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: COGNITO_CLIENT_ID,
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password,
    },
  });

  const auth = res.AuthenticationResult;
  if (!auth?.IdToken || !auth?.AccessToken) {
    throw new Error("Sign in did not return authentication tokens.");
  }

  const session: MobileAuthSession = {
    email,
    idToken: auth.IdToken,
    accessToken: auth.AccessToken,
    refreshToken: auth.RefreshToken ?? null,
    expiresAt: Date.now() + (auth.ExpiresIn ?? 3600) * 1000,
  };
  await saveSession(session);
  return session;
}

export async function signOut(): Promise<void> {
  const accessToken = memorySession?.accessToken ?? null;
  memorySession = null;
  if (accessToken && COGNITO_CLIENT_ID) {
    await cognitoCall("GlobalSignOut", { AccessToken: accessToken }).catch(() => undefined);
  }
  await SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => undefined);
}
