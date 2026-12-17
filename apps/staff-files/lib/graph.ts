import { UserError } from "./libraries";

// Minimal Microsoft Graph client for the signed-in person's token.

const BASE = "https://graph.microsoft.com/v1.0";

function explain(status: number, path: string): string {
  if (status === 401) return "Your Microsoft sign-in has expired. Reconnect MBK Staff Files in Claude.";
  if (status === 403) return "You don't have access to that in SharePoint. Ask the library owner if you need it.";
  if (status === 404) return "Not found. It may have been moved, renamed or deleted.";
  if (status === 429 || status === 503) return "SharePoint is busy right now. Try again in a minute.";
  return `SharePoint returned an error (${status}) for ${path.split("?")[0]}.`;
}

export async function graphJson(token: string, path: string): Promise<any> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    await res.text().catch(() => "");
    throw new UserError(explain(res.status, path));
  }
  return res.json();
}

export async function graphBytes(token: string, path: string, maxBytes: number): Promise<Buffer> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    await res.text().catch(() => "");
    throw new UserError(explain(res.status, path));
  }
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len && len > maxBytes) throw new UserError("That file is too large to read here. Open it in SharePoint instead.");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new UserError("That file is too large to read here. Open it in SharePoint instead.");
  return buf;
}
