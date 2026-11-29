/**
 * Market value of a home from the official median sale price per m² in its municipality
 * (Statistics Portugal, INE, indicator 0012241: median value of dwelling sales in the last
 * 12 months, €/m², by NUTS 2024 location and typology, quarterly).
 *
 * The INE JSON API answers with a list of indicators, each with `Dados`: periods mapped to
 * rows of { geocod, geodsg (place name), dim_3 / dim_3_t (typology), valor }. Parsing is
 * defensive: unknown shapes yield no figure rather than a wrong one.
 */
export interface MedianPricePerM2 {
  pricePerM2: number;
  /** Period label as INE gives it, e.g. "2º Trimestre de 2026". */
  period: string;
  /** Place the figure is for, as INE names it. */
  place: string;
}

/** Lowercase, no accents or punctuation, single spaces: "Vila Nova de Gaia" ≈ "vila nova de gaia". */
export function normalizePlace(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

interface InePoint {
  geocod?: unknown;
  geodsg?: unknown;
  dim_3?: unknown;
  dim_3_t?: unknown;
  valor?: unknown;
}

/** Sort key for INE period labels ("2026T2", "2º Trimestre de 2026", "2026"). */
function periodKey(label: string): number {
  const year = Number(/(19|20)\d{2}/.exec(label)?.[0] ?? 0);
  const quarter = Number(/T([1-4])\b/.exec(label)?.[1] ?? /([1-4])\s*º?\s*trimestre/i.exec(label)?.[1] ?? 0);
  return year * 10 + quarter;
}

function isTotalTypology(p: InePoint): boolean {
  const t = typeof p.dim_3_t === "string" ? normalizePlace(p.dim_3_t) : "";
  return p.dim_3 === undefined || p.dim_3 === "T" || t === "total" || t.startsWith("total");
}

/**
 * The latest median €/m² for `municipality` in an INE JSON response (all typologies
 * together when the typology dimension is there). Undefined when it isn't in the data.
 */
export function findMedianPricePerM2(response: unknown, municipality: string): MedianPricePerM2 | undefined {
  const wanted = normalizePlace(municipality);
  if (!wanted) return undefined;
  const indicators = Array.isArray(response) ? response : [response];
  let best: (MedianPricePerM2 & { key: number }) | undefined;
  for (const ind of indicators) {
    const dados = (ind as { Dados?: unknown } | null)?.Dados;
    if (!dados || typeof dados !== "object") continue;
    for (const [period, rows] of Object.entries(dados as Record<string, unknown>)) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows as InePoint[]) {
        if (typeof row?.geodsg !== "string" || normalizePlace(row.geodsg) !== wanted || !isTotalTypology(row)) continue;
        const value = Number(String(row.valor ?? "").replace(",", "."));
        if (!Number.isFinite(value) || value <= 0) continue;
        const key = periodKey(period);
        if (!best || key > best.key) best = { pricePerM2: value, period, place: row.geodsg, key };
      }
    }
  }
  if (!best) return undefined;
  const { key: _key, ...figure } = best;
  return figure;
}

/** Estimated value: median €/m² × area, rounded to the euro. */
export function estimateValue(pricePerM2: number, areaM2: number): number {
  return Math.round(pricePerM2 * areaM2);
}
