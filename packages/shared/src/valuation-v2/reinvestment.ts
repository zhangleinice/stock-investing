import type { adjustBase } from './base.js';

// Monetary values are USD millions. References must never populate qualified results.
export interface InvestmentFact {
  value: number | null;
  status: 'verified' | 'reference' | 'missing' | 'inapplicable';
  reason: string;
  accessions: string[];
}
export function investmentFact(
  value: number | null | undefined,
  reason: string,
  accessions: string[] = [],
  status: InvestmentFact['status'] = 'verified',
): InvestmentFact {
  const amount =
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  return {
    value: amount,
    reason,
    accessions: [
      ...new Set(accessions.filter((x) => /^\d{10}-\d{2}-\d{6}$/.test(x))),
    ],
    status: amount === null && status !== 'inapplicable' ? 'missing' : status,
  };
}
export interface InvestmentInputs {
  revenue: InvestmentFact;
  ebit: InvestmentFact;
  taxRate: InvestmentFact;
  nopat: InvestmentFact;
  cashCapex: InvestmentFact;
  da: InvestmentFact;
  intangible: InvestmentFact;
  financeLease: InvestmentFact;
  netCapex: InvestmentFact;
  netReference: InvestmentFact;
  ppeNetReference: InvestmentFact;
  openingNwc: InvestmentFact;
  closingNwc: InvestmentFact;
  balanceChange: InvestmentFact;
  nonCashEffects: InvestmentFact;
  cashFlowCheck: InvestmentFact;
  deltaNwc: InvestmentFact;
  openingCapital: InvestmentFact;
  closingCapital: InvestmentFact;
}
export interface InvestmentPeriod {
  breakdown?: { depreciation: InvestmentFact; amortization: InvestmentFact };
  displayNet?: InvestmentFact;
  start: string;
  end: string;
  label: string;
  metrics: ReturnType<typeof investmentMetrics>;
}
export interface HistoricalInvestmentPeriod extends InvestmentPeriod {
  reference?: {
    netCapex: InvestmentFact;
    deltaNwc: InvestmentFact;
    reinvestment: InvestmentFact;
    reinvestmentRate: InvestmentFact;
  };
}
export interface ReinvestmentHistory {
  policyVersion: 'reinvestment-v1';
  currency: 'USD';
  annual: HistoricalInvestmentPeriod[];
  base?: InvestmentPeriod;
  fiscalYear?: InvestmentPeriod;
}

export function combineInvestment(
  inputs: InvestmentFact[],
  formula: string,
  calculate: (...values: number[]) => number,
  allowReference = false,
): InvestmentFact {
  const refs = inputs.flatMap((x) => x.accessions);
  const gap = inputs.find(
    (x) => x.value === null || (!allowReference && x.status !== 'verified'),
  );
  if (gap) return investmentFact(null, formula + '。' + gap.reason, refs);
  const reference = inputs.some((x) => x.status === 'reference');
  return investmentFact(
    calculate(...inputs.map((x) => x.value!)),
    formula,
    refs,
    reference ? 'reference' : 'verified',
  );
}
function ratio(
  a: InvestmentFact,
  b: InvestmentFact,
  formula: string,
  allowReference = false,
) {
  if (b.value !== null && b.value <= 0)
    return investmentFact(
      null,
      formula + '，分母非正，不适用',
      b.accessions,
      'inapplicable',
    );
  return combineInvestment([a, b], formula, (x, y) => x / y, allowReference);
}

export function investmentMetrics(
  x: InvestmentInputs,
  reportedRoic?: InvestmentFact,
) {
  const averageCapital = combineInvestment(
    [x.openingCapital, x.closingCapital],
    '期初与期末投入资本的均值',
    (a, b) => (a + b) / 2,
    true,
  );
  const reinvestment = combineInvestment(
    [x.netCapex, x.deltaNwc],
    '核准净资本支出 + 经营性 ΔNWC',
    (a, b) => a + b,
  );
  return {
    ...x,
    averageCapital,
    reinvestment,
    reinvestmentRate: ratio(reinvestment, x.nopat, '再投资额 ÷ 正 NOPAT'),
    roic:
      reportedRoic ??
      ratio(x.nopat, averageCapital, 'NOPAT ÷ 平均投入资本', true),
    salesToCapital: ratio(
      x.revenue,
      x.closingCapital,
      '营业收入 ÷ 期末投入资本',
      true,
    ),
  };
}

// Selection for presentation only. Formal reinvestment always reads metrics.netCapex.
export function selectNetInvestment(m: InvestmentInputs) {
  const { netCapex, da, ppeNetReference, financeLease, netReference } = m;
  if (netCapex.status === 'verified' && netCapex.value !== null)
    return { scope: 'full', display: netCapex } as const;
  if (da.value === null)
    return { scope: 'ppe', display: ppeNetReference } as const;
  if (financeLease.status === 'verified' && financeLease.value !== null)
    return {
      scope: 'cash+finance',
      display: combineInvestment(
        [netReference, financeLease],
        '现金 PP&E + 新增融资租赁资产 − D&A。' + netCapex.reason,
        (a, b) => a + b,
        true,
      ),
    } as const;
  return { scope: 'cash', display: netReference } as const;
}

// Only for annual display. Never substitute these values into investmentMetrics.
export function historicalReference(
  m: InvestmentPeriod['metrics'],
  deltaNwc: InvestmentFact,
): NonNullable<HistoricalInvestmentPeriod['reference']> {
  const net = selectNetInvestment(m).display;
  const netCapex = investmentFact(
    net.value,
    net.reason,
    net.accessions,
    'reference',
  );
  const reason =
    (netCapex.value === null
      ? '净投入缺失：' + m.da.reason + '。' + m.netCapex.reason
      : netCapex.reason) +
    '。' +
    deltaNwc.reason;
  const amount = combineInvestment(
    [netCapex, deltaNwc],
    '参考净投入 + 已识别营运资本投入',
    (a, b) => a + b,
    true,
  );
  const reinvestment = {
    ...amount,
    reason: '参考净投入 + 已识别营运资本投入。' + reason,
  };
  const rate = ratio(reinvestment, m.nopat, '参考再投资额 ÷ 正 NOPAT', true);
  return {
    netCapex,
    deltaNwc,
    reinvestment,
    reinvestmentRate:
      rate.value === null
        ? rate
        : { ...rate, reason: rate.reason + '。' + reason },
  };
}

export function adjustedInvestment(
  source: InvestmentPeriod,
  result: ReturnType<typeof adjustBase>,
  options: {
    normalize?: boolean;
    leaseEnabled?: boolean;
    capitalize?: boolean;
  },
): InvestmentPeriod {
  const { normalize, leaseEnabled, capitalize } = options;
  const raw = source.metrics;
  const rd = result.rd,
    lease = result.lease;
  const ref = (value: number | null, reason: string, origin: InvestmentFact) =>
    investmentFact(value, reason, origin.accessions, 'reference');
  const ebit = investmentFact(
    result.adjusted,
    '采用第一阶段调整后 EBIT',
    raw.ebit.accessions,
    normalize || leaseEnabled ? 'reference' : 'verified',
  );
  const tax = result.effects;
  const rate = raw.taxRate.value;
  const reason =
    !tax && leaseEnabled
      ? '租赁税盾及融资范围未核准'
      : '按重分类前正税基计经营税，研发重分类不改变原税款';
  const nopat = investmentFact(
    tax &&
      result.adjusted !== null &&
      tax.taxBase !== null &&
      rate !== null &&
      rate >= 0 &&
      rate <= 1
      ? result.adjusted -
          Math.max(0, tax.taxBase) * rate -
          tax.operatingTaxIncrease
      : null,
    reason,
    raw.nopat.accessions,
  );
  const delta = (rd?.change ?? 0) + (lease?.netInvestment ?? 0);
  // A missing lease addition blocks investment independently of pre-tax EBIT.
  const ready =
    (!leaseEnabled || lease?.netInvestment != null) &&
    (!capitalize || rd != null);
  const adjustedNet = (origin: InvestmentFact) =>
    ref(
      ready && origin.value !== null ? origin.value + delta : null,
      '原净额 + 研发净投入 + 租赁净投入。' + origin.reason,
      origin,
    );
  const openingCapital = ref(
    result.capital.beginning.invested,
    '期初资本含对应研发资产及未含租赁负债，独立计价范围待核准',
    raw.openingCapital,
  );
  const closingCapital = ref(
    result.capital.ending.invested,
    '期末资本含对应研发资产及未含租赁负债，独立计价范围待核准',
    raw.closingCapital,
  );
  const netCapex =
    ready &&
    (!leaseEnabled || lease?.method === 'reconciled') &&
    raw.netCapex.status === 'verified' &&
    raw.netCapex.value !== null
      ? investmentFact(
          raw.netCapex.value + delta,
          '同范围净额加已核准调整',
          raw.netCapex.accessions,
        )
      : investmentFact(null, '调整或资产范围未核准', raw.netCapex.accessions);
  const deltaNwc =
    leaseEnabled && lease?.method !== 'reconciled'
      ? investmentFact(null, '租赁负债在两端营运资本中的排除范围待复核')
      : raw.deltaNwc;
  const estimated = result.leaseBasis === 'estimated' && leaseEnabled;
  const metrics = investmentMetrics({
    ...raw,
    ebit,
    nopat,
    openingCapital,
    closingCapital,
    netCapex,
    deltaNwc,
    netReference: adjustedNet(raw.netReference),
    ppeNetReference: adjustedNet(raw.ppeNetReference),
  });
  if (estimated) {
    for (const k of [
      'netCapex',
      'reinvestment',
      'reinvestmentRate',
      'nopat',
    ] as const) {
      const x = metrics[k];
      if (x.value !== null)
        metrics[k] = ref(x.value, '含已确认租赁估算。' + x.reason, x);
    }
  }
  return {
    ...source,
    displayNet:
      netCapex.status === 'verified'
        ? metrics.netCapex
        : adjustedNet(selectNetInvestment(raw).display),
    metrics,
  };
}
