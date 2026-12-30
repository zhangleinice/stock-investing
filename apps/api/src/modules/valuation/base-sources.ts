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
      x.find('xbrli\\:segment,xbrli\\:scenario').length ||
      x.find('xbrli\\:identifier').text().trim().padStart(10, '0') !== f.cik
    )
      return;
    const start = x.find('xbrli\\:startDate').text().trim() || undefined,
      end = x.find('xbrli\\:endDate,xbrli\\:instant').text().trim();
    if (end) contexts.set(id, { start, end });
  });
  $('ix\\:nonFraction').each((_, node) => {
    const a = node.attribs,
      c = contexts.get(a.contextRef),
      name = a.name?.split(':')[1];
    if (!name) return;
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
        (!baseTags.includes(name) ||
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
          concept: direct ? a.name : 'us-gaap:' + name,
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
  return result;
}
