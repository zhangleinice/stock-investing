import type { CheerioAPI } from 'cheerio';
import type {
  ValuationBaseline,
  AdjustmentFact,
  AdjustmentReferences,
  AdjustmentRow,
} from '@company-research/shared';
import type { SecFilingDocument } from '../sec/sec-filings.service';
import { validateFilingReference } from '../sec/filing-identity';
import { amount, qname } from '../revenue/parser/facts.cjs';

const extensions = new Set([
  'CashCashEquivalentsAndMarketableSecurities',
  'EquityMethodInvestmentsAndOther',
  'RedeemableNoncontrollingInterestInVariableInterestEntity',
]);
const tags = new Set([
  'CashAndCashEquivalentsAtCarryingValue',
  'CashCashEquivalentsAndShortTermInvestments',
  'RestrictedCashAndCashEquivalents',
  'ShortTermInvestments',
  'OtherShortTermInvestments',
  'MarketableSecuritiesCurrent',
  'MarketableSecuritiesNoncurrent',
  'MarketableSecurities',
  'RestrictedInvestments',
  'RestrictedInvestmentsCurrent',
  'RestrictedInvestmentsNoncurrent',
  'EquitySecuritiesFvNi',
  'LongTermInvestments',
  'OtherLongTermInvestments',
  'EquitySecuritiesWithoutReadilyDeterminableFairValueAmount',
  'EquityMethodInvestments',
  'MinorityInterest',
  'NoncontrollingInterestInVariableInterestEntity',
  'RedeemableNoncontrollingInterestEquityCarryingAmount',
  'UnrecognizedTaxBenefits',
  'AccruedIncomeTaxesNoncurrent',
  'LossContingencyAccrualCarryingValueCurrent',
  'PreferredStockValue',
  'ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue',
  'AssetsOfDisposalGroupIncludingDiscontinuedOperation',
  'LiabilitiesOfDisposalGroupIncludingDiscontinuedOperation',
  ...extensions,
]);

// A narrative and a table may repeat the same fact at different XBRL precision.
// Retain the more precise amount only if it rounds to the coarser disclosure.
function precision(fact: AdjustmentFact) {
  return fact.decimals === 'INF' ? Infinity : Number(fact.decimals);
}
function consistent(a: AdjustmentFact, b: AdjustmentFact) {
  if (a.amount === b.amount) return true;
  if (precision(a) === precision(b)) return false;
  const [fine, coarse] = precision(a) > precision(b) ? [a, b] : [b, a];
  const step = 10 ** -precision(coarse);
  return (
    Number.isSafeInteger(step) &&
    step > 0 &&
    Math.round(Math.round(fine.amount * 1e6) / step) * step ===
      Math.round(coarse.amount * 1e6)
  );
}

// The cached document has already passed filing identity and content hash validation.
function instantFacts($: CheerioAPI, { filing: f }: SecFilingDocument) {
  const contexts = new Map<string, string>(),
    units = new Set<string>(),
    ids = new Set<string>();
  $('xbrli\\:unit,xbrli\\:context').each((_, node) => {
    const x = $(node),
      id = node.attribs.id;
    if (!id || ids.has(id)) throw Error('申报上下文不唯一');
    ids.add(id);
    if (node.name.endsWith(':unit')) {
      const m = x.children('xbrli\\:measure');
      if (
        m.length === 1 &&
        qname(m[0], m.text().trim()) === '{http://www.xbrl.org/2003/iso4217}USD'
      )
        units.add(id);
      return;
    }
    const entity = x.find('xbrli\\:identifier'),
      instant = x.find('xbrli\\:instant');
    if (
      entity.length !== 1 ||
      !/^\d{1,10}$/.test(entity.text().trim()) ||
      entity.text().trim().padStart(10, '0') !== f.cik ||
      instant.length !== 1 ||
      instant.text().trim() !== f.reportDate ||
      x.find('xbrli\\:scenario').length
    )
      return;
    const members = x.find('xbrldi\\:explicitMember,xbrldi\\:typedMember');
    if (x.find('xbrli\\:segment').length && !members.length) return;
    contexts.set(
      id,
      members
        .toArray()
        .map((m) => m.attribs.dimension + '=' + $(m).text().trim())
        .join(';'),
    );
  });
  const facts = new Map<string, AdjustmentFact>(),
    conflicts = new Set<string>();
  $('ix\\:nonFraction').each((_, node) => {
    const a = node.attribs,
      name = a.name?.split(':')[1],
      member = contexts.get(a.contextRef);
    if (
      !tags.has(name) ||
      member === undefined ||
      !units.has(a.unitRef) ||
      a.target ||
      a.continuedAt ||
      a['xsi:nil'] ||
      !/^(-?\d+|INF)$/.test(a.decimals ?? '')
    )
      return;
    const ns = qname(node, a.name);
    if (
      !ns ||
      (!extensions.has(name) && !/^\{https?:\/\/fasb.org\/us-gaap\//.test(ns))
    )
      return;
    let scope = name;
    if (member) {
      if (
        /^RestrictedInvestments(Current|Noncurrent)$/.test(name) &&
        /^us-gaap:StatementOfFinancialPositionLocationBalanceAxis=us-gaap:(Short|Long)TermInvestments$/.test(
          member,
        )
      )
        scope = name;
      else if (
        name === 'LongTermInvestments' &&
        /^us-gaap:(FinancialInstrument|FairValueByAssetClass)Axis=us-gaap:(Debt|Equity)SecuritiesMember$/.test(
          member,
        )
      )
        scope = member.endsWith('DebtSecuritiesMember')
          ? 'longDebt'
          : 'longEquity';
      else if (
        name === 'EquitySecuritiesFvNi' &&
        /MarketableEquitySecuritiesMember/.test(member) &&
        /restriction.{0,35}sell/i.test($(node).parent().parent().text())
      )
        scope = 'restrictedHolding';
      else return;
    }
    const raw = $(node).text().trim();
    try {
      const value = Number(
        amount(
          raw,
          a.scale,
          a.sign,
          a.format ? (qname(node, a.format) ?? a.format) : undefined,
        ),
      );
      if (!Number.isSafeInteger(value) || value < 0) return;
      const item = {
        tag: a.name,
        context: a.contextRef,
        member,
        id: a.id ?? '',
        scale: Number(a.scale ?? 0),
        decimals: a.decimals,
        raw,
        amount: value / 1e6,
        scope,
      };
      const prior = facts.get(scope);
      if (prior && !consistent(prior, item)) conflicts.add(scope);
      else if (!prior || precision(item) > precision(prior))
        facts.set(scope, item);
    } catch {
      /* Unsupported formats are not zero. */
    }
  });
  return { facts, conflicts };
}

type Part = AdjustmentFact | undefined;
const parts = (...xs: Part[]) => xs.filter((x): x is AdjustmentFact => !!x);
function row(
  selected: Part[],
  issue?: string,
  notes: Part[] = [],
): AdjustmentRow {
  const xs = parts(...selected);
  return {
    amount: xs.length ? xs.reduce((s, x) => s + x.amount, 0) : null,
    components: [...xs, ...parts(...notes)],
    scopes: xs.map((x) => x.scope),
    issue,
  };
}
function conflict(r: AdjustmentRow) {
  r.conflict = true;
  r.amount = null;
  r.issue = '披露范围或金额冲突，请先核实原表';
}
export function adjustmentReferences(
  $: CheerioAPI,
  doc: SecFilingDocument,
  baseline?: ValuationBaseline | null,
): AdjustmentReferences {
  const { filing: f, hash } = doc;
  validateFilingReference(f);
  if (f.formType !== '10-Q' && f.formType !== '10-K') throw Error('非定期报告');
  const { facts, conflicts } = instantFacts($, doc);
  // Only exact CompanyFacts observations, never V1 fallback amounts or aggregates.
  const cache = baseline?.bridgeDisclosures;
  if (
    baseline?.cik === f.cik &&
    cache?.version === 1 &&
    cache.cik === f.cik &&
    cache.asOf === f.reportDate
  ) {
    for (const x of Object.values(cache.items ?? {})) {
      if (
        !x?.concept ||
        !x.concept.startsWith('us-gaap:') ||
        x.items?.length !== 1 ||
        x.end !== f.reportDate ||
        x.start ||
        x.value === null ||
        x.value < 0 ||
        !Number.isSafeInteger(x.value)
      )
        continue;
      const [item] = x.items,
        scope = x.concept.slice(8);
      if (
        !tags.has(scope) ||
        item.scopeConflict ||
        item.concept !== x.concept ||
        item.unit !== 'USD' ||
        item.start ||
        item.end !== f.reportDate ||
        item.accn !== f.accessionNumber ||
        item.filed !== f.filingDate ||
        item.form !== f.formType ||
        item.val !== x.value
      )
        continue;
      const existing = facts.get(scope);
      if (existing && existing.amount !== x.value / 1e6) conflicts.add(scope);
      else if (!existing)
        facts.set(scope, {
          scope,
          tag: x.concept,
          context: 'CompanyFacts',
          member: '',
          id: '',
          scale: 0,
          decimals: '',
          raw: String(x.value),
          amount: x.value / 1e6,
        });
    }
  }
  const get = (tag: string) => facts.get(tag);
  const cash = get('CashAndCashEquivalentsAtCarryingValue'),
    cashTotal = get('CashCashEquivalentsAndShortTermInvestments');
  const combined = get('CashCashEquivalentsAndMarketableSecurities');
  const current = get('MarketableSecuritiesCurrent'),
    noncurrent = get('MarketableSecuritiesNoncurrent'),
    generic = get('MarketableSecurities');
  const short = get('ShortTermInvestments'),
    other = get('OtherShortTermInvestments'),
    shortPart = short ?? other;
  const mixed = get('LongTermInvestments'),
    debt = get('longDebt'),
    equity = get('longEquity');
  const split = !!(
    mixed &&
    debt &&
    equity &&
    mixed.amount === debt.amount + equity.amount
  );
  const restricted = parts(
    get('RestrictedInvestments'),
    get('RestrictedInvestmentsCurrent'),
    get('RestrictedInvestmentsNoncurrent'),
    get('restrictedHolding'),
  );
  const nonlisted = get(
      'EquitySecuritiesWithoutReadilyDeterminableFairValueAmount',
    ),
    method = get('EquityMethodInvestmentsAndOther'),
    total = get('OtherLongTermInvestments'),
    associate = get('EquityMethodInvestments');
  const nci = get('MinorityInterest'),
    vie = get('NoncontrollingInterestInVariableInterestEntity');
  const redeem =
    get('RedeemableNoncontrollingInterestEquityCarryingAmount') ??
    get('RedeemableNoncontrollingInterestInVariableInterestEntity');
  const pref = get('PreferredStockValue'),
    convertible = get(
      'ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue',
    );
  // A VIE-only tag cannot establish consolidated scope on its own.
  const group =
    vie?.id &&
    /total noncontrolling interests.{0,30}in our consolidated subsidiaries/i.test(
      $('ix\\:nonFraction')
        .filter((_, n) => n.attribs.id === vie.id)
        .parent()
        .parent()
        .text(),
    );
  // Restricted balances are informational sub-amounts, not automatic deductions.
  const restrictedTotal = get('RestrictedInvestments');
  const restrictedShort = get('RestrictedInvestmentsCurrent'),
    restrictedLong = get('RestrictedInvestmentsNoncurrent');
  const rows = {
    cash: row([cash], undefined, [get('RestrictedCashAndCashEquivalents')]),
    securities: row(
      [shortPart, current, noncurrent, generic, split ? debt : undefined],
      restricted.length
        ? '含受限投资，核实可支配金额'
        : generic
          ? '核实长短期范围及分列投资'
          : undefined,
      [...restricted, cashTotal, combined, mixed, ...(split ? [] : [debt])],
    ),
    holdings: row(
      [split ? equity : (total ?? associate)],
      '核实持股范围及账面近似',
      [
        nonlisted,
        method,
        split ? mixed : undefined,
        ...(split || total ? [associate] : []),
      ],
    ),
    otherAssets: row([], '核实闲置或待售资产及预测范围', [
      get('AssetsOfDisposalGroupIncludingDiscontinuedOperation'),
    ]),
    debtClaims: row([]),
    nci: row([nci ?? (group ? vie : undefined)], '核实合并范围及可赎回部分', [
      redeem,
      ...(nci || !group ? [vie] : []),
    ]),
    otherLiabilities: row(
      [get('LossContingencyAccrualCarryingValueCurrent')],
      '核实预测未含义务及支付金额',
      [
        get('LiabilitiesOfDisposalGroupIncludingDiscontinuedOperation'),
        get('UnrecognizedTaxBenefits'),
        get('AccruedIncomeTaxesNoncurrent'),
      ],
    ),
    preferredClaims: row([pref ?? convertible], undefined, [
      pref ? convertible : undefined,
    ]),
  };
  if (
    restrictedTotal &&
    restrictedShort &&
    restrictedLong &&
    Math.abs(
      restrictedTotal.amount - restrictedShort.amount - restrictedLong.amount,
    ) > 0.0000005
  )
    conflict(rows.securities);
  if (
    (short && other) ||
    (shortPart && current) ||
    (generic && (current || noncurrent)) ||
    (generic &&
      shortPart &&
      (!cash ||
        !cashTotal ||
        cash.amount + shortPart.amount !== cashTotal.amount))
  )
    conflict(rows.securities);
  if (
    cash &&
    combined &&
    rows.securities.amount !== null &&
    Math.abs(combined.amount - cash.amount - rows.securities.amount) > 0.0000005
  )
    conflict(rows.securities);
  if (
    cash &&
    cashTotal &&
    (shortPart || current) &&
    Math.abs(cash.amount + (shortPart ?? current)!.amount - cashTotal.amount) >
      0.0000005
  )
    conflict(rows.securities);
  if (
    !rows.securities.issue &&
    rows.securities.amount !== null &&
    !(combined && cash) &&
    !((shortPart || current) && (noncurrent || split))
  )
    rows.securities.issue = '仅识别部分证券，请核实长期项目';
  if ((mixed || debt || equity) && (!split || total)) {
    conflict(rows.securities);
    conflict(rows.holdings);
  }
  if (
    total &&
    nonlisted &&
    method &&
    total.amount !== nonlisted.amount + method.amount
  )
    conflict(rows.holdings);
  if (total && !method && !nonlisted)
    rows.holdings.issue = '混合长期投资，先排除证券及经营资产';
  if (nci && group && vie && nci.amount !== vie.amount) conflict(rows.nci);
  if (redeem && rows.nci.amount !== null && redeem.amount > rows.nci.amount)
    conflict(rows.nci);
  for (const r of Object.values(rows))
    if (r.components.some((x) => conflicts.has(x.scope))) conflict(r);
  return {
    cik: f.cik,
    accession: f.accessionNumber,
    asOf: f.reportDate!,
    filed: f.filingDate,
    url: f.sourceUrl,
    hash,
    version: 'bridge-v1',
    rows,
  };
}
