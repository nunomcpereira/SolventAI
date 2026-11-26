import { PDFDocument, StandardFonts } from "pdf-lib";

/**
 * Builds a one-page PDF whose text lines are `rows` (cells left to right), for tests of
 * payslip reading. Fictional content only: real payslips never go into the repository.
 */
export async function makePayslipPdf(rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  rows.forEach((cells, r) => {
    cells.forEach((text, c) => page.drawText(text, { x: 30 + c * 95, y: 800 - r * 14, size: 7, font }));
  });
  return doc.save();
}

/** A SENDYS-style payslip for `period` ("YYYY-MM"): base 3000, meal card 200, IRS 400, SS 330. */
export function sendysRows(period: string, base = "3.000,00"): string[][] {
  const [y, m] = period.split("-");
  const baseCents = Number(base.replace(/\./g, "").replace(",", ""));
  const net = (baseCents + 20000 - 40000 - 33000) / 100;
  const fmt = (v: number) => v.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    ["Example Employer Lda"],
    ["RECIBO DE VENCIMENTO", "EUR"],
    ["Código", "Conceito", "Mês", "Quant.", "Abonos", "Descontos"],
    ["1000", "Vencimento base/Salary", `${y} ${m}`, "30,00", base],
    ["1005", "Sub Alimentação Cartão/Meal Card", `${y} ${m}`, "20,00", "200,00"],
    ["4105", "Transf. SR Cartão/Meal Card Transfer", `${y} ${m}`, "0,00", "200,00"],
    ["7009", "IRS Normal", `${y} ${m}`, "12,00%", "400,00"],
    ["7013", "Seg Social Empregado/Social Secur. EE", `${y} ${m}`, "11,00%", "330,00"],
    ["Processado com SENDYS - Software de Gestão"],
    ["Totais:", fmt((baseCents + 20000) / 100), fmt(93000 / 100)],
    ["Líquido a receber", fmt(net - 200)],
    ["Transferência efetuada para o cartão de refeição:", "200,00"],
  ];
}
