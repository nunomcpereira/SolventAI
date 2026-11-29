import { describe, expect, it } from "vitest";
import { estimateValue, findMedianPricePerM2, normalizePlace, parseTypology, typologyScore } from "./marketEstimate.js";

// Shaped like the INE JSON API's answer; figures are made up.
const response = [
  {
    IndicadorCod: "0012241",
    Dados: {
      "1º Trimestre de 2026": [
        { geocod: "1A51106", geodsg: "Lisboa", dim_3: "T", dim_3_t: "Total", valor: "5100" },
        { geocod: "1A51106", geodsg: "Lisboa", dim_3: "1", dim_3_t: "T0 ou T1", valor: "6000" },
        { geocod: "11A1317", geodsg: "Vila Nova de Gaia", dim_3: "T", dim_3_t: "Total", valor: "2300" },
      ],
      "2º Trimestre de 2026": [
        { geocod: "1A51106", geodsg: "Lisboa", dim_3: "T", dim_3_t: "Total", valor: "5250" },
        { geocod: "1A51106", geodsg: "Lisboa", dim_3: "2", dim_3_t: "T2", valor: "5400" },
        { geocod: "1A51106", geodsg: "Lisboa", dim_3: "4", dim_3_t: "T4 ou mais", valor: "4800" },
        { geocod: "11A1317", geodsg: "Vila Nova de Gaia", dim_3: "T", dim_3_t: "Total", valor: "x" },
      ],
    },
  },
];

describe("findMedianPricePerM2", () => {
  it("takes the latest quarter's total for the municipality", () => {
    expect(findMedianPricePerM2(response, "lisboa")).toEqual({
      pricePerM2: 5250,
      period: "2º Trimestre de 2026",
      place: "Lisboa",
      typology: "Total",
      matched: "total",
    });
  });

  it("matches names without accents or case and skips unusable values", () => {
    expect(findMedianPricePerM2(response, "VILA NOVA DE GAIA")?.pricePerM2).toBe(2300);
  });

  it("gives nothing for unknown places or shapes", () => {
    expect(findMedianPricePerM2(response, "Porto")).toBeUndefined();
    expect(findMedianPricePerM2({ error: "x" }, "Lisboa")).toBeUndefined();
    expect(findMedianPricePerM2(null, "Lisboa")).toBeUndefined();
  });
});

describe("estimateValue", () => {
  it("multiplies the price per m² by the area", () => {
    expect(estimateValue(2337.4, 100)).toBe(233740);
    expect(normalizePlace("Óbidos")).toBe("obidos");
  });
});

describe("typology", () => {
  it("uses the home's typology when INE has it, else the total", () => {
    expect(findMedianPricePerM2(response, "Lisboa", parseTypology("T2"))).toMatchObject({ pricePerM2: 5400, typology: "T2", matched: "typology" });
    expect(findMedianPricePerM2(response, "Lisboa", parseTypology("T5"))).toMatchObject({ pricePerM2: 4800, typology: "T4 ou mais" });
    expect(findMedianPricePerM2(response, "Lisboa", parseTypology("T3"))).toMatchObject({ pricePerM2: 5250, matched: "total" });
    expect(findMedianPricePerM2(response, "Vila Nova de Gaia", parseTypology("V3"))).toMatchObject({ pricePerM2: 2300, matched: "total" });
  });

  it("reads INE's typology labels", () => {
    const t2 = parseTypology("t2")!;
    const v3 = parseTypology("V3")!;
    expect(t2).toEqual({ kind: "apartment", bedrooms: 2 });
    expect(typologyScore("T0 ou T1", t2)).toBe(0);
    expect(typologyScore("T2", t2)).toBe(3);
    expect(typologyScore("T4 ou superior", parseTypology("T5"))).toBe(3);
    expect(typologyScore("Apartamentos T3", v3)).toBe(0);
    expect(typologyScore("Moradias", v3)).toBe(2);
    expect(typologyScore("Total", v3)).toBe(1);
    expect(parseTypology("X9")).toBeUndefined();
  });
});
