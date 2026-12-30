import { load } from 'cheerio';
import { adjustmentReferences } from '../src/modules/valuation/valuation-adjustments';
const filing = {
  cik: '0000000001',
  accessionNumber: '0000000001-26-000001',
  reportDate: '2026-09-30',
  filingDate: '2026-10-12',
  formType: '10-Q' as const,
  items: null,
  primaryDocument: 'f.htm',
  sourceUrl:
    'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/f.htm',
};
function parse(body: string, cik = '1', end = filing.reportDate) {
  const context = (id: string, member = '') =>
    `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier>${cik}</xbrli:identifier>${member ? `<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:FinancialInstrumentAxis">us-gaap:${member}SecuritiesMember</xbrldi:explicitMember></xbrli:segment>` : ''}</xbrli:entity><xbrli:period><xbrli:instant>${end}</xbrli:instant></xbrli:period></xbrli:context>`;
  const html = `<html xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:iso4217="http://www.xbrl.org/2003/iso4217">${context('all')}${context('d', 'Debt')}${context('e', 'Equity')}<xbrli:unit id="u"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>${body}</html>`;
  return adjustmentReferences(load(html, { xmlMode: true }), {
    filing,
    hash: 'h',
    fetchedAt: '',
    html,
  }).rows;
}
const fact = (tag: string, n: number, c = 'all', scale = 6) =>
  `<ix:nonFraction name="us-gaap:${tag}" contextRef="${c}" decimals="-6" scale="${scale}" unitRef="u">${n}</ix:nonFraction>`;
const cash = fact('CashAndCashEquivalentsAtCarryingValue', 100);
test('same issuer, currency, instant, units and duplicate facts', () => {
  expect(parse(cash + cash).cash.amount).toBe(100);
  expect(parse(cash, '2').cash.amount).toBeNull();
  expect(parse(cash, '1', '2025-09-30').cash.amount).toBeNull();
  expect(
    parse(cash.replace('unitRef="u"', 'unitRef="other"')).cash.amount,
  ).toBeNull();
  expect(parse(cash + cash.replace('100', '101')).cash.conflict).toBe(true);
  expect(parse(cash.replace('100', '0')).cash.amount).toBe(0);
});
test('current plus long securities without aggregating parent again', () => {
  const parts =
    fact('MarketableSecuritiesCurrent', 20417) +
    fact('MarketableSecuritiesNoncurrent', 80213);
  expect(parse(parts).securities.amount).toBe(100630);
  expect(
    parse(parts + fact('MarketableSecurities', 100630)).securities.conflict,
  ).toBe(true);
});
test('reconcile two investment classes, restriction is not an additional asset', () => {
  const mixed =
    fact('LongTermInvestments', 37808) +
    fact('LongTermInvestments', 10228, 'd') +
    fact('ShortTermInvestments', 44228) +
    fact('RestrictedInvestments', 12.6, 'all', 9);
  const r = parse(
    mixed +
      fact('LongTermInvestments', 27580, 'e') +
      fact('EquityMethodInvestments', 12400),
  );
  expect(r.securities.amount).toBe(54456);
  expect(r.securities.issue).toContain('受限');
  expect(r.holdings.amount).toBe(27580);
  expect(parse(mixed).holdings.conflict).toBe(true);
});
test('separate short investments and generic securities require disjoint scope', () => {
  const s =
    cash +
    fact('MarketableSecurities', 2910) +
    fact('OtherShortTermInvestments', 231);
  expect(parse(s).securities.amount).toBeNull();
  expect(
    parse(s + fact('CashCashEquivalentsAndShortTermInvestments', 331))
      .securities.amount,
  ).toBe(3141);
});
test('no double counting redeemable interests or substituting VIE for total', () => {
  const v = fact(
    'NoncontrollingInterestInVariableInterestEntity',
    6.9,
    'all',
    9,
  );
  expect(parse(v).nci.amount).toBeNull();
  expect(
    parse(
      v +
        fact('MinorityInterest', 6900) +
        fact('RedeemableNoncontrollingInterestEquityCarryingAmount', 825),
    ).nci.amount,
  ).toBe(6900);
});

test('table and rounded narrative agree at declared precision only', () => {
  const tag = 'UnrecognizedTaxBenefits';
  const coarse = fact(tag, 22.5, 'all', 9).replace(
    'decimals="-6"',
    'decimals="-8"',
  );
  const fine = fact(tag, 22487);
  for (const body of [coarse + fine, fine + coarse]) {
    const r = parse(body).otherLiabilities;
    expect(r.conflict).toBeFalsy();
    expect(r.components[0].amount).toBe(22487);
    expect(r.amount).toBeNull();
  }
  expect(parse(coarse + fact(tag, 22399)).otherLiabilities.conflict).toBe(true);
});
