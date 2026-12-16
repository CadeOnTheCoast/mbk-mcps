// Central place for settings read from the environment. Nothing secret or
// tenant-specific lives in code; see .env.example.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3002").replace(/\/$/, "");
export const MCP_RESOURCE = `${SITE_URL}/api/mcp`;
export const MS_CALLBACK = `${SITE_URL}/api/mcp/oauth/callback`;

// Delegated scopes only. The app registration should hold these and nothing
// else, and no application permissions at all. Files.Read.All is enough for
// the /drives endpoints the tools use; Sites.Read.All is not needed.
export const MS_SCOPES = ["openid", "profile", "offline_access", "User.Read", "Files.Read.All"].join(" ");

// Claude's OAuth callback hosts. Anything else is refused so the authorize
// endpoint can't be used as an open redirect.
export const ALLOWED_REDIRECT_HOSTS = new Set(
  (process.env.STAFF_FILES_REDIRECT_HOSTS ?? "claude.ai,claude.com")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
);

export function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not configured`);
  return v;
}

export function tenantId(): string {
  const t = required("AZURE_TENANT_ID");
  // A tenant-specific authority keeps sign-in to MBK accounts only.
  if (["common", "organizations", "consumers"].includes(t.toLowerCase())) {
    throw new Error("AZURE_TENANT_ID must be the MBK tenant id, not a multi-tenant alias");
  }
  return t;
}

export function allowedDomain(): string {
  return (process.env.STAFF_FILES_ALLOWED_DOMAIN ?? "mobilebaykeeper.org").toLowerCase().replace(/^@/, "");
}

export function maxFileBytes(): number {
  const mb = Number(process.env.STAFF_FILES_MAX_MB ?? "25");
  return (Number.isFinite(mb) && mb > 0 ? mb : 25) * 1024 * 1024;
}

export function isAllowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === "https:" && ALLOWED_REDIRECT_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
