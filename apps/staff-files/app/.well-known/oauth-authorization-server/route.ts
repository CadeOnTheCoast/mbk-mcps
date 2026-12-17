import { SITE_URL } from "@/lib/config";
import { cors, preflight } from "@/lib/http";

// RFC 8414 metadata for the OAuth layer Claude talks to. Sign-in itself is
// handed to Microsoft; this server only wraps it for Claude.
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(
    {
      issuer: SITE_URL,
      authorization_endpoint: `${SITE_URL}/api/mcp/oauth/authorize`,
      token_endpoint: `${SITE_URL}/api/mcp/oauth/token`,
      registration_endpoint: `${SITE_URL}/api/mcp/oauth/register`,
      grant_types_supported: ["authorization_code", "refresh_token"],
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["files.read"],
    },
    { headers: cors("GET, OPTIONS") }
  );
}

export const OPTIONS = () => preflight("GET, OPTIONS");
