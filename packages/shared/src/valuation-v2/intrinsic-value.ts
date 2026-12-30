import type { CapitalInputs, EquityPrice } from './capital.js';

export interface EmployeeAward {
  kind: 'option' | 'rsu' | 'psu' | 'restricted' | 'nonvested';
  sharesMillions: number;
  strike: number | null;
  cik: string;
  asOf: string;
  filed: string;
  accession: string;
  url: string;
  hash: string;
  context: string;
  tag: string;
  member: string;
}
export type DilutionMethod = 'none' | 'adjustedShares' | 'independentOption';
export interface DilutionInput {
  method: DilutionMethod;
  rightsKey?: string;
  targetClass?: string;
  adjustedShares?: {
    total: number | null;
    basis: string;
    scope: string;
    treasury?: boolean;
  };
  independentOption?: { value: number | null; basis: string; scope: string };
}
const positive = (x: number | null | undefined): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0;
const finite = (x: number) => (Number.isFinite(x) ? x : null);

// Only ordinary stock on the verified share basis, never EPS averages or conversion shares.
export function intrinsicValue(
  common: number | null,
  capital: CapitalInputs | undefined,
  prices: Record<string, EquityPrice>,
  draft: DilutionInput,
) {
  const classes = capital?.shareClasses ?? [],
    filing = capital?.filing;
  const multi = classes.length > 1;
  const factors = classes.map((c) =>
    prices[c.classId]?.splitFactor === undefined
      ? 1
      : prices[c.classId].splitFactor,
  );
  const valid =
    !!filing &&
    classes.length > 0 &&
    (capital.shareSource === 'cover' || capital.shareSource === 'periodEnd') &&
    !(multi && classes.some((c) => c.classId === 'common')) &&
    new Set(classes.map((c) => c.classId)).size === classes.length &&
    new Set(classes.map((c) => c.asOf)).size === 1 &&
    classes.every(
      (c, i) =>
        c.classId &&
        /^\d{4}-\d{2}-\d{2}$/.test(c.asOf) &&
        c.asOf <= filing.filed &&
        positive(c.sharesMillions) &&
        positive(factors[i]) &&
        (prices[c.classId]?.splitFactor === undefined ||
          prices[c.classId].splitEvidence?.trim()),
    );
  const actual = valid
    ? finite(classes.reduce((s, c, i) => s + c.sharesMillions * factors[i]!, 0))
    : null;
  const rightsKey = JSON.stringify([
    capital?.cik,
    filing?.accession,
    filing?.hash,
    classes,
    factors,
  ]);
  const equal = !multi || draft.rightsKey === rightsKey;
  const target =
    classes.find((c) => c.classId === draft.targetClass) ?? classes[0];
  const quote = target && prices[target.classId];
  const awards =
    capital?.awards?.filter(
      (a) =>
        a.cik === capital.cik &&
        filing &&
        a.asOf <= filing.end &&
        a.filed <= filing.filed,
    ) ?? [];
  const options = awards.filter((a) => a.kind === 'option');
  const option = options.length === 1 ? options[0] : undefined;
  // A company-wide option balance cannot be assigned to one of several priced classes.
  const incremental =
    option &&
    !multi &&
    actual !== null &&
    factors[0] === 1 &&
    positive(option.sharesMillions) &&
    positive(option.strike) &&
    positive(quote?.price) &&
    quote.priceDate >= option.filed
      ? finite(
          option.sharesMillions * Math.max(0, 1 - option.strike / quote.price),
        )
      : null;
  const proposed =
    incremental !== null && actual !== null
      ? finite(actual + incremental)
      : null;
  const scope = JSON.stringify([rightsKey, awards]);
  const treasuryScope = JSON.stringify([scope, quote?.priceDate, quote?.price]);
  let shares = actual,
    deduction: number | null = null,
    adjusted = common !== null ? finite(common) : null;
  let issue = '';
  if (draft.method === 'adjustedShares') {
    const d = draft.adjustedShares;
    shares = null;
    if (
      !d ||
      !d.basis.trim() ||
      !positive(d.total) ||
      actual === null ||
      d.total < actual
    )
      issue = '请确认稀释后总股数不低于实际股数，并填写依据。';
    else if (
      d.scope !== (d.treasury ? treasuryScope : scope) ||
      (d.treasury && d.total !== proposed)
    )
      issue = '股数、披露或报价已变化，请重新确认。';
    else shares = d.total;
  } else if (draft.method === 'independentOption') {
    const d = draft.independentOption;
    if (
      !d ||
      d.value === null ||
      !Number.isFinite(d.value) ||
      d.value < 0 ||
      !d.basis.trim()
    )
      issue = '请填写非负期权经济价值及独立估值依据。';
    else if (d.scope !== scope)
      issue = '股数或激励披露已变化，请重新确认估值。';
    else deduction = d.value;
    adjusted =
      adjusted !== null && deduction !== null
        ? finite(adjusted - deduction)
        : null;
  }
  if (!positive(actual)) issue = '实际在外股数或拆股口径未核准。';
  else if (!equal) issue = '须确认各类普通股的分红及清算等经济权利等价。';
  if (
    draft.method !== 'none' &&
    draft.method !== 'independentOption' &&
    draft.method !== 'adjustedShares'
  )
    issue = '请选择有效稀释方式。';
  const perShare =
    !issue && adjusted !== null && positive(shares)
      ? finite(adjusted / shares)
      : null;
  return {
    actual,
    classes,
    factors,
    multi,
    equal,
    rightsKey,
    target,
    quote,
    awards,
    option,
    incremental,
    proposed,
    scope,
    treasuryScope,
    shares,
    deduction,
    adjusted,
    perShare,
    issue,
  };
}
