// The allowlist of document libraries Claude may read, from
// STAFF_FILES_LIBRARIES (JSON). Library ids stay out of this public repo.

export interface Library {
  key: string;
  name: string;
  driveId: string;
  folder?: string; // path inside the library, no leading/trailing slash
  description?: string;
}

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DRIVE_RE = /^[A-Za-z0-9!_\-]+$/;

let cached: { raw: string; libs: Library[] } | null = null;

export function cleanPath(p: string | undefined | null): string {
  const parts = String(p ?? "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.some((s) => s === "." || s === "..")) throw new UserError("Path may not contain . or .. segments");
  return parts.join("/");
}

export function libraries(): Library[] {
  const raw = process.env.STAFF_FILES_LIBRARIES ?? "";
  if (cached && cached.raw === raw) return cached.libs;
  if (!raw.trim()) throw new Error("STAFF_FILES_LIBRARIES is not configured");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("STAFF_FILES_LIBRARIES is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("STAFF_FILES_LIBRARIES must be a JSON array");
  const seen = new Set<string>();
  const libs: Library[] = parsed.map((e: any, i: number) => {
    const key = String(e?.key ?? "").trim();
    const driveId = String(e?.driveId ?? "").trim();
    if (!KEY_RE.test(key)) throw new Error(`STAFF_FILES_LIBRARIES[${i}]: key must be lowercase letters, digits or dashes`);
    if (seen.has(key)) throw new Error(`STAFF_FILES_LIBRARIES: duplicate key "${key}"`);
    if (!DRIVE_RE.test(driveId)) throw new Error(`STAFF_FILES_LIBRARIES[${i}]: driveId looks wrong`);
    seen.add(key);
    const folder = e?.folder ? cleanPath(String(e.folder)) : undefined;
    return {
      key,
      name: String(e?.name ?? key),
      driveId,
      ...(folder ? { folder } : {}),
      ...(e?.description ? { description: String(e.description) } : {}),
    };
  });
  cached = { raw, libs };
  return libs;
}

export function getLibrary(key: unknown): Library {
  const k = String(key ?? "").trim().toLowerCase();
  const lib = libraries().find((l) => l.key === k);
  if (!lib) {
    const keys = libraries().map((l) => l.key).join(", ");
    throw new UserError(`No library "${k}". Available: ${keys}. Use list_libraries.`);
  }
  return lib;
}

/** Graph path to the library's root (or its configured folder). */
export function rootRef(lib: Library, sub = ""): string {
  const path = [lib.folder, cleanPath(sub)].filter(Boolean).join("/");
  return path
    ? `/drives/${lib.driveId}/root:/${path.split("/").map(encodeURIComponent).join("/")}:`
    : `/drives/${lib.driveId}/root`;
}

/** A driveItem's parentReference.path ("/drives/{id}/root:/A/B") as "A/B". */
function relPath(parentPath: string): string {
  let rel = parentPath.replace(/^\/drives\/[^/]+\/root:|^\/drive\/root:/, "");
  try {
    rel = decodeURIComponent(rel);
  } catch {
    /* keep as-is */
  }
  return rel.split("/").map((s) => s.trim()).filter(Boolean).join("/");
}

/**
 * True when an item whose parent folder is parentPath sits inside the
 * library's configured folder (always true when no folder is set).
 */
export function inScope(lib: Library, parentPath: string | undefined, itemName: string): boolean {
  if (!lib.folder) return true;
  if (!parentPath) return false;
  const rel = relPath(parentPath);
  const full = (rel ? `${rel}/${itemName}` : itemName).toLowerCase();
  const folder = lib.folder.toLowerCase();
  return full === folder || full.startsWith(`${folder}/`);
}

/** Path shown to people, relative to the library (or its folder). */
export function displayPath(lib: Library, parentPath: string | undefined, name: string): string {
  if (!parentPath) return name;
  let rel = relPath(parentPath);
  if (lib.folder) {
    const f = lib.folder.toLowerCase();
    const r = rel.toLowerCase();
    if (r === f) rel = "";
    else if (r.startsWith(`${f}/`)) rel = rel.slice(lib.folder.length + 1);
  }
  return rel ? `${rel}/${name}` : name;
}

/** An error whose message is safe and useful to show to the person. */
export class UserError extends Error {}
