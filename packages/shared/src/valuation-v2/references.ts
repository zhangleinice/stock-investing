import { SIC_WACC_MAP, SIC_WACC_APPROXIMATIONS } from '../simple-valuation.js';

export interface CountryPremium {
  country: string;
  rating: string | null;
  defaultSpread: number | null;
  totalErp: number | null;
  crp: number | null;
}
export interface IndustryBeta {
  industry: string;
  firms: number;
  beta: number | null;
  debtEquity: number | null;
  effectiveTax: number | null;
  unlevered: number | null;
  cashShare: number | null;
  cashAdjusted: number | null;
}
export interface SpreadBand {
  lower: number;
  upper: number;
  rating: string;
  spread: number;
  row: number;
}
export type RatingClass = 'large' | 'smaller' | 'financial';
export type RatingTables = Record<
  RatingClass,
  {
    title: string;
    lowerLabel: string;
    upperLabel: string;
    range: string;
    bands: SpreadBand[];
  }
>;
export interface ResearchLife {
  industry: string;
  years: number;
  sheet: string;
  row: number;
}
export interface ReferenceData {
  researchLives: ResearchLife[];
  riskFreeRate: { rate: number };
  impliedErp: { erp: number; treasuryRate: number };
  countryRiskPremiums: CountryPremium[];
  industryBetas: IndustryBeta[];
  ratingSpreads: RatingTables;
}
export type ReferenceKey = keyof ReferenceData;
export interface ReferenceSnapshot<K extends ReferenceKey> {
  key: K;
  data: ReferenceData[K];
  source: {
    url: string;
    channel: 'api' | 'csv' | 'excel';
    fields: string;
    unit: string;
    supportUrl?: string;
  };
  dataDate: K extends 'researchLives' ? null : string;
  precision: 'day' | 'month' | 'unknown';
  publishedAt: string | null;
  revisedAt: string | null;
  sourceSha256: string;
  fetchedAt: string;
  schemaVersion: 1;
  parserVersion: number;
  version: string;
  warning: string | null;
}
export interface ReferenceCheck {
  checkedAt: string | null;
  lastError: string | null;
  fallbackReason: string | null;
}
export type MacroReferences = {
  [K in ReferenceKey]: ReferenceCheck &
    (
      | (ReferenceSnapshot<K> & { status: 'ready' | 'stale' })
      | { key: K; status: 'missing'; data: null }
    );
};

// Excel approximate VLOOKUP uses ascending lower bounds, not rounded upper limits.
export function ratingBand(
  tables: RatingTables,
  category: RatingClass,
  coverage: number,
) {
  if (!Number.isFinite(coverage)) return null;
  let match: SpreadBand | null = null;
  for (const band of tables[category]?.bands ?? []) {
    if (coverage < band.lower) break;
    match = band;
  }
  return match;
}
export function betaCandidate(rows: IndustryBeta[], sic: string | null) {
  if (!sic || !/^\d{4}$/.test(sic)) return null;
  const exact = SIC_WACC_MAP[sic],
    approx = SIC_WACC_APPROXIMATIONS[sic];
  const row = rows.find((x) => x.industry === (exact ?? approx?.industry));
  return row
    ? { row, exact: !!exact, basis: exact ? 'SIC ' + sic : approx.basis }
    : null;
}

// The workbook and the US Beta table use different industry vocabularies.
// Only reviewed crosswalks and literal matches may suggest an industry.
const researchAliases: Record<string, string> = {
  'Computers/Peripherals': 'Computer & Peripherals',
  'Software (System & Application)': 'Computer Software & Svcs',
  'Drugs (Pharmaceutical)': 'Drug',
  'Oil/Gas (Integrated)': 'Petroleum (Integrated)',
  'Beverage (Soft)': 'Beverage (Soft Drink)',
  'Computer Services': 'Computer Software & Svcs',
};
export function researchCandidate(rows: ResearchLife[], sic?: string | null) {
  if (!sic || !/^\d{4}$/.test(sic)) return null;
  const fallback =
    sic === '2080'
      ? {
          industry: 'Beverage (Soft)',
          basis: 'SIC 2080 为饮料大类，请核实是否适用软饮料。',
        }
      : SIC_WACC_APPROXIMATIONS[sic];
  const mapped = SIC_WACC_MAP[sic] ?? fallback?.industry;
  const row = rows.find(
    (r) => r.industry === (researchAliases[mapped] ?? mapped),
  );
  if (!row) return null;
  const alternative =
    mapped === 'Computer Services'
      ? rows.find((r) => r.industry === 'Internet')
      : undefined;
  return {
    row,
    alternative,
    exact: !!SIC_WACC_MAP[sic],
    basis: alternative
      ? 'SIC ' + sic + ' 涵盖多种计算机服务，请核实行业。'
      : (fallback?.basis ?? 'SIC ' + sic + ' · ' + mapped),
  };
}
