import { isAllowedRedirect } from "@/lib/config";
import { cors, preflight } from "@/lib/http";
import { randomId } from "@/lib/seal";

// Dynamic Client Registration (RFC 7591). Claude registers itself as a public
// PKCE client. Nothing is stored: the client_id is informational, and the
// real checks are the redirect host, PKCE and the person's Microsoft sign-in.
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body: any = await req.json().catch(() => ({}));
  const redirectUris: string[] = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (redirectUris.length && !redirectUris.every(isAllowedRedirect)) {
    return Response.json(
      { error: "invalid_redirect_uri", error_description: "Only Claude's callback is accepted" },
      { status: 400, headers: cors("POST, OPTIONS") }
    );
  }
  return Response.json(
    {
      client_id: `sf-${randomId(12)}`,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: typeof body?.client_name === "string" ? body.client_name.slice(0, 100) : "Claude",
    },
    { status: 201, headers: cors("POST, OPTIONS") }
  );
}

export const OPTIONS = () => preflight("POST, OPTIONS");
