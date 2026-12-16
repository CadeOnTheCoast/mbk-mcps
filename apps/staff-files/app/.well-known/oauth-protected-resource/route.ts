import { MCP_RESOURCE, SITE_URL } from "@/lib/config";
import { cors, preflight } from "@/lib/http";

// RFC 9728: tells Claude which authorization server protects /api/mcp.
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(
    { resource: MCP_RESOURCE, authorization_servers: [SITE_URL], bearer_methods_supported: ["header"] },
    { headers: cors("GET, OPTIONS") }
  );
}

export const OPTIONS = () => preflight("GET, OPTIONS");
