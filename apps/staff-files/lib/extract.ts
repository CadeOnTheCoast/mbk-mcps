// Turn a file into plain text. Parsers load lazily: importing them at module
// scope can break the route on a cold start, which also breaks the 401 auth
// challenge Claude needs to start sign-in.

export type FileKind = "docx" | "xlsx" | "pdf" | "text" | "unsupported";

export function fileKind(name: string): FileKind {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "docx") return "docx";
  if (ext === "xlsx" || ext === "xlsm") return "xlsx";
  if (ext === "pdf") return "pdf";
  if (["txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm", "log", "yaml", "yml"].includes(ext)) return "text";
  return "unsupported";
}

export async function extractText(kind: FileKind, buf: Buffer): Promise<string> {
  switch (kind) {
    case "docx": {
      const mammoth = (await import("mammoth")).default;
      const r = await mammoth.extractRawText({ buffer: buf });
      return r.value ?? "";
    }
    case "xlsx":
      return xlsxText(buf);
    case "pdf": {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: new Uint8Array(buf) });
      try {
        const r = await parser.getText();
        return r.text ?? "";
      } finally {
        await parser.destroy().catch(() => {});
      }
    }
    case "text":
      return buf.toString("utf8");
    default:
      return "";
  }
}

function cellText(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

function csvField(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function xlsxText(buf: Buffer): Promise<string> {
  const { default: readXlsxFile } = await import("read-excel-file/node");
  const sheets = await readXlsxFile(buf);
  return sheets
    .map(({ sheet, data }) => {
      const rows = data
        .filter((row) => row.some((c) => c != null && c !== ""))
        .map((row) => row.map((c) => csvField(cellText(c))).join(","));
      return `## Sheet: ${sheet}\n\n${rows.join("\n")}`;
    })
    .join("\n\n");
}
