import { allowedDomain } from "@/lib/config";
import { errorPage, logEvent } from "@/lib/http";
import { MicrosoftAuthError, getMe, redeemCode } from "@/lib/microsoft";
import { STATE_COOKIE, openState, sealCode } from "@/lib/session";

// Microsoft sends the person back here. We confirm the account, then hand
// Claude a short-lived encrypted code carrying the Microsoft refresh token.
export const dynamic = "force-dynamic";

const CLEAR = `${STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/mcp/oauth; Max-Age=0`;

// Plain-language reasons for the sign-in errors staff are likely to hit.
const AADSTS_HELP: Record<string, string> = {
  AADSTS50105: "Your account isn't in the group allowed to use MBK Staff Files yet. Ask your Microsoft 365 admin to add you.",
  AADSTS65001: "This app hasn't been approved for Mobile Baykeeper yet. Ask your Microsoft 365 admin to grant admin consent.",
  AADSTS53003: "A Mobile Baykeeper sign-in rule blocked this. Ask your Microsoft 365 admin which device or network to use.",
};

function readCookie(req: Request): string | null {
  const raw = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${STATE_COOKIE}=`));
  return raw ? raw.slice(STATE_COOKIE.length + 1) : null;
}

function page(status: number, message: string): Response {
  const res = errorPage(status, message);
  res.headers.append("Set-Cookie", CLEAR);
  return res;
}

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;

  const msError = p.get("error");
  if (msError) {
    const code = p.get("error_description")?.match(/AADSTS\d+/)?.[0];
    logEvent({ evt: "signin_error", error: msError, aadsts: code ?? null });
    return page(400, (code && AADSTS_HELP[code]) || "Microsoft sign-in didn't finish. Close this tab and try connecting again in Claude.");
  }

  const state = openState(readCookie(req));
  if (!state) return page(400, "This sign-in took too long or was opened in another browser. Close this tab and try connecting again in Claude.");
  if (state.ms_state !== p.get("state")) return page(400, "This sign-in link doesn't match. Close this tab and try connecting again in Claude.");

  const code = p.get("code");
  if (!code) return page(400, "Microsoft didn't return a sign-in code. Try connecting again in Claude.");

  try {
    const tokens = await redeemCode(code);
    const me = await getMe(tokens.access_token);
    if (!me.upn.endsWith(`@${allowedDomain()}`)) {
      logEvent({ evt: "signin_refused", reason: "domain" });
      return page(403, "MBK Staff Files is only for Mobile Baykeeper staff accounts.");
    }
    if (!tokens.refresh_token) {
      return page(502, "Microsoft didn't allow a lasting sign-in. Ask your Microsoft 365 admin to check the app's offline_access permission.");
    }

    const authCode = sealCode({ cc: state.cc, ru: state.ru, upn: me.upn, rt: tokens.refresh_token });
    const back = new URL(state.ru);
    back.searchParams.set("code", authCode);
    if (state.cs) back.searchParams.set("state", state.cs);
    logEvent({ evt: "signin_ok", who: me.upn });

    return new Response(null, { status: 302, headers: { Location: back.toString(), "Set-Cookie": CLEAR } });
  } catch (e) {
    if (e instanceof MicrosoftAuthError) {
      logEvent({ evt: "signin_error", error: e.error, aadsts: e.aadsts ?? null });
      return page(400, (e.aadsts && AADSTS_HELP[e.aadsts]) || "Microsoft sign-in didn't finish. Try connecting again in Claude.");
    }
    logEvent({ evt: "signin_error", error: e instanceof Error ? e.message : "unknown" });
    return page(502, "Sign-in couldn't finish. Try connecting again in Claude.");
  }
}
