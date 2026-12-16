import { isAllowedRedirect } from "@/lib/config";
import { errorPage } from "@/lib/http";
import { authorizeUrl } from "@/lib/microsoft";
import { randomId } from "@/lib/seal";
import { STATE_COOKIE, sealState } from "@/lib/session";

// Claude starts sign-in here. We keep Claude's PKCE challenge and redirect in
// an encrypted, short-lived cookie and send the person to Microsoft.
export const dynamic = "force-dynamic";


export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const redirectUri = p.get("redirect_uri") ?? "";
  const codeChallenge = p.get("code_challenge") ?? "";

  if (!isAllowedRedirect(redirectUri)) return errorPage(400, "This sign-in link didn't come from Claude.");

  const back = new URL(redirectUri);
  const clientState = p.get("state") ?? "";
  const fail = (error: string, desc: string) => {
    back.searchParams.set("error", error);
    back.searchParams.set("error_description", desc);
    if (clientState) back.searchParams.set("state", clientState);
    return Response.redirect(back.toString(), 302);
  };

  if (p.get("response_type") !== "code") return fail("unsupported_response_type", "only response_type=code is supported");
  if (!codeChallenge || p.get("code_challenge_method") !== "S256") return fail("invalid_request", "S256 PKCE is required");

  const msState = randomId();
  const cookie = sealState({ ms_state: msState, cc: codeChallenge, ru: redirectUri, cs: clientState });
  const secure = new URL(req.url).protocol === "https:";

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizeUrl(msState),
      "Set-Cookie": [
        `${STATE_COOKIE}=${cookie}`,
        "HttpOnly",
        "SameSite=Lax",
        "Path=/api/mcp/oauth",
        "Max-Age=600",
        ...(secure ? ["Secure"] : []),
      ].join("; "),
    },
  });
}
