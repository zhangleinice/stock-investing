import type { CapitalInputs } from './capital.js';
export interface Security {
  id: string;
  ticker: string;
  title: string;
  kind: 'permanent' | 'mandatory' | 'convertibleBond' | 'unresolved';
  ratio: number | null;
  issued: number | null;
  outstanding: number | null;
  quantityDate: string;
  annualDividend: number | null;
  rate: number | null;
  liquidation: number | null;
  conversion?: {
    date: string;
    underlying: string;
    min: number;
    max: number;
    terms: string;
  };
  cappedCall?: string;
  bondTerms?: {
    flows: { date: string; cash: number }[];
    includedBook: number;
    includedInterest?: number;
  };
  sources: { url: string; filed: string; hash: string }[];
  issue?: string;
}
export interface SecurityDraft {
  price?: number | null;
  quantity?: number | null;
  dividend?: number | null;
  schedule?: string;
  includedBook?: number | null;
  includedInterest?: number | null;
  yieldRate?: number | null;
  basis?: string;
}
export interface SpecialDraft {
  prices: Record<string, SecurityDraft>;
  confirmation?: string;
}
const positive = (n?: number | null): n is number =>
  n != null && n > 0 && Number.isFinite(n);

export function splitBond(
  value: number,
  terms: Security['bondTerms'],
  yieldRate: number | null | undefined,
  date: string,
) {
  if (
    !terms?.flows.length ||
    !positive(value) ||
    yieldRate == null ||
    !Number.isFinite(yieldRate) ||
    yieldRate <= -1 ||
    !positive(terms.includedBook)
  )
    return null;
  let debt = 0,
    last = date;
  for (const flow of terms.flows) {
    const years = (Date.parse(flow.date) - Date.parse(date)) / 86400000 / 365;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(flow.date) ||
      !positive(years) ||
      !positive(flow.cash) ||
      flow.date <= last ||
      new Date(flow.date).toISOString().slice(0, 10) !== flow.date
    )
      return null;
    debt += flow.cash / (1 + yieldRate) ** years;
    last = flow.date;
  }
  return positive(debt) && debt <= value
    ? { debt, option: value - debt }
    : null;
}
export function analyzeSecurities(
  capital: CapitalInputs | undefined,
  draft: SpecialDraft | undefined,
  date: string,
  scope: string,
) {
  const list = capital?.specialSecurities ?? [];
  const key = JSON.stringify([
    scope,
    date,
    list,
    capital?.subsequentFinancing,
    draft?.prices,
  ]);
  const confirmed = key === draft?.confirmation;
  let error = '';
  const rows = list.map((s) => {
    const entry = draft?.prices[s.id] ?? {};
    const quantity = s.outstanding ?? entry.quantity ?? s.issued;
    const bond = s.kind === 'convertibleBond';
    const value =
      positive(entry.price) && (bond || positive(quantity))
        ? entry.price * (bond ? 1 : quantity!)
        : null;
    const dividend = s.annualDividend ?? entry.dividend;
    const kp =
      s.kind === 'permanent' && positive(dividend) && positive(entry.price)
        ? dividend / entry.price
        : null;
    const terms =
      s.bondTerms ??
      (positive(entry.includedBook) && entry.schedule
        ? {
            includedBook: entry.includedBook,
            includedInterest: entry.includedInterest ?? undefined,
            flows: entry.schedule
              .trim()
              .split(/[;；]/)
              .map((part) => {
                const [date, cash, ...rest] = part.trim().split(/\s+/);
                return { date, cash: rest.length ? NaN : Number(cash) };
              }),
          }
        : undefined);
    const split =
      bond && value ? splitBond(value, terms, entry.yieldRate, date) : null;
    if (
      s.issue ||
      s.kind === 'unresolved' ||
      s.sources.some((x) => x.filed > date)
    )
      error = s.issue || '证券条款或价格日待核实';
    else if (!positive(value) || (!bond && !positive(s.ratio)))
      error = '请补齐有效证券价格、数量及报价单位';
    else if (
      s.kind === 'mandatory' &&
      (!s.conversion || date >= s.conversion.date)
    )
      error = '须核对转换状态和剩余在外量';
    else if (s.kind === 'permanent' && !positive(kp))
      error = '缺少可靠的固定年度股息';
    else if (bond && (!split || !entry.basis?.trim()))
      error = '请核对整券市值、纯债收益率、现金流及来源';
    else if (
      !bond &&
      ((s.outstanding == null && (!s.issued || entry.quantity != null)) ||
        (s.kind === 'permanent' && s.annualDividend == null)) &&
      !entry.basis?.trim()
    )
      error = '请提供个人采用依据';
    return { security: s, quantity, value, kp, split, terms };
  });
  if (new Set(list.map((x) => x.id)).size !== list.length) error = '证券重复';
  const active = list.length > 0;
  const ready = active && !error && confirmed;
  const sum = (fn: (r: (typeof rows)[number]) => number) =>
    ready ? rows.reduce((a, r) => a + fn(r), 0) : 0;
  return {
    rows,
    key,
    confirmed,
    active,
    ready,
    error,
    mandatory: sum((r) => (r.security.kind === 'mandatory' ? r.value! : 0)),
    preferred: sum((r) => (r.security.kind === 'permanent' ? r.value! : 0)),
    dividendCost: sum((r) => (r.kp === null ? 0 : r.value! * r.kp)),
    options: sum((r) => r.split?.option ?? 0),
    straight: sum((r) => r.split?.debt ?? 0),
    removed: sum((r) => (r.split ? r.terms!.includedBook : 0)),
    removedInterest: sum((r) =>
      r.split
        ? (r.terms!.includedInterest ?? -1) >= 0
          ? r.terms!.includedInterest!
          : NaN
        : 0,
    ),
  };
}
