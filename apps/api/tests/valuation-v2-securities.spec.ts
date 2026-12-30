import { load } from 'cheerio';
import {
  coverSecurities,
  reconcileIssue,
} from '../src/modules/valuation/special-securities';
import type { SecFilingDocument } from '../src/modules/sec/sec-filings.service';

const doc: SecFilingDocument = {
  filing: {
    cik: '0000000001',
    formType: '10-Q',
    filingDate: '2026-10-30',
    reportDate: '2026-09-30',
    accessionNumber: '0000000001-26-000002',
    primaryDocument: 'example.htm',
    items: null,
    sourceUrl: 'test',
  },
  hash: 'source',
  html: '',
  fetchedAt: '2026-10-31',
};
const row = (title: string, symbol = 'TEST') =>
  `<tr><td><ix:nonNumeric name="dei:Security12bTitle">${title}</ix:nonNumeric></td><td><ix:nonNumeric name="dei:TradingSymbol">${symbol}</ix:nonNumeric></td></tr>`;
const parse = (s: string) =>
  coverSecurities(
    load(`<html xmlns:dei="http://xbrl.sec.gov/dei/2026">${s}</html>`, {
      xmlMode: true,
    }),
    doc,
  );
test('unit distinction, same-series duplicate and no inferred issue or current balance', () => {
  const preferred = row(
    'Depositary Shares each representing 1/20th interest in 6.25% Series A Mandatory Convertible Preferred Stock',
  );
  expect(parse(preferred.replace('1/20th', '20/1'))[0].issue).toBeDefined();
  const securities = parse(
    preferred +
      preferred +
      row('Class A common stock', 'AAA') +
      'Preferred shares held as investments',
  );
  expect(securities).toHaveLength(1);
  expect(securities[0]).toMatchObject({
    kind: 'mandatory',
    issued: null,
    outstanding: null,
    ratio: 0.05,
    rate: 0.0625,
  });
  const total =
    'issued an aggregate amount of 20 million Series A depositary shares, representing 1 million shares';
  const notice =
    'TEST 18,000,000 series A depositary shares (the offering) additional 2,000,000 Depositary Shares of such series Offerings each closed';
  reconcileIssue(securities, total, { ...doc, html: notice });
  expect(securities[0].issued).toBeNull();
  reconcileIssue(securities, total, {
    ...doc,
    html: notice + ' exercised each option in full',
  });
  expect(securities[0]).toMatchObject({ issued: 20, outstanding: null });
});
test('fixed perpetual and convertible debt remain distinct from unresolved and investment assets', () => {
  expect(
    parse(
      row(
        '6% Perpetual Preferred Stock liquidation preference of $50 per share',
      ),
    )[0],
  ).toMatchObject({ kind: 'permanent', annualDividend: 3 });
  expect(parse(row('5% Floating Rate Perpetual Preferred Stock'))[0].kind).toBe(
    'unresolved',
  );
  expect(parse(row('Convertible Senior Notes due 2030'))[0].kind).toBe(
    'convertibleBond',
  );
  expect(parse('Preferred stock securities investments')).toHaveLength(0);
});
