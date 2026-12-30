// Rates are decimal fractions, amounts USD millions. Deliberately no historical
// reinvestment, ROIC or capital inputs: these are independent assumptions.
export interface ReinvestmentAssumptions {
  model: 'reinvestmentDriven';
  years: number | null;
  reinvestmentRate: number | null;
  incrementalRoic: number | null;
  operatingTaxRate: number | null;
}
export interface EfficiencyAssumptions {
  model: 'efficiency';
  years: number | null;
  reinvestmentRate: number | null;
  initialRoic: number | null;
  targetRoic: number | null;
  transitionYears: number | null;
  operatingTaxRate: number | null;
}
export interface RevenueAssumptions {
  model: 'revenue';
  years: number | null;
  revenueGrowth: number | null;
  targetMargin: number | null;
  transitionYears: number | null;
  salesToCapital: number | null;
  operatingTaxRate: number | null;
  releaseConfirmed?: boolean;
}
type ReturnAssumptions = ReinvestmentAssumptions | EfficiencyAssumptions;
export type ForecastAssumptions = ReturnAssumptions | RevenueAssumptions;
export interface ForecastBase {
  revenue?: number | null;
  end: string;
  ebit: number | null;
  taxRate: number | null;
  nopat: number | null;
  issue?: string;
}
export interface CashFlowYear {
  yearIndex: number;
  growthRate: number | null;
  taxRate: number;
  ebit: number;
  operatingTax: number;
  nopat: number;
  reinvestmentRate: number | null;
  reinvestment: number;
  fcff: number;
}
export interface ForecastYear extends CashFlowYear {
  growthRate: number;
  reinvestmentRate: number;
}
export interface EfficiencyYear extends ForecastYear {
  roic: number;
  investmentGrowth: number;
  efficiencyGrowth: number;
}
export interface RevenueYear extends CashFlowYear {
  revenueGrowth: number;
  revenue: number;
  revenueChange: number;
  operatingMargin: number;
  growthRate: null;
  reinvestmentRate: null;
}
type PreviewYear = Omit<RevenueYear, 'reinvestment' | 'fcff'> & {
  reinvestment: null;
  fcff: null;
};
export interface ForecastResult<
  Y extends CashFlowYear = ForecastYear | EfficiencyYear,
> {
  status: 'ready' | 'pending' | 'invalid' | 'inapplicable';
  growthRate: number | null;
  startingNopat: number | null;
  taxDifference: number | null;
  rows: Y[];
  issues: string[];
}
const finite = (n: number | null): n is number =>
  n !== null && Number.isFinite(n);
export function forecastReinvestment(
  base: ForecastBase | null,
  input: ReinvestmentAssumptions,
): ForecastResult {
  return forecastCashFlows(base, input);
}

interface RevenueResult extends ForecastResult<RevenueYear> {
  previewRows: PreviewYear[];
}
export function forecastCashFlows(
  base: ForecastBase | null,
  input: RevenueAssumptions,
): RevenueResult;
export function forecastCashFlows(
  base: ForecastBase | null,
  input: ReturnAssumptions,
): ForecastResult;
export function forecastCashFlows(
  base: ForecastBase | null,
  input: ForecastAssumptions,
): ForecastResult | RevenueResult;
export function forecastCashFlows(
  base: ForecastBase | null,
  input: ForecastAssumptions,
): ForecastResult | RevenueResult {
  if (input.model === 'revenue') return forecastRevenue(base, input);
  const { years, reinvestmentRate: b, operatingTaxRate: t } = input;
  const efficiency = input.model === 'efficiency';
  const r = efficiency ? input.initialRoic : input.incrementalRoic;
  const target = efficiency ? input.targetRoic : r;
  const transition = efficiency ? input.transitionYears : 1;
  const g =
    !efficiency && finite(b) && b >= 0 && finite(r) && r > 0 ? b * r : null;
  const growthRate = finite(g) && Number.isFinite(g * 100) ? g : null;
  const stop = (
    status: Exclude<ForecastResult['status'], 'ready'>,
    issue: string,
  ): ForecastResult => ({
    status,
    growthRate,
    startingNopat: null,
    taxDifference: null,
    rows: [],
    issues: [issue],
  });
  if (years !== null && (!Number.isSafeInteger(years) || years <= 0))
    return stop('invalid', '预测年限须为正整数。');
  if (b !== null && (!finite(b) || b < 0))
    return stop('invalid', '再投资率须非负，本模型不外推资本回收。');
  if (r !== null && (!finite(r) || r <= 0))
    return stop(
      'invalid',
      efficiency ? '初始 ROIC 须为正。' : '新增投资 ROIC 须为正。',
    );
  if (target !== null && (!finite(target) || target <= 0))
    return stop('invalid', '目标 ROIC 须为正。');
  if (
    transition !== null &&
    (!Number.isSafeInteger(transition) || transition <= 0)
  )
    return stop('invalid', '过渡年限须为正整数。');
  if (t !== null && (!finite(t) || t < 0 || t >= 1))
    return stop('invalid', '未来所得税率须在 0% 至 100% 之间，不含 100%。');
  if (!base) return stop('pending', '缺少匹配当前期间的基期数据。');
  if (base.issue) return stop('pending', base.issue);
  if (!finite(base.taxRate) || base.taxRate < 0 || base.taxRate > 1)
    return stop('pending', '缺少有效的基期所得税率。');
  if (!finite(base.ebit) || !finite(base.nopat))
    return stop('pending', '请先核对基期营业利润和经营税。');
  if (base.ebit <= 0 || base.nopat <= 0)
    return stop(
      'inapplicable',
      '调整后 EBIT 和 NOPAT 必须为正，本模型不适用于亏损基期。',
    );
  if (
    years === null ||
    b === null ||
    r === null ||
    t === null ||
    target === null ||
    transition === null
  )
    return stop(
      'pending',
      efficiency ? '请填写六项个人预测假设。' : '请填写四项个人预测假设。',
    );
  const year = Number(base.end.slice(0, 4));
  if (!Number.isInteger(year) || year <= 0 || year + years > 9999)
    return stop('invalid', '预测期间超出可表示的年度范围。');
  const startingNopat = base.ebit * (1 - t);
  if ((!efficiency && growthRate === null) || startingNopat <= 0)
    return stop('invalid', '增长率或预测起点超出有效范围。');
  const issues = b > 1 ? ['再投资超过税后经营利润，需额外资金支持。'] : [];
  if (efficiency && transition > years && r !== target)
    issues.push('过渡期超过预测期，末年尚未达到目标 ROIC。');
  if (efficiency && Math.min(r, target) < 0.00005)
    issues.push(
      'ROIC 接近零，效率增长对分母敏感。按未舍入值计算，初始及目标 ROIC 分别为 ' +
        r * 100 +
        '% 和 ' +
        target * 100 +
        '%。',
    );
  const rows: ForecastResult['rows'] = [];
  let previousRoic = r;
  let ebit = base.ebit,
    nopat = startingNopat;
  for (let yearIndex = 1; yearIndex <= years; yearIndex++) {
    // First growth reflects assumed prior investment, not an extra cash outflow.
    // New and existing capital earn the same current-year return.
    const roic =
      yearIndex >= transition
        ? target
        : r + (target - r) * (yearIndex / transition);
    const investmentGrowth = b * roic;
    const efficiencyGrowth = (roic - previousRoic) / previousRoic;
    const annualGrowth = growthRate ?? investmentGrowth + efficiencyGrowth;
    if (
      roic <= 0 ||
      1 + annualGrowth <= 0 ||
      ![roic, investmentGrowth, efficiencyGrowth, annualGrowth].every((x) =>
        Number.isFinite(x * 100),
      )
    )
      return stop('invalid', '年度回报或增长率超出有效范围，请核对假设。');
    previousRoic = roic;
    ebit *= 1 + annualGrowth;
    nopat *= 1 + annualGrowth;
    const operatingTax = ebit * t,
      reinvestment = nopat * b,
      fcff = nopat - reinvestment;
    if (![ebit, nopat, operatingTax, reinvestment, fcff].every(Number.isFinite))
      return stop('invalid', '预测结果超出数值范围，请检查年限和增长假设。');
    const row = {
      yearIndex,
      growthRate: annualGrowth,
      taxRate: t,
      ebit,
      operatingTax,
      nopat,
      reinvestmentRate: b,
      reinvestment,
      fcff,
    };
    rows.push(
      efficiency ? { ...row, roic, investmentGrowth, efficiencyGrowth } : row,
    );
  }
  return {
    status: 'ready',
    growthRate,
    startingNopat,
    taxDifference: startingNopat - base.nopat,
    rows,
    issues,
  };
}

function forecastRevenue(
  base: ForecastBase | null,
  input: RevenueAssumptions,
): RevenueResult {
  const {
    years,
    transitionYears: m,
    targetMargin: target,
    revenueGrowth: h,
    salesToCapital: k,
    operatingTaxRate: t,
  } = input;
  const empty = { growthRate: null, startingNopat: null, taxDifference: null };
  const stop = (
    status: Exclude<RevenueResult['status'], 'ready'>,
    issue: string,
  ): RevenueResult => ({
    ...empty,
    status,
    rows: [],
    previewRows: [],
    issues: [issue],
  });
  if (
    !base ||
    base.issue ||
    base.revenue == null ||
    !finite(base.revenue) ||
    base.revenue <= 0 ||
    !finite(base.ebit)
  )
    return stop(
      'inapplicable',
      base?.issue || '需要同一基期的正营业收入及有效调整后营业利润。',
    );
  for (const term of [years, m])
    if (term !== null && (!Number.isSafeInteger(term) || term <= 0))
      return stop('invalid', '预测和过渡年限须为正整数。');
  if (h !== null && (!Number.isFinite(h * 100) || h <= -1))
    return stop('invalid', '营收增长率须大于 −100%。');
  if (target !== null && !Number.isFinite(target * 100))
    return stop('invalid', '请核对目标营业利润率。');
  if (k !== null && (!finite(k) || k <= 0))
    return stop('invalid', '销售资本比须为正数。');
  if (t !== null && (!finite(t) || t < 0 || t >= 1))
    return stop('invalid', '未来所得税率须在 0% 至 100% 之间，不含 100%。');
  if (
    years === null ||
    m === null ||
    target === null ||
    h === null ||
    k === null ||
    t === null
  )
    return stop('pending', '请填写六项个人预测假设。');
  const year = Number(base.end.slice(0, 4));
  if (!Number.isInteger(year) || year <= 0 || year + years > 9999)
    return stop('invalid', '预测期间超出可表示的年度范围。');
  const preview = h < 0 && input.releaseConfirmed !== true;
  const rows: RevenueYear[] = [],
    previewRows: PreviewYear[] = [],
    issues: string[] = [];
  let previous = base.revenue;
  const start = base.ebit / previous;
  if (!Number.isFinite(start * 100))
    return stop('invalid', '基期营业利润率超出有效范围。');
  let loss = base.ebit < 0;
  for (let yearIndex = 1; yearIndex <= years; yearIndex++) {
    const revenue = previous * (1 + h),
      revenueChange = revenue - previous;
    const operatingMargin =
      yearIndex >= m ? target : start + (target - start) * (yearIndex / m);
    const ebit = revenue * operatingMargin,
      operatingTax = Math.max(0, ebit) * t,
      nopat = ebit - operatingTax;
    if (
      revenue <= 0 ||
      ![revenue, operatingMargin * 100, ebit, operatingTax, nopat].every(
        Number.isFinite,
      )
    )
      return stop('invalid', '预测超出有效数值范围，请核对收入和利润率。');
    loss ||= ebit < 0;
    const row = {
      yearIndex,
      revenueGrowth: h,
      revenue,
      revenueChange,
      operatingMargin,
      ebit,
      taxRate: t,
      operatingTax,
      nopat,
      growthRate: null,
      reinvestmentRate: null,
    };
    previous = revenue;
    if (preview) {
      previewRows.push({ ...row, reinvestment: null, fcff: null });
      continue;
    }
    // Incremental capital includes all operating investment in the same year.
    const reinvestment = revenueChange / k,
      fcff = nopat - reinvestment;
    if (!finite(reinvestment) || !finite(fcff))
      return stop('invalid', '再投资额或现金流超出有效范围。');
    rows.push({ ...row, reinvestment, fcff });
  }
  if (loss)
    issues.push('亏损期不确认退税，未计税损结转，转盈后可能高估经营税额。');
  if (m > years && start !== target)
    issues.push('过渡期超过预测期，末年营业利润率尚未达到目标。');
  if (preview)
    issues.push(
      '营收下降不一定释放资本。确认前仅展示经营预测，暂不计算再投资额和 FCFF。',
    );
  return {
    ...empty,
    status: preview ? 'pending' : 'ready',
    rows,
    previewRows,
    issues,
  };
}
