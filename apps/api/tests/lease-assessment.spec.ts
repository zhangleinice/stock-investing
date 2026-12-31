import {
  adjustBase,
  assessLease,
  bookDebt,
  type BaseInputs,
} from '@company-research/shared';
import { leaseLiability } from '../src/modules/valuation/base-inputs';

const amt = (value: number | null) => ({ value, sources: [] });
const end = '2025-12-31',
  start = '2025-01-01',
  opening = '2024-12-31';
const debt = {
  end,
  accession: 'a',
  invested: 300,
  financingDebt: 120,
  excludesOperatingLeases: true,
};
function sample(): BaseInputs {
  return {
    kind: 'FY',
    reason: '',
    cik: '1',
    research: [amt(20), amt(10)],
    history: [],
    capitalInputs: {
      cik: '1',
      sic: null,
      sicDate: null,
      filing: { end, accession: 'a', filed: '2026-01-20', url: '', hash: null },
      debt,
      shareClasses: [],
      shareSource: null,
      issues: [],
    },
    period: {
      start,
      end,
      revenue: amt(500),
      ebit: amt(100),
      rd: amt(20),
      interestExpense: { ...amt(10), status: 'verified', reason: '' },
      investment: {
        opening: { ...debt, end: opening },
        closing: debt,
        capex: amt(30),
        da: amt(10),
        approximate: false,
      },
    },
    lease: {
      expense: amt(12),
      asset: amt(100),
      debt: amt(110),
      openingDebt: amt(90),
      financeDebt: amt(30),
      financeInterest: amt(3),
      additions: amt(30),
      payments: amt(25),
      points: [
        { end: opening, debt: amt(90), rate: amt(0.05) },
        { end, debt: amt(110), rate: amt(0.05) },
      ],
      review: {
        evidence: 'verified fixture',
        expenseScope: true,
        separateInvestment: true,
        financeIncluded: true,
        nwcExcludedBoth: true,
        movementOther: 10,
      },
    },
  };
}
test('six states, independent references, explicit tax shield and evidence gates', () => {
  const d = sample(),
    l = d.lease;
  expect(assessLease(d, null)).toMatchObject({
    eligibility: 'estimable',
    interest: 5,
    adoption: undefined,
  });
  expect(assessLease(d, 0).adoption?.shield).toBe(0);
  for (const key of [
    'expenseScope',
    'nwcExcludedBoth',
    'financeIncluded',
    'separateInvestment',
    'movementOther',
  ] as const) {
    const copy = sample();
    delete copy.lease.review![key];
    expect(assessLease(copy, 0.21).eligibility).toBe('partial');
  }
  l.issue = '重列';
  expect(assessLease(d, 0.21)).toMatchObject({
    eligibility: 'partial',
    interest: 5,
    adoption: undefined,
  });
  l.liabilityConflict = true;
  expect(assessLease(d, 0.21).eligibility).toBe('blocked');
  delete l.liabilityConflict;
  delete l.issue;
  l.depreciation = amt(7);
  l.review!.directShield = 1;
  expect(assessLease(d, null).eligibility).toBe('complete');
  d.lease = {
    expense: amt(null),
    debt: amt(null),
    openingDebt: amt(null),
    asset: amt(null),
    additions: amt(null),
  };
  expect(assessLease(d, 0.21).eligibility).toBe('missing');
  d.lease = {
    expense: amt(0),
    debt: amt(0),
    openingDebt: amt(0),
    asset: amt(0),
    additions: amt(0),
    review: { unnecessary: true, evidence: 'explicit' },
  };
  expect(assessLease(d, null).eligibility).toBe('unnecessary');
});
test('one increment per obligation and investment, tax and scope invalidation', () => {
  const d = sample(),
    a = assessLease(d, 0.21);
  expect(a.scopeKey).not.toBe(assessLease(d, 0.22).scopeKey);
  const r = adjustBase(d, {
    leaseEnabled: true,
    lease: a.adoption,
    capitalize: true,
    life: 1,
  });
  expect(r).toMatchObject({
    adjusted: 115,
    adjustedNetCapex: 53,
    leaseStatus: 'reconciled',
    effects: {
      operatingTaxIncrease: 1.05,
      interestChange: 5,
      financingDebtChange: 110,
      netCapexChange: 33,
    },
    capital: { ending: { invested: 430, financingDebt: 230 } },
  });
  expect(bookDebt(d.capitalInputs, 'disabled')?.value).toBe(120);
  expect(
    bookDebt(d.capitalInputs, r.leaseStatus, { ...debt, ...r.capital.ending })
      ?.value,
  ).toBe(230);
  d.period!.ebit = amt(-1);
  expect(assessLease(d, 0.21).ratios[1]).toBeNull();
});
test('same filing interval check needs actual precision, no fixed tolerance', () => {
  const facts = [15954, 3209, 12744].map((v, i) => ({
    concept:
      'us-gaap:OperatingLeaseLiability' + ['', 'Current', 'Noncurrent'][i],
    val: v * 1e6,
    decimals: '-6',
    end,
    accn: 'a',
    filed: '2026-01-20',
    url: '',
  }));
  expect(leaseLiability(facts, end).amount.value).toBe(15954);
  expect(
    leaseLiability(
      facts.map((x) => ({ ...x, decimals: undefined })),
      end,
    ).conflict,
  ).toBe(true);
  facts[0].val += 1e6;
  expect(leaseLiability(facts, end).conflict).toBe(true);
  facts[0].val -= 1e6;
  facts[1].accn = 'b';
  expect(leaseLiability(facts, end).conflict).toBe(true);
});
