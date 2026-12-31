import {
  adjustBase,
  adjustedInvestment,
  investmentFact as f,
  investmentMetrics,
  historicalReference,
  OPERATING_NWC_POLICY,
  type BaseInputs,
  type BaseDraft,
  type OperatingWorkingCapital,
} from '@company-research/shared';
import { capitalSpending } from '../src/modules/valuation/historical-inputs';
import {
  nonCashWorkingCapital,
  reconcileNwc,
} from '../src/modules/financials/non-cash-working-capital';

const cik = '0000000001',
  start = '2025-01-01',
  end = '2025-12-31',
  opening = '2024-12-31',
  accn = '0000000001-26-000001';
const src = (tag: string, v: number) => ({
  concept: 'us-gaap:' + tag,
  accn,
  start,
  end,
  filed: '2026-02-10',
  url: '',
  unit: 'USD',
  val: v * 1e6,
});
const amount = (value: number) => ({
  value,
  sources: [src('OperatingIncomeLoss', value)],
});
const capital = (end: string, invested: number) => ({
  end,
  invested,
  accession: accn,
  financingDebt: 50,
  excludesOperatingLeases: true,
});
const period = {
  start,
  end,
  ebit: amount(200),
  revenue: amount(900),
  rd: amount(30),
  investment: {
    capex: amount(80),
    da: amount(40),
    approximate: false,
    opening: capital(opening, 400),
    closing: capital(end, 500),
  },
};
const data: BaseInputs = {
  cik,
  kind: 'FY',
  reason: '',
  period,
  history: [],
  research: [period.rd, amount(20)],
  lease: {
    expense: amount(10),
    depreciation: amount(8),
    debt: amount(90),
    openingDebt: amount(80),
    asset: amount(90),
    additions: amount(18),
  },
};
const lease = src(
    'RightOfUseAssetObtainedInExchangeForFinanceLeaseLiability',
    8,
  ),
  intangible = src('PaymentsToAcquireIntangibleAssets', 12);
const value = (x: number) => f(x, '', [accn]);
const nwc = reconcileNwc(value(22), value(18), true, true, value(5 - 1));
const metrics = investmentMetrics({
  ...capitalSpending(period, [lease, intangible]),
  revenue: value(900),
  ebit: value(200),
  taxRate: value(0.25),
  nopat: value(150),
  openingCapital: value(400),
  closingCapital: value(500),
  openingNwc: value(30),
  closingNwc: value(52),
  balanceChange: value(22),
  cashFlowCheck: value(18),
  ...nwc,
});
const adjusted = (draft: BaseDraft) =>
  adjustedInvestment(
    { start, end, label: 'FY2025', metrics },
    adjustBase(data, draft),
    draft,
  ).metrics;
test('same-scope investment and RD reclassification preserve cash flow', () => {
  expect(metrics).toMatchObject({
    netCapex: { value: 60 },
    deltaNwc: { value: 18 },
    reinvestment: { value: 78 },
    reinvestmentRate: { value: 0.52 },
    averageCapital: { value: 450 },
    roic: { value: 150 / 450 },
    salesToCapital: { value: 1.8 },
  });
  const rd = adjusted({ capitalize: true, life: 1 });
  expect(rd).toMatchObject({
    nopat: { value: 160 },
    netCapex: { value: 70 },
    reinvestment: { value: 88 },
    reinvestmentRate: { value: 0.55 },
    averageCapital: { value: 475 },
    roic: { value: 160 / 475 },
    salesToCapital: { value: 900 / 530 },
  });
  expect(adjusted({ normalize: true, normalized: 120 })).toMatchObject({
    nopat: { value: 90 },
    reinvestment: { value: 78 },
  });
  const incomplete = adjusted({
    normalize: true,
    normalized: 120,
    capitalize: true,
    life: 1,
    leaseEnabled: true,
  });
  expect(incomplete.nopat.value).toBeNull();
  expect(incomplete.reinvestment.value).toBeNull();
  expect(adjusted({}).reinvestment.value).toBe(78);
});
test('references, unknown effects and missing opening IC stay isolated', () => {
  expect(
    reconcileNwc(value(22), value(18), true, true).deltaNwc.value,
  ).toBeNull();
  expect(
    reconcileNwc(value(22), value(22), true, false).deltaNwc.value,
  ).toBeNull();
  expect(
    investmentMetrics({ ...metrics, netCapex: metrics.netReference })
      .reinvestment.value,
  ).toBeNull();
  const gap = investmentMetrics({
    ...metrics,
    openingCapital: f(null, ''),
    nopat: value(0),
  });
  expect(gap.roic.value).toBeNull();
  expect(gap.salesToCapital.value).toBe(1.8);
  expect(gap.reinvestmentRate.status).toBe('inapplicable');
  expect(
    investmentMetrics({ ...metrics, netCapex: value(-18) }).reinvestmentRate
      .value,
  ).toBe(0);
  expect(
    investmentMetrics({ ...metrics, nopat: value(39) }).reinvestmentRate.value,
  ).toBe(2);
});
test('reject mixed scope, conflicting facts and mismatched period, unit or filing', () => {
  for (const facts of [
    [lease],
    [lease, intangible, src('PaymentsToAcquireBusinessesGross', 10)],
    [lease, intangible, { ...lease, val: 42 }],
    ...[{ accn: 'other' }, { start: opening }, { unit: 'EUR' }].map((x) => [
      lease,
      { ...intangible, ...x },
    ]),
  ]) {
    expect(capitalSpending(period, facts).netCapex.value).toBeNull();
  }
  const partial = capitalSpending(
    {
      ...period,
      investment: { ...period.investment, da: { value: null, sources: [] } },
    },
    [lease, src('Depreciation', 30)],
  );
  expect(partial.ppeNetReference).toMatchObject({
    value: 58,
    status: 'reference',
  });
  expect(partial.netCapex.value).toBeNull();
});
test('endpoints exclude cash and debt, compare opposite cash signs without adding V1 operating cash', () => {
  const legs = period.ebit.sources;
  const snapshots = [opening, end].flatMap((date, i) =>
    Object.entries({
      AccountsReceivableNetCurrent: 40 + i * 20,
      AccountsPayableCurrent: 10 + i * 2,
      AssetsCurrent: 50 + i * 20,
      LiabilitiesCurrent: 30 + i * 2,
      CashAndCashEquivalentsAtCarryingValue: 10,
      DebtCurrent: 20,
    }).map(([t, v]) => ({ ...src(t, v), start: undefined, end: date })),
  );
  const flow = {
    cik,
    policyVersion: OPERATING_NWC_POLICY,
    periodStart: start,
    periodEnd: end,
    periodKind: 'ANNUAL',
    unit: 'USD',
    status: 'COMPLETE',
    partialValue: 123e6,
    items: ['receivables', 'payables'].map((category, i) => ({
      category,
      status: 'INCLUDED',
      sources: legs,
      cashImpact: i ? 2e6 : -20e6,
    })),
  } as unknown as OperatingWorkingCapital;
  const referenceFor = (items: OperatingWorkingCapital['items']) =>
    nonCashWorkingCapital(cik, start, end, legs, snapshots, { ...flow, items })
      .cashReference;
  expect(referenceFor(flow.items)).toMatchObject({
    value: 18,
    status: 'reference',
  });
  expect(referenceFor(flow.items.slice(0, 1)).value).toBeNull();
  expect(referenceFor([...flow.items, flow.items[1]]).value).toBeNull();
  expect(
    referenceFor([
      ...flow.items,
      {
        ...flow.items[0],
        category: 'otherAssets',
        status: 'UNRESOLVED',
        label: '混合项',
      },
    ]),
  ).toMatchObject({ value: 18, reason: expect.stringContaining('混合项') });
  expect(
    referenceFor([
      ...flow.items,
      { ...flow.items[0], category: 'inventories', cashImpact: -4e6 },
    ]).value,
  ).toBe(22);
  const actual = nonCashWorkingCapital(cik, start, end, legs, snapshots, flow);
  expect(actual).toMatchObject({
    openingNwc: { value: 30 },
    closingNwc: { value: 48 },
    deltaNwc: { value: 18 },
  });
  expect(
    nonCashWorkingCapital(cik, start, end, legs, snapshots.slice(1), flow)
      .deltaNwc.value,
  ).toBeNull();
  expect(
    nonCashWorkingCapital('other', start, end, legs, snapshots, flow).deltaNwc
      .value,
  ).toBeNull();
});

test('annual reference keeps formal gaps and takes finance ROU exactly once', () => {
  const input = {
    ...metrics,
    ...capitalSpending(period, [lease]),
    deltaNwc: f(null, ''),
  };
  const formal = investmentMetrics(input);
  const cash = f(-3, '未覆盖混合项目', [accn], 'reference');
  const result = historicalReference(formal, cash);
  expect(result).toMatchObject({
    netCapex: { value: 48 },
    reinvestment: { value: 45, status: 'reference' },
    reinvestmentRate: {
      value: 0.3,
      status: 'reference',
      reason: expect.stringContaining('未覆盖混合项目'),
    },
  });
  expect(formal.reinvestmentRate.value).toBeNull();
  const ppe = capitalSpending(
    {
      ...period,
      investment: { ...period.investment, da: { value: null, sources: [] } },
    },
    [lease, src('Depreciation', 30)],
  );
  expect(
    historicalReference({ ...formal, ...ppe }, cash).reinvestment.value,
  ).toBe(55);
  expect(
    historicalReference({ ...formal, ...capitalSpending(period, []) }, cash)
      .reinvestment.value,
  ).toBe(37);
  expect(
    historicalReference(formal, f(null, '缺应付')).reinvestmentRate.value,
  ).toBeNull();
  expect(
    historicalReference({ ...formal, nopat: value(0) }, cash).reinvestmentRate
      .status,
  ).toBe('inapplicable');
  expect(
    historicalReference({ ...formal, nopat: value(30) }, cash).reinvestmentRate
      .value,
  ).toBe(1.5);
  expect(historicalReference(formal, value(-50)).reinvestmentRate.value).toBe(
    -2 / 150,
  );
});

test('base and 2A select one net investment scope without promoting references', () => {
  const missing = { value: null, sources: [] };
  const ppe = { ...period, investment: { ...period.investment, da: missing } };
  for (const [base, facts, expected, scope] of [
    [period, [lease, intangible], 60, 'full'],
    [period, [lease, lease], 48, 'cash+finance'],
    [period, [], 40, 'cash'],
    [ppe, [lease, src('Depreciation', 95)], -7, 'ppe'],
    [
      ppe,
      [lease, { ...src('Depreciation', 95), filed: '2025-10-25' }],
      null,
      'ppe',
    ],
  ] as const) {
    const m = investmentMetrics({
      ...metrics,
      ...capitalSpending(base, [...facts]),
    });
    const input = { start, end, label: 'FY', metrics: m };
    const draft = { capitalize: true, life: 1 };
    const result = adjustBase(
      {
        ...data,
        period: base,
        reinvestment: {
          policyVersion: 'reinvestment-v1',
          currency: 'USD',
          annual: [],
          base: input,
        },
      },
      draft,
    );
    const adjusted = adjustedInvestment(input, result, draft);
    expect(result.netScope).toBe(scope);
    expect(result.netCapex).toBe(expected);
    expect(historicalReference(m, value(0)).netCapex.value).toBe(expected);
    expect(result.adjustedNetCapex).toBe(
      expected === null ? null : expected + 10,
    );
    expect(adjusted.displayNet?.value).toBe(result.adjustedNetCapex);
    if (scope !== 'full') {
      expect(adjusted.metrics.netCapex.value).toBeNull();
      expect(adjusted.metrics.reinvestmentRate.value).toBeNull();
    }
  }
});
test('base selector matches full periods and does not borrow a TTM for FY', () => {
  const base = { start: opening, end, label: 'TTM', metrics };
  const input: BaseInputs = {
    ...data,
    period,
    reinvestment: {
      policyVersion: 'reinvestment-v1',
      currency: 'USD',
      annual: [],
      base,
    },
  };
  expect(adjustBase(input, {}).netCapex).toBe(40);
  expect(
    adjustBase(
      {
        ...input,
        reinvestment: {
          ...input.reinvestment!,
          fiscalYear: { ...base, start, label: 'FY' },
        },
      },
      {},
    ).netCapex,
  ).toBe(60);
});
