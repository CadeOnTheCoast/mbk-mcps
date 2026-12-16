import { MS_CALLBACK, MS_SCOPES, required, tenantId } from "./config";

// Microsoft identity platform calls for the delegated (signed-in user) flow.
// The app registration holds delegated permissions only, so every Graph call
// runs as the person and can never see more than they can in SharePoint.

export interface MsTokens {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

function tokenUrl(): string {
  return `https://login.microsoftonline.com/${tenantId()}/oauth2/v2.0/token`;
}

export function authorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: required("AZURE_CLIENT_ID"),
    response_type: "code",
    redirect_uri: MS_CALLBACK,
    response_mode: "query",
    scope: MS_SCOPES,
    state,
    prompt: "select_account",
  });
  return `https://login.microsoftonline.com/${tenantId()}/oauth2/v2.0/authorize?${params}`;
}

async function postToken(form: Record<string, string>): Promise<MsTokens> {
  const res = await fetch(tokenUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: required("AZURE_CLIENT_ID"),
      client_secret: required("AZURE_CLIENT_SECRET"),
      scope: MS_SCOPES,
      ...form,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<MsTokens> & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    // Keep the AADSTS code (useful when someone is not assigned to the app),
    // drop the rest of the description.
    const code = data.error_description?.match(/AADSTS\d+/)?.[0];
    throw new MicrosoftAuthError(data.error ?? `http_${res.status}`, code);
  }
  return { access_token: data.access_token, refresh_token: data.refresh_token, expires_in: data.expires_in ?? 3600 };
}

export class MicrosoftAuthError extends Error {
  constructor(public error: string, public aadsts?: string) {
    super(`Microsoft sign-in failed: ${error}${aadsts ? ` (${aadsts})` : ""}`);
  }
}

export function redeemCode(code: string): Promise<MsTokens> {
  return postToken({ grant_type: "authorization_code", code, redirect_uri: MS_CALLBACK });
}

export function redeemRefresh(refreshToken: string): Promise<MsTokens> {
  return postToken({ grant_type: "refresh_token", refresh_token: refreshToken });
}

export interface Me {
  id: string;
  upn: string;
  name: string;
}

export async function getMe(accessToken: string): Promise<Me> {
  const res = await fetch("https://graph.microsoft.com/v1.0/me?$select=id,userPrincipalName,mail,displayName", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Could not read the signed-in profile (Graph ${res.status})`);
  const me = await res.json();
  return {
    id: String(me.id ?? ""),
    upn: String(me.userPrincipalName ?? me.mail ?? "").toLowerCase(),
    name: String(me.displayName ?? ""),
  };
}
