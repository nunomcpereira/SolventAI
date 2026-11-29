import { describe, expect, it } from "vitest";
import { estimateValue, findMedianPricePerM2, normalizePlace } from "./marketEstimate.js";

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
        { geocod: "11A1317", geodsg: "Vila Nova de Gaia", dim_3: "T", dim_3_t: "Total", valor: "x" },
      ],
    },
  },
];

describe("findMedianPricePerM2", () => {
  it("takes the latest quarter's total for the municipality", () => {
    expect(findMedianPricePerM2(response, "lisboa")).toEqual({ pricePerM2: 5250, period: "2º Trimestre de 2026", place: "Lisboa" });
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
