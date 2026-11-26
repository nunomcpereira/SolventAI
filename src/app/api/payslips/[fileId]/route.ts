import { readPayslipFile } from "../../../../lib/services/payslipService.js";

export const dynamic = "force-dynamic";

/** GET: the original payslip PDF, read from the payslip folder. */
export async function GET(_request: Request, { params }: { params: Promise<{ fileId: string }> }): Promise<Response> {
  const { fileId } = await params;
  const file = await readPayslipFile(fileId);
  if (!file) return new Response("Not found", { status: 404 });
  const ascii = file.fileName.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "") || "payslip.pdf";
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
