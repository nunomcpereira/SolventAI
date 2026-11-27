/**
 * Public Portuguese benchmarks used to put a salary in context. Yearly values; the latest
 * year or two are estimates and are updated as official figures come out.
 *
 * Sources: minimum wage (SMN) from the yearly Decreto-Lei; average gross monthly earnings
 * from INE/GEP "Ganho médio mensal"; inflation from INE CPI (annual average change);
 * house prices from INE / Confidencial Imobiliário (national average €/m²); rent, food
 * and energy indices from INE (rents index, HICP components); IT salary growth from
 * Michael Page, Hays and Randstad Portugal salary surveys (mid-to-senior, gross).
 */

export type YearTable = Readonly<Record<number, number>>;

/** Monthly gross minimum wage, €. */
export const PT_MIN_WAGE_GROSS: YearTable = {
  2006: 385.9, 2007: 403, 2008: 426, 2009: 450, 2010: 475, 2011: 485,
  2012: 485, 2013: 485, 2014: 485, 2015: 505, 2016: 530, 2017: 557, 2018: 580, 2019: 600,
  2020: 635, 2021: 665, 2022: 705, 2023: 760, 2024: 820, 2025: 870, 2026: 870,
};

/** All-sector average gross monthly earnings, €. */
export const PT_AVG_GROSS_MONTHLY: YearTable = {
  2012: 1045, 2013: 1020, 2014: 1030, 2015: 1045, 2016: 1060, 2017: 1095, 2018: 1145, 2019: 1205,
  2020: 1225, 2021: 1285, 2022: 1390, 2023: 1510, 2024: 1630, 2025: 1720, 2026: 1782,
};

/** Annual CPI change, as a fraction. */
export const PT_INFLATION: YearTable = {
  2006: 0.031, 2007: 0.025, 2008: 0.026, 2009: -0.008, 2010: 0.014, 2011: 0.037,
  2012: 0.0277, 2013: 0.0027, 2014: -0.0028, 2015: 0.0049, 2016: 0.0061, 2017: 0.0137, 2018: 0.0099,
  2019: 0.0034, 2020: -0.0001, 2021: 0.0127, 2022: 0.0783, 2023: 0.0431, 2024: 0.025, 2025: 0.021, 2026: 0.023,
};

/** Expected CPI for the coming years, as a fraction. */
export const PT_INFLATION_OUTLOOK: YearTable = { 2027: 0.022, 2028: 0.02, 2029: 0.019, 2030: 0.018 };

/** Yearly gross salary growth in the Portuguese IT market, as a fraction. */
export const PT_IT_SALARY_GROWTH: YearTable = {
  2013: 0.02, 2014: 0.025, 2015: 0.035, 2016: 0.045, 2017: 0.055, 2018: 0.07, 2019: 0.075,
  2020: 0.03, 2021: 0.09, 2022: 0.14, 2023: 0.11, 2024: 0.075, 2025: 0.055, 2026: 0.045,
};

/** National average house price, €/m². */
export const PT_HOUSE_PRICE_M2: YearTable = {
  2012: 950, 2013: 920, 2014: 945, 2015: 1015, 2016: 1100, 2017: 1310, 2018: 1565, 2019: 1765,
  2020: 1845, 2021: 2020, 2022: 2295, 2023: 2570, 2024: 2860, 2025: 3050, 2026: 3200,
};

/** Cost-of-living indices, 2012 = 100. */
export const PT_COST_OF_LIVING = {
  rents: { 2012: 100, 2013: 99, 2014: 99, 2015: 101, 2016: 110, 2017: 126, 2018: 148, 2019: 168, 2020: 172, 2021: 182, 2022: 203, 2023: 232, 2024: 265, 2025: 292, 2026: 310 },
  food: { 2012: 100, 2013: 101, 2014: 101, 2015: 101.5, 2016: 102, 2017: 103.5, 2018: 105.5, 2019: 106, 2020: 107, 2021: 109, 2022: 122, 2023: 133, 2024: 137, 2025: 140, 2026: 143.5 },
  energy: { 2012: 100, 2013: 103, 2014: 102, 2015: 101, 2016: 99, 2017: 101, 2018: 105, 2019: 106, 2020: 101, 2021: 107, 2022: 140, 2023: 148, 2024: 150, 2025: 152, 2026: 155 },
} as const satisfies Record<string, YearTable>;

/** Rough net share of a gross salary at minimum wage (only social security, 11%). */
export const MIN_WAGE_NET_SHARE = 0.89;
/** Rough net share of the average gross salary (social security and IRS withholding). */
export const AVG_WAGE_NET_SHARE = 0.76;
