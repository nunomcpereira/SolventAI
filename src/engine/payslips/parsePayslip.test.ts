import { describe, expect, it } from "vitest";
import { parsePayslip, detectPayslipLayout } from "./parsePayslip.js";
import { PayslipParseError } from "./payslip.js";
import { sendysRows } from "../../../fixtures/payslips/makePayslipPdf.js";

// Every payslip below is fictional; only the layouts mirror real payroll software.

const amounts = (p: ReturnType<typeof parsePayslip>) => ({
  gross: p.gross.toDecimalString(),
  deductions: p.deductions.toDecimalString(),
  irs: p.irs.toDecimalString(),
  socialSecurity: p.socialSecurity.toDecimalString(),
  pension: p.pension.toDecimalString(),
  mealCard: p.mealCard.toDecimalString(),
  netTotal: p.netTotal.toDecimalString(),
  netBank: p.netBank.toDecimalString(),
});

describe("parsePayslip", () => {
  it("reads a SENDYS payslip, leaving out the meal-card transfer line", () => {
    const p = parsePayslip(sendysRows("2026-03"));
    expect(p.layout).toBe("sendys");
    expect(p.period).toBe("2026-03");
    expect(p.employer).toBe("Example Employer Lda");
    expect(amounts(p)).toEqual({
      gross: "3200.00", deductions: "730.00", irs: "400.00", socialSecurity: "330.00", pension: "0.00",
      mealCard: "200.00", netTotal: "2470.00", netBank: "2270.00",
    });
    expect(p.check.ok).toBe(true);
    expect(p.lines.map((l) => l.category)).toEqual(["base", "meal", "irs", "social_security"]);
  });

  it("reads the two-column layout with codes in their own cells, negative amounts included", () => {
    const rows = [
      ["EXAMPLE SERVICES LDA"],
      ["Nº Benef.", "NIF", "Data Pagamento", "Exmo(a). Senhor(a)"],
      ["10000000000", "100000000", "30/04/2022", "Jane Doe"],
      ["NOTA DE REMUNERAÇÕES E DEDUÇÕES"],
      ["CC1", "Abril / 2022"],
      ["R001", "Vencimento", "173,33 H", "2000,00", "D001", "Segurança Social (11,00%)", "2100,00", "231,00"],
      ["R013", "Sub Alimentação em Cartão", "20 D", "150,00", "D002", "IRS (20,00%)", "2100,00", "420,00"],
      ["R086", "Bonus", "1 U", "1 000,00", "D120", "Plano Pensoes 4% (4,00%)", "2000,00", "80,00"],
      ["F063", "Licença", "-2 D", "-100,00"],
      ["Rem. Sujeitas a IRS", "IRS Retido", "Total Descontos", "Total a Pagar"],
      ["EUR", "8000,00", "1600,00", "EUR", "3.050,00", "731,00", "2.319,00"],
      ["Valores depositados em cartão", "150,00"],
    ];
    const p = parsePayslip(rows);
    expect(p.layout).toBe("two_column");
    expect(p.period).toBe("2022-04");
    expect(p.payDate?.toString()).toBe("2022-04-30");
    expect(amounts(p)).toMatchObject({ gross: "3050.00", irs: "420.00", socialSecurity: "231.00", pension: "80.00", netTotal: "2319.00", mealCard: "150.00", netBank: "2169.00" });
    expect(p.lines.find((l) => l.code === "R086")?.category).toBe("bonus");
    expect(p.check.ok).toBe(true);
  });

  it("reads the older two-column variant with the earning code fused to its label", () => {
    const rows = [
      ["EXAMPLE SERVICES LDA"],
      ["NOTA DE REMUNERAÇÕES E DEDUÇÕES"],
      ["X1", "Julho / 2021"],
      ["300 Vencimento Base", "30,00", "2 000,00", "440", "I.R.S Base ( 20,00 %) - 2021/07", "400,00"],
      ["336 Subsídio de Transporte", "30,00", "100,00", "400", "Taxa Social Única", "231,00"],
      ["293 Cartão Refeição", "22,00", "150,00", "602", "Cartão Refeição Dedução", "150,00"],
      ["Rem. Sujeitas a IRS", "IRS Retido", "Total Remunerações", "Total Descontos", "Líquido a Pagar"],
      ["2 100,00", "400,00", "EUR", "2 250,00", "781,00", "1 469,00"],
    ];
    const p = parsePayslip(rows);
    expect(p.layout).toBe("two_column");
    expect(amounts(p)).toMatchObject({ gross: "2250.00", irs: "400.00", socialSecurity: "231.00", netTotal: "1619.00", mealCard: "150.00", netBank: "1469.00" });
    expect(p.check.ok).toBe(true);
  });

  it("reads a box-drawn layout, skipping informational rows and reading the net under its header", () => {
    const rows = [
      ["EXAMPLE"],
      ["│", "Empresa", "│"],
      ["│", "EXAMPLE SHARED SERVICES", "│"],
      ["│", "Mensal Março", "2018│", "Mensal"],
      ["│", "5.00", "Vencimento Base", "│", "30,00", "│", "100,00", "│", "3.000,00", "│"],
      ["│", "8.20", "Cartão Refeição Isento", "│", "100,00", "│"],
      ["│", "80.80", "Dias Férias", "│", "2,00", "│"],
      ["│", "830.00", "Desconto Seguro de vida/saúde", "│", "40,00", "│"],
      ["│", "901.00", "Segurança Social", "│", "11,00 %", "3.000,00", "330,00", "│"],
      ["│", "912.00", "Imposto sobre o Rendimento", "│", "25,00 %", "3.000,00", "750,00", "│"],
      ["│", "912.00", "Imposto sobre o Rendimento", "01/18", "25,00−%", "3.000,00−", "10,00−", "│"],
      ["│", "Remuneração base", "│", "Total rendimentos", "│"],
      ["│", "3.000,00", "│", "3.100,00", "│"],
      ["│", "Total deduções", "│"],
      ["│", "1.110,00", "│"],
      ["│", "Base I.R.S.", "│", "Líquido", "│"],
      ["│", "│", "│"],
      ["│", "3.000,00", "│", "1.990,00", "│"],
      ["│", "Dt. pagto.", "29/03/18", "│", "1.890,00", "│"],
    ];
    const p = parsePayslip(rows);
    expect(p.layout).toBe("boxed");
    expect(p.period).toBe("2018-03");
    expect(p.payDate?.toString()).toBe("2018-03-29");
    expect(amounts(p)).toMatchObject({ gross: "3100.00", irs: "740.00", socialSecurity: "330.00", netTotal: "1990.00", mealCard: "100.00" });
    expect(p.check.ok).toBe(true);
  });

  it("reads an SAP HR payslip, telling earnings from deductions by label", () => {
    const rows = [
      ["www.example-consulting.com"],
      ["Período Processado :", "Fevereiro 2013", "Data : 28.02.2013"],
      ["1000", "Vencimento Base", "02/13", "1.000,00"],
      ["/421", "Subsídio Ref. suj.IRS+TSU", "02/13", "20,00", "10,00"],
      ["/LOP", "Adiantamento", "02/13", "50,00"],
      ["2025", "Seg. Saúde Cônjuge", "02/13", "20,00"],
      ["/LRP", "Reg. Adiantamento", "02/13", "50,00"],
      ["/350", "Contrib.empregado p/ SS", "02/13", "11,00", "110,00"],
      ["/401", "Ded.imposto rends. ctg.A", "02/13", "15,00", "150,00"],
      ["Acumulado IRS", "Acumulado TSU", "Total Abonos", "Total Descontos"],
      ["150,00", "110,00", "1.060,00", "330,00"],
      ["Liquido Recibo EUR", "730,00"],
      ["Líquido a Receber", "730,00"],
    ];
    const p = parsePayslip(rows);
    expect(p.layout).toBe("sap");
    expect(p.period).toBe("2013-02");
    expect(p.employer).toBe("example-consulting.com");
    expect(amounts(p)).toMatchObject({ gross: "1060.00", deductions: "330.00", irs: "150.00", socialSecurity: "110.00", netTotal: "730.00" });
    expect(p.check.ok).toBe(true);
  });

  it("reads a PRIMAVERA payslip printed as original and duplicate side by side", () => {
    const rows = [
      ["Example Consulting, S.A.", "Rua X", "Example Consulting, S.A.", "Rua X"],
      ["Data Fecho", "31-05-2012", "Nº Mecan.", "1", "Data Fecho", "31-05-2012"],
      ["R01", "Vencimento", "1.000,00", "R01", "Vencimento", "1.000,00"],
      ["D01", "Segurança Social", "110,00", "D01", "Segurança Social", "110,00"],
      ["D02", "IRS (10,00%)", "100,00", "D02", "IRS (10,00%)", "100,00"],
      ["Total", "1.000,00", "210,00", "Total", "1.000,00", "210,00"],
      ["Total Pago ( EUR )", "790,00", "Total Pago ( EUR )", "790,00"],
      ["© PRIMAVERA BSS"],
    ];
    const p = parsePayslip(rows);
    expect(p.layout).toBe("primavera");
    expect(p.period).toBe("2012-05");
    expect(amounts(p)).toMatchObject({ gross: "1000.00", irs: "100.00", socialSecurity: "110.00", netTotal: "790.00" });
    expect(p.check.ok).toBe(true);
  });

  it("flags a payslip whose lines don't add up to the printed net", () => {
    const rows = sendysRows("2026-03").map((r) => (r[0] === "Líquido a receber" ? [r[0], "9,99"] : r));
    expect(parsePayslip(rows).check.ok).toBe(false);
  });

  it("rejects documents that aren't a known payslip", () => {
    expect(detectPayslipLayout([["Declaração anual de rendimentos"]])).toBeUndefined();
    expect(() => parsePayslip([["Declaração anual"]])).toThrow(PayslipParseError);
    expect(() => parsePayslip([["Processado com SENDYS"]])).toThrow(/No line items/);
  });
});
