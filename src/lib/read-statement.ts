/// <reference types="vite/client" />
import { parseOfx, parseTable, parsePdfLines } from "./statements";
export async function readStatement(file: File) {
  if (file.size > 5_000_000) throw new Error("Limite de 5 MB.");
  const bytes = await file.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "xlsx") {
    const { readSheet } = await import("read-excel-file/browser");
    return { digest, rows: parseTable(await readSheet(file)) };
  }
  if (ext === "pdf") {
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    const task = pdf.getDocument({ data: bytes });
    try {
      const doc = await task.promise;
      if (doc.numPages > 60) throw new Error("Limite de 60 páginas.");
      const lines: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        let line = "";
        for (const part of (await page.getTextContent()).items)
          if ("str" in part) {
            line += " " + part.str;
            if (part.hasEOL) {
              lines.push(line.trim());
              line = "";
            }
          }
        if (line) lines.push(line.trim());
      }
      return { digest, rows: parsePdfLines(lines) };
    } finally {
      await task.destroy();
    }
  }
  let text = new TextDecoder().decode(bytes);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(bytes);
  if (ext === "ofx") return { digest, rows: parseOfx(text) };
  const papa = await import("papaparse");
  const result = papa.default.parse<string[]>(text, { skipEmptyLines: "greedy" });
  if (result.errors.length) throw new Error("CSV inválido.");
  return { digest, rows: parseTable(result.data) };
}
