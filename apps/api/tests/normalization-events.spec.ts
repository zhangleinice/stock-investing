import { normalizationCoverage } from '../src/modules/valuation/normalization-events';
import type { BasePeriod } from '@company-research/shared';
const f = {
  cik: '0000000001',
  accessionNumber: 'a',
  sourceUrl: 'https://www.sec.gov/a',
  formType: '10-Q' as const,
  reportDate: '2026-06-30',
  filingDate: '2026-07-20',
  primaryDocument: 'a.htm',
  items: null,
};
const fact = {
  accn: 'a',
  filed: f.filingDate,
  url: f.sourceUrl,
  start: '2026-04-01',
  end: f.reportDate,
  concept: 'us-gaap:LitigationSettlementExpense',
  val: 8000000,
};
const p: BasePeriod = {
  start: '2025-07-01',
  end: f.reportDate,
  ebit: { value: 120, sources: [fact] },
  revenue: { value: 500, sources: [] },
  rd: { value: null, sources: [] },
};
const text =
  'In the second quarter of 2026, we accrued $100 million in legal charges for a lawsuit brought against us by Sample. The principal damages of $80 million were accrued in general and administrative expenses and accrued interest and costs of $20 million was recognized in other income (expense), net.';
const notes = {
  source: { url: f.sourceUrl, accession: 'a', filed: f.filingDate },
  end: f.reportDate,
  lines: [text],
};
test('only separately identified operating damages can be added, once', () => {
  const read = (lines: string[]) =>
    normalizationCoverage(p, [{ ...notes, lines }], [], [f], []).events;
  expect(read([text, text])).toMatchObject([
    { amount: 100, ebitAmount: 80, direction: 'add' },
  ]);
  expect(
    read([text, text.replace('$80', '$79').replace('$20', '$21')])[0]
      ?.direction,
  ).toBeUndefined();
  expect(
    read([text.replace('$20', '$1'), text.replace('2026', '2025')]),
  ).toEqual([]);
  expect(
    normalizationCoverage(
      p,
      [notes],
      [],
      [{ ...f, filingDate: '2026-08-01' }],
      [],
    ).events,
  ).toEqual([]);
});
test('balances, settlements, overlapping quarters and payments are not automatic addbacks', () => {
  const facts = [
    fact,
    fact,
    { ...fact, start: '2026-01-01' },
    { ...fact, concept: 'us-gaap:LossContingencyAccrualPayments' },
    {
      ...fact,
      start: undefined,
      concept: 'us-gaap:LossContingencyAccrualAtCarryingValue',
    },
  ];
  const result = normalizationCoverage(p, [], facts, [f], []);
  expect(result.research).toBe(0);
  expect(result.events).toHaveLength(3);
  expect(result.events.every((e) => !e.direction)).toBe(true);
});
test('cached research must match filing and publication, never qualifies by itself', () => {
  const row = {
    id: '1',
    summaryJson: {
      identity: f,
      status: 'READY',
      blocks: {
        performance: {
          status: 'VALID',
          data: [{ kind: 'fact', text: '诉讼和解费用' }],
        },
      },
    },
    accessionNumber: 'a',
    filingDate: f.filingDate,
    filingType: f.formType,
  };
  const result = normalizationCoverage(
    p,
    [],
    [],
    [f],
    [{ ...row, filingType: '10-K' }, row, row],
  );
  expect(result.research).toBe(1);
  expect(result.events).toMatchObject([{ amount: null, ebitAmount: null }]);
});
