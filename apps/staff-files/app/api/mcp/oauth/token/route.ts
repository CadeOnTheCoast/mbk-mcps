import { cors, logEvent, preflight } from "@/lib/http";
import { MicrosoftAuthError, redeemRefresh } from "@/lib/microsoft";
import { verifyPkceS256 } from "@/lib/seal";
import { openCode, openRefresh, sealAccess, sealRefresh } from "@/lib/session";

// Token endpoint for Claude. Both grants end the same way: redeem the
// person's Microsoft refresh token, then wrap the new Microsoft tokens in our
// own encrypted access and refresh tokens. If Microsoft refuses (person
// removed from the group, sessions revoked, account disabled), Claude gets
// invalid_grant and asks them to reconnect.
export const dynamic = "force-dynamic";

const HEADERS = { ...cors("POST, OPTIONS"), "Cache-Control": "no-store" };

function tokenError(error: string, description: string, status = 400) {
  return Response.json({ error, error_description: description }, { status, headers: HEADERS });
}

async function issue(upn: string, msRefresh: string, grant: string) {
  try {
    const ms = await redeemRefresh(msRefresh);
    const access = sealAccess({ upn, at: ms.access_token }, ms.expires_in);
    const refresh = sealRefresh({ upn, rt: ms.refresh_token ?? msRefresh });
    logEvent({ evt: "token_issued", who: upn, grant });
    return Response.json(
      { access_token: access.token, token_type: "Bearer", expires_in: access.expiresIn, refresh_token: refresh, scope: "files.read" },
      { headers: HEADERS }
    );
  } catch (e) {
    const aadsts = e instanceof MicrosoftAuthError ? e.aadsts ?? e.error : "unknown";
    logEvent({ evt: "token_refused", who: upn, grant, reason: aadsts });
    return tokenError("invalid_grant", "Microsoft sign-in is no longer valid; reconnect the connector");
  }
}

export async function POST(req: Request) {
  const ct = req.headers.get("content-type") ?? "";
  const body: Record<string, string> = ct.includes("application/x-www-form-urlencoded")
    ? Object.fromEntries(new URLSearchParams(await req.text()))
    : await req.json().catch(() => ({}));

  const grant = body.grant_type;

  if (grant === "authorization_code") {
    if (!body.code || !body.code_verifier) return tokenError("invalid_request", "code and code_verifier are required");
    const code = openCode(body.code);
    if (!code) return tokenError("invalid_grant", "authorization code is invalid or expired");
    if (body.redirect_uri && body.redirect_uri !== code.ru) return tokenError("invalid_grant", "redirect_uri mismatch");
    if (!verifyPkceS256(body.code_verifier, code.cc)) return tokenError("invalid_grant", "PKCE verification failed");
    return issue(code.upn, code.rt, grant);
  }

  if (grant === "refresh_token") {
    const r = openRefresh(body.refresh_token);
    if (!r) return tokenError("invalid_grant", "refresh token is invalid or expired");
    return issue(r.upn, r.rt, grant);
  }

  return tokenError("unsupported_grant_type", `grant_type "${grant ?? ""}" is not supported`);
}

export const OPTIONS = () => preflight("POST, OPTIONS");
