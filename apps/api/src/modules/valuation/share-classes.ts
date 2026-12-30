import { load } from 'cheerio';
import type { CapitalInputs, ShareClass } from '@company-research/shared';
import { amount, qname } from '../revenue/parser/facts.cjs';
import { filingDateValid } from '../sec/filing-identity';
import type { SecFilingDocument } from '../sec/sec-filings.service';

const gaap = /^\{https?:\/\/fasb\.org\/us-gaap\//;
const dei = /^\{https?:\/\/xbrl\.sec\.gov\/dei\//;
function check(value: unknown): asserts value {
  if (!value) throw Error('股数、类别或统计日无法核对');
}

// Unlike monetary statement totals, cover facts may have a class-of-stock axis.
export function readShareClasses({
  filing: f,
  html,
}: SecFilingDocument): Pick<CapitalInputs, 'shareClasses' | 'shareSource'> {
  const $ = load(html, { xmlMode: true });
  const contexts = new Map<
    string,
    { day: string; member: string | null; id: string | null }
  >();
  const endContexts = new Set<string>();
  const units = new Set<string>(),
    ids = new Set<string>();
  $('xbrli\\:context,xbrli\\:unit').each((_, el) => {
    const x = $(el),
      key = el.attribs.id;
    check(key && !ids.has(key));
    ids.add(key);
    if (el.name.endsWith(':unit')) {
      const m = x.children('xbrli\\:measure');
      if (
        m.length === 1 &&
        qname(m[0], m.text().trim()) ===
          '{http://www.xbrl.org/2003/instance}shares'
      )
        units.add(key);
      return;
    }
    if (x.find('xbrli\\:instant').text().trim() === f.reportDate)
      endContexts.add(key);
    const dim = x.find('xbrldi\\:explicitMember');
    if (
      x.find('xbrli\\:identifier').text().trim().padStart(10, '0') !== f.cik ||
      x.find('xbrli\\:scenario,xbrldi\\:typedMember').length ||
      dim.length > 1
    )
      return;
    let member = null,
      id: string | null = null;
    if (dim.length) {
      const axis = qname(dim[0], dim.attr('dimension') ?? '');
      member = qname(dim[0], dim.text().trim());
      if (!axis || !gaap.test(axis) || !member) return;
      // A statement of equity may repeat the aggregate as a common-stock component.
      if (
        axis.endsWith('}StatementEquityComponentsAxis') &&
        gaap.test(member) &&
        member.endsWith('}CommonStockMember')
      ) {
        contexts.set(key, {
          day: x.find('xbrli\\:instant').text().trim(),
          member,
          id: null,
        });
        return;
      }
      if (!axis.endsWith('}StatementClassOfStockAxis')) return;
      id =
        member
          .split('}')[1]
          .match(
            /^(?:CommonStock|Common|CapitalStock|Capital)Class([A-Z0-9]+)Member$/,
          )?.[1] ?? null;
      if (!id) return;
    } else if (x.find('xbrli\\:segment').length) return;
    contexts.set(key, {
      day: x.find('xbrli\\:instant').text().trim(),
      member,
      id,
    });
  });
  const listed = new Set<string>(),
    known = new Set<string>();
  const cover = $(
    'ix\\:nonFraction[name$=":EntityCommonStockSharesOutstanding"]',
  );
  const end = $(
    'ix\\:nonFraction[name$=":CommonStockSharesOutstanding"]',
  ).filter(
    (_, el) =>
      endContexts.has(el.attribs.contextRef) &&
      gaap.test(qname(el, el.attribs.name) ?? ''),
  );
  end.each((_, el) => {
    const c = contexts.get(el.attribs.contextRef);
    check(c);
    if (c.id) known.add(c.id);
  });
  $('ix\\:nonNumeric[name$=":TradingSymbol"]').each((_, el) => {
    const id = contexts.get(el.attribs.contextRef)?.id;
    if (
      id &&
      dei.test(qname(el, el.attribs.name) ?? '') &&
      $(el).text().trim()
    ) {
      listed.add(id);
      known.add(id);
    }
  });
  const rows = new Map<string, ShareClass>();
  (cover.length ? cover : end).each((_, el) => {
    const a = el.attribs,
      c = contexts.get(a.contextRef),
      ns = qname(el, a.name);
    check(
      c &&
        ns &&
        (cover.length ? dei : gaap).test(ns) &&
        units.has(a.unitRef) &&
        (!a.format || qname(el, a.format)) &&
        !a.target &&
        !a.continuedAt &&
        !a['xsi:nil'] &&
        /^(?:-?\d{1,2}|INF)$/.test(a.decimals),
    );
    check(
      filingDateValid(c.day) &&
        c.day <= f.filingDate &&
        f.reportDate &&
        c.day >= f.reportDate,
    );
    const rawShares = Number(
      amount(
        $(el).text(),
        a.scale,
        a.sign,
        a.format ? qname(el, a.format) : undefined,
      ),
    );
    check(Number.isSafeInteger(rawShares) && rawShares > 0);
    const classId = c.id ?? 'common',
      old = rows.get(classId);
    if (old) {
      check(
        old.rawShares === rawShares &&
          old.asOf === c.day &&
          (old.member === c.member || !c.id),
      );
      return;
    }
    rows.set(classId, {
      classId,
      label: c.id ? c.id + ' 类' : '普通股',
      context: a.contextRef,
      member: c.member,
      rawShares,
      sharesMillions: rawShares / 1e6,
      scale: Number(a.scale ?? 0),
      decimals: a.decimals,
      asOf: c.day,
      estimateRequired: !!c.id && !listed.has(c.id),
    });
  });
  check(
    [...known].every((id) => rows.has(id)) &&
      new Set([...rows.values()].map((x) => x.asOf)).size === 1,
  );
  const total = rows.get('common');
  if (total && rows.size > 1) {
    rows.delete('common');
    const tolerance = (x: ShareClass) =>
      x.decimals === 'INF' ? 0 : 0.5 * 10 ** -Number(x.decimals);
    check(
      Math.abs(
        [...rows.values()].reduce((n, x) => n - x.rawShares, total.rawShares),
      ) <=
        [...rows.values()].reduce((n, x) => n + tolerance(x), tolerance(total)),
    );
  }
  check(rows.has('common') || rows.size > 1);
  return {
    shareClasses: [...rows.values()],
    shareSource: cover.length ? 'cover' : 'periodEnd',
  };
}
