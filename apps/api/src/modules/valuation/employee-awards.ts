import type { CheerioAPI } from 'cheerio';
import type { EmployeeAward } from '@company-research/shared';
import { amount, qname } from '../revenue/parser/facts.cjs';
import type { SecFilingDocument } from '../sec/sec-filings.service';
import { validateFilingReference } from '../sec/filing-identity';

const prefix = 'ShareBasedCompensationArrangementByShareBasedPaymentAward';
const options = prefix + 'OptionsOutstandingNumber';
const exercise = prefix + 'OptionsOutstandingWeightedAverageExercisePrice';
const awards = prefix + 'EquityInstrumentsOtherThanOptionsNonvestedNumber';
const gaap = /^\{https?:\/\/fasb.org\/us-gaap\//;
const kinds = new Map<string, EmployeeAward['kind']>([
  ['RestrictedStockUnitsRSUMember', 'rsu'],
  ['PerformanceSharesMember', 'psu'],
  ['RestrictedStockMember', 'restricted'],
]);
const shares = '{http://www.xbrl.org/2003/instance}shares';

// A single reporting instant. Never add grant-year cohorts, performance scenarios,
// vested/exercisable subsets, EPS shares, or two snapshots of the same award.
export function employeeAwards(
  $: CheerioAPI,
  doc: SecFilingDocument,
): EmployeeAward[] {
  const f = doc.filing;
  validateFilingReference(f);
  if (!f.reportDate || !['10-Q', '10-K'].includes(f.formType)) return [];
  const ids = new Set<string>(),
    units = new Map<string, 'shares' | 'strike'>(),
    contexts = new Map<string, string>();
  $('xbrli\\:context,xbrli\\:unit').each((_, node) => {
    const x = $(node),
      id = node.attribs.id;
    if (!id || ids.has(id)) throw Error('激励上下文重复');
    ids.add(id);
    if (node.name.endsWith(':unit')) {
      const measure = (selector: string) => {
        const m = x.find(selector);
        return m.length === 1 ? qname(m[0], m.text().trim()) : null;
      };
      if (x.children().length !== 1) return;
      if (
        x.children('xbrli\\:measure').length &&
        measure('xbrli\\:measure') === shares
      )
        units.set(id, 'shares');
      if (
        measure('xbrli\\:unitNumerator > xbrli\\:measure') ===
          '{http://www.xbrl.org/2003/iso4217}USD' &&
        measure('xbrli\\:unitDenominator > xbrli\\:measure') === shares
      )
        units.set(id, 'strike');
      return;
    }
    const entity = x.find('xbrli\\:identifier'),
      instant = x.find('xbrli\\:instant'),
      dim = x.find('xbrldi\\:explicitMember');
    if (
      entity.length !== 1 ||
      entity.text().trim().padStart(10, '0') !== f.cik ||
      instant.length !== 1 ||
      instant.text().trim() !== f.reportDate ||
      x.find('xbrli\\:scenario,xbrldi\\:typedMember').length
    )
      return;
    if (!dim.length && !x.find('xbrli\\:segment').length) contexts.set(id, '');
    if (dim.length !== 1) return;
    const axis = qname(dim[0], dim.attr('dimension') ?? ''),
      member = qname(dim[0], dim.text().trim());
    if (
      axis &&
      member &&
      gaap.test(axis) &&
      gaap.test(member) &&
      axis.endsWith('}AwardTypeAxis') &&
      kinds.has(member.split('}')[1])
    )
      contexts.set(id, member.split('}')[1]);
  });
  const found = new Map<EmployeeAward['kind'], EmployeeAward>();
  const conflicts = new Set<EmployeeAward['kind']>();
  const strikes = new Map<string, number | null>();
  $('ix\\:nonFraction').each((_, node) => {
    const a = node.attribs,
      tag = a.name?.split(':')[1],
      member = contexts.get(a.contextRef);
    if (
      ![options, exercise, awards].includes(tag) ||
      member === undefined ||
      (member && tag !== awards) ||
      !gaap.test(qname(node, a.name) ?? '') ||
      a.continuedAt ||
      a.target ||
      a['xsi:nil'] ||
      !/^(-?\d+|INF)$/.test(a.decimals ?? '')
    )
      return;
    const price = tag === exercise;
    if (units.get(a.unitRef) !== (price ? 'strike' : 'shares')) return;
    try {
      const n = Number(
        amount(
          $(node).text(),
          String(Number(a.scale ?? 0) + (price ? 6 : 0)),
          a.sign,
          a.format ? (qname(node, a.format) ?? a.format) : undefined,
        ),
      );
      if (!Number.isSafeInteger(n) || n < 0) return;
      const value = n / 1e6;
      if (price) {
        const old = strikes.get(a.contextRef);
        strikes.set(
          a.contextRef,
          old === undefined || old === value ? value : null,
        );
        return;
      }
      const kind =
        tag === options ? 'option' : (kinds.get(member) ?? 'nonvested');
      const prior = found.get(kind);
      if (prior && prior.sharesMillions !== value) conflicts.add(kind);
      else if (!prior)
        found.set(kind, {
          kind,
          sharesMillions: value,
          strike: null,
          cik: f.cik,
          asOf: f.reportDate!,
          filed: f.filingDate,
          accession: f.accessionNumber,
          url: f.sourceUrl,
          hash: doc.hash,
          context: a.contextRef,
          tag: a.name,
          member,
        });
    } catch {
      /* Unsupported scales and formats stay unavailable. */
    }
  });
  const option = found.get('option');
  if (option) option.strike = strikes.get(option.context) ?? null;
  return [...found.values()].filter(
    (x) =>
      !conflicts.has(x.kind) &&
      (x.kind === 'option' ||
        !found.has('nonvested') ||
        x.kind === 'nonvested'),
  );
}
