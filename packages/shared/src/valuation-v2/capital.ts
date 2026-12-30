import type { IndustryBeta } from './references.js';
import type { BaseCapital } from './base.js';

export interface ShareClass {
  classId: string;
  label: string;
  member: string | null;
  context: string;
  rawShares: number;
  sharesMillions: number;
  asOf: string;
  scale: number;
  decimals: string;
  estimateRequired: boolean;
}
export interface CapitalInputs {
  awards?: import('./intrinsic-value.js').EmployeeAward[];
  specialSecurities?: import('./securities.js').Security[];
  subsequentFinancing?: { filed: string; url: string; amount: string }[];
  cik: string;
  sic: string | null;
  sicDate: string | null;
  filing: {
    accession: string;
    filed: string;
    end: string;
    url: string;
    hash: string | null;
  } | null;
  shareClasses: ShareClass[];
  shareSource: 'cover' | 'periodEnd' | null;
  debt: BaseCapital | null;
  debtReferences?: {
    fairValue: number | null;
    years: number | null;
    termSource?: 'reported' | 'weighted';
    maturities?: { context: string; date: string; principal: number }[];
    special: string | null;
    sources: import('./base.js').BaseSource[];
  };
  issues: string[];
}
export interface EquityPrice {
  price: number | null;
  priceDate: string;
  kind: 'manual' | 'estimate';
  basis: string;
  splitFactor?: number | null;
  splitEvidence?: string;
}
export interface BusinessWeight {
  name: string;
  industry: string;
  weight: number | null;
  confirmation: string;
}
const valid = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const finite = (x: number) => (valid(x) ? x : null);
const date = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;

export function businessBeta(
  rows: BusinessWeight[],
  industries: IndustryBeta[],
  confirmation: string,
  column: 'unlevered' | 'cashAdjusted' = 'cashAdjusted',
) {
  let weight = 0,
    sum = 0;
  for (const row of rows) {
    const beta = industries.find((i) => i.industry === row.industry)?.[column];
    if (
      !confirmation ||
      row.confirmation !== confirmation ||
      !valid(beta) ||
      !valid(row.weight) ||
      row.weight < 0 ||
      row.weight > 1
    )
      return null;
    weight += row.weight;
    sum += row.weight * beta;
  }
  return Math.abs(weight - 1) <= 1e-8 ? finite(sum) : null;
}

export function bookDebt(
  input: CapitalInputs | undefined,
  status: string,
  adjusted?: BaseCapital,
) {
  const base = input?.debt,
    f = input?.filing;
  if (
    !base ||
    !f ||
    base.end !== f.end ||
    base.accession !== f.accession ||
    !valid(base.financingDebt) ||
    base.financingDebt < 0
  )
    return null;
  const value =
    status === 'disabled'
      ? base.financingDebt
      : status === 'reconciled' &&
          base.excludesOperatingLeases &&
          adjusted?.end === base.end &&
          adjusted.accession === base.accession
        ? adjusted.financingDebt
        : null;
  if (!valid(value) || value < base.financingDebt) return null;
  return { value, key: JSON.stringify([input.cik, f, base, status, value]) };
}

// Price quotes in USD, share counts and capital amounts in millions. No implicit netting.
export function capitalStructure(
  input: CapitalInputs | undefined,
  prices: Record<string, EquityPrice>,
  asOf: string,
  debtValue: number | null,
  taxShield: number | null,
) {
  const classes = input?.shareClasses ?? [],
    filed = input?.filing?.filed;
  const equityByClass: Record<string, number | null> = {};
  const dates = new Set<string>();
  let total = 0;
  for (const c of classes) {
    const q = prices[c.classId],
      factor = q?.splitFactor === undefined ? 1 : q.splitFactor;
    const eligible =
      q &&
      filed &&
      date(asOf) &&
      date(filed) &&
      date(q.priceDate) &&
      date(c.asOf) &&
      c.asOf <= filed &&
      filed <= q.priceDate &&
      q.priceDate <= asOf &&
      valid(q.price) &&
      q.price > 0 &&
      valid(c.sharesMillions) &&
      c.sharesMillions > 0 &&
      valid(factor) &&
      factor > 0 &&
      (q.splitFactor === undefined || !!q.splitEvidence?.trim()) &&
      (!c.estimateRequired || q.kind === 'estimate') &&
      (q.kind !== 'estimate' || q.basis.trim().length > 0);
    const v = eligible ? finite(c.sharesMillions * factor * q.price!) : null;
    equityByClass[c.classId] = v;
    if (v === null) total = NaN;
    else total += v;
    dates.add(q?.priceDate);
  }
  const equityValue =
    total > 0 &&
    dates.size === 1 &&
    new Set(classes.map((c) => c.asOf)).size === 1 &&
    Object.keys(equityByClass).length === classes.length
      ? finite(total)
      : null;
  const debt = valid(debtValue) && debtValue >= 0 ? debtValue : null;
  const debtEquity =
    equityValue !== null && debt !== null ? finite(debt / equityValue) : null;
  return {
    equityByClass,
    equityValue,
    debtValue: debt,
    debtEquity,
    taxShield:
      valid(taxShield) && taxShield >= 0 && taxShield <= 1 ? taxShield : null,
  };
}
export function costOfEquity(
  capital: ReturnType<typeof capitalStructure>,
  beta: { method: 'manual' | 'bottomUp'; value: number | null },
  rf: number | null,
  erp: number | null,
  extraCrp: number | null | false,
) {
  const { debtEquity: l, taxShield: t } = capital;
  const betaU =
    beta.method === 'bottomUp' && valid(beta.value) ? beta.value : null;
  const betaL =
    beta.method === 'manual' && valid(beta.value)
      ? beta.value
      : betaU === null || l === null
        ? null
        : l === 0
          ? betaU
          : t === null
            ? null
            : finite(betaU * (1 + (1 - t) * l));
  const crp = extraCrp === false ? 0 : extraCrp;
  const ke =
    valid(rf) &&
    valid(erp) &&
    erp >= 0 &&
    valid(crp) &&
    crp >= 0 &&
    betaL !== null
      ? finite(rf + betaL * erp + crp)
      : null;
  return { ...capital, betaU, betaL, ke };
}
