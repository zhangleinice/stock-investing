import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  bookDebt,
  businessBeta,
  capitalStructure,
  costOfEquity,
  type CapitalInputs,
  type EquityPrice,
  type IndustryBeta,
} from '@company-research/shared';
import { readShareClasses } from '../src/modules/valuation/share-classes';
import type { SecFilingDocument } from '../src/modules/sec/sec-filings.service';

const cik = '0000000001',
  end = '2026-09-30',
  filed = '2026-10-29',
  accession = '0000000001-26-000001';
const fact = (
  id: string,
  n: number,
  day = '2026-10-21',
  tag = 'dei:EntityCommonStockSharesOutstanding',
) => `
<xbrli:context id="c${id}"><xbrli:entity><xbrli:identifier>${cik}</xbrli:identifier>${id ? '<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">issuer:CapitalClass' + id + 'Member</xbrldi:explicitMember></xbrli:segment>' : ''}</xbrli:entity><xbrli:period><xbrli:instant>${day}</xbrli:instant></xbrli:period></xbrli:context>
<ix:nonFraction contextRef="c${id}" name="${tag}" decimals="-6" scale="6" unitRef="u">${n}</ix:nonFraction>`;
function parse(content: string) {
  const doc: SecFilingDocument = {
    hash: 'test',
    fetchedAt: filed,
    filing: {
      cik,
      accessionNumber: accession,
      formType: '10-Q',
      filingDate: filed,
      reportDate: end,
      primaryDocument: 'q.htm',
      items: null,
      sourceUrl: 'https://www.sec.gov/',
    },
    html: `<html xmlns:dei="https://xbrl.sec.gov/dei/2026" xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:issuer="https://issuer.example/2026">
 <xbrli:unit id="u"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>${content}</html>`,
  };
  return readShareClasses(doc);
}
const multi = fact('A', 5888) + fact('B', 827) + fact('C', 5579);
const input: CapitalInputs = {
  cik,
  sic: null,
  sicDate: null,
  issues: [],
  filing: { end, filed, accession, url: '', hash: null },
  debt: {
    end,
    accession,
    financingDebt: 129823,
    excludesOperatingLeases: true,
    invested: null,
  },
  ...parse(multi),
};
const quote = (price: number): EquityPrice => ({
  price,
  priceDate: '2026-12-29',
  kind: 'estimate',
  basis: 'test',
});
const prices = { A: quote(300), B: quote(295), C: quote(298) };
const run = (
  q: Record<string, EquityPrice>,
  debt: number | null = 129823,
  tax: number | null = 0.21,
) => capitalStructure(input, q, '2026-12-29', debt, tax);
test('cover ignores weighted averages, scales shares once and never sums total with classes', () => {
  const { shareClasses } = parse(multi + fact('', 12294));
  expect(shareClasses.map((x) => x.rawShares)).toEqual([
    5888000000, 827000000, 5579000000,
  ]);
  expect(
    parse(fact('', 1, end, 'us-gaap:CommonStockSharesOutstanding')).shareSource,
  ).toBe('periodEnd');
  for (const html of [
    multi + fact('', 12000),
    fact('A', 1),
    multi.replace('2026-10-21', '2026-10-20'),
    fact('', 1, '2026-10-30'),
    fact('', 0),
    fact('', 1).replace(cik, '9999999999'),
    fact('', 1, end, 'us-gaap:WeightedAverageNumberOfSharesOutstandingBasic'),
    fact('', 1).replace('unitRef="u"', 'unitRef="usd"'),
  ])
    expect(() => parse(html)).toThrow();
});
test('only complete, same-day, appropriately sourced prices count. split factor applied once', () => {
  expect(run(prices).equityValue).toBe(3672907);
  for (const change of [
    { price: null },
    { price: 0 },
    { price: NaN },
    { priceDate: '2026-12-28' },
    { basis: '' },
    { kind: 'manual' as const },
    { splitFactor: 2 },
  ])
    expect(
      run({ ...prices, B: { ...prices.B, ...change } }).equityValue,
    ).toBeNull();
  expect(
    run({
      ...prices,
      A: { ...prices.A, splitFactor: 2, splitEvidence: '2:1', price: 150 },
    }).equityValue,
  ).toBe(3672907);
  expect(run({ A: prices.A, C: prices.C }).equityValue).toBeNull();
});
test('use confirmed matching industry editions and raw weights, never adjust cash twice', () => {
  const industries = [
    { industry: 'a', cashAdjusted: 1.00800989, unlevered: 0.9 },
    { industry: 'b', cashAdjusted: 1.248199, unlevered: 1.2 },
  ] as IndustryBeta[];
  const rows = industries.map((i, k) => ({
    industry: i.industry,
    name: '',
    weight: k ? 0.2 : 0.8,
    confirmation: 'v1',
  }));
  const value = businessBeta(rows, industries, 'v1');
  expect(value).toBeCloseTo(1.056048, 6);
  expect(businessBeta(rows, industries, 'v1', 'unlevered')).toBeCloseTo(0.96);
  expect(businessBeta(rows, industries, 'v2')).toBeNull();
  expect(businessBeta(rows.slice(1), industries, 'v1')).toBeNull();
  const result = costOfEquity(
    run(prices),
    { method: 'bottomUp', value },
    0.0504,
    0.0397,
    false,
  );
  expect(result.betaL).toBeCloseTo(1.085536, 6);
  expect(result.ke).toBeCloseTo(0.093496, 6);
});
test('debt and tax shield gate leveraged beta only. CRP is additive only when enabled', () => {
  const estimate = (
    d: number | null,
    t: number | null,
    manual = false,
    crp: false | null | number = false,
  ) =>
    costOfEquity(
      run(prices, d, t),
      { method: manual ? 'manual' : 'bottomUp', value: 1.2 },
      0.0504,
      0.0397,
      crp,
    );
  expect(estimate(null, null).betaU).toBe(1.2);
  expect(estimate(null, 0).ke).toBeNull();
  expect(estimate(0, null).betaL).toBe(1.2);
  expect(estimate(1, null).ke).toBeNull();
  expect(estimate(1, 1.01).ke).toBeNull();
  expect(estimate(10000, 0.21).betaL).toBeGreaterThan(
    estimate(5000, 0.21).betaL!,
  );
  expect(estimate(null, null, true).ke).toBeCloseTo(0.09804, 7);
  expect(estimate(null, null, true, null).ke).toBeNull();
  expect(estimate(null, null, true, 0.01).ke).toBeCloseTo(0.10804, 7);
});
test('only reconciled lease debt replaces book amount. approval changes with source', () => {
  const adjusted = { ...input.debt!, financingDebt: 130000 };
  expect(bookDebt(input, 'disabled')?.value).toBe(129823);
  const uncertain = {
    ...input,
    debt: { ...input.debt!, excludesOperatingLeases: false },
  };
  expect(bookDebt(uncertain, 'disabled')).toBeNull();
  expect(bookDebt(uncertain, 'reconciled', adjusted)).toBeNull();
  expect(bookDebt(input, 'ebitOnly', adjusted)).toBeNull();
  expect(bookDebt(input, 'reconciled', adjusted)?.value).toBe(130000);
  expect(
    bookDebt(input, 'reconciled', { ...adjusted, end: '2025-12-31' }),
  ).toBeNull();
  expect(bookDebt(input, 'disabled')?.key).not.toEqual(
    bookDebt(input, 'reconciled', adjusted)?.key,
  );
});

test('actual annual filing uses cover instead of duplicate equity component and period end', () => {
  const html = gunzipSync(
    readFileSync(
      join(__dirname, 'fixtures/debt-filings/AAPL-2026-09-26.html.gz'),
    ),
  ).toString();
  const result = readShareClasses({
    filing: {
      cik: '0000320193',
      accessionNumber: '0000320193-26-000026',
      formType: '10-K',
      filingDate: '2026-11-03',
      reportDate: '2026-09-26',
      primaryDocument: 'aapl-20260926.htm',
      items: null,
      sourceUrl:
        'https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm',
    },
    html,
    hash: 'fixture',
    fetchedAt: '2026-11-03',
  });
  expect(result.shareSource).toBe('cover');
  expect(result.shareClasses).toMatchObject([
    { asOf: '2026-10-23', rawShares: 14532182000 },
  ]);
});
