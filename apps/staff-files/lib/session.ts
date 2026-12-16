import { seal, unseal } from "./seal";

// Shapes of the sealed values this app issues. See seal.ts.

export interface AuthState {
  ms_state: string;
  cc: string; // Claude's PKCE challenge
  ru: string; // Claude's redirect_uri
  cs: string; // Claude's state
}

export interface AuthCode {
  cc: string;
  ru: string;
  upn: string;
  rt: string; // Microsoft refresh token
}

export interface AccessToken {
  upn: string;
  at: string; // Microsoft access token
}

export interface RefreshToken {
  upn: string;
  rt: string;
}

export const STATE_TTL = 10 * 60_000;
export const CODE_TTL = 5 * 60_000;
// Microsoft refresh tokens slide for up to 90 days of use.
export const REFRESH_TTL = 90 * 86_400_000;

export const sealState = (s: AuthState) => seal("state", s, STATE_TTL);
export const openState = (t?: string | null) => unseal<AuthState>("state", t);

export const sealCode = (c: AuthCode) => seal("code", c, CODE_TTL);
export const openCode = (t?: string | null) => unseal<AuthCode>("code", t);

/** Access token lives until five minutes before Microsoft's does. */
export function sealAccess(a: AccessToken, msExpiresInSec: number): { token: string; expiresIn: number } {
  const expiresIn = Math.max(msExpiresInSec - 300, 60);
  return { token: seal("access", a, expiresIn * 1000), expiresIn };
}
export const openAccess = (t?: string | null) => unseal<AccessToken>("access", t);

export const sealRefresh = (r: RefreshToken) => seal("refresh", r, REFRESH_TTL);
export const openRefresh = (t?: string | null) => unseal<RefreshToken>("refresh", t);

export const STATE_COOKIE = "sf_oauth_state";
