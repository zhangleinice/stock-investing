import { load } from 'cheerio';
import {
  debtReferences,
  weightedRemainingYears,
} from '../src/modules/valuation/debt-references';
const end = '2024-12-31',
  cik = '0000000001';
function parse(content: string) {
  const html = `<html xmlns:us-gaap="https://fasb.org/us-gaap/2024" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:issuer="https://issuer.test">
 <xbrli:context id="c"><xbrli:identifier>${cik}</xbrli:identifier><xbrli:instant>${end}</xbrli:instant></xbrli:context>
 <xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>
 <xbrli:unit id="shares"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
 ${content}</html>`;
  return debtReferences(
    load(html, { xmlMode: true }),
    {
      html,
      hash: 'digest',
      fetchedAt: '2025-02-04',
      filing: {
        cik,
        accessionNumber: '0000000001-25-000001',
        formType: '10-K',
        filingDate: '2025-02-01',
        reportDate: end,
        primaryDocument: 'a.htm',
        items: null,
        sourceUrl: 'https://www.sec.gov/',
      },
    },
    [],
    100,
  );
}
const tag = (name: string, val: number, unit = 'usd') =>
  `<ix:nonFraction name="us-gaap:${name}" scale="6" unitRef="${unit}" contextRef="c">${val}</ix:nonFraction>`;
test('separate reference, preferred flag and unbounded principal tail', () => {
  const fair = tag('LongTermDebtFairValue', 64);
  const r = parse(
    fair +
      tag('PreferredStockSharesOutstanding', 19, 'shares') +
      tag('LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive', 100),
  );
  expect(r.special).toContain('优先股');
  expect(r.fairValue).toBe(64);
  expect(r.years).toBeNull();
  expect(parse(fair + tag('LongTermDebtFairValue', 65)).fairValue).toBeNull();
  expect(
    parse(tag('PreferredStockSharesOutstanding', 0, 'shares')).special,
  ).toBeNull();
  expect(parse(tag('LongTermDebtFairValue', 1, 'shares')).fairValue).toBeNull();
});
test('accept explicit full-scope maturity only, reject lease-only terms and unmatched principal', () => {
  const line =
    '<tr><td>Weighted average remaining maturity of total financing debt including finance leases</td><td><ix:nonNumeric name="issuer:FinancingDebtWeightedAverageRemainingMaturity" contextRef="c">P6Y6M</ix:nonNumeric></td></tr>';
  expect(parse(line).years).toBe(6.5);
  expect(
    parse(line.replace('total financing debt including ', '')).years,
  ).toBeNull();
  const rows = [
    { date: '2025-12-31', principal: 40 },
    { date: '2026-12-31', principal: 60 },
  ];
  expect(weightedRemainingYears(end, 100, rows)).toBeCloseTo(1.599, 3);
  expect(weightedRemainingYears(end, 101, rows)).toBeNull();
});
