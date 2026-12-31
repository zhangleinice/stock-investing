import { eventTags } from './normalization-events';
import { nwcTags } from '../financials/non-cash-working-capital';
import { load } from 'cheerio';
import type { BaseSource } from '@company-research/shared';
import type { SecFilingDocument } from '../sec/sec-filings.service';
import { amount, qname } from '../revenue/parser/facts.cjs';
export const rateTag = 'OperatingLeaseWeightedAverageDiscountRatePercent';
export const interestTags = [
  'InterestExpenseNonoperating',
  'InterestExpense',
  'InterestExpenseDebt',
];
export const baseTags = [
  ...interestTags,
  ...nwcTags,
  'Depreciation',
  'PaymentsToAcquireIntangibleAssets',
  'PaymentsToAcquireBusinessesNetOfCashAcquired',
  'PaymentsToAcquireBusinessesGross',
  'BusinessCombinationConsiderationTransferred1',
  'RightOfUseAssetObtainedInExchangeForFinanceLeaseLiability',
  'ResearchAndDevelopmentExpense',
  'FinanceLeaseLiability',
  'FinanceLeaseLiabilityCurrent',
  'FinanceLeaseLiabilityNoncurrent',
  'FinanceLeaseInterestExpense',
  'OperatingLeaseCost',
  rateTag,
  'OperatingLeasePayments',
  'ShortTermLeaseCost',
  'VariableLeaseCost',
  'OperatingLeaseImpairmentLoss',
  'OperatingLeaseRightOfUseAsset',
  'OperatingLeaseLiability',
  'OperatingLeaseLiabilityCurrent',
  'OperatingLeaseLiabilityNoncurrent',
  'RightOfUseAssetObtainedInExchangeForOperatingLeaseLiability',
];
export function indexUrl(cik: string, accn: string) {
  return (
    'https://www.sec.gov/Archives/edgar/data/' +
    Number(cik) +
    '/' +
    accn.replaceAll('-', '') +
    '/' +
    accn +
    '-index.html'
  );
}
// Older snapshots have no supplemental CompanyFacts. Only read verified cached documents.
export function inlineBaseFacts(
  { filing: f, html, hash }: SecFilingDocument,
  $ = load(html, { xmlMode: true }),
) {
  const result: BaseSource[] = [];
  const contexts = new Map<string, { start?: string; end: string }>(),
    units = new Set<string>(),
    rates = new Set<string>();
  const currentContexts = new Set<string>();
  const ids = new Set<string>();
  $('xbrli\\:context,xbrli\\:unit').each((_, node) => {
    const id = node.attribs.id,
      x = $(node);
    if (ids.has(id)) throw Error('重复上下文');
    ids.add(id);
    if (node.name.endsWith(':unit')) {
      const m = x.find('xbrli\\:measure');
      if (
        m.length === 1 &&
        qname(m[0], m.text().trim()) === '{http://www.xbrl.org/2003/iso4217}USD'
      )
        units.add(id);
      if (
        m.length === 1 &&
        qname(m[0], m.text().trim()) ===
          '{http://www.xbrl.org/2003/instance}pure'
      )
        rates.add(id);
      return;
    }
    if (
      x.find('xbrli\\:identifier').text().trim().padStart(10, '0') !== f.cik ||
      x.find('xbrli\\:scenario').length
    )
      return;
    const segment = x.find('xbrli\\:segment');
    if (segment.length) {
      const member = segment.children();
      if (
        member.length !== 1 ||
        member.attr('dimension') !==
          'us-gaap:StatementOfFinancialPositionLocationBalanceAxis' ||
        member.text().trim() !== 'us-gaap:OtherLiabilitiesCurrent'
      )
        return;
      currentContexts.add(id);
    }
    const start = x.find('xbrli\\:startDate').text().trim() || undefined,
      end = x.find('xbrli\\:endDate,xbrli\\:instant').text().trim();
    if (end) contexts.set(id, { start, end });
  });
  $('ix\\:nonNumeric').each((_, node) => {
    const a = node.attribs,
      c = contexts.get(a.contextRef);
    if (
      !c ||
      c.start ||
      currentContexts.has(a.contextRef) ||
      a.name !== 'us-gaap:OperatingLeaseWeightedAverageRemainingLeaseTerm1' ||
      !/^\{https?:\/\/fasb.org\/us-gaap\//.test(qname(node, a.name) ?? '') ||
      a.continuedAt ||
      a.target ||
      a['xsi:nil']
    )
      return;
    const raw = $(node).text().trim();
    const duration = raw.match(/^P(?:(\d+)Y)?(?:(\d+)M)?$/);
    const years =
      a.format === 'ixt-sec:duryear' && /^\d+(\.\d+)?$/.test(raw)
        ? Number(raw)
        : !a.format && duration && raw !== 'P'
          ? Number(duration[1] ?? 0) + Number(duration[2] ?? 0) / 12
          : null;
    if (years != null && Number.isFinite(years))
      result.push({
        ...c,
        concept: a.name,
        accn: f.accessionNumber,
        filed: f.filingDate,
        val: years,
        url: f.sourceUrl,
        hash,
        context: a.contextRef,
      });
  });
  $('ix\\:nonFraction').each((_, node) => {
    const a = node.attribs,
      c = contexts.get(a.contextRef),
      name = a.name?.split(':')[1];
    if (!name) return;
    const current = currentContexts.has(a.contextRef);
    if (
      current &&
      (!/^(Operating|Finance)LeaseLiability$/.test(name) ||
        !/^other current liabilities$/i.test(
          $(node).closest('tr').find('td').first().text().trim(),
        ))
    )
      return;
    const namespace = qname(node, a.name);
    // Accept issuer extensions only with an explicit, matching standalone table row.
    const direct =
      !!namespace &&
      /^OperatingLeaseRightOfUseAsset(Amortization|Depreciation)$/.test(name) &&
      /^(?:amortization|depreciation) of operating lease right[- ]of[- ]use assets?$/i.test(
        $(node).closest('tr').find('td,th').first().text().trim(),
      );
    if (
      !c ||
      !(name === rateTag ? rates : units).has(a.unitRef) ||
      (!direct &&
        ((!baseTags.includes(name) && !eventTags.includes(name)) ||
          !/^\{https?:\/\/fasb.org\/us-gaap\//.test(namespace ?? ''))) ||
      a.continuedAt ||
      a.target ||
      a['xsi:nil'] ||
      !/^(-?\d+|INF)$/.test(a.decimals ?? '')
    )
      return;
    try {
      const val =
        Number(
          amount(
            $(node).text(),
            name === rateTag ? String(Number(a.scale ?? 0) + 10) : a.scale,
            a.sign,
            a.format ? (qname(node, a.format) ?? a.format) : undefined,
          ),
        ) / (name === rateTag ? 1e10 : 1);
      if (
        (name === rateTag ? Number.isFinite(val) : Number.isSafeInteger(val)) &&
        (val >= 0 || interestTags.includes(name))
      )
        result.push({
          ...c,
          ...(interestTags.includes(name)
            ? {
                form: f.formType,
                unit: 'USD',
                // Generic interest facts require a standalone gross expense line.
                grossInterestLine: /^(?:total )?interest expense[:.]?$/i.test(
                  $(node)
                    .closest('tr')
                    .find('td,th')
                    .first()
                    .text()
                    .trim()
                    .replace(/\s+/g, ' '),
                ),
              }
            : {}),
          concept: direct
            ? a.name
            : 'us-gaap:' + name + (current ? 'Current' : ''),
          ...(current ? { originalConcept: a.name } : {}),
          ...(/LeaseLiability/.test(name) ? { decimals: a.decimals } : {}),
          accn: f.accessionNumber,
          filed: f.filingDate,
          val,
          url: f.sourceUrl,
          hash,
          context: a.contextRef,
        });
    } catch {
      /* Unsupported numeric transformations stay unavailable. */
    }
  });
  const finance = result.filter(
    (x) => x.concept === 'us-gaap:FinanceLeaseInterestExpense',
  );
  if (
    finance.length &&
    /interest expense (?:increased|decreased) primarily due to (?:higher|lower) finance lease interest expense/i.test(
      $('body').text().replace(/\s+/g, ' '),
    )
  ) {
    for (const fact of finance) fact.financeInterestIncluded = true;
  }
  return result;
}
