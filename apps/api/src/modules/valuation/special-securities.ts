import { qname } from '../revenue/parser/facts.cjs';
import { load, type CheerioAPI } from 'cheerio';
import type { CapitalInputs, Security } from '@company-research/shared';
import type {
  SecFilingDocument,
  SecFilingsService,
} from '../sec/sec-filings.service';
import type { SecFilingReference } from '../sec/filing-identity';
const source = ({ filing, hash }: SecFilingDocument) => ({
  url: filing.sourceUrl,
  filed: filing.filingDate,
  hash,
});
const number = (s: string) => Number(s.replaceAll(',', ''));
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export function coverSecurities($: CheerioAPI, doc: SecFilingDocument) {
  const rows: Security[] = [];
  const text = clean($.root().text());
  $('ix\\:nonNumeric[name$=":Security12bTitle"]').each((_, el) => {
    if (
      !/^\{https?:\/\/xbrl.sec.gov\/dei\//.test(
        qname(el, el.attribs.name) ?? '',
      )
    )
      return;
    const title = clean($(el).text());
    if (
      !/preferred (stock|shares)|convertible .{0,45}(notes|bonds|debentures)/i.test(
        title,
      )
    )
      return;
    const ticker = clean(
      $(el).closest('tr').find('[name$=":TradingSymbol"]').text(),
    );
    const series = title.match(/series\s+([A-Z0-9-]+)/i)?.[1];
    const fraction = title.match(/(\d+)\s*\/\s*([\d,]+)/);
    const ratio = /deposit(a|o)ry/i.test(title)
      ? fraction
        ? +fraction[1] / number(fraction[2])
        : null
      : 1;
    const rate = title.match(/([\d.]+)%/);
    const kind = /mandatory convertible preferred/i.test(title)
      ? 'mandatory'
      : /convertible .{0,45}(notes|bonds|debentures)/i.test(title)
        ? 'convertibleBond'
        : /perpetual/i.test(title) &&
            !/(convertible|redeemable|floating|reset|variable|adjustable)/i.test(
              title,
            )
          ? 'permanent'
          : 'unresolved';
    const row: Security = {
      id: ticker || title,
      title,
      ticker,
      kind,
      ratio,
      issued: null,
      outstanding: null,
      quantityDate: doc.filing.reportDate!,
      annualDividend: null,
      rate: rate ? +rate[1] / 100 : null,
      liquidation: null,
      sources: [source(doc)],
    };
    if (ratio !== null && !(ratio > 0 && ratio <= 1))
      row.issue = '存托比例或报价单位待核准';
    const unitAmount = title.match(
      /liquidation preference (?:of )?\$([\d,]+(?:\.\d+)?) per (deposit[ao]ry )?share/i,
    );
    if (kind === 'permanent' && unitAmount && ratio && row.rate) {
      row.liquidation = number(unitAmount[1]) * (unitAmount[2] ? 1 : ratio);
      row.annualDividend = row.rate * row.liquidation;
    }
    if (
      kind === 'convertibleBond' &&
      /exchangeable|contingent|callable|redeemable|floating|variable/i.test(
        title,
      )
    )
      row.issue = '复杂可转债条款待核准';
    if (kind === 'mandatory' && series) {
      const terms = Array.from(
        text.matchAll(
          /series ([\w-]+) mandatory convertible preferred stock will (?:be|convert into) between ([\d.]+) and ([\d.]+) shares of Class ([\w-]+)/gi,
        ),
      ).filter((m) => m[1] === series);
      const dates = new Set(
        Array.from(
          text.matchAll(
            /mandatory conversion date, which is on or about ([A-Za-z]+ \d+, \d{4})/gi,
          ),
          (m) => m[1],
        ),
      );
      const date = dates.size === 1 ? [...dates][0] : undefined;
      const par = text.match(
        /liquidation preference of \$([\d,]+) per share \(\$([\d,]+) per depositary share/i,
      );
      if (
        par &&
        ratio &&
        Math.abs(number(par[1]) * ratio - number(par[2])) > 1e-8
      )
        row.issue = '存托比例与清算金额冲突';
      if (par && ratio && !row.issue) {
        row.liquidation = number(par[2]);
        if (row.rate) row.annualDividend = row.liquidation * row.rate;
      }
      if (
        terms.length === 1 &&
        date &&
        Number.isFinite(Date.parse(date)) &&
        +terms[0][2] > 0 &&
        +terms[0][3] >= +terms[0][2] &&
        /automatically convert/i.test(text)
      ) {
        row.conversion = {
          date: new Date(date + ' UTC').toISOString().slice(0, 10),
          underlying: terms[0][4],
          min: +terms[0][2],
          max: +terms[0][3],
          terms:
            text.match(
              /The applicable market value will be determined.{0,720}/i,
            )?.[0] ?? terms[0][0],
        };
      }
      row.cappedCall = text.match(
        /The transactions have an initial cap price.{0,255}/i,
      )?.[0];
    }
    if (!rows.some((r) => r.id === row.id && r.title === row.title))
      rows.push(row);
  });
  return rows;
}

// Require the offering, exercise and current filing totals to reconcile in quote units.
export function reconcileIssue(
  rows: Security[],
  text: string,
  doc: SecFilingDocument,
) {
  const release = clean(load(doc.html, { xmlMode: true }).root().text());
  const option = release.match(
    /additional ([\d,]+) Depositary Shares of such series/i,
  );
  const offers = [
    ...release.matchAll(/([\d,]+) series ([\w-]+) depositary shares \(the /gi),
  ];
  const total = text.match(
    /issued an aggregate amount of ([\d,.]+) million Series .{1,65} depositary shares, representing ([\d,.]+) million shares/i,
  );
  if (
    !total ||
    !option ||
    offers.length !== rows.length ||
    !/exercised each option in full/i.test(release) ||
    !/offerings each closed/i.test(release)
  )
    return;
  const counts = rows.map((s) => {
    const series = s.title.match(/series\s+([\w-]+)/i)?.[1];
    const match = offers.filter((m) => m[2] === series);
    return match.length === 1 && s.ticker && release.includes(s.ticker)
      ? (number(match[0][1]) + number(option[1])) / 1e6
      : NaN;
  });
  if (counts.reduce((a, b) => a + b, 0) !== number(total[1])) return;
  const underlying = counts.reduce(
    (a, b, i) => a + b * (rows[i].ratio ?? NaN),
    0,
  );
  if (!(Math.abs(underlying - number(total[2])) <= 0.5)) return;
  rows.forEach((r, i) => {
    r.issued = counts[i];
    r.sources.push(source(doc));
  });
}

export async function specialSecurities(
  capital: CapitalInputs,
  $: CheerioAPI,
  doc: SecFilingDocument,
  refs: SecFilingReference[],
  service: SecFilingsService,
) {
  const rows = coverSecurities($, doc);
  if (!rows.length) return;
  capital.specialSecurities = rows;
  const facts = capital.debtReferences?.sources ?? [];
  const preferred = rows.filter((r) => r.kind !== 'convertibleBond');
  const counts = new Set(
    facts
      .filter((x) => x.concept === 'us-gaap:PreferredStockSharesOutstanding')
      .map((x) => x.val),
  );
  if (preferred.length === 1 && counts.size === 1 && preferred[0].ratio) {
    const exact = $('[name="us-gaap:PreferredStockSharesOutstanding"]')
      .toArray()
      .some(
        (n) =>
          ['0', 'INF'].includes(n.attribs.decimals) &&
          facts.some(
            (x) =>
              x.context === n.attribs.contextRef &&
              x.concept === 'us-gaap:PreferredStockSharesOutstanding' &&
              x.val > 0,
          ),
      );
    if (exact)
      preferred[0].outstanding = [...counts][0] / 1e6 / preferred[0].ratio;
  }
  const text = clean($.root().text());
  const candidates = refs.filter(
    (f) =>
      f.cik === capital.cik &&
      f.formType === '8-K' &&
      f.filingDate <= new Date().toISOString().slice(0, 10) &&
      (f.filingDate > doc.filing.reportDate!
        ? f.items?.includes('8.01')
        : f.items?.includes('3.03') &&
          text.includes(
            new Date(f.filingDate + 'T00:00:00Z').toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
              timeZone: 'UTC',
            }),
          )),
  );
  for (const f of candidates) {
    const release = await service.cachedDocument(f).catch(() => null);
    if (!release) continue;
    if (f.filingDate <= doc.filing.reportDate!) {
      if (!preferred.some((r) => r.issued))
        reconcileIssue(preferred, text, release);
    } else {
      const amount = clean(
        load(release.html, { xmlMode: true }).root().text(),
      ).match(
        /closed its underwritten public offering of (.{1,35}) aggregate principal amount/i,
      )?.[1];
      if (amount)
        (capital.subsequentFinancing ??= []).push({
          filed: f.filingDate,
          url: f.sourceUrl,
          amount,
        });
    }
  }
  if (
    counts.size > 1 ||
    (preferred.length > 0 && counts.has(0)) ||
    (counts.size === 1 &&
      preferred.length > 0 &&
      preferred.every((r) => r.issued != null && r.ratio != null) &&
      Math.abs(
        preferred.reduce((v, r) => v + r.issued! * r.ratio!, 0) -
          [...counts][0] / 1e6,
      ) > 0.5) ||
    (!preferred.length &&
      facts.some((x) => x.concept.includes('PreferredStock') && x.val > 0)) ||
    (!rows.some((x) => x.kind === 'convertibleBond') &&
      facts.some((x) => x.concept.includes('ConvertibleDebt') && x.val > 0))
  )
    rows[0].issue = '申报证券范围冲突';
}
