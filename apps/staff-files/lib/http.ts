import { SITE_URL } from "./config";

export function cors(methods = "GET, POST, OPTIONS"): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version",
  };
}

export function preflight(methods?: string): Response {
  return new Response(null, { status: 204, headers: cors(methods) });
}

export function unauthorized(detail?: string): Response {
  return new Response(detail ?? "Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": `Bearer realm="MBK Staff Files", resource_metadata="${SITE_URL}/.well-known/oauth-protected-resource"`,
      ...cors(),
    },
  });
}

/** One JSON line per event, for Vercel's Logs tab. Never logs tokens or file text. */
export function logEvent(evt: Record<string, unknown>): void {
  try {
    console.log(JSON.stringify({ t: new Date().toISOString(), ...evt }));
  } catch {
    /* never let logging throw */
  }
}

/** A plain page for the person's browser when sign-in can't finish. */
export function errorPage(status: number, message: string): Response {
  const safe = message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>MBK Staff Files</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;line-height:1.5"><h1>MBK Staff Files</h1><p>${safe}</p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}
