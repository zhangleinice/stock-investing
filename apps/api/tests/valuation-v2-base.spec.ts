import { valuationSupplement } from '../src/modules/valuation/baseline';
import { assembleBase } from '../src/modules/valuation/base-inputs';
import {
  adjustBase,
  researchRoll,
  type ValuationBaseline,
} from '@company-research/shared';
import type { AnnualFinancial } from '@prisma/client';
const cik = '0000000001';
const fact = (name: string, val: number) => ({
  concept: 'us-gaap:' + name,
  start: '2024-01-01',
  end: '2024-12-31',
  filed: '2025-02-01',
  form: '10-K',
  val: val * 1e6,
  unit: 'USD',
  accn: '0000000001-25-000001',
});
const income = fact('OperatingIncomeLoss', 100),
  revenue = fact('Revenues', 500);
const row = {
  companyCik: cik,
  currency: 'USD',
  periodStart: new Date(income.start),
  periodEnd: new Date(income.end),
  sources: {
    revenue: { items: [revenue] },
    operatingIncome: { items: [income] },
  },
} as unknown as AnnualFinancial;
function ttm(f: typeof income) {
  const current = {
    ...f,
    start: '2025-01-01',
    end: '2025-06-30',
    filed: '2025-07-25',
    form: '10-Q',
    accn: '0000000001-25-000002',
    val: 60e6,
  };
  return {
    start: '2024-07-01',
    end: current.end,
    items: [
      f,
      current,
      { ...current, start: f.start, end: '2024-06-30', val: 40e6 },
    ],
    value: f.val + 20e6,
  };
}
function sample() {
  const b = {
    cik,
    asOf: '2025-06-30',
    revenue: ttm(revenue),
    ebit: ttm(income),
  };
  return b;
}
const base = (b: ReturnType<typeof sample>) =>
  assembleBase(cik, [row], b as unknown as ValuationBaseline, [], []);
test('joint TTM rejects mixed currencies, dates, amounts and filing versions', () => {
  const p = base(sample());
  expect(p.kind).toBe('TTM');
  expect(p.period?.revenue.value).toBe(520);
  expect(p.period?.ebit.value).toBe(120);
  for (const patch of [
    { unit: 'EUR' },
    { accn: income.accn },
    { end: '2024-06-29' },
    { val: 12 },
  ]) {
    const b = sample();
    Object.assign(b.ebit.items[2], patch);
    const fallback = base(b);
    expect(fallback.kind).toBe('FY');
    expect(fallback.period?.revenue.value).toBe(500);
    expect(fallback.period?.ebit.value).toBe(100);
  }
  expect(assembleBase('0000000002', [row], null, [], []).period).toBeNull();
});
test('research cohorts start amortizing next year; incomplete windows remain missing', () => {
  expect(researchRoll([60, 40, 20])).toMatchObject({
    amortization: 30,
    opening: 50,
    closing: 80,
    change: 30,
  });
  expect(researchRoll([60, 40, 20])?.cohorts).toEqual([
    { eligible: 60, amortization: 0, remainingRatio: 1, remainingAsset: 60 },
    { eligible: 40, amortization: 20, remainingRatio: 0.5, remainingAsset: 20 },
    { eligible: 20, amortization: 10, remainingRatio: 0, remainingAsset: 0 },
  ]);
  for (let n = 1; n <= 10; n++) {
    const roll = researchRoll(
      Array.from({ length: n + 1 }, (_, i) => 100 - i),
    )!;
    expect(roll.opening + 100 - roll.amortization).toBeCloseTo(
      roll.closing,
      10,
    );
    expect(roll.cohorts.at(-1)?.remainingAsset).toBe(0);
  }
  expect(researchRoll([60, 0])).toMatchObject({ change: 60 });
  expect(researchRoll([60, null])).toBeNull();
});
test('combined adjustments isolate taxes and lease financing; disabled estimates do not leak', () => {
  const p = base(sample()),
    copy = structuredClone(p);
  const draft = {
    normalize: true,
    normalized: 130,
    capitalize: true,
    life: 1,
    research: { 0: 25, 1: 10 },
    leaseEnabled: true,
    lease: {
      expense: 10,
      depreciation: 6,
      interest: 4,
      shield: 1,
      openingDebt: 70,
      debt: 80,
      additions: 16,
    },
  };
  expect(adjustBase(p, draft)).toMatchObject({
    adjusted: 149,
    margin: 149 / 520,
    effects: {
      taxBase: 130,
      operatingTaxIncrease: 1,
      netCapexChange: 25,
      openingCapitalChange: 80,
      closingCapitalChange: 105,
      financingDebtChange: 80,
      interestChange: 4,
    },
  });
  expect(
    adjustBase(p, { ...draft, lease: { ...draft.lease, interest: 5 } })
      .adjusted,
  ).toBeNull();
  expect(adjustBase(p, { ...draft, lease: {} }).effects).toBeNull();
  expect(adjustBase(p, { ...draft, leaseEnabled: false }).adjusted).toBe(145);
  expect(adjustBase(p, {})).toMatchObject({
    adjusted: 120,
    count: 1,
    average: 100,
  });
  expect(p).toEqual(copy);
});
test('reclassification already in normalized profit leaves the same tax basis and capital', () => {
  const p = base(sample());
  const draft = {
    normalize: true,
    normalized: 100,
    capitalize: true,
    life: 2,
    research: { 0: 60 },
    researchBalances: { opening: 50, amortization: 30, closing: 80 },
    leaseEnabled: true,
    lease: {
      expense: 10,
      depreciation: 6,
      interest: 4,
      shield: 1,
      openingDebt: 70,
      debt: 80,
      additions: 16,
    },
  };
  const r = adjustBase(p, draft);
  expect(r.manualRoll).toBe(true);
  expect(r.adjusted).toBe(134);
  expect(
    adjustBase(p, {
      ...draft,
      normalized: 134,
      includesResearch: true,
      includesLease: true,
    }),
  ).toEqual(r);
  expect(
    adjustBase(p, {
      ...draft,
      researchBalances: { ...draft.researchBalances, closing: 79 },
    }).adjusted,
  ).toBeNull();
});
test('operating lease balances never stack totals and components or mix filings', () => {
  const balance = (suffix: string, value: number) => ({
    ...fact('OperatingLeaseLiability' + suffix, value),
    start: undefined,
    url: 'sec',
  });
  const read = (...facts: ReturnType<typeof balance>[]) =>
    assembleBase(cik, [row], null, [], facts).lease.debt.value;
  const current = balance('Current', 10),
    long = balance('Noncurrent', 80);
  expect(read(current, long, balance('', 90))).toBe(90);
  expect(read(current, long, balance('', 91))).toBeNull();
  expect(read(current, { ...long, accn: '0000000001-25-000002' })).toBeNull();
});
test('prior TTM research matches both YTD cuts to the same historical filing', () => {
  const b = sample() as unknown as ValuationBaseline;
  const previous = {
    ...income,
    start: '2023-01-01',
    end: '2023-12-31',
    filed: '2024-02-01',
    accn: '0000000001-24-000001',
  };
  const prevRow = {
    ...row,
    periodStart: new Date(previous.start),
    periodEnd: new Date(previous.end),
    sources: { operatingIncome: { items: [previous] } },
  } as unknown as AnnualFinancial;
  const rd = (item: typeof income, v: number) => ({
    ...item,
    concept: 'us-gaap:ResearchAndDevelopmentExpense',
    val: v * 1e6,
    url: 'sec',
  });
  const now = {
    ...income,
    form: '10-Q',
    end: '2024-06-30',
    filed: '2024-07-16',
    accn: '0000000001-24-000002',
  };
  const comp = { ...now, start: previous.start, end: '2023-06-30' };
  const run = (other: typeof income) =>
    assembleBase(
      cik,
      [row, prevRow],
      b,
      [],
      [
        rd(previous, 30),
        rd(now, 20),
        rd(other, 10),
        ...ttm(income).items.map((f, i) => rd(f, [40, 25, 20][i])),
      ],
    );
  const result = run(comp);
  expect(result.research.map((x) => x.value)).toEqual([45, 40]);
  const extended = assembleBase(
    cik,
    [row],
    b,
    [],
    [
      rd(previous, 30),
      rd(now, 20),
      rd(comp, 10),
      ...ttm(income).items.map((f, i) => rd(f, [40, 25, 20][i])),
    ],
  );
  expect(extended.research).toEqual(result.research);
  expect(adjustBase(result, { capitalize: true, life: 1 }).adjusted).toBe(125);
  expect(
    adjustBase(run({ ...comp, accn: previous.accn }), {
      capitalize: true,
      life: 1,
    }).adjusted,
  ).toBeNull();
});

test('ten-year amortization uses an extra contiguous 10-K cohort without expanding ordinary history', () => {
  const annual = (year: number) => ({
    ...fact('ResearchAndDevelopmentExpense', year - 2000),
    url: 'sec',
    start: year + '-01-01',
    end: year + '-12-31',
    filed: year + 1 + '-02-01',
    accn: '0000000001-' + String(year + 1).slice(-2) + '-000001',
  });
  const facts = Array.from({ length: 12 }, (_, i) => annual(2024 - i));
  const run = (items: typeof facts) =>
    assembleBase(cik, [row], null, [], items);
  const complete = run(facts);
  expect(complete.history).toHaveLength(1);
  expect(complete.research.map((x) => x.value)).toEqual([
    24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14,
  ]);
  for (let life = 1; life <= 10; life++) {
    const r = adjustBase(complete, { capitalize: true, life });
    expect(r.rd?.amortization).toBe(24 - (life + 1) / 2);
    expect(r.adjusted).toBe(100 + (life + 1) / 2);
    expect(r.rd!.closing - r.rd!.opening).toBeCloseTo(r.rd!.change);
  }
  const ten = (items: typeof facts) =>
    adjustBase(run(items), { capitalize: true, life: 10 }).adjusted;
  expect(ten(facts.filter((x) => x.end !== '2014-12-31'))).toBeNull();
  expect(ten([...facts, { ...annual(2014), val: 0 }])).toBeNull();
  for (const patch of [
    { form: '10-Q' },
    { unit: 'EUR' },
    { start: '2014-04-01' },
    { filed: '2014-10-15' },
  ]) {
    expect(
      ten([...facts.slice(0, 10), { ...annual(2014), ...patch }]),
    ).toBeNull();
  }
});
test('targeted CompanyFacts supplement limits R&D to USD and the original filing cutoff', () => {
  const rd = fact('ResearchAndDevelopmentExpense', 0);
  const raw = {
    cik,
    facts: {
      'us-gaap': {
        ResearchAndDevelopmentExpense: {
          units: {
            USD: [rd, { ...rd, filed: '2025-02-02' }, { ...rd, form: '8-K' }],
            EUR: [{ ...rd, val: 99 }],
          },
        },
      },
    },
  };
  const result = valuationSupplement(raw, cik, income, [
    'ResearchAndDevelopmentExpense',
  ]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ val: 0, unit: 'USD', accn: rd.accn });
  expect(() => valuationSupplement(raw, '0000000002', income)).toThrow();
});

const money = (value: number | null) => ({ value, sources: [] });
test('tax-only inputs are not needed for EBIT and estimates cannot publish complete downstream effects', () => {
  const data = assembleBase(cik, [row], null, [], []);
  data.lease.expense = money(20);
  const points = [
    '2023-12-31',
    '2024-03-31',
    '2024-06-30',
    '2024-09-30',
    '2024-12-31',
  ].map((end, i) => ({
    end,
    debt: money(i === 4 ? 200 : 100),
    rate: money(0.04),
  }));
  data.lease.points = points;
  const run = () => adjustBase(data, { leaseEnabled: true });
  expect(run()).toMatchObject({
    adjusted: 104.5,
    leaseStatus: 'ebitOnly',
    effects: null,
    lease: {
      method: 'quarterly',
      change: 4.5,
      depreciation: 15.5,
      shield: null,
    },
  });
  data.lease.points = [points[0], points[4]];
  expect(run()).toMatchObject({
    adjusted: 106,
    lease: { method: 'endpoints', change: 6 },
  });
  points[4].rate = money(null);
  expect(run().adjusted).toBeNull();
  data.lease.depreciation = money(12);
  expect(run()).toMatchObject({
    adjusted: 108,
    lease: { method: 'actual', change: 8 },
  });
  data.lease.issue = '重分类';
  expect(run().adjusted).toBeNull();
  expect(adjustBase(data, {}).adjusted).toBe(100);
});
test('expense reclassification across comparative YTD blocks estimated interest', () => {
  const b = sample();
  const costs = b.ebit.items.map((f) => ({
    ...f,
    url: 'sec',
    concept: 'us-gaap:OperatingLeaseCost',
  }));
  const changed = { ...costs[2], val: 41e6, accn: '0000000001-24-000123' };
  const p = assembleBase(
    cik,
    [row],
    b as unknown as ValuationBaseline,
    [],
    [...costs, changed],
  );
  expect(p.lease.issue).toContain('分类');
  expect(adjustBase(p, { leaseEnabled: true }).adjusted).toBeNull();
});
test('only dedicated pure-unit operating rates and matching cash payments enter the supplement', () => {
  const units = { USD: [income], pure: [{ ...income, val: 0.041 }] };
  const raw = {
    cik,
    facts: {
      'us-gaap': {
        OperatingLeaseWeightedAverageDiscountRatePercent: { units },
        FinanceLeaseWeightedAverageDiscountRatePercent: { units },
        OperatingLeasePayments: { units },
      },
    },
  };
  const facts = valuationSupplement(raw, cik, income);
  expect(facts.map((x) => x.val)).toEqual([0.041, 100e6]);
});

test('cash capex and complete D&A must match every TTM filing, currency and sign', () => {
  const capex = ttm(fact('PaymentsToAcquirePropertyPlantAndEquipment', 20));
  const da = ttm(fact('DepreciationDepletionAndAmortization', 25));
  const depreciationAmortization = {
    ...da,
    policyVersion: 'depreciation-amortization-v1',
    items: da.items.map((x, i) => ({ ...x, coefficient: i === 2 ? -1 : 1 })),
  };
  const input = { ...sample(), capex, quality: { depreciationAmortization } };
  const compute = () =>
    adjustBase(base(input), { normalize: true, normalized: 75 });
  expect(compute()).toMatchObject({
    netCapex: -5,
    adjustedNetCapex: -5,
    adjusted: 75,
    netCapexStatus: 'reference',
  });
  depreciationAmortization.items[2].coefficient = 1;
  expect(compute().netCapex).toBeNull();
  depreciationAmortization.items[2].coefficient = -1;
  capex.items[1].unit = 'EUR';
  expect(compute().netCapex).toBeNull();
  capex.items[1].unit = 'USD';
  capex.items[1].accn = capex.items[2].accn = '0000000001-25-000099';
  expect(compute().netCapex).toBeNull();
});
test('research and operating leases adjust independent flows and both stocks only once', () => {
  const data = base(sample());
  const amount = (value: number | null) => ({ value, sources: [] });
  const balance = {
    end: '2024-06-30',
    accession: null,
    invested: 200,
    financingDebt: 50,
    excludesOperatingLeases: true,
  };
  data.period!.investment = {
    capex: amount(80),
    da: amount(30),
    approximate: false,
    opening: balance,
    closing: { ...balance, end: '2025-06-30', invested: 300 },
  };
  data.research = [amount(60), amount(40), amount(20)];
  data.lease = {
    ...data.lease,
    expense: amount(10),
    depreciation: amount(8),
    additions: amount(6),
    openingDebt: amount(20),
    debt: amount(25),
  };
  const draft = { leaseEnabled: true, capitalize: true, life: 2 };
  const r = adjustBase(data, draft);
  expect(r).toMatchObject({
    adjusted: 152,
    netCapex: 50,
    adjustedNetCapex: 78,
    rd: { opening: 50, closing: 80 },
    lease: { netInvestment: -2 },
    capital: {
      beginning: { invested: 270, financingDebt: 70 },
      ending: { invested: 405, financingDebt: 75 },
      average: 337.5,
    },
    effects: null,
  });
  balance.excludesOperatingLeases = false;
  data.lease.additions = amount(null);
  expect(adjustBase(data, draft)).toMatchObject({
    adjusted: 152,
    adjustedNetCapex: null,
    capital: {
      beginning: { invested: null, financingDebt: null },
      average: null,
    },
  });
  expect(adjustBase(data, { ...draft, leaseEnabled: false })).toMatchObject({
    adjustedNetCapex: 80,
    capital: { average: 315 },
  });
  expect(data.period!.investment.capex.value).toBe(80);
});
