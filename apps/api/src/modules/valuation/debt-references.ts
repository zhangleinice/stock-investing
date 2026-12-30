import type { CheerioAPI } from 'cheerio';
import type { BaseSource, CapitalInputs } from '@company-research/shared';
import type { SecFilingDocument } from '../sec/sec-filings.service';
import { amount, qname } from '../revenue/parser/facts.cjs';

const maturity = 'LongTermDebtMaturitiesRepaymentsOfPrincipal';
export const debtTags = [
  'LongTermDebtFairValue',
  'PreferredStockSharesOutstanding',
  'PreferredStockValue',
  'ConvertibleDebtCurrent',
  'ConvertibleDebtNoncurrent',
  'ConvertibleDebt',
  ...[
    'RemainderOfFiscalYear',
    'InNextTwelveMonths',
    'InYearTwo',
    'InYearThree',
    'InYearFour',
    'InYearFive',
    'AfterYearFive',
  ].map((x) => maturity + x),
];
export const debtUnit = (tag: string) =>
  tag === 'PreferredStockSharesOutstanding' ? 'shares' : 'USD';

// Annual buckets and open tails are disclosure references, never exact redemption dates.
export function weightedRemainingYears(
  end: string,
  face: number,
  rows: { date: string; principal: number }[],
) {
  let total = 0,
    weighted = 0;
  for (const row of rows) {
    const days = (Date.parse(row.date) - Date.parse(end)) / 86400000;
    if (
      !(days > 0 && row.principal > 0) ||
      new Date(row.date).toISOString().slice(0, 10) !== row.date
    )
      return null;
    total += row.principal;
    weighted += days * row.principal;
  }
  return face > 0 && total === face && Number.isFinite(weighted)
    ? weighted / face / 365.25
    : null;
}

export function debtReferences(
  $: CheerioAPI,
  { filing: f, hash }: SecFilingDocument,
  cache: BaseSource[],
  book: number | null,
): NonNullable<CapitalInputs['debtReferences']> {
  const end = f.reportDate!;
  const sources = cache.filter(
    (x) =>
      x.accn === f.accessionNumber &&
      x.end === end &&
      !x.start &&
      x.filed === f.filingDate &&
      debtTags.some((tag) => x.concept === 'us-gaap:' + tag),
  );
  const contexts = new Map<
    string,
    { members: string[]; level: boolean; instrument: boolean }
  >();
  $('xbrli\\:context').each((_, node) => {
    const x = $(node);
    if (
      x.find('xbrli\\:identifier').text().trim().padStart(10, '0') !== f.cik ||
      x.find('xbrli\\:instant').text().trim() !== end ||
      x.find('xbrli\\:scenario,xbrldi\\:typedMember').length
    )
      return;
    const members = x
      .find('xbrldi\\:explicitMember')
      .toArray()
      .map((m) => $(m).text().trim());
    contexts.set(node.attribs.id, {
      members,
      instrument:
        members.length === 1 &&
        /:DebtInstrumentAxis$/.test(
          x.find('xbrldi\\:explicitMember').attr('dimension') ?? '',
        ),
      level:
        members.length === 1 &&
        members[0].endsWith(':FairValueInputsLevel2Member'),
    });
  });
  const units = new Map<string, string>();
  $('xbrli\\:unit').each((_, node) => {
    const m = $(node).find('xbrli\\:measure');
    if (m.length === 1)
      units.set(node.attribs.id, qname(m[0], m.text().trim()) ?? '');
  });
  const dates = new Map<string, string>(),
    principals = new Map<string, number>();
  let incomplete = false;
  const reported = new Set<number>();
  $('ix\\:nonFraction,ix\\:nonNumeric').each((_, node) => {
    const a = node.attribs,
      c = contexts.get(a.contextRef),
      tag = a.name?.split(':')[1];
    if (
      !c ||
      !tag ||
      a.continuedAt ||
      a.target ||
      a['xsi:nil'] ||
      !qname(node, a.name)
    )
      return;
    const raw = $(node).text().trim();
    // Require an explicit full financing perimeter, not a lease-only or notes-only term.
    if (
      !c.members.length &&
      /^(Total)?FinancingDebtWeightedAverageRemaining(Maturity|Term)$/.test(
        tag,
      ) &&
      /^weighted[- ]average remaining (maturity|term) of (all |total )?financing debt including finance leases$/i.test(
        $(node).closest('tr').find('td,th').first().text().trim(),
      )
    ) {
      const duration = /^P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+)M)?$/.exec(raw);
      if (duration) {
        const years = Number(duration[1] ?? 0) + Number(duration[2] ?? 0) / 12;
        if (Number.isFinite(years) && years > 0) {
          reported.add(years);
          sources.push({
            concept: a.name,
            context: a.contextRef,
            accn: f.accessionNumber,
            filed: f.filingDate,
            end,
            url: f.sourceUrl,
            hash,
            val: years,
          });
        }
      }
      return;
    }
    if (!/^\{https?:\/\/fasb.org\/us-gaap\//.test(qname(node, a.name) ?? ''))
      return;
    // Only pair an exact date with the same instrument context. Never add total and detail.
    if (
      c.instrument &&
      tag === 'DebtInstrumentMaturityDate' &&
      /^\d{4}-\d\d-\d\d$/.test(raw)
    ) {
      if (dates.has(a.contextRef)) incomplete = true;
      dates.set(a.contextRef, raw);
      return;
    }
    const instrument = c.instrument && tag === 'DebtInstrumentFaceAmount';
    if (!instrument && !debtTags.includes(tag)) return;
    if (
      c.members.length &&
      !instrument &&
      !(tag === 'LongTermDebtFairValue' && c.level) &&
      !tag.startsWith('PreferredStock')
    )
      return;
    const unit = units.get(a.unitRef);
    if (
      unit !==
      (debtUnit(tag) === 'shares'
        ? '{http://www.xbrl.org/2003/instance}shares'
        : '{http://www.xbrl.org/2003/iso4217}USD')
    )
      return;
    try {
      const val = Number(
        amount(
          raw,
          a.scale,
          a.sign,
          a.format ? (qname(node, a.format) ?? a.format) : undefined,
        ),
      );
      if (!Number.isSafeInteger(val) || val < 0) return;
      if (instrument) {
        if (principals.has(a.contextRef)) incomplete = true;
        principals.set(a.contextRef, val);
      }
      sources.push({
        concept: 'us-gaap:' + tag,
        accn: f.accessionNumber,
        context: a.contextRef,
        filed: f.filingDate,
        end,
        url: f.sourceUrl,
        hash,
        val,
      });
    } catch {
      /* Unsupported transforms cannot supply a value. */
    }
  });
  const fair = new Set(
    sources
      .filter((x) => x.concept === 'us-gaap:LongTermDebtFairValue')
      .map((x) => x.val),
  );
  const special = sources.some(
    (x) =>
      x.val > 0 && /^us-gaap:(PreferredStock|ConvertibleDebt)/.test(x.concept),
  )
    ? '申报含优先股或可转换债务，须核准资本归属，暂停两类资本 WACC'
    : null;
  const rows = Array.from(principals, ([id, principal]) => ({
    context: id,
    date: dates.get(id) ?? '',
    principal,
  }));
  const years = reported.size
    ? reported.size === 1
      ? [...reported][0]
      : null
    : book && !incomplete && dates.size === rows.length
      ? weightedRemainingYears(end, book * 1e6, rows)
      : null;
  return {
    sources,
    fairValue: fair.size === 1 ? [...fair][0] / 1e6 : null,
    special,
    years,
    termSource: years ? (reported.size ? 'reported' : 'weighted') : undefined,
    maturities: rows,
  };
}
