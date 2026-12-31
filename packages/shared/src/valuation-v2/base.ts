import { selectNetInvestment } from './reinvestment.js';
// Monetary amounts in USD millions. Rates are decimal fractions.
export interface BaseSource {
  concept: string;
  accn: string;
  filed: string;
  start?: string;
  end: string;
  val: number;
  url: string;
  hash?: string;
  context?: string;
  decimals?: string | number;
  originalConcept?: string;
  financeInterestIncluded?: boolean;
}
export interface BaseAmount {
  value: number | null;
  sources: BaseSource[];
}
export interface BaseCapital {
  end: string;
  accession: string | null;
  invested: number | null;
  financingDebt: number | null;
  excludesOperatingLeases: boolean;
}
export interface BaseInvestment {
  capex: BaseAmount;
  da: BaseAmount;
  approximate: boolean;
  opening: BaseCapital;
  closing: BaseCapital;
}
export interface InterestExpense extends BaseAmount {
  status: 'verified' | 'missing' | 'conflict' | 'scopeUnknown';
  reason?: string;
}
export interface BasePeriod {
  normalization?: import('./normalization.js').NormalizationCoverage;
  interestExpense?: InterestExpense;
  investment?: BaseInvestment;
  start: string;
  end: string;
  revenue: BaseAmount;
  ebit: BaseAmount;
  rd: BaseAmount;
}
export interface LeasePoint {
  rounding?: { difference: number; components: BaseSource[] };
  end: string;
  debt: BaseAmount;
  // Annual decimal rate, not a dollar amount.
  rate: BaseAmount;
}
export interface BaseInputs {
  adjustmentReferences?: import('./equity-adjustments.js').AdjustmentReferences;
  capitalInputs?: import('./capital.js').CapitalInputs;
  reinvestment?: import('./reinvestment.js').ReinvestmentHistory;
  cik: string;
  kind: 'TTM' | 'FY' | 'MISSING';
  reason: string;
  period: BasePeriod | null;
  history: BasePeriod[];
  fiscalYear?: Pick<
    BaseInputs,
    'kind' | 'period' | 'reason' | 'research' | 'lease'
  >;
  research: BaseAmount[];
  lease: Record<
    'expense' | 'asset' | 'debt' | 'openingDebt' | 'additions',
    BaseAmount
  > & {
    current?: BaseAmount;
    noncurrent?: BaseAmount;
    financeDebt?: BaseAmount;
    financeInterest?: BaseAmount;
    remainingYears?: BaseAmount;
    shortTerm?: BaseAmount;
    variable?: BaseAmount;
    liabilityConflict?: boolean;
    review?: {
      unnecessary?: boolean;
      expenseScope?: boolean;
      separateInvestment?: boolean;
      financeIncluded?: boolean;
      nwcExcludedBoth?: boolean;
      movementOther?: number;
      directShield?: number;
      evidence: string;
    };
    payments?: BaseAmount;
    depreciation?: BaseAmount;
    points?: LeasePoint[];
    issue?: string;
  };
}
export type LeaseField =
  | 'expense'
  | 'depreciation'
  | 'interest'
  | 'additions'
  | 'openingDebt'
  | 'debt'
  | 'shield';
export interface BaseDraft {
  normalize?: boolean;
  excludedResearch?: number;
  includesResearch?: boolean;
  includesLease?: boolean;
  normalized?: number | null;
  capitalize?: boolean;
  life?: number | null;
  research?: Record<number, number | null>;
  researchBalances?: Partial<
    Record<'opening' | 'closing' | 'amortization', number | null>
  >;
  leaseEnabled?: boolean;
  leaseBasis?: 'verified' | 'estimated';
  leaseScope?: string;
  lease?: Partial<Record<LeaseField, number | null>>;
}
const valid = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const positiveOrZero = (v: unknown): v is number => valid(v) && v >= 0;
export function researchRoll(values: (number | null)[]) {
  const life = values.length - 1;
  if (life < 1 || !values.every(positiveOrZero)) return null;
  const amortization = values.slice(1).reduce((s, v) => s + v, 0) / life;
  const cohorts = values.map((eligible, i) => ({
    eligible,
    amortization: i === 0 ? 0 : eligible / life,
    remainingRatio: (life - i) / life,
    remainingAsset: (eligible * (life - i)) / life,
  }));
  const closing = cohorts.reduce((s, row) => s + row.remainingAsset, 0);
  const change = values[0] - amortization;
  return { amortization, opening: closing - change, closing, change, cohorts };
}

// A pre-tax estimate is not authorization to adjust financing or cash flows.
export function operatingLeaseEstimate(data: BaseInputs) {
  const { period, lease } = data;
  const expense = lease.expense.value;
  if (lease.issue) return { error: lease.issue };
  if (!period || !positiveOrZero(expense))
    return { error: '缺少同期间经营租赁费用' };
  const actual = lease.depreciation?.value;
  if (actual != null) {
    if (!positiveOrZero(actual) || actual > expense)
      return { error: '披露摊销与经营租赁费用不一致' };
    return {
      method: 'actual' as const,
      expense,
      depreciation: actual,
      interest: expense - actual,
      change: expense - actual,
    };
  }
  const estimate = leaseInterest(data);
  if (estimate.error !== undefined) return { error: estimate.error };
  const { interest, quarterly } = estimate;
  if (!Number.isFinite(interest) || interest > expense)
    return { error: '隐含利息超过经营租赁费用' };
  return {
    method: quarterly ? ('quarterly' as const) : ('endpoints' as const),
    expense,
    depreciation: expense - interest,
    interest,
    change: interest,
  };
}

export function leaseInterest({ period, lease }: BaseInputs) {
  if (!period) return { error: '缺少基期' };
  const points = lease.points ?? [];
  const last = points.at(-1);
  if (
    !last ||
    ![2, 5].includes(points.length) ||
    last.end !== period.end ||
    Date.parse(period.start) - Date.parse(points[0].end) !== 86400000 ||
    points.some((x) => !positiveOrZero(x.debt.value))
  )
    return { error: '缺少匹配的期初或期末经营租赁负债' };
  if (points.some((x) => !positiveOrZero(x.rate.value) || x.rate.value >= 1))
    return { error: '缺少经营租赁专属折现率' };
  const quarterly = points.length === 5;
  let interest = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const days = (Date.parse(b.end) - Date.parse(a.end)) / 86400000;
    if (
      !Number.isFinite(days) ||
      (quarterly ? days < 80 || days > 100 : days < 350 || days > 380)
    )
      return { error: '租赁数据期间不连续' };
    interest +=
      (a.debt.value! * a.rate.value! + b.debt.value! * b.rate.value!) /
      2 /
      (points.length - 1);
  }
  return { interest, quarterly };
}
export function adjustBase(data: BaseInputs, draft: BaseDraft) {
  const errors: string[] = [];
  const original = data.period?.ebit.value ?? null,
    revenue = data.period?.revenue.value ?? null;
  const normalized = draft.normalize ? draft.normalized : original;
  if (!valid(normalized)) errors.push('缺少可用营业利润');
  const life = draft.life;
  const schedule =
    draft.capitalize &&
    valid(life) &&
    Number.isInteger(life) &&
    life > 0 &&
    life <= 10
      ? Array.from(
          { length: life + 1 },
          (_, i) => data.research[i]?.value ?? draft.research?.[i] ?? null,
        )
      : [];
  const exclusion =
    draft.normalize && draft.capitalize ? (draft.excludedResearch ?? 0) : 0;
  if (exclusion !== 0) {
    if (
      !positiveOrZero(exclusion) ||
      !valid(schedule[0]) ||
      exclusion > schedule[0]
    )
      errors.push('研发交集无法核准');
    else schedule[0] -= exclusion;
  }
  const current = schedule[0] ?? data.research[0]?.value ?? draft.research?.[0];
  const roll = researchRoll(schedule);
  const cohorts = roll?.cohorts.map((row, i) => {
    const sources = data.research[i]?.sources ?? [];
    const excluded = i === 0 ? exclusion : 0;
    return {
      ...row,
      excluded,
      original: data.research[i]?.value ?? row.eligible + excluded,
      end:
        i === 0
          ? data.period?.end
          : sources
              .map((s) => s.end)
              .sort()
              .at(-1),
      sources,
    };
  });
  let rd: Omit<NonNullable<typeof roll>, 'cohorts'> | null = roll;
  const { opening, closing, amortization } = draft.researchBalances ?? {};
  if (
    !rd &&
    draft.capitalize &&
    valid(life) &&
    Number.isSafeInteger(life) &&
    life > 0 &&
    positiveOrZero(current) &&
    positiveOrZero(opening) &&
    positiveOrZero(closing) &&
    positiveOrZero(amortization)
  ) {
    if (
      Math.abs(opening + current - amortization - closing) < 1e-7 &&
      amortization <= opening &&
      closing >= current &&
      (life !== 1 || amortization === opening)
    ) {
      rd = { opening, closing, amortization, change: current - amortization };
    } else errors.push('研发资产不勾稽，请核实次年起摊销及期初、期末金额');
  }
  if (draft.capitalize && !rd && !errors.length)
    errors.push('请输入正整数年限并补齐研发窗口或资产对账金额');
  const l = draft.lease ?? {},
    ref = data.lease;
  // Manual amounts refer only to the operating leases being reclassified.
  const expense = l.expense ?? ref.expense.value,
    additions = l.additions ?? ref.additions.value;
  const debt = l.debt ?? ref.debt.value,
    openingDebt = l.openingDebt ?? ref.openingDebt.value;
  const { depreciation, interest, shield } = l;
  let lease = null;
  let leaseIssue: string | undefined;
  if (draft.leaseEnabled && !draft.lease) {
    const estimate = operatingLeaseEstimate(data);
    if (estimate.error !== undefined) {
      leaseIssue = estimate.error;
      errors.push(leaseIssue);
    } else
      lease = {
        ...estimate,
        openingDebt,
        debt,
        additions,
        shield: null,
        netInvestment: positiveOrZero(additions)
          ? additions - estimate.depreciation
          : null,
      };
  } else if (draft.leaseEnabled) {
    if (
      !positiveOrZero(expense) ||
      !positiveOrZero(additions) ||
      !positiveOrZero(debt) ||
      !positiveOrZero(openingDebt) ||
      !positiveOrZero(depreciation) ||
      !positiveOrZero(interest) ||
      !positiveOrZero(shield)
    )
      errors.push('经营租赁数据不完整，请补充非负估算值或关闭租赁调整');
    else if (
      Math.abs(expense - depreciation - interest) > 1e-7 ||
      shield > interest
    )
      errors.push('租赁费用应等于折旧与融资利息之和，实际税盾不能超过利息');
    else
      lease = {
        method: 'reconciled' as const,
        expense,
        interest,
        depreciation,
        additions,
        change: expense - depreciation,
        netInvestment: additions - depreciation,
        openingDebt,
        debt,
        shield,
      };
  }
  const period = data.period;
  const matched =
    data.kind === 'FY'
      ? (data.reinvestment?.fiscalYear ?? data.reinvestment?.base)
      : data.reinvestment?.base;
  const spending =
    matched && matched.start === period?.start && matched.end === period.end
      ? matched
      : undefined;
  const selection = spending && selectNetInvestment(spending.metrics);
  // Legacy responses have only the cash PP&E / complete D&A reference.
  const investment = data.period?.investment;
  const capex = investment?.capex.value,
    da = investment?.da.value;
  const netCapex = selection
    ? selection.display.value
    : positiveOrZero(capex) && positiveOrZero(da)
      ? capex - da
      : null;
  const rdDelta = draft.capitalize ? rd?.change : 0;
  const leaseDelta = draft.leaseEnabled ? lease?.netInvestment : 0;
  const adjustedNetCapex =
    netCapex !== null && valid(rdDelta) && valid(leaseDelta)
      ? netCapex + rdDelta + leaseDelta
      : null;

  function adjustedCapital(
    side: 'opening' | 'closing',
    leaseBalance: number | null | undefined,
  ) {
    const base = investment?.[side];
    const asset = draft.capitalize ? rd?.[side] : 0;
    const liability = !draft.leaseEnabled
      ? 0
      : base?.excludesOperatingLeases
        ? leaseBalance
        : null;
    return {
      invested:
        valid(base?.invested) && valid(asset) && positiveOrZero(liability)
          ? base.invested + asset + liability
          : null,
      financingDebt:
        positiveOrZero(base?.financingDebt) && positiveOrZero(liability)
          ? base.financingDebt + liability
          : null,
    };
  }
  const beginning = adjustedCapital('opening', lease?.openingDebt),
    ending = adjustedCapital('closing', lease?.debt);
  const included = draft.normalize
    ? (draft.includesResearch ? (rd?.change ?? 0) : 0) +
      (draft.includesLease ? (lease?.change ?? 0) : 0)
    : 0;
  const taxBase = valid(normalized) ? normalized - included : null;
  const change = (rd?.change ?? 0) + (lease?.change ?? 0);
  const adjusted =
    !errors.length && taxBase !== null && original !== null
      ? taxBase + change
      : null;
  const history = data.history.flatMap((h) =>
    valid(h.ebit.value) ? [h.ebit.value] : [],
  );
  return {
    errors,
    leaseBasis: draft.leaseBasis,
    leaseScope: draft.leaseScope,
    netCapex,
    adjustedNetCapex,
    spending,
    netScope: selection?.scope ?? 'cash',
    netCapexStatus:
      netCapex === null
        ? 'missing'
        : selection?.scope === 'full'
          ? 'verified'
          : 'reference',
    adjustedNetCapexStatus:
      adjustedNetCapex === null
        ? 'missing'
        : selection?.scope === 'full' &&
            (!draft.leaseEnabled ||
              (lease?.method === 'reconciled' &&
                draft.leaseBasis !== 'estimated'))
          ? 'verified'
          : 'reference',
    capital: {
      beginning,
      ending,
      average:
        valid(beginning.invested) && valid(ending.invested)
          ? (beginning.invested + ending.invested) / 2
          : null,
    },
    original,
    revenue,
    average: history.length
      ? history.reduce((s, v) => s + v, 0) / history.length
      : null,
    count: history.length,
    normalization:
      taxBase !== null && original !== null ? taxBase - original : null,
    rd,
    schedule,
    cohorts,
    manualRoll: !!rd && (!schedule.length || schedule.includes(null)),
    lease,
    leaseIssue,
    leaseStatus: !draft.leaseEnabled
      ? 'disabled'
      : !lease
        ? 'unavailable'
        : lease.method === 'reconciled'
          ? 'reconciled'
          : 'ebitOnly',
    adjusted,
    margin:
      adjusted !== null && revenue !== null && revenue > 0
        ? adjusted / revenue
        : null,
    // Keep the pre-reclassification tax base; add back only realized lease tax relief.
    effects:
      adjusted === null || (lease && lease.method !== 'reconciled')
        ? null
        : {
            taxBase,
            operatingTaxIncrease: lease?.shield ?? 0,
            netCapexChange: (rd?.change ?? 0) + (lease?.netInvestment ?? 0),
            openingCapitalChange:
              (rd?.opening ?? 0) + (lease?.openingDebt ?? 0),
            closingCapitalChange: (rd?.closing ?? 0) + (lease?.debt ?? 0),
            financingDebtChange: lease?.debt ?? 0,
            interestChange: lease?.interest ?? 0,
          },
  };
}
