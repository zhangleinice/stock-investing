import {
  leaseInterest,
  operatingLeaseEstimate,
  type BaseInputs,
} from './base.js';
export const leaseLabels = {
  complete: '可以完整调整',
  estimable: '可以经确认采用估算',
  partial: '仅提供部分参考',
  blocked: '暂不可调整',
  unnecessary: '已确认无需调整',
  missing: '未取得可靠披露',
};
const valid = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;
const pct = (n: number | null, d?: number | null) =>
  valid(n) && valid(d) && d > 0 ? (100 * n) / d : null;
export function assessLease(data: BaseInputs, rate: number | null) {
  const { lease: l, period: p, capitalInputs: c } = data;
  const inv = p?.investment,
    closing = inv?.closing,
    book = closing?.financingDebt;
  const expense = l.issue ? null : l.expense.value,
    opening = l.openingDebt.value,
    debt = l.debt.value,
    paid = l.payments?.value,
    added = l.additions.value;
  const estimate = operatingLeaseEstimate(data),
    independent = leaseInterest(data);
  const interest = l.liabilityConflict
    ? null
    : (estimate.interest ?? independent.interest ?? null);
  const change = valid(debt) && valid(opening) ? debt - opening : null;
  const residual =
    change !== null && valid(added) && valid(paid) && valid(interest)
      ? change - (added - paid + interest)
      : null;
  const review = l.review?.evidence.trim() ? l.review : undefined;
  const direct = review?.directShield;
  const reasons: string[] = [];
  const ratios = [
    pct(expense, p?.revenue.value),
    pct(expense, p?.ebit.value),
    pct(
      debt,
      valid(debt) &&
        valid(book) &&
        closing?.excludesOperatingLeases &&
        closing.end === p?.end
        ? book + debt
        : null,
    ),
  ];
  const checks = {
    cost: !!review?.expenseScope,
    investment: !!review?.separateInvestment && valid(added),
    movement:
      residual !== null &&
      Number.isFinite(review?.movementOther) &&
      Math.abs(residual - review!.movementOther!) <=
        Number.EPSILON * 8 * Math.max(1, added!, paid!, debt!, opening!),
    nwc: !!review?.nwcExcludedBoth,
    finance:
      p?.interestExpense?.status === 'verified' &&
      !!review?.financeIncluded &&
      valid(l.financeDebt?.value) &&
      valid(l.financeInterest?.value) &&
      valid(book) &&
      l.financeDebt.value <= book &&
      valid(p?.interestExpense?.value) &&
      l.financeInterest.value <= p.interestExpense.value,
    capital:
      !!p &&
      !!closing?.excludesOperatingLeases &&
      !!inv?.opening.excludesOperatingLeases &&
      closing.end === p.end &&
      Date.parse(inv.opening.end) + 86400000 === Date.parse(p.start) &&
      c?.debt?.end === p.end &&
      c.debt.accession === closing.accession &&
      c.debt.excludesOperatingLeases &&
      c.debt.financingDebt === book &&
      c.filing?.accession === closing.accession &&
      c.filing.end === p.end &&
      c.cik === data.cik,
  };
  const method =
    estimate.method ??
    (independent.interest != null
      ? independent.quarterly
        ? 'quarterly'
        : 'endpoints'
      : undefined);
  const scopeKey = JSON.stringify([
    data.cik,
    p?.start,
    p?.end,
    p?.interestExpense,
    inv,
    c?.debt,
    c?.filing,
    l,
    method,
    direct == null ? rate : null,
  ]);
  let eligibility: keyof typeof leaseLabels = 'partial';
  if (
    l.liabilityConflict ||
    (l.issue && !valid(interest)) ||
    estimate.error?.includes('不一致') ||
    estimate.error?.includes('超过') ||
    (direct != null &&
      (!valid(direct) || !valid(interest) || direct > interest))
  ) {
    eligibility = 'blocked';
    reasons.push(
      l.liabilityConflict
        ? '经营租赁负债披露冲突'
        : (estimate.error ?? '税盾范围冲突'),
    );
  } else if (
    review?.unnecessary &&
    debt === 0 &&
    opening === 0 &&
    expense === 0 &&
    added === 0
  )
    eligibility = 'unnecessary';
  else if (
    ![
      expense,
      debt,
      opening,
      l.asset.value,
      added,
      paid,
      l.current?.value,
      l.noncurrent?.value,
      l.financeDebt?.value,
      l.variable?.value,
      l.shortTerm?.value,
      interest,
      l.remainingYears?.value,
      l.points?.at(-1)?.rate.value,
    ].some(valid)
  ) {
    eligibility = 'missing';
    reasons.push('缺少同期间可靠披露，不能推定无租赁');
  } else {
    if (estimate.error) reasons.push(estimate.error);
    if (
      l.points?.length &&
      (l.points[0].debt.value !== opening ||
        l.points.at(-1)?.debt.value !== debt)
    )
      reasons.push('期初期末与分段负债不一致');
    if (!valid(debt) || !valid(opening)) reasons.push('缺少两端租赁负债');
    if (!valid(added)) reasons.push('缺少独立新增租赁资产');
    if (!checks.movement) reasons.push('付款与新增资产、负债变动未核清');
    if (!checks.nwc) reasons.push('两端营运资本排除范围待核实');
    if (!checks.cost || !checks.investment)
      reasons.push('费用、折旧及新增投入范围未核准');
    if (!checks.finance || !checks.capital)
      reasons.push('本金、利息或同日融资范围未核准');
    if (!reasons.length)
      eligibility =
        method === 'actual' && direct != null ? 'complete' : 'estimable';
  }
  const shield =
    direct ??
    (valid(rate) && rate <= 1 && valid(interest) ? interest * rate : null);
  const adoption =
    (eligibility === 'complete' || eligibility === 'estimable') &&
    shield != null &&
    estimate.depreciation != null &&
    interest != null
      ? { interest, depreciation: estimate.depreciation, shield }
      : undefined;
  return {
    scopeKey,
    method,
    eligibility,
    reasons,
    checks,
    interest,
    change,
    residual,
    ratios,
    adoption,
    needsRate: direct == null,
  };
}
