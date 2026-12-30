import {
  investmentFact as fact,
  combineInvestment,
  OPERATING_NWC_POLICY,
  type BaseSource,
  type OperatingWorkingCapital,
  type InvestmentFact,
} from '@company-research/shared';

const categories = [
  ['receivables', 'AccountsReceivableNetCurrent', 1, '应收'],
  ['inventories', 'InventoryNet', 1, '存货'],
  ['prepaid', 'PrepaidExpenseCurrent', 1, '预付'],
  ['otherReceivables', 'NontradeReceivablesCurrent', 1, '其他经营应收'],
  ['payables', 'AccountsPayableCurrent', -1, '应付'],
  ['accruedLiabilities', 'AccruedLiabilitiesCurrent', -1, '应计费用'],
  ['deferredRevenue', 'ContractWithCustomerLiabilityCurrent', -1, '递延收入'],
] as const;
export const nwcTags = [
  ...categories.map((x) => x[1]),
  'AssetsCurrent',
  'LiabilitiesCurrent',
  'CashAndCashEquivalentsAtCarryingValue',
  'ShortTermInvestments',
  'MarketableSecuritiesCurrent',
  'DebtCurrent',
  'IncomeTaxesPayable',
  'FinanceLeaseLiabilityCurrent',
  'CapitalExpendituresIncurredButNotYetPaid',
  'OtherAssetsCurrent',
  'OtherLiabilitiesCurrent',
  'PrepaidExpenseAndOtherAssetsCurrent',
  'AccountsPayableAndAccruedLiabilitiesCurrent',
];

// Only independently documented, signed changes to the operating scope can
// explain a non-zero residual. Never solve backwards for a balancing entry.
export function reconcileNwc(
  balance: InvestmentFact,
  check: InvestmentFact,
  comparable: boolean,
  complete: boolean,
  effects?: InvestmentFact,
) {
  const refs = [
    ...balance.accessions,
    ...check.accessions,
    ...(effects?.accessions ?? []),
  ];
  const diff =
    comparable && check.value !== null && balance.value !== null
      ? balance.value - check.value
      : null;
  const clean = balance.status === 'verified' && complete && diff !== null;
  const noChange = clean && !effects && Math.abs(diff) < 1e-8;
  const confirmed =
    clean &&
    effects?.status === 'verified' &&
    effects.value !== null &&
    effects.accessions.length > 0 &&
    effects.accessions.every((a) => check.accessions.includes(a)) &&
    Math.abs(diff - effects.value) < 1e-8;
  const reason = noChange
    ? '两端合计与全部同范围现金流勾稽一致，无净差额'
    : confirmed
      ? effects.reason
      : (diff === null
          ? '无完整同范围对照'
          : '余额变化与对照差 ' + Number(diff.toFixed(3)) + ' 百万美元') +
        '，并购、汇兑、重分类或混合项目未核准';
  const nonCashEffects = fact(
    noChange ? 0 : confirmed ? effects.value : null,
    reason,
    refs,
  );
  const deltaNwc =
    nonCashEffects.value === null
      ? fact(null, reason, refs)
      : combineInvestment(
          [balance, nonCashEffects],
          '余额差减非经营及非现金净影响',
          (x, y) => x - y,
        );
  return { nonCashEffects, deltaNwc };
}

export function nonCashWorkingCapital(
  cik: string,
  start: string,
  end: string,
  legs: BaseSource[],
  extra: BaseSource[],
  raw?: OperatingWorkingCapital | null,
) {
  const opening = new Date(Date.parse(start) - 86400000)
    .toISOString()
    .slice(0, 10);
  const last = legs.length === 3 ? legs[1] : legs[0];
  const flow =
    raw?.policyVersion === OPERATING_NWC_POLICY &&
    raw.cik === cik &&
    raw.unit === 'USD' &&
    raw.periodStart === start &&
    raw.periodEnd === end &&
    raw.periodKind === (legs.length === 3 ? 'TTM' : 'ANNUAL') &&
    raw.status !== 'CONFLICT' &&
    raw.status !== 'MISSING' &&
    Array.isArray(raw.items)
      ? raw
      : null;
  const items =
    flow?.items.filter(
      (x) =>
        x.status === 'INCLUDED' &&
        Array.isArray(x.sources) &&
        Number.isFinite(x.cashImpact) &&
        legs.length &&
        legs.every((l) =>
          x.sources.some(
            (y) =>
              y.unit === 'USD' &&
              y.start === l.start &&
              y.end === l.end &&
              y.accn === l.accn &&
              y.filed === l.filed,
          ),
        ),
    ) ?? [];
  const fallback = (flow?.balanceSheetCheck?.sources ?? []).filter(
    (x) =>
      x.unit === 'USD' &&
      typeof x.accn === 'string' &&
      typeof x.filed === 'string',
  ) as unknown as BaseSource[];
  // Select a single filing per balance sheet. Prefer the same comparative filing.
  function snapshot(date: string) {
    const xs = [...extra, ...fallback].filter(
      (x) =>
        last &&
        !x.start &&
        x.end === date &&
        x.filed >= date &&
        x.filed <= last.filed &&
        (x.accn !== last.accn || x.filed === last.filed) &&
        nwcTags.some((tag) => x.concept === 'us-gaap:' + tag) &&
        (!('unit' in x) || x.unit === 'USD'),
    );
    const chosen =
      xs.find((x) => x.accn === last?.accn) ??
      xs.sort((a, b) => b.filed.localeCompare(a.filed))[0];
    const values = (tag: string) =>
      xs.filter(
        (x) =>
          x.accn === chosen?.accn &&
          x.filed === chosen.filed &&
          x.concept === 'us-gaap:' + tag,
      );
    let conflict = false;
    function get(tag: string) {
      const matches = values(tag);
      if (!matches.length) return null;
      if (
        matches.some(
          (x) =>
            x.val !== matches[0].val || !Number.isFinite(x.val) || x.val < 0,
        )
      ) {
        conflict = true;
        return null;
      }
      return matches[0].val;
    }
    const components = categories.map(([key, tag, sign, label]) => ({
      key,
      sign,
      label,
      value:
        ['otherReceivables', 'accruedLiabilities'].includes(key) &&
        !items.some((x) => x.category === key)
          ? null
          : get(tag),
    }));
    // Totals are controls, never extra operating items. Mixed residuals cannot be presumed operating.
    const sum = (sign: number) =>
      components.reduce(
        (v, x) => (x.sign === sign && x.value !== null ? v + x.value : v),
        0,
      );
    const cash = get('CashAndCashEquivalentsAtCarryingValue'),
      debt = get('DebtCurrent');
    const investments = [
      get('ShortTermInvestments'),
      get('MarketableSecuritiesCurrent'),
    ].filter((x) => x !== null);
    const excludedLiabilities = [debt, get('IncomeTaxesPayable')].filter(
      (x) => x !== null,
    );
    const excludedAssets = [cash, ...investments].filter((x) => x !== null);
    const reconciles = (tag: string, sign: number, excluded: number[]) =>
      get(tag) === sum(sign) + excluded.reduce((a, b) => a + b, 0);
    const complete =
      (date !== end || chosen?.accn === last.accn) &&
      cash !== null &&
      debt !== null &&
      investments.length <= 1 &&
      reconciles('AssetsCurrent', 1, excludedAssets) &&
      reconciles('LiabilitiesCurrent', -1, excludedLiabilities) &&
      (get('FinanceLeaseLiabilityCurrent') ?? 0) <= debt &&
      ![
        'CapitalExpendituresIncurredButNotYetPaid',
        'OtherAssetsCurrent',
        'OtherLiabilitiesCurrent',
        'PrepaidExpenseAndOtherAssetsCurrent',
        'AccountsPayableAndAccruedLiabilitiesCurrent',
      ].some((t) => (get(t) ?? 0) > 0) &&
      !conflict;
    return { components, complete, accn: chosen?.accn, conflict };
  }
  const a = snapshot(opening),
    b = snapshot(end);
  // Compare only the intersection. A missing side is never treated as zero.
  const common = a.components.filter(
    (x, i) => x.value !== null && b.components[i].value !== null,
  );
  const comparable =
    common.some((x) => x.sign === 1) && common.some((x) => x.sign === -1);
  const scope = common.map((x) => x.label).join('、');
  const both =
    comparable &&
    a.complete &&
    b.complete &&
    [a, b].every(
      (s) =>
        s.components.filter((x) => x.value !== null).length === common.length,
    );
  function balance(s: ReturnType<typeof snapshot>) {
    const parts = s.components.filter(
      (x) => x.value !== null && (both || common.some((y) => y.key === x.key)),
    );
    const usable = !s.conflict && comparable;
    return fact(
      usable ? parts.reduce((v, x) => v + x.sign * x.value!, 0) / 1e6 : null,
      s.conflict
        ? '同一快照金额冲突'
        : !usable
          ? '缺少两端可比的经营资产或负债'
          : (both ? '已勾稽：' : '仅可比小计，申报版本或混合项未核清：') +
            scope,
      s.accn ? [s.accn] : [],
      both ? 'verified' : 'reference',
    );
  }
  const openingNwc = balance(a),
    closingNwc = balance(b);
  const balanceChange = combineInvestment(
    [closingNwc, openingNwc],
    '期末 − 期初' + (scope ? '。' + scope : ''),
    (x, y) => x - y,
    true,
  );
  const paired =
    comparable &&
    common.every((x) => items.filter((i) => i.category === x.key).length === 1);
  const checkItems = paired
    ? items.filter((i) => common.some((x) => x.key === i.category))
    : items;
  const cashFlowCheck = fact(
    checkItems.length
      ? -checkItems.reduce((v, x) => v + x.cashImpact!, 0) / 1e6
      : null,
    !checkItems.length
      ? '缺少同申报的可分拆经营现金流'
      : (paired ? '同项目现金流对照：' : '仅已识别现金流小计，范围不可比：') +
          checkItems.map((x) => x.label).join('、'),
    legs.map((l) => l.accn),
    'reference',
  );
  // The formal cross-check may use only the shared balance-sheet categories.
  // For research, take all independently identified annual operating flows.
  const keys = new Set(items.map((i) => i.category));
  const eligible =
    flow?.periodKind === 'ANNUAL' &&
    keys.has('receivables') &&
    keys.has('payables') &&
    keys.size === items.length &&
    !flow.items.some((i) => i.status === 'CONFLICT') &&
    flow.items.filter((i) => i.status === 'INCLUDED').length === items.length &&
    items.every((i) => !i.missingLegs?.length && i.sources.length === 1);
  const omitted = flow?.items
    .filter(
      (i) =>
        ['UNRESOLVED', 'CONFLICT'].includes(i.status) ||
        (i.status === 'MISSING' && i.sources?.length),
    )
    .map(
      (i) =>
        i.label +
        (i.cashImpact != null && Number.isFinite(i.cashImpact)
          ? '（现金影响 ' + i.cashImpact / 1e6 + '）'
          : ''),
    );
  const subtotal = eligible
    ? -items.reduce((v, x) => v + x.cashImpact!, 0) / 1e6
    : null;
  const comparison =
    balanceChange.value === null || subtotal === null
      ? '缺可比余额差'
      : !paired || items.length !== common.length
        ? '与余额差范围不同，不直接比较'
        : '余额差减现金投入为 ' +
          Number((balanceChange.value - subtotal).toFixed(3)) +
          ' 百万美元，未据此调平';
  const cashReference = fact(
    subtotal,
    (eligible
      ? '现金影响反号：' +
        items.map((x) => x.label).join('、') +
        '。' +
        comparison
      : '缺同申报独立应收、应付或分项不完整、重复') +
      (omitted?.length ? '。未纳入：' + omitted.join('、') : ''),
    legs.map((l) => l.accn),
    'reference',
  );
  const resolved =
    flow &&
    flow.items.filter((i) => i.status === 'INCLUDED').length === items.length &&
    flow.items.every(
      (x) => !['UNRESOLVED', 'CONFLICT', 'MISSING'].includes(x.status),
    ) &&
    !extra.some(
      (x) =>
        x.val > 0 &&
        legs.some((l) => l.accn === x.accn && l.end === x.end) &&
        /:(PaymentsToAcquireBusinesses|BusinessCombinationConsideration)/.test(
          x.concept,
        ),
    );
  const complete = both && items.length === common.length && !!resolved;
  const { nonCashEffects, deltaNwc } = reconcileNwc(
    balanceChange,
    cashFlowCheck,
    paired,
    complete,
  );
  return {
    cashReference,
    openingNwc,
    closingNwc,
    balanceChange,
    nonCashEffects,
    cashFlowCheck,
    deltaNwc,
  };
}
