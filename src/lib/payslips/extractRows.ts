/**
 * Row-aware PDF text extraction for payslips: pdfjs text items grouped into printed lines
 * by their baseline, each line's cells ordered left to right. Payslip parsing depends on
 * which amount sits on which line, which the flat text from extractPdfText loses.
 */
export type PdfRows = string[][];

/** Items whose baselines are this close (PDF units) belong to the same printed line. */
const SAME_LINE = 2.5;

export class PdfPasswordError extends Error {
  constructor() {
    super("PDF is password protected");
    this.name = "PdfPasswordError";
  }
}

/** `password` opens a protected PDF (e.g. payslips locked with the employee's tax number). */
export async function extractPdfRows(data: Uint8Array, password?: string): Promise<PdfRows> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data, useWorkerFetch: false, useSystemFonts: true, verbosity: 0, ...(password ? { password } : {}) });
  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new PdfPasswordError();
    throw error;
  }
  const out: PdfRows = [];
  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const content = await (await doc.getPage(pageNumber)).getTextContent();
      const lines: { y: number; items: { x: number; text: string }[] }[] = [];
      for (const item of content.items) {
        if (!("str" in item) || item.str.trim() === "") continue;
        const x = item.transform[4] as number;
        const y = item.transform[5] as number;
        let target = lines.find((l) => Math.abs(l.y - y) < SAME_LINE);
        if (!target) lines.push((target = { y, items: [] }));
        target.items.push({ x, text: item.str.trim() });
      }
      lines.sort((a, b) => b.y - a.y);
      for (const l of lines) out.push(l.items.sort((a, b) => a.x - b.x).map((i) => i.text));
    }
  } finally {
    await task.destroy();
  }
  return out;
}
