import { load } from 'cheerio';
import { employeeAwards } from '../src/modules/valuation/employee-awards';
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
const context = (id: string, member = '', date = '2026-09-30', cik = '1') =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier>${cik}</xbrli:identifier>${member ? '<xbrli:segment>' + member + '</xbrli:segment>' : ''}</xbrli:entity><xbrli:period><xbrli:instant>${date}</xbrli:instant></xbrli:period></xbrli:context>`;
function parse(body: string) {
  const rsu =
    '<xbrldi:explicitMember dimension="us-gaap:AwardTypeAxis">us-gaap:RestrictedStockUnitsRSUMember</xbrldi:explicitMember>';
  const html = `<html xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:xbrli="http://www.xbrl.org/2003/instance">
 ${context('all')}${context('different')}${context('rsu', rsu)}${context('cohort', rsu + rsu)}${context('prior', '', '2025-09-30')}${context('foreign', '', '2026-09-30', '2')}
 <xbrli:unit id="s"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
 <xbrli:unit id="k"><xbrli:divide><xbrli:unitNumerator><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unitNumerator><xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator></xbrli:divide></xbrli:unit>
 ${body}</html>`;
  return employeeAwards(load(html, { xmlMode: true }), {
    filing,
    hash: 'h',
    fetchedAt: '',
    html,
  });
}
const fact = (name: string, n: number, c = 'all', scale = 6, u = 's') =>
  `<ix:nonFraction name="us-gaap:ShareBasedCompensationArrangementByShareBasedPaymentAward${name}" contextRef="${c}" decimals="-2" scale="${scale}" unitRef="${u}">${n}</ix:nonFraction>`;
const award = 'EquityInstrumentsOtherThanOptionsNonvestedNumber',
  count = 'OptionsOutstandingNumber',
  price = 'OptionsOutstandingWeightedAverageExercisePrice';
test('outstanding only, excludes exercisable, EPS, subsets, prior dates and foreign issuers', () => {
  const opts = fact(count, 27);
  const r = parse(
    opts +
      opts +
      fact(price, 55.74, 'all', 0, 'k') +
      fact('OptionsExercisableNumber', 20) +
      fact('OptionsVestedAndExpectedToVestOutstandingNumber', 26) +
      fact(award, 100, 'prior') +
      fact(award, 10, 'foreign') +
      fact(award, 1, 'cohort'),
  );
  expect(r).toHaveLength(1);
  expect(r[0]).toMatchObject({
    kind: 'option',
    sharesMillions: 27,
    strike: 55.74,
    asOf: filing.reportDate,
    accession: filing.accessionNumber,
  });
});
test('nonvested balance in thousands, total wins over member, conflicting facts suppressed', () => {
  const rsu = fact(award, 142405, 'rsu', 3);
  expect(parse(rsu)[0]).toMatchObject({ kind: 'rsu', sharesMillions: 142.405 });
  expect(parse(rsu + fact(award, 284)).map((a) => a.sharesMillions)).toEqual([
    284,
  ]);
  expect(parse(fact(count, 27) + fact(count, 28))).toEqual([]);
});
test('no strike pairing across contexts or units', () => {
  for (const p of [
    fact(price, 22, 'different', 0, 'k'),
    fact(price, 20),
    fact(price, 55, 'all', 0, 'k') + fact(price, 56, 'all', 0, 'k'),
  ]) {
    expect(parse(fact(count, 27) + p)[0].strike).toBeNull();
  }
});
