import type { BasePeriod, adjustBase } from './base.js';
import {
  ratingBand,
  type MacroReferences,
  type RatingClass,
  type SpreadBand,
} from './references.js';

export type DebtMethod = 'synthetic' | 'actual' | 'ytm';
export type DebtDraft = {
  method: DebtMethod;
  synthetic: { category?: RatingClass; approval?: string; distress?: string };
  actual: {
    agency: 'S&P' | 'Moody’s';
    subject: 'issuer' | 'bond';
    symbol: string;
    date: string;
    basis: string;
    category?: RatingClass;
    approval?: string;
  };
  ytm: { rate: number | null; date: string; basis: string };
};
export const initialDebtDraft: DebtDraft = {
  method: 'synthetic',
  synthetic: {},
  actual: { agency: 'S&P', subject: 'issuer', symbol: '', date: '', basis: '' },
  ytm: { rate: null, date: '', basis: '' },
};
type RatingSource = MacroReferences['ratingSpreads'];
export interface DebtInputs {
  cik: string;
  asOf: string;
  period: BasePeriod | null;
  adjustment: Pick<
    ReturnType<typeof adjustBase>,
    'adjusted' | 'leaseStatus' | 'effects'
  > & { leaseBasis?: 'estimated' | 'verified'; leaseScope?: string };
  leaseScopeMatched: boolean;
  debtFree: boolean;
  rf: number | null;
  taxShield: number | null;
  rfSource?: { date: string; basis: string; version?: string };
  ratings?: RatingSource;
  draft: DebtDraft;
}
export interface DebtCostResult {
  method: DebtMethod;
  status: 'ready' | 'partial' | 'pending' | 'invalid' | 'notApplicable';
  issues: string[];
  interestExpense: number | null;
  interestCoverage: number | null;
  ratingClass: RatingClass | null;
  rating: string | null;
  reference: SpreadBand | null;
  approvalKey: string | null;
  distressed: boolean;
  defaultSpread: number | null;
  preTaxKd: number | null;
  afterTaxKd: number | null;
  sources: {
    cik: string;
    asOf: string;
    period?: string;
    interest?: BasePeriod['interestExpense'];
    rf?: DebtInputs['rfSource'];
    table?: { version: string; date: string; url: string; row?: number };
  };
  assumptions: {
    inputs: DebtDraft[DebtMethod];
    rf: number | null;
    taxShield: number | null;
  };
}
const valid = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n);
const dated = (date: string, asOf: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  date <= asOf &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;
const classes: RatingClass[] = ['large', 'smaller', 'financial'];
export function ratingSymbol(
  band: SpreadBand,
  agency: DebtDraft['actual']['agency'],
) {
  return band.rating.split('/')[agency === 'S&P' ? 1 : 0]?.trim();
}
export function suggestedRatingClass(
  sic: string | null | undefined,
  equity: number | null,
): RatingClass | undefined {
  if (sic && /^6[0-7]\d{2}$/.test(sic)) return 'financial';
  if (!valid(equity) || equity <= 0) return undefined;
  return equity < 5000 ? 'smaller' : 'large';
}

// The bond proxy also needs gross interest when the user chooses YTM or an actual rating.
export function matchedDebtInterest(input: DebtInputs) {
  const expense = input.period?.interestExpense;
  if (
    expense?.status !== 'verified' ||
    !valid(expense.value) ||
    expense.value < 0
  )
    return null;
  const { leaseStatus, effects } = input.adjustment;
  if (leaseStatus === 'disabled') return expense.value;
  const delta = effects?.interestChange;
  return leaseStatus === 'reconciled' &&
    input.leaseScopeMatched &&
    valid(delta) &&
    delta >= 0 &&
    valid(expense.value + delta)
    ? expense.value + delta
    : null;
}
export function debtCost(input: DebtInputs): DebtCostResult {
  const { cik, asOf, draft, ratings, period, adjustment, rf, taxShield } =
    input;
  const { method, synthetic, actual, ytm } = draft;
  const isSynthetic = method === 'synthetic';
  const table = method !== 'ytm' && ratings?.data ? ratings : null;
  const a = draft[method];
  const r: DebtCostResult = {
    method,
    status: 'pending',
    issues: [],
    interestExpense: null,
    interestCoverage: null,
    ratingClass: null,
    rating: null,
    reference: null,
    approvalKey: null,
    distressed: false,
    defaultSpread: null,
    preTaxKd: null,
    afterTaxKd: null,
    sources: {
      cik,
      asOf,
      period: isSynthetic ? period?.end : undefined,
      interest: isSynthetic ? period?.interestExpense : undefined,
      rf: method === 'ytm' ? undefined : input.rfSource,
      table: table
        ? {
            version: table.version,
            date: table.dataDate,
            url: table.source.url,
          }
        : undefined,
    },
    assumptions: { inputs: a, rf: method === 'ytm' ? null : rf, taxShield },
  };
  function stop(message: string, status: DebtCostResult['status'] = 'pending') {
    r.status = status;
    r.issues.push(message);
    return r;
  }
  if (input.debtFree)
    return stop('已核准无融资债务，Kd 不适用', 'notApplicable');
  let kd: number;
  if (method === 'ytm') {
    if (!valid(ytm.rate) || !dated(ytm.date, asOf) || !ytm.basis.trim())
      return stop('请填写长期美元债 YTM、有效日期和依据');
    kd = ytm.rate;
  } else {
    let identity: unknown;
    if (isSynthetic) {
      const ebit = adjustment.adjusted,
        expense = period?.interestExpense;
      r.ratingClass = synthetic.category ?? null;
      if (r.ratingClass === 'financial')
        return stop('缺少金融企业长期利息及专用盈利口径，请改用实际评级或 YTM');
      if (!expense || expense.status !== 'verified' || !valid(expense.value))
        return stop(
          expense?.reason ?? '缺少同期总利息费用，可改用实际评级或 YTM',
        );
      if (expense.value <= 0) {
        r.interestExpense = expense.value;
        return stop('利息费用非正，无法推导评级', 'invalid');
      }
      if (!valid(ebit)) return stop('调整后营业利润不可用');
      const interest = matchedDebtInterest(input);
      if (interest === null)
        return stop('经营租赁增量利息或债务范围未核准，可关闭调整或切换方式');
      const change = interest - expense.value;
      const coverage = ebit / interest;
      if (!valid(interest) || !valid(coverage))
        return stop('利息保障倍数无效', 'invalid');
      r.interestExpense = interest;
      r.interestCoverage = coverage;
      if (!r.ratingClass) return stop('请选择并确认企业类别');
      if (!table) return stop('评级表缺失，可改用 YTM');
      r.reference = ratingBand(table.data, r.ratingClass, coverage);
      r.distressed = ebit <= 0;
      identity = [
        period.start,
        period.end,
        period.ebit.sources,
        expense.sources,
        ebit,
        interest,
        adjustment.leaseStatus,
        adjustment.leaseScope,
        change,
      ];
    } else {
      if (!table) return stop('评级表缺失，可改用 YTM');
      if (!actual.symbol || !dated(actual.date, asOf) || !actual.basis.trim())
        return stop('请确认长期评级、有效日期和来源');
      const matches = classes.flatMap((category) =>
        table.data[category].bands
          .filter((b) => ratingSymbol(b, actual.agency) === actual.symbol)
          .map((b) => ({ category, b })),
      );
      if (!matches.length) return stop('当前评级无明确对应利差', 'invalid');
      if (new Set(matches.map((x) => x.b.spread)).size > 1 && !actual.category)
        return stop('各类别利差不同，请确认适用表');
      const applicable = matches.filter(
        (x) => !actual.category || x.category === actual.category,
      );
      if (
        !applicable.length ||
        new Set(applicable.map((x) => x.b.spread)).size !== 1
      )
        return stop('适用表无唯一利差', 'invalid');
      r.ratingClass = actual.category ?? null;
      r.reference = applicable[0].b;
      identity = [
        actual.agency,
        actual.symbol,
        actual.subject,
        actual.date,
        actual.basis,
      ];
    }
    const band = r.reference;
    if (!band || !valid(band.spread) || band.spread < 0)
      return stop('无可靠的评级或利差', 'invalid');
    r.rating = band.rating;
    if (r.sources.table) r.sources.table.row = band.row;
    r.approvalKey = JSON.stringify([
      cik,
      method,
      identity,
      r.ratingClass,
      band,
      table.version,
      table.status,
    ]);
    if (r.distressed && synthetic.distress !== r.approvalKey)
      return stop('经营利润非正，需单独确认困境企业评级的适用性');
    if (draft[method].approval !== r.approvalKey)
      return stop(
        table.status === 'stale'
          ? '评级表已过期，请核对版本并确认利差'
          : '请确认采用参考利差',
      );
    r.defaultSpread = band.spread;
    if (!valid(rf)) return stop('请在公共区确认无风险利率');
    kd = rf + band.spread;
  }
  if (!valid(kd) || kd <= -1)
    return stop('年化债务成本必须大于 −100%', 'invalid');
  r.preTaxKd = kd;
  if (!valid(taxShield) || taxShield < 0 || taxShield > 1)
    return stop('请在公共区填写可利用税盾率（0% 至 100%）', 'partial');
  r.afterTaxKd = kd * (1 - taxShield);
  r.status = 'ready';
  return r;
}
