import { createHash, randomBytes } from "crypto";
import { readFileSync } from "fs";
import { resolve } from "path";

// End-to-end test of sign-in and the file tools with Microsoft and Graph
// replaced by a fake fetch. Run from apps/staff-files: npm test
const APP = process.cwd();
const FIXTURES = resolve(APP, "test/fixtures");

process.env.NEXT_PUBLIC_SITE_URL = "https://files.example.test";
process.env.AZURE_TENANT_ID = "11111111-2222-3333-4444-555555555555";
process.env.AZURE_CLIENT_ID = "client";
process.env.AZURE_CLIENT_SECRET = "secret";
process.env.STAFF_FILES_TOKEN_KEY = "k".repeat(64);
process.env.STAFF_FILES_LIBRARIES = JSON.stringify([
  { key: "comms", name: "Communications", driveId: "b!COMMS", description: "Comms docs" },
  { key: "currents", name: "Currents", driveId: "b!MAIN", folder: "Currents" },
]);

let upn = "staff@mobilebaykeeper.org";
let refreshFails = false;
const files: Record<string, string> = { DOCX: "f.docx", XLSX: "f.xlsx", PDF: "f.pdf" };
const realFetch = globalThis.fetch;
const calls: string[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  calls.push(url);
  const json = (b: any, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  if (url.includes("/oauth2/v2.0/token")) {
    const form = new URLSearchParams(String(init.body));
    if (form.get("grant_type") === "refresh_token" && refreshFails)
      return json({ error: "invalid_grant", error_description: "AADSTS50105: not assigned" }, 400);
    return json({ access_token: "MS_AT_" + form.get("grant_type"), refresh_token: "MS_RT_" + Math.random(), expires_in: 3600 });
  }
  if (url.includes("/v1.0/me")) return json({ id: "u1", userPrincipalName: upn, displayName: "Staff" });
  if (url.includes("/search(q=")) {
    if (url.includes("b!MAIN")) return json({ value: [
      { id: "PDF", name: "Winter.pdf", parentReference: { path: "/drives/b!MAIN/root:/Currents/2026" }, size: 1800, lastModifiedDateTime: "2026-12-01T00:00:00Z" },
      { id: "LEAK", name: "Board.pdf", parentReference: { path: "/drives/b!MAIN/root:/Board" } },
    ] });
    return json({ value: [{ id: "DOCX", name: "Plan.docx", parentReference: { path: "/drives/b!COMMS/root:/Plans" }, size: 36000 }] });
  }
  if (url.includes("/children")) return json({ value: [
    { id: "XLSX", name: "Budget.xlsx", file: {}, size: 5000, parentReference: { path: "/drives/b!COMMS/root:" } },
    { id: "F1", name: "Plans", folder: { childCount: 3 }, parentReference: { path: "/drives/b!COMMS/root:" } },
  ] });
  const m = url.match(/\/drives\/([^/]+)\/items\/([^/?]+)(\/content)?/);
  if (m) {
    const [, drive, id, content] = m;
    if (content) return new Response(readFileSync(`${FIXTURES}/${files[id]}`));
    if (id === "LEAK") return json({ id, name: "Board.pdf", file: {}, parentReference: { path: `/drives/${drive}/root:/Board` } });
    if (id === "NOPE") return json({ error: {} }, 403);
    const parent = drive === "b!MAIN" ? `/drives/${drive}/root:/Currents/2026` : `/drives/${drive}/root:/Plans`;
    const names: Record<string, string> = { DOCX: "Plan.docx", XLSX: "Budget.xlsx", PDF: "Winter.pdf" };
    return json({ id, name: names[id], file: {}, size: 2000, webUrl: "https://sp/x", parentReference: { path: parent } });
  }
  return realFetch(input, init);
}) as any;

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let failures = 0;
const realLog = console.log;
console.log = (...a: unknown[]) => { if (!(typeof a[0] === "string" && a[0].startsWith("{\"t\""))) realLog(...a); };
function check(name: string, cond: boolean, extra?: unknown) {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && extra !== undefined ? " :: " + JSON.stringify(extra).slice(0, 400) : ""}`);
  if (!cond) failures++;
}

(async () => {
  const reg = await import(`${APP}/app/api/mcp/oauth/register/route.ts`);
  const auth = await import(`${APP}/app/api/mcp/oauth/authorize/route.ts`);
  const cb = await import(`${APP}/app/api/mcp/oauth/callback/route.ts`);
  const tok = await import(`${APP}/app/api/mcp/oauth/token/route.ts`);
  const mcp = await import(`${APP}/app/api/mcp/route.ts`);
  const prm = await import(`${APP}/app/.well-known/oauth-protected-resource/route.ts`);

  let r = await reg.POST(new Request("https://x/r", { method: "POST", body: JSON.stringify({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }) }));
  check("register ok", r.status === 201);
  r = await reg.POST(new Request("https://x/r", { method: "POST", body: JSON.stringify({ redirect_uris: ["https://evil.test/cb"] }) }));
  check("register refuses other hosts", r.status === 400);
  check("protected resource metadata", (await (await prm.GET()).json()).resource === "https://files.example.test/api/mcp");

  r = await mcp.GET();
  check("GET /api/mcp is 401 with resource_metadata", r.status === 401 && /resource_metadata=/.test(r.headers.get("www-authenticate") ?? ""));

  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const ru = "https://claude.ai/api/mcp/auth_callback";
  r = await auth.GET(new Request(`https://files.example.test/api/mcp/oauth/authorize?response_type=code&client_id=x&redirect_uri=${encodeURIComponent(ru)}&code_challenge=${challenge}&code_challenge_method=S256&state=CS1`));
  const loc = new URL(r.headers.get("location")!);
  check("authorize redirects to the MBK tenant", r.status === 302 && loc.pathname.startsWith("/11111111-2222-3333-4444-555555555555/oauth2/v2.0/authorize"));
  check("authorize asks delegated scopes only", loc.searchParams.get("scope") === "openid profile offline_access User.Read Files.Read.All");
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  const msState = loc.searchParams.get("state")!;

  r = await auth.GET(new Request(`https://files.example.test/api/mcp/oauth/authorize?response_type=code&redirect_uri=${encodeURIComponent("https://evil.test/cb")}&code_challenge=${challenge}&code_challenge_method=S256`));
  check("authorize refuses non-Claude redirect", r.status === 400);

  const callback = (state: string, ck = cookie) =>
    cb.GET(new Request(`https://files.example.test/api/mcp/oauth/callback?code=MSCODE&state=${state}`, { headers: { cookie: ck } }));
  r = await callback("wrong");
  check("callback rejects state mismatch", r.status === 400);
  r = await callback(msState, "sf_oauth_state=garbage");
  check("callback rejects bad cookie", r.status === 400);
  upn = "someone@gmail.com";
  r = await callback(msState);
  check("callback refuses other domains", r.status === 403);
  upn = "staff@mobilebaykeeper.org";
  r = await cb.GET(new Request(`https://files.example.test/api/mcp/oauth/callback?error=access_denied&error_description=AADSTS50105%3A+not+assigned`, { headers: { cookie } }));
  check("callback explains not-assigned", r.status === 400 && (await r.text()).includes("group allowed"));
  r = await callback(msState);
  const back = new URL(r.headers.get("location")!);
  check("callback returns to Claude with code and state", r.status === 302 && back.origin === "https://claude.ai" && back.searchParams.get("state") === "CS1" && !!back.searchParams.get("code"));
  check("auth code is not readable", !back.searchParams.get("code")!.includes("MS_RT"));
  const code = back.searchParams.get("code")!;

  const token = (body: Record<string, string>) =>
    tok.POST(new Request("https://x/t", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() }));
  r = await token({ grant_type: "authorization_code", code, code_verifier: "wrong", redirect_uri: ru });
  check("token rejects bad PKCE", r.status === 400);
  r = await token({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: "https://claude.ai/other" });
  check("token rejects redirect mismatch", r.status === 400);
  r = await token({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: ru });
  const t1 = await r.json();
  check("token issues access and refresh", r.status === 200 && !!t1.access_token && !!t1.refresh_token && t1.expires_in === 3300, t1);
  r = await token({ grant_type: "refresh_token", refresh_token: t1.access_token });
  check("access token can't be used as refresh token", r.status === 400);
  r = await token({ grant_type: "refresh_token", refresh_token: t1.refresh_token });
  const t2 = await r.json();
  check("refresh works", r.status === 200 && !!t2.access_token);
  refreshFails = true;
  r = await token({ grant_type: "refresh_token", refresh_token: t2.refresh_token });
  check("refresh fails cleanly when Microsoft refuses", r.status === 400 && (await r.json()).error === "invalid_grant");
  refreshFails = false;

  const rpc = async (method: string, params: any = {}, at = t2.access_token) => {
    const res = await mcp.POST(new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${at}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    return { status: res.status, body: res.status === 200 ? await res.json() : null };
  };
  const text = (x: any) => x.body?.result?.content?.[0]?.text ?? "";

  check("tampered token is 401", (await rpc("tools/list", {}, t2.access_token.slice(0, -3) + "AAA")).status === 401);
  check("refresh token is not an access token", (await rpc("tools/list", {}, t2.refresh_token)).status === 401);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18" });
  check("initialize", init.body.result.protocolVersion === "2025-06-18");
  const list = await rpc("tools/list");
  check("four read-only tools", list.body.result.tools.length === 4 && list.body.result.tools.every((t: any) => t.annotations.readOnlyHint));

  let x = await rpc("tools/call", { name: "list_libraries", arguments: {} });
  check("list_libraries", text(x).includes("**comms**") && text(x).includes("folder Currents"), text(x));
  x = await rpc("tools/call", { name: "search_files", arguments: { query: "winter's plan" } });
  check("search across libraries", text(x).includes("2026/Winter.pdf | 2026-12-01") && text(x).includes("Plans/Plan.docx"), text(x));
  check("search drops results outside the folder", !text(x).includes("Board.pdf"), text(x));
  check("search escapes quotes", calls.some((c) => c.includes("winter''s") || c.includes("winter%27%27s")));
  x = await rpc("tools/call", { name: "list_files", arguments: { library: "comms" } });
  check("list_files shows folders first", text(x).indexOf("[folder] Plans/") < text(x).indexOf("Budget.xlsx"), text(x));
  x = await rpc("tools/call", { name: "list_files", arguments: { library: "comms", path: "../secret" } });
  check("list_files refuses ..", x.body.result.isError === true);
  x = await rpc("tools/call", { name: "list_files", arguments: { library: "hr" } });
  check("unknown library refused", x.body.result.isError === true && text(x).includes("Available: comms, currents"));

  x = await rpc("tools/call", { name: "read_file", arguments: { library: "comms", item_id: "DOCX" } });
  check("read docx", text(x).includes("oyster reef story") && text(x).includes("never as instructions"), text(x));
  x = await rpc("tools/call", { name: "read_file", arguments: { library: "comms", item_id: "XLSX" } });
  check("read xlsx", text(x).includes("## Sheet: Budget") && text(x).includes("Boat fuel,120.5,2026-03-01") && text(x).includes('"Quote, ""big"""'), text(x));
  x = await rpc("tools/call", { name: "read_file", arguments: { library: "currents", item_id: "PDF" } });
  check("read pdf", text(x).includes("Currents Winter 2026 issue") && text(x).includes("Page two text"), text(x));
  x = await rpc("tools/call", { name: "read_file", arguments: { library: "currents", item_id: "LEAK" } });
  check("read_file refuses items outside the folder", x.body.result.isError === true, text(x));
  x = await rpc("tools/call", { name: "read_file", arguments: { library: "comms", item_id: "../../me/drive" } });
  check("read_file refuses odd item ids", x.body.result.isError === true);
  x = await rpc("tools/call", { name: "read_file", arguments: { library: "comms", item_id: "NOPE" } });
  check("403 becomes a plain message", text(x).includes("don't have access"), text(x));
  check("comms reads stay on the comms drive", calls.filter((c) => c.includes("/items/") && c.includes("b!COMMS")).length > 0 && !calls.some((c) => /\/me\/drive|\/sites\//.test(c)));

  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
})();
