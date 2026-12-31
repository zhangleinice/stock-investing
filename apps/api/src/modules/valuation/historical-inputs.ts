import {
  investmentFact as fact,
  investmentMetrics,
  historicalReference,
  combineInvestment,
  type AnnualRoicResult,
  type BasePeriod,
  type BaseSource,
  type HistoricalInvestmentPeriod,
  type OperatingWorkingCapital,
  type ValuationBaseline,
} from '@company-research/shared';
import { nonCashWorkingCapital } from '../financials/non-cash-working-capital';
import { historicalEffectiveTaxRate } from './enterprise-quality';

const millions = (v: number | null | undefined) => (v == null ? null : v / 1e6);
function flow(legs: BaseSource[], extra: BaseSource[], tag: string) {
  const refs = legs.map((x) => x.accn);
  const pieces = legs.map((l) =>
    extra.filter(
      (x) =>
        x.concept === 'us-gaap:' + tag &&
        x.start === l.start &&
        x.end === l.end &&
        x.accn === l.accn &&
        x.filed === l.filed &&
        (!('unit' in x) || x.unit === 'USD'),
    ),
  );
  const ok =
    legs.length > 0 &&
    pieces.every(
      (xs) =>
        xs.length &&
        xs.every(
          (x) => Number.isFinite(x.val) && x.val >= 0 && x.val === xs[0].val,
        ),
    );
  const value = ok
    ? pieces.reduce((sum, x, i) => sum + x[0].val * (i === 2 ? -1 : 1), 0) / 1e6
    : null;
  return fact(
    value !== null && value >= 0 ? value : null,
    tag + (ok ? '' : ' 缺少同申报、同期间独立披露或金额冲突'),
    refs,
  );
}
export function capitalSpending(p: BasePeriod, extra: BaseSource[]) {
  const input = p.investment,
    legs = p.ebit.sources,
    refs = legs.map((x) => x.accn);
  const cashCapex = fact(input?.capex.value, '现金 PP&E 购置支出', refs);
  const da = fact(
    input?.da.value,
    input?.da.value == null
      ? '缺同期间完整 D&A'
      : input.approximate
        ? '附注折旧与无形摊销分项（披露舍入）'
        : '完整折旧与摊销',
    refs,
    input?.approximate ? 'reference' : 'verified',
  );
  const financeLease = flow(
    legs,
    extra,
    'RightOfUseAssetObtainedInExchangeForFinanceLeaseLiability',
  );
  const intangible = flow(legs, extra, 'PaymentsToAcquireIntangibleAssets');
  // Full D&A may come from paired note disclosures absent from CompanyFacts.
  const components = [...extra, ...(input?.da.sources ?? [])];
  const depreciation = flow(legs, components, 'Depreciation');
  const amortization = flow(legs, components, 'AmortizationOfIntangibleAssets');
  const acquisition = extra.some(
    (x) =>
      [
        'us-gaap:PaymentsToAcquireBusinessesNetOfCashAcquired',
        'us-gaap:PaymentsToAcquireBusinessesGross',
        'us-gaap:BusinessCombinationConsiderationTransferred1',
      ].includes(x.concept) &&
      x.val > 0 &&
      legs.some(
        (l) => l.accn === x.accn && l.end === x.end && l.start === x.start,
      ),
  );
  const unpaid = extra.some(
    (x) =>
      x.concept === 'us-gaap:CapitalExpendituresIncurredButNotYetPaid' &&
      x.val > 0 &&
      legs.some((l) => l.accn === x.accn),
  );
  const reason = [
    input?.approximate ? 'D&A 含舍入估计' : null,
    acquisition ? '存在并购相关投入，需拆分' : null,
    unpaid ? '资本应付待核对' : null,
    intangible.value === null ? '无形投入未单列或不完整' : null,
    financeLease.value === null ? '融资租赁新增未核准' : null,
  ]
    .filter(Boolean)
    .join('，');
  const netReference = fact(
    cashCapex.value !== null && da.value !== null
      ? cashCapex.value - da.value
      : null,
    '仅现金 PP&E − 完整 D&A，未统一资产范围。' + reason,
    refs,
    'reference',
  );
  // Cash PP&E and non-cash finance ROU are disjoint. Never include business
  // acquisition bundles or add lease depreciation to a complete total.
  const ppeNetReference = fact(
    da.value === null &&
      cashCapex.value !== null &&
      financeLease.value !== null &&
      depreciation.value !== null
      ? cashCapex.value + financeLease.value - depreciation.value
      : null,
    '仅 PP&E 现金购置 + 新增融资租赁资产 − PP&E 折旧，不含无形资产。' + reason,
    refs,
    'reference',
  );
  const netCapex = reason
    ? fact(null, reason, refs)
    : combineInvestment(
        [cashCapex, financeLease, intangible, da],
        '现金 PP&E + 新增融资租赁 + 独立无形投入 − 完整 D&A',
        (a, b, c, d) => a + b + c - d,
      );
  return {
    breakdown: { depreciation, amortization },
    cashCapex,
    da,
    intangible,
    financeLease,
    netReference,
    ppeNetReference,
    netCapex,
  };
}
function rollingRate(p: BasePeriod, b?: ValuationBaseline) {
  const q = b?.quality;
  if (
    !q?.taxExpense ||
    !q.pretaxIncome ||
    q.cik !== b?.cik ||
    q.start !== p.start ||
    q.asOf !== p.end
  )
    return null;
  for (const f of [q.taxExpense, q.pretaxIncome]) {
    if (
      f.start !== p.start ||
      f.end !== p.end ||
      f.value === null ||
      f.items?.length !== 3 ||
      f.items.some((x, i) => {
        const l = p.ebit.sources[i];
        return (
          !l ||
          x.accn !== l.accn ||
          x.filed !== l.filed ||
          x.start !== l.start ||
          x.end !== l.end ||
          x.unit !== 'USD' ||
          !Number.isFinite(x.val)
        );
      }) ||
      Math.abs(
        f.items.reduce((v, x, i) => v + Number(x.val) * (i === 2 ? -1 : 1), 0) -
          f.value,
      ) > 0.01
    )
      return null;
  }
  return historicalEffectiveTaxRate(q.taxExpense, q.pretaxIncome);
}
export function historicalPeriod(
  cik: string,
  p: BasePeriod,
  extra: BaseSource[],
  flowData?: OperatingWorkingCapital | null,
  r?: AnnualRoicResult,
  b?: ValuationBaseline,
): HistoricalInvestmentPeriod {
  const legs = p.ebit.sources,
    refs = legs.map((x) => x.accn);
  const income = r?.incomeInputs;
  const coherent =
    !r ||
    (!!income &&
      income.cik === cik &&
      r.periodEnd === p.end &&
      r.periodStart === p.start &&
      income.operatingIncome?.items?.every(
        (x) => x.accn === refs[0] && x.filed === legs[0]?.filed,
      ));
  const ebit = fact(p.ebit.value, 'OperatingIncomeLoss', refs);
  const revenue = fact(
    p.revenue.value,
    '同期间营业收入',
    p.revenue.sources.map((x) => x.accn),
  );
  const rate = r
    ? coherent
      ? r.historicalEffectiveTaxRate
      : null
    : rollingRate(p, b);
  const taxRate = fact(rate, '所得税费用 ÷ 正税前利润，历史有效税率', refs);
  const nopat = fact(
    rate !== null && rate >= 0 && rate <= 1 && ebit.value !== null
      ? r
        ? millions(r.nopat)
        : ebit.value * (1 - rate)
      : null,
    'EBIT × (1 − 历史有效税率)，须为同范围损益',
    refs,
  );
  function balance(open: boolean) {
    const c = open ? r?.beginningCapital : r?.endingCapital;
    const v = open ? p.investment?.opening : p.investment?.closing;
    const amount = r
      ? millions(open ? r.beginningInvestedCapital : r.endingInvestedCapital)
      : v?.invested;
    const accession = c?.components?.accessionNumber ?? v?.accession;
    return fact(
      amount,
      amount == null
        ? (c?.issues[0]?.message ?? '投入资本组成未核准')
        : '报表权益 + 核准融资债务 − 现金及核准流动金融投资',
      accession ? [accession] : [],
    );
  }
  const openingCapital = balance(true),
    closingCapital = balance(false);
  const roic = r
    ? fact(
        coherent && r.status === 'READY' ? r.roic : null,
        r.missingReasons[0]?.message ?? '历史 NOPAT ÷ 平均投入资本',
        [...refs, ...openingCapital.accessions, ...closingCapital.accessions],
      )
    : undefined;
  const { cashReference, ...nwc } = nonCashWorkingCapital(
    cik,
    p.start,
    p.end,
    legs,
    extra,
    flowData,
  );
  const { breakdown, ...spending } = capitalSpending(p, extra);
  const metrics = investmentMetrics(
    {
      revenue,
      ebit,
      taxRate,
      nopat,
      openingCapital,
      closingCapital,
      ...spending,
      ...nwc,
    },
    roic,
  );
  return {
    label: r ? 'FY' + (r.fiscalYear ?? p.end.slice(0, 4)) : 'TTM',
    start: p.start,
    end: p.end,
    metrics,
    breakdown,
    ...(r ? { reference: historicalReference(metrics, cashReference) } : {}),
  };
}
