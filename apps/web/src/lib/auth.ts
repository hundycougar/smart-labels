export interface AuthSession {
  email: string;
  idToken: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

const STORAGE_KEY = "smartlabels_cognito_session";
const CLIENT_ID = (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined)?.trim() ?? "";
const REGION = (import.meta.env.VITE_COGNITO_REGION as string | undefined)?.trim() || "us-east-1";

export function isCognitoConfigured(): boolean {
  return CLIENT_ID.length > 0;
}

export function getSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed.idToken || !parsed.expiresAt || parsed.expiresAt <= Date.now() + 30_000) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getIdToken(): string | null {
  return getSession()?.idToken ?? null;
}

export function getAccessToken(): string | null {
  return getSession()?.accessToken ?? null;
}

export function signOut(): void {
  const accessToken = getAccessToken();
  if (accessToken && isCognitoConfigured()) {
    void cognitoCall("GlobalSignOut", { AccessToken: accessToken }).catch(() => undefined);
  }
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event("smartlabels-auth-change"));
}

async function cognitoCall<T>(target: string, body: Record<string, unknown>): Promise<T> {
  if (!CLIENT_ID) {
    throw new Error("Cognito is not configured.");
  }
  const res = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data.message === "string"
        ? data.message
        : typeof data.__type === "string"
          ? data.__type
          : `Authentication error (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function signUp(email: string, password: string): Promise<{ userConfirmed: boolean }> {
  const res = await cognitoCall<{ UserConfirmed?: boolean }>("SignUp", {
    ClientId: CLIENT_ID,
    Username: email,
    Password: password,
    UserAttributes: [{ Name: "email", Value: email }],
  });
  return { userConfirmed: Boolean(res.UserConfirmed) };
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  await cognitoCall("ConfirmSignUp", {
    ClientId: CLIENT_ID,
    Username: email,
    ConfirmationCode: code.trim(),
  });
}

export async function forgotPassword(email: string): Promise<void> {
  await cognitoCall("ForgotPassword", {
    ClientId: CLIENT_ID,
    Username: email,
  });
}

export async function confirmForgotPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await cognitoCall("ConfirmForgotPassword", {
    ClientId: CLIENT_ID,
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

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const res = await cognitoCall<{
    AuthenticationResult?: {
      IdToken?: string;
      AccessToken?: string;
      RefreshToken?: string;
      ExpiresIn?: number;
    };
  }>("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: CLIENT_ID,
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password,
    },
  });

  const auth = res.AuthenticationResult;
  if (!auth?.IdToken || !auth?.AccessToken) {
    throw new Error("Sign in did not return authentication tokens.");
  }

  const session: AuthSession = {
    email,
    idToken: auth.IdToken,
    accessToken: auth.AccessToken,
    refreshToken: auth.RefreshToken ?? null,
    expiresAt: Date.now() + (auth.ExpiresIn ?? 3600) * 1000,
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  window.dispatchEvent(new Event("smartlabels-auth-change"));
  return session;
}
