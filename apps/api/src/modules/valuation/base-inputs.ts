import {
  normalizationCoverage,
  readNotes,
  type Notes,
} from './normalization-events';
import { operatingLeaseEstimate } from '@company-research/shared';
import { employeeAwards } from './employee-awards';
import { adjustmentReferences } from './valuation-adjustments';
import { specialSecurities } from './special-securities';
import { load } from 'cheerio';
import { debtReferences } from './debt-references';
import { matchedInterest } from './interest-expense';
import { readShareClasses } from './share-classes';
import type { CapitalInputs } from '@company-research/shared';
import { historicalPeriod } from './historical-inputs';
import {
  valuationCapital,
  annualRoicHistory,
  type RoicStoredPeriod,
} from '../financials/annual-roic';
import {
  DA_POLICY,
  completeDepreciationSources,
  storedAnnualDepreciation,
} from '../financials/depreciation-amortization';
import type { OwnerEarningsSource } from '@company-research/shared';
import { Controller, Get, Param, BadRequestException } from '@nestjs/common';
import type { AnnualFinancial } from '@prisma/client';
import type {
  BaseAmount,
  OperatingWorkingCapital,
  BasePeriod,
  BaseInputs,
  BaseSource,
  ValuationBaseline,
  ValuationFact,
} from '@company-research/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SecFilingsService } from '../sec/sec-filings.service';
import {
  filingDateValid,
  type SecFilingReference,
} from '../sec/filing-identity';
import { indexUrl, inlineBaseFacts, rateTag } from './base-sources';

const empty = (): BaseAmount => ({ value: null, sources: [] });
const day = (date: string, n: number) =>
  new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const days = (start: string, end: string) =>
  (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
const full = (start: string, end: string) =>
  days(start, end) >= 350 && days(start, end) <= 380;
function total(sources: BaseSource[]): BaseAmount {
  return {
    sources,
    value: sources.reduce((n, x, i) => n + (i === 2 ? -x.val : x.val), 0) / 1e6,
  };
}
type Item = BaseSource & { unit: string; form: string };
function read(
  cik: string,
  items: unknown,
  start: string,
  end: string,
  tag: RegExp,
  ttm = false,
) {
  if (!Array.isArray(items) || items.length !== (ttm ? 3 : 1)) return empty();
  const facts = items as Item[];
  if (
    !facts.every(
      (f) =>
        f &&
        f.unit === 'USD' &&
        Number.isFinite(f.val) &&
        tag.test(f.concept) &&
        f.concept === facts[0].concept &&
        filingDateValid(f.start) &&
        filingDateValid(f.end) &&
        filingDateValid(f.filed) &&
        f.filed >= f.end &&
        /^\d{10}-\d{2}-\d{6}$/.test(f.accn),
    )
  )
    return empty();
  const [fy, now, prior] = facts;
  if (!/^10-K(\/A)?$/.test(fy.form) || !full(fy.start!, fy.end)) return empty();
  if (ttm) {
    if (
      !/^10-Q(\/A)?$/.test(now.form) ||
      now.form !== prior.form ||
      now.accn !== prior.accn ||
      now.filed !== prior.filed ||
      fy.filed > now.filed ||
      now.start !== day(fy.end, 1) ||
      prior.start !== fy.start ||
      day(prior.end, 1) !== start ||
      now.end !== end ||
      !full(start, end) ||
      days(now.start, end) < 60 ||
      days(now.start, end) > 300 ||
      Math.abs(days(now.start, end) - days(prior.start!, prior.end)) > 8
    )
      return empty();
  } else if (fy.start !== start || fy.end !== end) return empty();
  return total(facts.map((x) => ({ ...x, url: indexUrl(cik, x.accn) })));
}
const revenueTag =
  /^us-gaap:(RevenueFromContractWithCustomerExcludingAssessedTax|Revenues|SalesRevenueNet)$/;
const ebitTag = /^us-gaap:OperatingIncomeLoss$/;
const paired = (p: BasePeriod) =>
  p.revenue.value !== null &&
  p.revenue.value > 0 &&
  p.ebit.value !== null &&
  p.ebit.sources.every((x, i) => {
    const r = p.revenue.sources[i];
    return (
      r &&
      x.accn === r.accn &&
      x.filed === r.filed &&
      x.start === r.start &&
      x.end === r.end
    );
  });
function historyRow(cik: string, row: AnnualFinancial): BasePeriod {
  const start = row.periodStart.toISOString().slice(0, 10),
    end = row.periodEnd.toISOString().slice(0, 10);
  const s = row.sources as unknown as {
    revenue?: ValuationFact;
    operatingIncome?: ValuationFact;
    annualAnalysis?: {
      expenses?: { researchAndDevelopment?: { items: unknown[] } };
    };
  };
  const get = (items: unknown, tag: RegExp) =>
    row.currency === 'USD' && row.companyCik === cik
      ? read(cik, items, start, end, tag)
      : empty();
  return {
    start,
    end,
    revenue: get(s?.revenue?.items, revenueTag),
    ebit: get(s?.operatingIncome?.items, ebitTag),
    rd: get(
      s?.annualAnalysis?.expenses?.researchAndDevelopment?.items,
      /^us-gaap:ResearchAndDevelopmentExpense$/,
    ),
  };
}
export function matchingTtm(b: ValuationBaseline, annual: BasePeriod) {
  const start = b.revenue?.start,
    end = b.asOf;
  if (
    !start ||
    end <= annual.end ||
    b.ebit?.start !== start ||
    b.revenue.end !== end ||
    b.ebit.end !== end
  )
    return null;
  const revenue = read(b.cik, b.revenue.items, start, end, revenueTag, true),
    ebit = read(b.cik, b.ebit.items, start, end, ebitTag, true);
  const p = { start, end, revenue, ebit, rd: empty() };
  return paired(p) &&
    revenue.sources[0].end === annual.end &&
    revenue.sources[0].start === annual.start &&
    revenue.value === b.revenue.value! / 1e6 &&
    b.ebit.value !== null &&
    ebit.value === b.ebit.value / 1e6
    ? p
    : null;
}
function select(xs: BaseSource[], name: string, end: string, start?: string) {
  const found = xs.filter(
    (x) =>
      x.concept === 'us-gaap:' + name && x.start === start && x.end === end,
  );
  return uniqueAmount(found);
}
function uniqueAmount(found: BaseSource[]) {
  return found.length &&
    found.every(
      (x) => x.val === found[0].val && Number.isFinite(x.val) && x.val >= 0,
    )
    ? total([found[0]])
    : empty();
}
export function leaseLiability(
  xs: BaseSource[],
  end: string,
  tag = 'OperatingLeaseLiability',
) {
  const parts = [tag, tag + 'Current', tag + 'Noncurrent'].map((name) => {
    const rows = xs.filter(
      (x) => x.concept === 'us-gaap:' + name && !x.start && x.end === end,
    );
    const amount = uniqueAmount(rows);
    const precise = rows.find((x) => x.decimals != null);
    return {
      amount: precise && amount.value != null ? total([precise]) : amount,
      conflict: !!rows.length && amount.value === null,
    };
  });
  const [all, a, b] = parts.map((x) => x.amount);
  const bad = { amount: empty(), conflict: true };
  if (parts.some((x) => x.conflict)) return bad;
  if (a.value === null || b.value === null)
    return { amount: all, conflict: false };
  const sum = total([...a.sources, ...b.sources]);
  const sources = [...all.sources, ...sum.sources];
  if (new Set(sources.map((s) => s.accn + s.filed)).size !== 1) return bad;
  if (all.value === null) return { amount: sum, conflict: false };
  if (sum.value === all.value) return { amount: all, conflict: false };
  const widths = sources.map((s) =>
    s.decimals === 'INF'
      ? 0
      : s.decimals != null && /^-?\d+$/.test(String(s.decimals))
        ? 0.5 * 10 ** -Number(s.decimals)
        : NaN,
  );
  const radius = widths.reduce((s, v) => s + v, 0);
  return Number.isFinite(radius) &&
    Math.abs(sources[0].val - sources[1].val - sources[2].val) <= radius
    ? {
        amount: all,
        conflict: false,
        rounding: {
          difference: (sources[0].val - sources[1].val - sources[2].val) / 1e6,
          components: sum.sources,
        },
      }
    : bad;
}
function uniqueAmountYears(facts: BaseSource[], end: string) {
  const rows = facts.filter(
    (x) =>
      x.concept ===
        'us-gaap:OperatingLeaseWeightedAverageRemainingLeaseTerm1' &&
      x.end === end &&
      !x.start,
  );
  return rows.length && rows.every((x) => x.val === rows[0].val)
    ? { value: rows[0].val, sources: [rows[0]] }
    : empty();
}
const rdTag = 'ResearchAndDevelopmentExpense';
type ResearchYear = Pick<BasePeriod, 'start' | 'end' | 'rd'>;

// L years of amortization need L+1 cohorts. The ordinary financial table
// ends at ten years; extend only the research window, not reported history.
function researchYears(rows: ResearchYear[], extra: BaseSource[]) {
  const window: ResearchYear[] = [rows[0]];
  while (window.length < 11) {
    const end = day(window[window.length - 1].start, -1);
    const existing = rows.find((x) => x.end === end);
    if (existing) {
      window.push(existing);
      continue;
    }
    const facts = extra
      .filter(
        (x) =>
          x.concept === 'us-gaap:' + rdTag &&
          'form' in x &&
          x.form === '10-K' &&
          x.end === end &&
          filingDateValid(x.start) &&
          full(x.start, x.end) &&
          filingDateValid(x.filed) &&
          x.filed >= end &&
          /^\d{10}-\d{2}-\d{6}$/.test(x.accn),
      )
      .sort((a, b) => a.filed.localeCompare(b.filed));
    const start = facts[0]?.start;
    if (!start || facts.some((x) => x.start !== start)) break;
    const rd = select(facts, rdTag, end, start);
    if (rd.value === null) break;
    window.push({ start, end, rd });
  }
  return window;
}

function investmentInputs(
  cik: string,
  period: BasePeriod,
  annual: AnnualFinancial[],
  quarters: RoicStoredPeriod[],
  baseline: ValuationBaseline | null,
) {
  const { start, end } = period,
    terms = period.ebit.sources;
  const ttm = terms.length === 3;
  const rows = ttm ? quarters : annual;
  const snapshot = (cut: string) => {
    const entries = rows.filter(
      (x) =>
        x.periodEnd instanceof Date &&
        x.periodEnd.toISOString().slice(0, 10) === cut,
    );
    return valuationCapital(
      entries.length === 1 ? entries[0] : undefined,
      cut,
      cik,
      new Date().toISOString().slice(0, 10),
    );
  };
  const row = annual.find(
    (r) => r.periodEnd.toISOString().slice(0, 10) === end,
  );
  const sources = row?.sources as unknown as
    | {
        capex?: ValuationFact;
        depreciationAmortization?: unknown;
        ownerEarningsInputs?: { depreciationAmortization?: unknown };
      }
    | undefined;
  const cash = ttm ? baseline?.capex : sources?.capex;
  const cap = read(
    cik,
    cash?.items,
    start,
    end,
    /^us-gaap:PaymentsToAcquirePropertyPlantAndEquipment$/,
    ttm,
  );
  const matches = (x: Record<string, unknown>, t: BaseSource) =>
    x.accn === t.accn &&
    x.filed === t.filed &&
    x.start === t.start &&
    x.end === t.end &&
    (x.cik === undefined || x.cik === cik);
  const saved = ttm ? cash?.value : row?.capex;
  const capex =
    saved != null &&
    cap.value !== null &&
    cap.value >= 0 &&
    cap.value === Number(saved) / 1e6 &&
    cap.sources.every((x, i) => x.val >= 0 && matches({ ...x }, terms[i]))
      ? cap
      : empty();
  let da = empty(),
    approximate = false;
  if (!ttm) {
    const stored = storedAnnualDepreciation(
      sources?.depreciationAmortization ??
        sources?.ownerEarningsInputs?.depreciationAmortization,
      start,
      end,
      terms[0],
    );
    if (
      stored?.value != null &&
      stored.sources.every((x) => matches({ ...x }, terms[0]))
    ) {
      da = { value: stored.value / 1e6, sources: stored.sources };
      approximate = !!stored.approximate;
    }
  } else {
    const f = baseline?.quality?.depreciationAmortization;
    if (
      f?.policyVersion === DA_POLICY &&
      f.start === start &&
      f.end === end &&
      f.value != null &&
      f.value >= 0 &&
      Array.isArray(f.items)
    ) {
      const groups = terms.map((term, i) =>
        f.items.filter(
          (x) =>
            matches(x, term) &&
            x.unit === 'USD' &&
            x.coefficient === (i === 2 ? -1 : 1) &&
            typeof x.val === 'number' &&
            Number.isFinite(x.val) &&
            x.val >= 0,
        ),
      );
      const items = groups.flat();
      const amount = items.reduce(
        (sum, x) => sum + Number(x.val) * Number(x.coefficient),
        0,
      );
      if (
        items.length === f.items.length &&
        groups.every(completeDepreciationSources) &&
        Math.abs(amount - f.value) < 0.01
      ) {
        da = {
          value: amount / 1e6,
          sources: items as unknown as OwnerEarningsSource[],
        };
        approximate = !!f.approximate;
      }
    }
  }
  return {
    capex,
    da,
    approximate,
    opening: snapshot(day(start, -1)),
    closing: snapshot(end),
  };
}
export function assembleBase(
  cik: string,
  rows: AnnualFinancial[],
  b: ValuationBaseline | null,
  refs: SecFilingReference[],
  extra: BaseSource[],
  quarters: RoicStoredPeriod[] = [],
): BaseInputs {
  extra = extra.filter(
    (x) =>
      !('unit' in x) ||
      x.unit === (x.concept === 'us-gaap:' + rateTag ? 'pure' : 'USD'),
  );
  const years = rows.slice(0, 11).map((x) => historyRow(cik, x));
  const history = years.slice(0, 10);
  for (const fy of years) {
    const source = fy.ebit.sources[0];
    if (!source) continue;
    const matches = extra.filter(
      (x) => x.accn === source.accn && x.filed === source.filed,
    );
    const existing = fy.rd.sources.filter(
      (x) => x.accn === source.accn && x.filed === source.filed,
    );
    fy.rd = select([...existing, ...matches], rdTag, fy.end, fy.start);
  }
  const annual = history[0],
    latest = refs
      .filter((x) => x.formType === '10-Q' || x.formType === '10-K')
      .map((x) => x.reportDate ?? '')
      .sort()
      .at(-1);
  const ttm =
    annual && b?.cik === cik && (!latest || latest <= b.asOf)
      ? matchingTtm(b, annual)
      : null;
  const period = ttm ?? history.find(paired) ?? null;
  const result: BaseInputs = {
    cik,
    history,
    period,
    kind: ttm ? 'TTM' : period ? 'FY' : 'MISSING',
    reason: !period
      ? '缺少可核准的同期间收入与营业利润'
      : ttm
        ? '完整财年 + 本年累计 − 上年可比累计'
        : period === annual &&
            b?.asOf === annual.end &&
            (!latest || latest <= annual.end)
          ? '最新完整财年'
          : 'TTM 期间或来源不完整，收入与营业利润共同回退至完整财年',
    research: [],
    lease: {
      expense: empty(),
      asset: empty(),
      debt: empty(),
      openingDebt: empty(),
      additions: empty(),
    },
  };
  if (!period) return result;

  const observations = (x: Pick<BaseSource, 'accn' | 'filed'>) =>
    extra.filter((v) => v.accn === x.accn && v.filed === x.filed);
  const flow = (name: string, terms: BaseSource[]) => {
    const items = terms.map((x) =>
      select(observations(x), name, x.end, x.start),
    );
    return items.some((x) => x.value === null)
      ? empty()
      : total(items.flatMap((x) => x.sources));
  };
  const opening = day(period.start, -1);
  const priorReport = refs.find(
    (x) => x.reportDate === opening && x.formType === (ttm ? '10-Q' : '10-K'),
  );
  const terms = period.ebit.sources,
    current = terms[ttm ? 1 : 0],
    facts = observations(current);
  const point = (end: string, items: BaseSource[]) => {
    const rates = items.filter(
      (x) =>
        x.concept === 'us-gaap:' + rateTag &&
        !x.start &&
        x.end === end &&
        (!('unit' in x) || x.unit === 'pure'),
    );
    const rate =
      rates.length &&
      rates.every((x) => x.val === rates[0].val && Number.isFinite(x.val))
        ? { value: rates[0].val, sources: [rates[0]] }
        : empty();
    const balance = leaseLiability(items, end);
    return {
      end,
      debt: balance.amount,
      rate,
      conflict: balance.conflict,
      rounding: 'rounding' in balance ? balance.rounding : undefined,
    };
  };
  const reported = (f: SecFilingReference) =>
    point(
      f.reportDate!,
      observations({ accn: f.accessionNumber, filed: f.filingDate }),
    );
  const comparative = point(opening, facts);
  const original = priorReport ? reported(priorReport) : undefined;
  let issue: string | undefined;
  if (
    original &&
    (['debt', 'rate'] as const).some(
      (key) =>
        comparative[key].value != null &&
        original[key].value != null &&
        comparative[key].value !== original[key].value,
    )
  )
    issue = '期初租赁披露口径不一致';
  const first =
    original?.debt.value != null && original.rate.value != null
      ? original
      : comparative.debt.value != null
        ? comparative
        : (original ?? comparative);
  const last = point(period.end, facts);
  const mid = refs
    .filter(
      (f) =>
        f.reportDate &&
        f.reportDate > opening &&
        f.reportDate < period.end &&
        (f.formType === '10-Q' || f.formType === '10-K') &&
        f.filingDate <= current.filed,
    )
    .map(reported)
    .sort((a, b) => a.end.localeCompare(b.end));
  const all = [first, ...mid, last];
  const quarterly =
    all.length === 5 &&
    all.every(
      (x, i) =>
        x.rate.value != null &&
        x.debt.value != null &&
        (!i || Math.abs(days(all[i - 1].end, x.end) - 92) <= 9),
    );
  const expense = flow('OperatingLeaseCost', terms);
  // A comparative YTD reclassification cannot be spliced into an unrecast FY.
  if (ttm) {
    const previous = terms[2];
    const priorCosts = extra.filter(
      (x) =>
        x.concept === 'us-gaap:OperatingLeaseCost' &&
        x.start === previous.start &&
        x.end === previous.end,
    );
    const short = select(
      facts,
      'ShortTermLeaseCost',
      previous.end,
      previous.start,
    );
    const annualShort = select(
      observations(terms[0]),
      'ShortTermLeaseCost',
      terms[0].end,
      terms[0].start,
    );
    if (
      new Set(priorCosts.map((x) => x.val)).size > 1 ||
      ((short.value ?? 0) > 0 && annualShort.value == null)
    )
      issue = '租赁费用的同期分类发生变化，无法核准全年范围';
  }
  const direct = terms.map((x) => {
    const candidates = observations(x)
      .filter(
        (y) =>
          y.context &&
          y.hash &&
          /:OperatingLeaseRightOfUseAsset(Amortization|Depreciation)$/.test(
            y.concept,
          ),
      )
      .filter((y) => y.start === x.start && y.end === x.end);
    const amount = uniqueAmount(candidates);
    if (candidates.length && amount.value == null)
      issue = '经营租赁摊销披露存在冲突';
    return amount;
  });
  const impairment = terms.some((x) =>
    observations(x).some(
      (y) =>
        y.concept === 'us-gaap:OperatingLeaseImpairmentLoss' &&
        y.start === x.start &&
        y.end === x.end &&
        y.val > 0,
    ),
  );
  if (impairment) issue = '经营租赁存在减值，需核实费用范围';
  result.lease = {
    issue,
    liabilityConflict: all.some((p) => 'conflict' in p && p.conflict),
    expense: issue ? empty() : expense,
    current: select(facts, 'OperatingLeaseLiabilityCurrent', period.end),
    noncurrent: select(facts, 'OperatingLeaseLiabilityNoncurrent', period.end),
    financeDebt: leaseLiability(facts, period.end, 'FinanceLeaseLiability')
      .amount,
    financeInterest: flow('FinanceLeaseInterestExpense', terms),
    shortTerm: flow('ShortTermLeaseCost', terms),
    variable: flow('VariableLeaseCost', terms),
    remainingYears: uniqueAmountYears(facts, period.end),
    points: quarterly ? all : [first, last],
    payments: flow('OperatingLeasePayments', terms),
    depreciation: direct.every((x) => x.value != null)
      ? total(direct.flatMap((x) => x.sources))
      : empty(),
    asset: select(facts, 'OperatingLeaseRightOfUseAsset', period.end),
    debt: last.debt,
    openingDebt: first.debt,
    additions: flow(
      'RightOfUseAssetObtainedInExchangeForOperatingLeaseLiability',
      terms,
    ),
  };
  if (ttm) ttm.rd = flow(rdTag, terms);
  result.period = {
    ...period,
    interestExpense: matchedInterest(
      cik,
      period,
      b?.cik === cik ? b.interest : undefined,
      extra,
    ),
    investment: investmentInputs(cik, period, rows, quarters, b),
  };
  // Narrow machine-verifiable path. Never infer that a liability was
  // stripped from working capital from a missing current portion.
  const l = result.lease,
    inputs = result.period.investment;
  const priorFacts = priorReport
    ? observations({
        accn: priorReport.accessionNumber,
        filed: priorReport.filingDate,
      })
    : facts;
  const initialAsset = select(
    priorFacts,
    'OperatingLeaseRightOfUseAsset',
    opening,
  );
  const initialCurrent = select(
    priorFacts,
    'OperatingLeaseLiabilityCurrent',
    opening,
  );
  const eligibleExpense = l.expense.value,
    added = l.additions.value,
    payments = l.payments?.value;
  const asset = l.asset.value,
    beforeAsset = initialAsset.value;
  const explicitZero = [
    eligibleExpense,
    added,
    asset,
    beforeAsset,
    l.openingDebt.value,
    l.debt.value,
    payments,
  ].every((x) => x === 0);
  const separated =
    inputs?.capex.sources.length &&
    inputs.capex.sources.every(
      (s) => s.concept === 'us-gaap:PaymentsToAcquirePropertyPlantAndEquipment',
    ) &&
    inputs.da.sources.length &&
    inputs.da.sources.every((s) =>
      [
        'us-gaap:Depreciation',
        'us-gaap:AmortizationOfIntangibleAssets',
      ].includes(s.concept),
    );
  const directDep = operatingLeaseEstimate(result).depreciation;
  // The independent ROU and liability bridges must both reconcile. Without
  // separate evidence of other changes, a residual cannot be explained away.
  const roll =
    beforeAsset != null &&
    asset != null &&
    added != null &&
    directDep != null &&
    beforeAsset + added - directDep === asset;
  l.review = {
    evidence: terms.map((x) => x.accn).join('/'),
    unnecessary: explicitZero,
    expenseScope:
      !issue &&
      eligibleExpense != null &&
      l.shortTerm?.value != null &&
      l.variable?.value != null,
    separateInvestment: !!separated && roll,
    movementOther: roll ? 0 : undefined,
    financeIncluded:
      result.period.interestExpense?.status === 'verified' &&
      (l.financeInterest?.value === 0 ||
        (!!l.financeInterest?.sources.length &&
          l.financeInterest.sources.every((s) =>
            extra.some(
              (x) =>
                x.accn === s.accn &&
                x.start === s.start &&
                x.end === s.end &&
                x.val === s.val &&
                x.financeInterestIncluded,
            ),
          ))) &&
      inputs?.closing.excludesOperatingLeases,
    nwcExcludedBoth: initialCurrent.value === 0 && l.current?.value === 0,
  };
  result.research.push(period.rd);
  // Roll the fiscal cut backwards. Never put an overlapping full FY next to a TTM.
  let end = day(period.start, -1);
  const window = researchYears(
    years.slice(ttm ? 0 : history.indexOf(period)),
    extra,
  );
  for (let i = ttm ? 0 : 1; i < window.length; i++) {
    const fy = window[i];
    if (!ttm) {
      if (fy.end !== end) break;
      result.research.push(fy.rd);
      end = day(fy.start, -1);
    } else {
      const prev = window[i + 1];
      if (
        !prev ||
        fy.start !== day(prev.end, 1) ||
        fy.start > end ||
        fy.end <= end
      )
        break;
      const q = refs.find((x) => x.formType === '10-Q' && x.reportDate === end);
      // Submissions.recent may be shorter than the CompanyFacts window.
      // Accept only a unique original 10-Q reporting this exact fiscal cut.
      const candidates = extra.filter(
        (x) =>
          x.concept === 'us-gaap:' + rdTag &&
          x.start === fy.start &&
          x.end === end &&
          'form' in x &&
          x.form === '10-Q' &&
          x.filed < fy.end &&
          !extra.some((y) => y.accn === x.accn && y.end > end) &&
          filingDateValid(x.filed) &&
          x.filed >= end &&
          /^\d{10}-\d{2}-\d{6}$/.test(x.accn),
      );
      const identity = q
        ? { accn: q.accessionNumber, filed: q.filingDate }
        : candidates.every(
              (x) =>
                x.filed === candidates[0].filed &&
                x.accn === candidates[0].accn,
            )
          ? candidates[0]
          : null;
      if (!identity) break;
      const docs = observations(identity);
      const now = select(docs, rdTag, end, fy.start);
      const comparisons = docs.filter(
        (x) =>
          x.concept === 'us-gaap:' + rdTag &&
          x.start === prev.start &&
          filingDateValid(x.end) &&
          full(day(x.end, 1), end) &&
          Math.abs(days(fy.start, end) - days(prev.start, x.end)) <= 8,
      );
      if (new Set(comparisons.map((x) => x.end)).size !== 1) break;
      const prior = comparisons[0];
      const before = select(docs, rdTag, prior.end, prev.start);
      result.research.push(
        [prev.rd, now, before].every((x) => x.value !== null)
          ? total([...prev.rd.sources, ...now.sources, ...before.sources])
          : empty(),
      );
      end = prior.end;
    }
  }
  return result;
}
@Controller('companies/:cik/valuation-v2')
export class BaseInputsController {
  constructor(
    private readonly db: PrismaService,
    private readonly filings: SecFilingsService,
  ) {}
  @Get('inputs') async inputs(@Param('cik') cik: string) {
    if (!/^\d{10}$/.test(cik)) throw new BadRequestException('无效 CIK');
    const [rows, cache, { filings: refs, sic, sicDate }, quarters] =
      await Promise.all([
        this.db.annualFinancial.findMany({
          where: { companyCik: cik },
          orderBy: { periodEnd: 'desc' },
          take: 11,
        }),
        this.db.valuationCache.findUnique({ where: { cik } }),
        this.filings.cachedIndex(cik),
        this.db.quarterlyFinancial.findMany({
          where: { companyCik: cik },
          orderBy: { periodEnd: 'desc' },
          take: 6,
          select: {
            periodStart: true,
            periodEnd: true,
            currency: true,
            fiscalYear: true,
            fiscalQuarter: true,
            sources: true,
          },
        }),
      ]);
    const b = cache?.data as unknown as ValuationBaseline | null;
    const extra = b?.cik === cik ? [...(b.baseSupplement ?? [])] : [];
    const targets = new Set([
      b?.ebit?.items?.[0]?.accn,
      b?.ebit?.items?.[1]?.accn,
      (rows[0]?.sources as unknown as { operatingIncome?: ValuationFact })
        ?.operatingIncome?.items?.[0]?.accn,
    ]);
    const priorEnd = b?.ebit?.items?.[2]?.end;
    if (priorEnd)
      targets.add(
        refs.find((f) => f.formType === '10-Q' && f.reportDate === priorEnd)
          ?.accessionNumber,
      );
    // Older caches predate baseSupplement. Check only matching fiscal cuts and
    // missing FY facts, never fetch a filing on a page read.
    const annualRows = rows.map((row) => historyRow(cik, row));
    for (const fy of annualRows) {
      const source = fy.ebit.sources[0];
      if (!source) continue;
      if (
        !extra.some(
          (x) =>
            x.accn === source.accn &&
            x.end === fy.end &&
            x.concept === 'us-gaap:AssetsCurrent',
        )
      )
        targets.add(source.accn);
      if (
        !fy.rd.sources.some((x) => x.accn === source.accn) &&
        !extra.some(
          (x) =>
            x.accn === source.accn &&
            x.concept === 'us-gaap:ResearchAndDevelopmentExpense' &&
            x.start === fy.start &&
            x.end === fy.end,
        )
      )
        targets.add(source.accn);
      if (
        typeof priorEnd !== 'string' ||
        typeof b?.ebit?.items?.[2]?.start !== 'string'
      )
        continue;
      const length = days(b.ebit.items[2].start, priorEnd);
      const cut = refs.find(
        (f) =>
          f.formType === '10-Q' &&
          f.reportDate &&
          f.reportDate < priorEnd &&
          Math.abs(days(fy.start, f.reportDate) - length) <= 8,
      );
      if (
        cut &&
        !extra.some(
          (x) =>
            x.accn === cut.accessionNumber &&
            x.concept === 'us-gaap:ResearchAndDevelopmentExpense' &&
            x.start === fy.start &&
            x.end === cut.reportDate,
        )
      )
        targets.add(cut.accessionNumber);
    }
    const today = new Date().toISOString().slice(0, 10);
    const latest = refs
      .filter(
        (f) =>
          f.cik === cik &&
          f.reportDate &&
          f.filingDate <= today &&
          ['10-K', '10-Q'].includes(f.formType),
      )
      .sort(
        (a, b) =>
          b.reportDate!.localeCompare(a.reportDate!) ||
          b.filingDate.localeCompare(a.filingDate),
      )[0];
    const notes: Notes[] = [];
    const noteTargets = new Set<string>();
    const noteFacts: BaseSource[] = [];
    const annualEnd = annualRows[0]?.end;
    for (const ref of refs) {
      if (
        annualEnd &&
        latest &&
        ref.cik === cik &&
        ref.formType === '10-Q' &&
        ref.reportDate &&
        ref.reportDate > annualEnd &&
        ref.reportDate <= latest.reportDate! &&
        ref.filingDate <= latest.filingDate
      )
        if (ref !== latest && !targets.has(ref.accessionNumber))
          noteTargets.add(ref.accessionNumber);
    }
    let references: BaseInputs['adjustmentReferences'];
    const capital: CapitalInputs = {
      cik,
      sic,
      sicDate,
      filing: null,
      debt: null,
      shareClasses: [],
      shareSource: null,
      issues: [],
    };
    if (latest?.reportDate) {
      const end = latest.reportDate;
      const match = (latest.formType === '10-K' ? rows : quarters).filter(
        (row) =>
          row.periodEnd.toISOString().slice(0, 10) === end &&
          row.currency === 'USD',
      );
      capital.filing = {
        end,
        accession: latest.accessionNumber,
        filed: latest.filingDate,
        url: latest.sourceUrl,
        hash: null,
      };
      if (match.length === 1) {
        const balance = valuationCapital(match[0], end, cik, today);
        if (balance.accession === latest.accessionNumber)
          capital.debt = balance;
      }
      const doc = await this.filings.cachedDocument(latest);
      if (doc) {
        capital.filing.hash = doc.hash;
        try {
          Object.assign(capital, readShareClasses(doc));
        } catch {
          capital.issues.push('股数、类别或统计日无法核对');
        }
        const $ = load(doc.html, { xmlMode: true });
        try {
          capital.awards = employeeAwards($, doc);
        } catch {
          capital.issues.push('激励披露范围待核实');
        }
        try {
          references = adjustmentReferences($, doc, b);
        } catch {
          capital.issues.push('估值调整披露待核实');
        }
        try {
          capital.debtReferences = debtReferences(
            $,
            doc,
            extra,
            capital.debt?.financingDebt ?? null,
          );
        } catch {
          capital.issues.push('债务披露范围待核准');
        }
        try {
          await specialSecurities(capital, $, doc, refs, this.filings);
        } catch {
          capital.specialSecurities = undefined;
          capital.debtReferences = {
            ...(capital.debtReferences ?? {
              sources: [],
              years: null,
              fairValue: null,
            }),
            special: '特殊证券核对失败',
          };
        }
        if (targets.delete(latest.accessionNumber))
          try {
            extra.push(...inlineBaseFacts(doc, $));
            notes.push(readNotes(doc, $));
          } catch {
            /* Optional supplemental facts. */
          }
      } else capital.issues.push('最新申报原文缓存不可用');
    } else capital.issues.push('最新正式申报尚未确认');
    // Prefer this period, otherwise use the latest annual note as a dated reference.
    const annualAwardSource =
      latest?.formType === '10-Q' && capital.awards?.length === 0
        ? refs
            .filter(
              (x) =>
                x.cik === cik &&
                x.formType === '10-K' &&
                x.reportDate &&
                x.reportDate < latest.reportDate! &&
                x.filingDate <= latest.filingDate,
            )
            .sort(
              (a, b) =>
                b.reportDate!.localeCompare(a.reportDate!) ||
                b.filingDate.localeCompare(a.filingDate),
            )[0]
        : undefined;
    for (const f of refs.filter(
      (x) =>
        x === annualAwardSource ||
        noteTargets.has(x.accessionNumber) ||
        targets.has(x.accessionNumber),
    )) {
      const doc = await this.filings.cachedDocument(f);
      if (doc)
        try {
          const $ = load(doc.html, { xmlMode: true });
          if (f === annualAwardSource) {
            try {
              capital.awards = employeeAwards($, doc);
            } catch {
              capital.issues.push('历史激励披露待核实');
            }
          }
          if (noteTargets.has(f.accessionNumber)) {
            notes.push(readNotes(doc, $));
            noteFacts.push(...inlineBaseFacts(doc, $));
          } else if (targets.has(f.accessionNumber)) {
            extra.push(...inlineBaseFacts(doc, $));
            if (f.reportDate && annualEnd && f.reportDate >= annualEnd)
              notes.push(readNotes(doc, $));
          }
        } catch {
          /* incomplete document cannot supply a fact */
        }
    }
    const result = assembleBase(cik, rows, b, refs, extra, quarters);
    if (result.kind === 'TTM') {
      const fy = assembleBase(cik, rows, null, refs, extra);
      if (fy.period && fy.period.end === result.history[0]?.end) {
        result.fiscalYear = {
          kind: 'FY',
          period: {
            ...fy.period,
            interestExpense: matchedInterest(
              cik,
              fy.period,
              b?.cik === cik ? b.interest : undefined,
              extra,
            ),
          },
          reason: '采用最新完整财年',
          research: fy.research,
          lease: fy.lease,
        };
      }
    }
    result.capitalInputs = capital;
    result.adjustmentReferences = references;
    const reports = annualRoicHistory(rows).results;
    const latestYear = reports[0]?.fiscalYear;
    const annual = reports.flatMap((r) => {
      if (
        latestYear != null &&
        r.fiscalYear != null &&
        latestYear - r.fiscalYear >= 10
      )
        return [];
      const p = annualRows.find(
        (x) => x.start === r.periodStart && x.end === r.periodEnd,
      );
      if (!p) return [];
      const row = rows.find(
        (x) => x.periodEnd.toISOString().slice(0, 10) === p.end,
      );
      const nwc = (
        row?.sources as unknown as {
          operatingWorkingCapital?: OperatingWorkingCapital;
        }
      )?.operatingWorkingCapital;
      const investment = p.ebit.sources.length
        ? investmentInputs(cik, p, rows, [], null)
        : undefined;
      return [historicalPeriod(cik, { ...p, investment }, extra, nwc, r)];
    });
    const selected = annual.find(
      (x) => x.end === (result.fiscalYear?.period ?? result.period)?.end,
    );
    const fiscalYear = selected && {
      start: selected.start,
      end: selected.end,
      label: selected.label,
      metrics: selected.metrics,
      breakdown: selected.breakdown,
    };
    result.reinvestment = {
      policyVersion: 'reinvestment-v1',
      currency: 'USD',
      annual,
      base:
        result.kind === 'TTM' && result.period && b?.cik === cik
          ? historicalPeriod(
              cik,
              result.period,
              extra,
              b.quality?.operatingWorkingCapital?.ttm,
              undefined,
              b,
            )
          : fiscalYear,
      fiscalYear: result.fiscalYear ? fiscalYear : undefined,
    };
    if (result.period) {
      const periods = [
        result.period,
        ...(result.fiscalYear?.period ? [result.fiscalYear.period] : []),
      ];
      const first = periods.map((p) => p.start).sort()[0];
      const local = refs.filter(
        (f) =>
          f.cik === cik &&
          f.reportDate &&
          f.reportDate >= first &&
          f.reportDate <= result.period!.end &&
          ['10-K', '10-Q', '8-K'].includes(f.formType),
      );
      const research =
        (await this.db.aiSummary
          ?.findMany({
            where: {
              companyCik: cik,
              accessionNumber: { in: local.map((f) => f.accessionNumber) },
              section: {
                in: [
                  'annualResearch',
                  'quarterlyResearch',
                  'quarterlyResearch.basic-review',
                  'materialEvents',
                  'materialEvents.basic-review',
                  'materialEvents.revalidated',
                ],
              },
            },
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              summaryJson: true,
              filingType: true,
              filingDate: true,
              accessionNumber: true,
            },
          })
          .catch(() => [])) ?? [];
      for (const period of periods)
        period.normalization = normalizationCoverage(
          period,
          notes,
          [...extra, ...noteFacts],
          local,
          research,
        );
    }
    return result;
  }
}
