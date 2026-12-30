import type {
  BasePeriod,
  BaseSource,
  InterestExpense,
  ValuationFact,
} from '@company-research/shared';
import { indexUrl, interestTags } from './base-sources';

// The EBIT legs have already passed the FY / comparable YTD checks in assembleBase.
export function matchedInterest(
  cik: string,
  p: BasePeriod,
  cached: ValuationFact | undefined,
  extra: BaseSource[],
): InterestExpense {
  const legs = p.ebit.sources;
  const today = new Date().toISOString().slice(0, 10);
  const candidates = [
    ...(Array.isArray(cached?.items) ? cached.items : []),
    ...extra,
  ] as (BaseSource & {
    form?: string;
    unit?: string;
    dimensions?: object;
    cik?: string;
    grossInterestLine?: boolean;
  })[];
  const groups = legs.map((leg) =>
    candidates
      .filter(
        (x) =>
          x &&
          x.start === leg.start &&
          x.end === leg.end &&
          x.accn === leg.accn &&
          x.filed === leg.filed &&
          x.filed <= today &&
          'form' in leg &&
          x.form === leg.form &&
          x.unit === 'USD' &&
          (!x.cik || x.cik === cik) &&
          (!x.dimensions || !Object.keys(x.dimensions).length) &&
          Number.isFinite(x.val) &&
          interestTags.some((tag) => x.concept === 'us-gaap:' + tag),
      )
      .map((x) => ({ ...x, url: x.hash ? x.url : indexUrl(cik, x.accn) })),
  );
  const fail = (
    status: InterestExpense['status'],
    reason: string,
  ): InterestExpense => ({
    status,
    reason,
    value: null,
    sources: groups.flat(),
  });
  if (![1, 3].includes(legs.length) || groups.some((g) => !g.length))
    return fail('missing', '缺少与营业利润同期间、同申报的利息费用');
  // Debt-only and finance lease amounts cannot establish a consolidated expense.
  const gross = groups.map((g) =>
    g.filter((x) => x.concept !== 'us-gaap:InterestExpenseDebt'),
  );
  if (gross.some((g) => g.some((x) => x.val !== g[0].val)))
    return fail('conflict', '同期总利息费用披露冲突');
  const tag = interestTags
    .slice(0, 2)
    .map((t) => 'us-gaap:' + t)
    .find((t) => gross.every((g) => g.some((x) => x.concept === t)));
  if (!tag)
    return fail('scopeUnknown', '缺少同口径总利息费用，不能用债项分项代替');
  const sources = gross.map(
    (g) =>
      g.find((x) => x.concept === tag && x.grossInterestLine) ??
      g.find((x) => x.concept === tag)!,
  );
  if (
    tag === 'us-gaap:InterestExpense' &&
    sources.some((x) => !x.grossInterestLine)
  )
    return fail('scopeUnknown', '尚未核实总利息费用的独立报表行');
  const usd = sources.reduce(
    (sum, x, i) => sum + (i === 2 ? -x.val : x.val),
    0,
  );
  if (!Number.isFinite(usd) || sources.some((x) => x.val < 0))
    return fail('conflict', '利息费用分项异常');
  if (
    cached?.concept === tag &&
    cached.start === p.start &&
    cached.end === p.end &&
    cached.value !== null &&
    cached.value !== usd
  )
    return fail('conflict', '利息分项与缓存合计不符');
  return { status: 'verified', value: usd / 1e6, sources };
}
