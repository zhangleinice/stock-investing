import {
  equityAdjustments,
  type AdjustmentDraft,
  forecastCashFlows,
  operatingAssets,
  type StableAssumptions,
  type ForecastAssumptions,
  type TerminalInput,
  debtCost,
  bookDebt,
  calculateWacc,
  discountedDebt,
  initialDebtMarket,
  type WaccInputs,
  initialDebtDraft,
  suggestedRatingClass,
  type BasePeriod,
  type DebtInputs,
  type ValuationFact,
  type RatingTables,
} from '@company-research/shared';
import { matchedInterest } from '../src/modules/valuation/interest-expense';
const cik = '0000000001';
const concept = 'us-gaap:InterestExpenseNonoperating';
const fy = {
  start: '2024-01-01',
  end: '2024-12-31',
  accn: '0000000001-25-000001',
  form: '10-K',
  filed: '2025-02-02',
  val: 736e6,
  concept,
  unit: 'USD',
  url: '',
};
const ytd = {
  ...fy,
  start: '2025-01-01',
  end: '2025-09-30',
  accn: '0000000001-25-000002',
  form: '10-Q',
  filed: '2025-10-28',
  val: 2778e6,
};
const prior = { ...ytd, start: fy.start, end: '2024-09-30', val: 438e6 };
const items = [fy, ytd, prior];
const cached: ValuationFact = {
  concept,
  items,
  start: '2024-10-01',
  end: ytd.end,
  value: 3076e6,
};
const amount = { value: null, sources: [] };
const period: BasePeriod = {
  start: cached.start!,
  end: ytd.end,
  revenue: amount,
  rd: amount,
  ebit: {
    value: 156976,
    sources: items.map((i) => ({
      ...i,
      concept: 'us-gaap:OperatingIncomeLoss',
    })),
  },
};
const expense = matchedInterest(cik, period, cached, []);
const bands = [
  { lower: -100000, upper: 0.2, rating: 'D2/D', spread: 0.19, row: 19 },
  { lower: 4.25, upper: 5.49999, rating: 'A2/A', spread: 0.0078, row: 30 },
  { lower: 6.5, upper: 8.499999, rating: 'Aa2/AA', spread: 0.0055, row: 32 },
  { lower: 8.5, upper: 100000, rating: 'Aaa/AAA', spread: 0.004, row: 33 },
];
const title = { title: '', lowerLabel: '', upperLabel: '', range: '', bands };
const data: RatingTables = {
  large: title,
  smaller: {
    ...title,
    bands: bands.map((b) => ({ ...b, lower: b.row === 33 ? 12.5 : b.lower })),
  },
  financial: title,
};
function sample(): DebtInputs {
  return {
    cik,
    period: { ...period, interestExpense: expense },
    asOf: '2026-12-29',
    ratings: {
      key: 'ratingSpreads',
      version: 'v1',
      data,
      status: 'ready',
      source: { url: 'source' },
    } as DebtInputs['ratings'],
    draft: { ...initialDebtDraft, synthetic: { category: 'large' } },
    rf: 0.0504,
    taxShield: 0.21,
    adjustment: { adjusted: 156976, leaseStatus: 'disabled', effects: null },
    leaseScopeMatched: false,
    debtFree: false,
  };
}
function approve(i: DebtInputs) {
  const result = debtCost(i);
  if (i.draft.method !== 'ytm')
    i.draft[i.draft.method].approval = result.approvalKey ?? undefined;
  return debtCost(i);
}
test('FY and TTM select independent same-filing legs, remove duplicate aliases, reject conflicts', () => {
  expect(expense.value).toBe(3076);
  expect(
    matchedInterest(
      cik,
      {
        ...period,
        start: fy.start,
        end: fy.end,
        ebit: { ...period.ebit, sources: period.ebit.sources.slice(0, 1) },
      },
      cached,
      [],
    ).value,
  ).toBe(736);
  expect(matchedInterest(cik, period, undefined, items).value).toBe(3076);
  expect(
    matchedInterest(
      cik,
      period,
      cached,
      items.map((i) => ({ ...i, concept: 'us-gaap:InterestExpense' })),
    ).value,
  ).toBe(3076);
  expect(matchedInterest(cik, period, cached, [{ ...fy, val: 1 }]).status).toBe(
    'conflict',
  );
  expect(matchedInterest(cik, period, { ...cached, value: 5 }, []).status).toBe(
    'conflict',
  );
});
test('reject unmatched period, accession, unit, company, dimensions and debt-only amounts', () => {
  for (const patch of [
    { accn: fy.accn },
    { filed: fy.filed },
    { form: '10-K' },
    { unit: 'EUR' },
    { end: ytd.end },
    { cik: '0000000002' },
    { dimensions: { class: 'A' } },
    { concept: 'us-gaap:InterestExpenseDebt' },
    { concept: 'us-gaap:InterestPaid' },
  ]) {
    expect(
      matchedInterest(
        cik,
        period,
        { ...cached, items: [fy, ytd, { ...prior, ...patch }] },
        [],
      ).value,
    ).toBeNull();
  }
});
test('spread adoption keyed to input, not shared tax and risk-free assumptions', () => {
  const i = sample();
  expect(debtCost(i).preTaxKd).toBeNull();
  expect(approve(i)).toMatchObject({
    rating: 'Aaa/AAA',
    status: 'ready',
    interestCoverage: 156976 / 3076,
  });
  expect(debtCost(i).afterTaxKd).toBeCloseTo(0.042976, 8);
  expect(debtCost({ ...i, taxShield: null })).toMatchObject({
    status: 'partial',
    afterTaxKd: null,
  });
  expect(debtCost({ ...i, taxShield: 0, rf: 0.04 }).afterTaxKd).toBeCloseTo(
    0.044,
  );
  expect(debtCost({ ...i, rf: null }).rating).toBe('Aaa/AAA');
  expect(debtCost({ ...i, cik: '0000000002' }).preTaxKd).toBeNull();
  if (i.ratings?.data) i.ratings.version = 'v2';
  expect(debtCost(i).preTaxKd).toBeNull();
  approve(i);
  i.adjustment.adjusted = 156975;
  expect(debtCost(i).preTaxKd).toBeNull();
});
test('ICR uses raw boundary and loss requires explicit distress approval', () => {
  const i = sample();
  i.period!.interestExpense = { ...expense, value: 1 };
  i.adjustment.adjusted = 8.4999999;
  expect(approve(i).rating).toBe('Aa2/AA');
  i.adjustment.adjusted = 8.5;
  expect(approve(i).rating).toBe('Aaa/AAA');
  i.adjustment.adjusted = -10;
  expect(debtCost(i).distressed).toBe(true);
  expect(approve(i).preTaxKd).toBeNull();
  i.draft.synthetic.distress = debtCost(i).approvalKey!;
  expect(approve(i).preTaxKd).toBeCloseTo(0.2404);
  for (const value of [null, 0, -1]) {
    i.period!.interestExpense.value = value;
    expect(approve(i).rating).toBeNull();
  }
});
test('finance leases already included; only add reconciled incremental operating lease interest once', () => {
  const i = sample();
  i.adjustment.leaseStatus = 'ebitOnly';
  expect(approve(i).interestCoverage).toBeNull();
  i.adjustment.leaseStatus = 'reconciled';
  i.adjustment.effects = {
    interestChange: 10,
    financingDebtChange: 50,
    netCapexChange: 0,
    openingCapitalChange: 0,
    closingCapitalChange: 50,
    operatingTaxIncrease: 0,
    taxBase: 156976,
  };
  i.adjustment.adjusted = 156986;
  expect(approve(i).preTaxKd).toBeNull();
  i.leaseScopeMatched = true;
  expect(approve(i).interestCoverage).toBe(156986 / 3086);
});
test('KO category, financial limitations, debt free and missing market cap', () => {
  const i = sample();
  i.adjustment.adjusted = 15337;
  i.period!.interestExpense = { ...expense, value: 1529 };
  expect(approve(i).rating).toBe('Aaa/AAA');
  i.draft.synthetic.category = 'smaller';
  expect(approve(i).afterTaxKd).toBeCloseTo(0.044161);
  i.draft.synthetic.category = 'financial';
  expect(approve(i).rating).toBeNull();
  expect(debtCost({ ...i, debtFree: true }).status).toBe('notApplicable');
  expect(suggestedRatingClass('2080', null)).toBeUndefined();
  expect(suggestedRatingClass('6020', 6000)).toBe('financial');
  expect(suggestedRatingClass('2080', 5000)).toBe('large');
});
test('manual actual and YTM work without SEC interest; no double spread, no implicit tax', () => {
  const i = sample();
  i.period = null;
  i.draft.method = 'actual';
  i.draft.actual = {
    ...i.draft.actual,
    symbol: 'A',
    date: '2026-12-23',
    basis: 'test issuer',
  };
  expect(approve(i).afterTaxKd).toBeCloseTo(0.045978);
  i.draft.actual.agency = 'Moody’s';
  expect(approve(i).preTaxKd).toBeNull();
  i.draft.actual.symbol = 'A2';
  expect(approve(i).preTaxKd).toBeCloseTo(0.0582);
  i.ratings = undefined;
  i.rf = null;
  i.draft.method = 'ytm';
  i.draft.ytm = { rate: 0.06, date: '2026-12-30', basis: 'test bond' };
  expect(debtCost(i).preTaxKd).toBeNull();
  i.draft.ytm.date = '2026-12-29';
  expect(debtCost(i).afterTaxKd).toBeCloseTo(0.0474);
});

test('generic expenses require proof of a separate gross line on all terms', () => {
  const generic = items.map((x) => ({
    ...x,
    concept: 'us-gaap:InterestExpense',
  }));
  expect(matchedInterest(cik, period, undefined, generic).status).toBe(
    'scopeUnknown',
  );
  expect(
    matchedInterest(
      cik,
      period,
      undefined,
      generic.map((x) => ({ ...x, grossInterestLine: true })),
    ).value,
  ).toBe(3076);
});
test('stale status and new class invalidate confirmation; mixed rating spreads need an explicit table', () => {
  const i = sample();
  approve(i);
  if (!i.ratings?.data) throw Error('missing test table');
  i.ratings.status = 'stale';
  expect(debtCost(i).preTaxKd).toBeNull();
  expect(approve(i).preTaxKd).toBeCloseTo(0.0544);
  i.draft.synthetic.category = 'smaller';
  expect(debtCost(i).preTaxKd).toBeNull();
  i.ratings.data = {
    ...data,
    financial: { ...title, bands: bands.map((x) => ({ ...x, spread: 0.008 })) },
  };
  i.draft.method = 'actual';
  i.draft.actual = {
    ...initialDebtDraft.actual,
    symbol: 'A',
    basis: 'issuer',
    date: '2026-12-10',
  };
  expect(approve(i).preTaxKd).toBeNull();
  i.draft.actual.category = 'financial';
  expect(approve(i).preTaxKd).toBeCloseTo(0.0584);
});

function waccSample(value: number | null = 106454): WaccInputs {
  const debt = sample();
  const end = ytd.end,
    accession = ytd.accn;
  const capital: NonNullable<WaccInputs['capital']> = {
    cik,
    sic: null,
    sicDate: null,
    issues: [],
    filing: { end, accession, filed: ytd.filed, url: '', hash: 'sample' },
    shareSource: 'cover',
    shareClasses: [
      {
        classId: 'common',
        member: null,
        label: '普通股',
        context: 'cover',
        asOf: end,
        rawShares: 7426194552,
        sharesMillions: 7426.194552,
        scale: 0,
        decimals: '0',
        estimateRequired: false,
      },
    ],
    debt: {
      end,
      accession,
      financingDebt: value,
      invested: null,
      excludesOperatingLeases: true,
    },
  };
  debt.period!.interestExpense = { ...expense, value: 3223 };
  debt.draft = {
    ...debt.draft,
    actual: {
      ...debt.draft.actual,
      symbol: 'AAA',
      date: debt.asOf,
      basis: 'issuer',
    },
    ytm: { date: debt.asOf, basis: 'bond', rate: 0.0544 },
  };
  return {
    capital,
    prices: {
      common: { price: 400, priceDate: debt.asOf, kind: 'manual', basis: '' },
    },
    bookApproval: bookDebt(capital, 'disabled')?.key ?? '',
    market: { ...initialDebtMarket },
    beta: { method: 'bottomUp', value: 1.2481994174665423 },
    erp: 0.0397,
    crp: false,
    debt,
  };
}
test('all Beta, Kd and debt methods use the same financing ledger and one tax shield', () => {
  for (const method of ['synthetic', 'actual', 'ytm'] as const) {
    const i = waccSample();
    i.debt.draft.method = method;
    if (method !== 'ytm')
      i.debt.draft[method].approval = calculateWacc(i).cost.approvalKey!;
    const book = calculateWacc(i);
    expect(book.wacc).toBeCloseTo(0.099336636, 8);
    expect(book.afterTaxKd).toBeCloseTo(0.042976, 8);
    i.market = {
      ...i.market,
      years: 6.5,
      termScope: book.scopeKey,
      amount: 92702.59528658778,
      date: i.debt.asOf,
      basis: 'independent',
      confirmation: book.scopeKey,
    };
    for (const beta of ['bottomUp', 'manual'] as const) {
      i.beta.method = beta;
      for (const m of ['book', 'discounted', 'manual'] as const) {
        i.market.method = m;
        const r = calculateWacc(i);
        expect(r.status).toBe('ready');
        expect(r.debtWeight! + r.equityWeight!).toBeCloseTo(1, 12);
        expect(r.wacc).toBeCloseTo(
          r.ke! * r.equityWeight! + 0.042976 * r.debtWeight!,
          12,
        );
        if (beta === 'manual') expect(r.betaL).toBe(i.beta.value);
        else if (m !== 'book') expect(r.wacc).toBeCloseTo(0.099413911, 8);
      }
    }
    i.market.method = 'discounted';
    i.debt.taxShield = null;
    expect(calculateWacc(i).debtValue).toBeCloseTo(92702.5953, 3);
    expect(calculateWacc(i).wacc).toBeNull();
    i.debt.period!.end = '2024-12-31';
    expect(calculateWacc(i).interest).toBeNull();
  }
});
test('unknown debt, independent full price, special capital, stale scope and zero debt', () => {
  const i = waccSample(null);
  i.debt.draft.method = 'ytm';
  const r = calculateWacc(i);
  expect(r.wacc).toBeNull();
  i.market = {
    ...i.market,
    method: 'manual',
    amount: 0,
    date: i.debt.asOf,
    basis: 'full',
    confirmation: r.scopeKey,
  };
  expect(calculateWacc(i).wacc).toBeNull();
  i.market.amount = 42000;
  expect(calculateWacc(i).status).toBe('ready');
  i.capital!.debtReferences = {
    special: 'preferred',
    sources: [],
    fairValue: 35398,
    years: null,
  };
  expect(calculateWacc(i)).toMatchObject({
    status: 'review',
    wacc: null,
    debtValue: 42000,
  });
  delete i.capital!.debtReferences;
  i.debt.adjustment.leaseStatus = 'ebitOnly';
  expect(calculateWacc(i).debtValue).toBeNull();
  i.debt.adjustment.leaseStatus = 'disabled';
  i.capital!.filing!.hash = 'new';
  expect(calculateWacc(i).wacc).toBeNull();
  const free = waccSample(0);
  free.debt.taxShield = null;
  const x = calculateWacc(free);
  expect(x).toMatchObject({
    status: 'ready',
    wacc: x.ke,
    equityWeight: 1,
    debtWeight: 0,
    afterTaxKd: null,
  });
});
test('bond annuity supports fractional years and stable zero rate limit', () => {
  for (const k of [0, 1e-16])
    expect(discountedDebt(100, 5, k, 2.5)).toBeCloseTo(112.5, 10);
  for (const n of [0, -1, null, Infinity])
    expect(discountedDebt(100, 5, 0.05, n)).toBeNull();
  expect(discountedDebt(100, null, 0.05, 2)).toBeNull();
  expect(discountedDebt(100, 0, 0.05, 2)).toBeCloseTo(100 / 1.05 ** 2);
});

const security: import('@company-research/shared').Security = {
  id: 'P',
  ticker: 'P',
  title: 'Preferred',
  kind: 'permanent',
  quantityDate: ytd.end,
  ratio: 1,
  issued: null,
  outstanding: 2,
  rate: 0.06,
  annualDividend: 3,
  liquidation: 50,
  sources: [{ filed: ytd.filed, hash: 'p', url: 'test' }],
};
function securitiesCase() {
  const i = waccSample(100);
  i.debt.draft.method = 'ytm';
  i.debt.draft.ytm.rate = 0.05;
  i.debt.taxShield = 0.2;
  i.debt.rf = 0.05;
  i.erp = 0.05;
  i.capital!.shareClasses[0].sharesMillions = 2;
  i.beta = { method: 'manual', value: 1 };
  i.capital!.specialSecurities = [{ ...security }];
  i.special = { prices: { P: { price: 50 } } };
  return i;
}
function accept(i: WaccInputs) {
  i.special!.confirmation = calculateWacc(i).securities.key;
  return calculateWacc(i);
}
test('perpetual dividends have no shield, beta uses gross preferred leverage even without debt', () => {
  const i = securitiesCase();
  expect(calculateWacc(i).wacc).toBeNull();
  const result = accept(i);
  expect(result.wacc).toBeCloseTo(0.09, 12);
  expect(result.preferredClaims).toBe(100);
  expect(result.securityResults[0].cost).toBe(0.06);
  i.beta.method = 'bottomUp';
  expect(accept(i).betaL).toBeCloseTo(1.225, 12);
  i.capital!.debt!.financingDebt = 0;
  i.bookApproval = bookDebt(i.capital, 'disabled')!.key;
  i.debt.taxShield = null;
  expect(accept(i).betaL).toBe(1.125);
  expect(accept(i).debtContribution).toBe(0);
});
test('one issuer, two mandatory series, exact 4D case and invalidation', () => {
  const i = waccSample(129823);
  i.capital!.shareClasses[0].sharesMillions = 1;
  i.prices.common.price = 3580337.45;
  i.prices.common.priceDate = '2026-12-24';
  i.beta.value = 0.961700999;
  i.debt.draft.method = 'ytm';
  i.capital!.debtReferences = {
    special: 'preferred',
    years: null,
    sources: [],
    fairValue: null,
  };
  i.capital!.specialSecurities = ['M', 'N'].map((id) => ({
    ...security,
    kind: 'mandatory',
    id,
    issued: 192.5,
    outstanding: null,
    ratio: 0.05,
    conversion: {
      terms: 'test',
      min: 2,
      max: 3,
      underlying: 'A',
      date: '2029-05-15',
    },
  }));
  i.special = { prices: { M: { price: 43.74 }, N: { price: 43.07 } } };
  const r = accept(i);
  expect(r.wacc).toBeCloseTo(0.08804162862, 10);
  expect(r.equityBase).toBeCloseTo(3597048.375, 6);
  expect(r.specialWeight).toBeCloseTo(0.0044839017, 9);
  expect(r.preferredClaims).toBeCloseTo(16710.925);
  expect(r.debtClaims).toBe(129823);
  expect(r.estimated).toBe(true);
  i.special.prices.M.price = null;
  expect(accept(i).wacc).toBeNull();
  i.special.prices.M.price = 43.74;
  accept(i);
  i.prices.common.priceDate = '2026-12-25';
  expect(calculateWacc(i).status).toBe('review');
  i.capital!.specialSecurities[0].conversion!.date = '2026-12-24';
  expect(accept(i).wacc).toBeNull();
});
test('split whole bond once, invalidate negative option, overlapping principal and unsupported terms', () => {
  const i = securitiesCase();
  i.capital!.specialSecurities![0].kind = 'convertibleBond';
  const q = (i.special!.prices.P = {
    price: 110,
    basis: 'audited schedule',
    yieldRate: 0.05,
    includedBook: 100,
    schedule: '2027-12-29 105',
  });
  const r = accept(i);
  expect(r.debtValue).toBe(100);
  expect(r.debtClaims).toBe(110);
  expect(r.conversionOptionValue).toBe(10);
  expect(r.totalCapital).toBe(910);
  q.price = 95;
  expect(accept(i).wacc).toBeNull();
  q.price = 110;
  q.includedBook = 120;
  expect(accept(i).wacc).toBeNull();
  q.includedBook = 100;
  q.schedule = '2027-02-30 105';
  expect(accept(i).wacc).toBeNull();
});

describe('§12.13.8 terminal value and year-end PV', () => {
  const stable: StableAssumptions = {
    mode: 'independent',
    growth: 0.025,
    roic: 0.1,
    operatingTaxRate: 0.25,
    leveredBeta: 1,
    preTaxKd: 0.0544,
    debtWeight: 0.2,
  };
  const common = { years: 5, operatingTaxRate: 0.2 };
  const model1 = {
    ...common,
    model: 'reinvestmentDriven' as const,
    reinvestmentRate: 0.4,
    incrementalRoic: 0.15,
  };
  const model2 = {
    ...common,
    model: 'efficiency' as const,
    reinvestmentRate: 0.4,
    initialRoic: 0.15,
    targetRoic: 0.2,
    transitionYears: 5,
  };
  const model3 = {
    ...common,
    model: 'revenue' as const,
    revenueGrowth: 0.06,
    targetMargin: 0.3,
    transitionYears: 5,
    salesToCapital: 2,
  };
  function input(
    assumptions: ForecastAssumptions = model1,
    ebit = 156976,
    revenue = 471098,
    wacc = 0.08804162862254193,
  ): TerminalInput {
    const i = waccSample();
    i.debt.draft.method = 'ytm';
    const capital = calculateWacc(i);
    const base = {
      end: ytd.end,
      revenue,
      ebit,
      taxRate: 0.2,
      nopat: ebit * 0.8,
    };
    return {
      forecast: forecastCashFlows(base, assumptions),
      assumptions,
      end: base.end,
      capital: { ...capital, wacc },
    };
  }
  for (const [company, ebit, revenue, wacc, expected] of [
    [
      'AAPL',
      158063,
      478834,
      0.1026777416602176,
      [1681208.63, 2269603.81, 1693440.74],
    ],
    [
      'GOOGL',
      156976,
      471098,
      0.08804162862254193,
      [1775252.56, 2398631.6, 1769621.44],
    ],
    [
      'MSFT',
      163191,
      346445,
      0.09933663605693109,
      [1760067.33, 2376534.01, 1314427.23],
    ],
    [
      'KO',
      15337,
      51054,
      0.07175000603623799,
      [185925.36, 251448.96, 202426.92],
    ],
  ] as const) {
    [model1, model2, model3].forEach((model, j) =>
      test(company + ' ' + model.model, () => {
        const v = operatingAssets(input(model, ebit, revenue, wacc), stable);
        expect(v.terminal.cost.wacc).toBeCloseTo(0.0806752, 10);
        expect(v.operatingAssetValue).toBeCloseTo(expected[j], 2);
        expect(v.rows).toHaveLength(5);
        expect(
          v.rows.reduceRight(
            (pv, y) => (pv + y.fcff) / (1 + wacc),
            v.terminal.terminalValue!,
          ),
        ).toBeCloseTo(v.operatingAssetValue!, 7);
      }),
    );
  }

  test('6A confirmed amounts, stale controls, unavailable upstream and page replay', () => {
    const t = input();
    t.capital.debtClaims = 129823;
    t.capital.preferredClaims = 16710.925;
    const v = { ...operatingAssets(t, stable) };
    const draft: AdjustmentDraft = {};
    const run = () => equityAdjustments(cik, v, undefined, draft);
    expect(run().common).toBeNull();
    const amounts = {
      cash: 56334,
      securities: 208764,
      holdings: 135230,
      nci: 6900,
      otherLiabilities: 13807,
    };
    for (const r of run().rows) {
      const amount = amounts[r.key as keyof typeof amounts];
      draft[r.key] = {
        mode: amount === undefined ? 'none' : 'manual',
        amount,
        basis: 'verified scenario',
        confirmedAgainst: r.fingerprint,
      };
    }
    expect(run().common).toBeCloseTo(2008339.63, 2);
    expect(run().deductions).toBeCloseTo(167240.925, 4);
    v.operatingAssetValue = 1761630.65;
    expect(run().common).toBeCloseTo(1994717.725, 5);
    draft.cash!.amount = -1;
    expect(run().common).toBeNull();
    expect(v.operatingAssetValue).toBe(1761630.65);
    draft.cash!.amount = 0;
    expect(run().additions).toBe(343994);
    t.capital.debtClaims = 110;
    expect(run().deductions).toBeCloseTo(37527.925, 4);
    t.capital.status = 'review';
    expect(run().common).toBeNull();
    expect(run().operating).toBeNull();
    expect(equityAdjustments('other', v, undefined, draft).rows[0].stale).toBe(
      true,
    );
  });
  test('tax reset, independent and linked, partial states', () => {
    const i = input();
    const v = operatingAssets(i, stable);
    expect(v.terminal.nopat).toBeCloseTo(161490.77);
    expect(v.terminal.terminalValue).toBeCloseTo(2175440.41);
    expect(v.terminalShare).toBeCloseTo(0.80363619, 7);
    expect(
      operatingAssets(i, { ...stable, mode: 'linked' }).operatingAssetValue,
    ).toBeCloseTo(1608547.34);
    i.capital.status = 'incomplete';
    expect(operatingAssets(i, stable)).toMatchObject({
      terminal: { terminalValue: v.terminal.terminalValue },
      operatingAssetValue: null,
      explicitPV: null,
    });
    expect(
      operatingAssets(i, { ...stable, mode: 'linked' }).terminal.terminalValue,
    ).toBeNull();
  });
  test('one-year terminal and last cash flow share a discount date, no cross-period reuse', () => {
    const i = input(
      { ...model1, years: 1, reinvestmentRate: 0.5, incrementalRoic: 0.1 },
      100,
      500,
      0.088,
    );
    const a = {
      ...stable,
      growth: 0.02,
      operatingTaxRate: 0.2,
      leveredBeta: 1,
      debtWeight: 0.4,
      preTaxKd: 0.0625,
      shieldOverride: 0.2,
    };
    // 10% equity with 60% weight and 5% after-tax debt with 40% weight.
    i.capital.inputs.debt.rf = 0.04;
    i.capital.inputs.erp = 0.06;
    const first = operatingAssets(i, a);
    expect(first.terminal.terminalValue).toBeCloseTo(1142.4, 8);
    expect(first.operatingAssetValue).toBeCloseTo(1088.6);
    i.capital.wacc = 0.09;
    expect(operatingAssets(i, a).operatingAssetValue).toBeCloseTo(1086.61);
    const neutral = operatingAssets(i, { ...a, roic: 0.08 });
    expect(neutral.terminal.terminalValue).toBeCloseTo(85.68 / 0.08, 8);
    i.end = '2020-01-01';
    expect(operatingAssets(i, a).operatingAssetValue).toBeNull();
  });
  test('transitions, loss, preview and partial rows', () => {
    for (const m of [model2, model3]) {
      const v = operatingAssets(input({ ...m, transitionYears: 8 }), stable);
      expect(v.terminal.issue).toContain('3 年');
      expect(v.explicitPV).not.toBeNull();
      expect(v.terminalPV).toBeNull();
    }
    expect(
      operatingAssets(
        input({ ...model2, targetRoic: 0.15, transitionYears: 8 }),
        stable,
      ).status,
    ).toBe('ready');
    expect(
      operatingAssets(input({ ...model3, targetMargin: -0.1 }), stable)
        .terminalPV,
    ).toBeNull();
    expect(
      operatingAssets(input({ ...model3, revenueGrowth: -0.01 }), stable).rows,
    ).toHaveLength(0);
    const i = input();
    i.forecast.rows.pop();
    expect(operatingAssets(i, stable).explicitPV).toBeNull();
  });
  test('boundaries, g confirmation, negative FCFF and no-debt target', () => {
    const i = input();
    const run = (p: Partial<StableAssumptions>) =>
      operatingAssets(i, { ...stable, ...p });
    for (const p of [
      { growth: -0.01 },
      { growth: 0.0806752 },
      { growth: 0.09 },
      { growth: 0.11 },
      { roic: 0 },
      { roic: 0.01 },
      { operatingTaxRate: 1 },
      { debtWeight: 1 },
      { debtWeight: -1 },
      { roic: NaN },
      { preTaxKd: Infinity },
    ])
      expect(run(p).terminalPV).toBeNull();
    expect(run({ growth: 0 }).terminal.rate).toBe(0);
    expect(run({ roic: 0.025 }).terminalPV).toBe(0);
    const high = run({ growth: 0.055 });
    expect(high.terminalPV).toBeNull();
    expect(
      run({ growth: 0.055, growthApproval: high.terminal.growthKey })
        .terminalPV,
    ).not.toBeNull();
    expect(
      run({ growth: 0.056, growthApproval: high.terminal.growthKey })
        .terminalPV,
    ).toBeNull();
    expect(
      run({ debtWeight: 0, preTaxKd: null }).terminal.cost.wacc,
    ).toBeCloseTo(0.0901);
    const negative = input({ ...model1, reinvestmentRate: 1.1 });
    expect(operatingAssets(negative, stable).terminalShare).toBeCloseTo(
      1.03503449,
      7,
    );
    expect(
      operatingAssets(negative, { ...stable, roic: 0.025 }).terminalShare,
    ).toBeNull();
  });
  test('permanent preferred cannot silently disappear, shield applies only to debt', () => {
    const i = input();
    const s = securitiesCase();
    i.capital = accept(s);
    const a = { ...stable, preferred: { P: { weight: 0.1, kp: 0.06 } } };
    const v = operatingAssets(i, a);
    expect(v.operatingAssetValue).toBeNull();
    const approval = v.terminal.cost.structureKey;
    expect(
      operatingAssets(i, { ...a, structureApproval: approval }).terminal.cost
        .wacc,
    ).toBeCloseTo(0.1 * 0.7 + 0.0544 * 0.8 * 0.2 + 0.006, 9);
    expect(
      operatingAssets(i, { ...stable, structureApproval: approval }).terminalPV,
    ).toBeNull();
    s.market.special = true;
    i.capital = accept(s);
    expect(
      operatingAssets(i, { ...a, structureApproval: approval }).terminalPV,
    ).toBeNull();
  });
});
