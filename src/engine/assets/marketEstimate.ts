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
  /** Typology the figure is for, as INE names it ("Total" when the home's own wasn't there). */
  typology: string;
  /** Whether the figure matches the home's typology or is the municipality's total. */
  matched: "typology" | "total";
}

/** "T2" (apartment, 2 bedrooms) or "V3" (house, 3 bedrooms); 5 means 5 or more. */
export interface Typology {
  kind: "apartment" | "house";
  bedrooms: number;
}

export const TYPOLOGIES = ["T0", "T1", "T2", "T3", "T4", "T5", "V0", "V1", "V2", "V3", "V4", "V5"] as const;

export function parseTypology(code: string | undefined): Typology | undefined {
  const m = /^([TV])([0-9])$/i.exec(code?.trim() ?? "");
  return m ? { kind: m[1]!.toUpperCase() === "T" ? "apartment" : "house", bedrooms: Number(m[2]) } : undefined;
}

/**
 * How well an INE typology label fits a home: 3 when the bedroom count (and, when the label
 * says, apartment vs. house) fits, 1 for the total, 0 otherwise. Labels like "T2",
 * "T0 ou T1", "T4 ou mais", "T4 ou superior", "Moradias", "Apartamentos T3".
 */
export function typologyScore(label: string, typology: Typology | undefined): number {
  const t = normalizePlace(label);
  if (t === "" || t === "total" || t.startsWith("total")) return 1;
  if (!typology) return 0;
  const says = (words: string[]) => words.some((w) => t.includes(w));
  if (typology.kind === "house" && says(["apartamento"])) return 0;
  if (typology.kind === "apartment" && says(["moradia"])) return 0;
  const counts = [...t.matchAll(/\b[tv]\s?([0-9])\b/g)].map((m) => Number(m[1]));
  if (counts.length === 0) return says(["moradia", "apartamento"]) ? 2 : 0;
  const orMore = says(["ou mais", "ou superior", "mais de"]) || /[0-9]\s?\+/.test(label);
  const fits = orMore ? typology.bedrooms >= Math.min(...counts) : counts.includes(typology.bedrooms);
  return fits ? 3 : 0;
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

/** The row's typology label (INE puts it in dim_3_t; "T" code means the total). */
function typologyLabel(p: InePoint): string {
  if (typeof p.dim_3_t === "string" && p.dim_3_t.trim()) return p.dim_3_t;
  return p.dim_3 === undefined || p.dim_3 === "T" ? "Total" : String(p.dim_3);
}

/**
 * The latest median €/m² for `municipality` in an INE JSON response: for the home's
 * typology when INE has it that quarter, else the municipality's total. Undefined when
 * the place isn't in the data.
 */
export function findMedianPricePerM2(response: unknown, municipality: string, typology?: Typology): MedianPricePerM2 | undefined {
  const wanted = normalizePlace(municipality);
  if (!wanted) return undefined;
  const indicators = Array.isArray(response) ? response : [response];
  let best: (MedianPricePerM2 & { key: number; score: number }) | undefined;
  for (const ind of indicators) {
    const dados = (ind as { Dados?: unknown } | null)?.Dados;
    if (!dados || typeof dados !== "object") continue;
    for (const [period, rows] of Object.entries(dados as Record<string, unknown>)) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows as InePoint[]) {
        if (typeof row?.geodsg !== "string" || normalizePlace(row.geodsg) !== wanted) continue;
        const label = typologyLabel(row);
        const score = typologyScore(label, typology);
        if (score === 0) continue;
        const value = Number(String(row.valor ?? "").replace(",", "."));
        if (!Number.isFinite(value) || value <= 0) continue;
        const key = periodKey(period);
        // Latest quarter first; within it, the home's own typology over the total.
        if (!best || key > best.key || (key === best.key && score > best.score)) {
          best = { pricePerM2: value, period, place: row.geodsg, typology: label, matched: score >= 2 ? "typology" : "total", key, score };
        }
      }
    }
  }
  if (!best) return undefined;
  const { key: _key, score: _score, ...figure } = best;
  return figure;
}

/** Estimated value: median €/m² × area, rounded to the euro. */
export function estimateValue(pricePerM2: number, areaM2: number): number {
  return Math.round(pricePerM2 * areaM2);
}
