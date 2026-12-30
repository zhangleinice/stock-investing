import type {
  CashFlowYear,
  EfficiencyYear,
  RevenueYear,
  ForecastAssumptions,
  ForecastResult,
} from './forecast.js';
import { costOfEquity } from './capital.js';
import type { WaccResult } from './wacc.js';

type Rate = number | null;
export interface StableAssumptions {
  mode: 'independent' | 'linked';
  growth?: Rate;
  roic?: Rate;
  operatingTaxRate?: Rate;
  leveredBeta?: Rate;
  preTaxKd?: Rate;
  debtWeight?: Rate;
  shieldOverride?: Rate;
  preferred?: Record<string, { weight?: Rate; kp?: Rate }>;
  structureApproval?: string;
  growthApproval?: string;
}
export interface TerminalInput {
  forecast: ForecastResult<
    CashFlowYear &
      Partial<
        Pick<EfficiencyYear, 'roic'> & Pick<RevenueYear, 'operatingMargin'>
      >
  >;
  assumptions: ForecastAssumptions;
  capital: WaccResult;
  end: string;
}
export const finiteRate = (x?: Rate): x is number =>
  x != null && Number.isFinite(x);
export function explicitRate(r: WaccResult) {
  return r.status === 'ready' && finiteRate(r.wacc) && r.wacc > -1
    ? r.wacc
    : null;
}
export function stableCapital(
  { capital: r, assumptions, end }: TerminalInput,
  a: StableAssumptions,
) {
  const { debt, erp, crp, market, capital } = r.inputs;
  const linked = a.mode === 'linked';
  const permanent = r.securityResults.filter(
    (x) => x.security.kind === 'permanent',
  );
  const special = r.securities.active;
  const boundary =
    end && assumptions.years
      ? String(Number(end.slice(0, 4)) + assumptions.years) + end.slice(4)
      : null;
  const outstandingConversions = r.securityResults
    .filter(
      ({ security: s }) =>
        s.kind === 'mandatory' &&
        s.conversion &&
        boundary &&
        s.conversion.date > boundary,
    )
    .map(({ security: s }) => s.ticker);
  const structureKey = JSON.stringify([
    r.securities.key,
    end,
    assumptions.years,
    a.debtWeight,
    a.preferred,
  ]);
  const shield = a.shieldOverride ?? debt.taxShield;
  const wd = a.debtWeight;
  const kd = a.preTaxKd;
  const ke = costOfEquity(
    r,
    { method: 'manual', value: a.leveredBeta ?? null },
    debt.rf,
    erp,
    crp,
  ).ke;
  const afterTaxKd =
    finiteRate(kd) &&
    kd > -1 &&
    finiteRate(shield) &&
    shield >= 0 &&
    shield <= 1
      ? kd * (1 - shield)
      : null;
  let wp = 0,
    preferredCost = 0;
  for (const { security } of permanent) {
    const { weight, kp } = a.preferred?.[security.id] ?? {};
    if (!finiteRate(weight) || weight <= 0 || !finiteRate(kp) || kp <= 0) {
      wp = NaN;
      break;
    }
    wp += weight;
    preferredCost += weight * kp;
  }
  const we = finiteRate(wd) && wd >= 0 && wp + wd < 1 ? 1 - wp - wd : null;
  const debtContribution =
    wd === 0
      ? 0
      : finiteRate(wd) && afterTaxKd !== null
        ? wd * afterTaxKd
        : null;
  const sum =
    finiteRate(ke) && we !== null && debtContribution !== null
      ? ke * we + debtContribution + preferredCost
      : null;
  const blocked =
    r.status === 'review' ||
    market.special ||
    (special ? !r.securities.ready : !!capital?.debtReferences?.special);
  const unconfirmed =
    !linked && special && a.structureApproval !== structureKey;
  const wacc = linked
    ? explicitRate(r)
    : !blocked && !unconfirmed && finiteRate(sum) && sum > -1
      ? sum
      : null;
  return {
    linked,
    shieldRate: linked ? debt.taxShield : shield,
    preTaxKd: linked ? r.preTaxKd : kd,
    structureKey,
    outstandingConversions,
    permanent,
    special,
    blocked,
    unconfirmed,
    ke: linked ? r.ke : ke,
    afterTaxKd: linked ? r.afterTaxKd : afterTaxKd,
    equityWeight: linked ? r.equityWeight : we,
    debtWeight: linked ? r.debtWeight : wd,
    wacc,
    issue:
      wacc !== null
        ? null
        : blocked
          ? '请先核准当前特殊证券及资本结构。'
          : linked
            ? '当前 WACC 不可用。'
            : unconfirmed
              ? '请确认稳定期特殊证券归属。'
              : '请核对稳定 Beta、公共利率、债务成本和资本权重。',
  };
}

export function completeForecast(input: TerminalInput) {
  const { forecast: f, assumptions: a } = input;
  return (
    input.end === input.capital.inputs.debt.period?.end &&
    f.status === 'ready' &&
    f.rows.length > 0 &&
    f.rows.length === a.years &&
    f.rows.every(
      (y, i) =>
        y.yearIndex === i + 1 && finiteRate(y.fcff) && finiteRate(y.ebit),
    )
  );
}
export function terminalValue(input: TerminalInput, a: StableAssumptions) {
  const { forecast, assumptions: p, capital: r } = input;
  const cost = stableCapital(input, a);
  const { growth: g, roic, operatingTaxRate: tax } = a;
  const rf = r.inputs.debt.rf;
  const growthKey = JSON.stringify([g, rf, r.inputs.debt.rfSource]);
  const highGrowth = finiteRate(g) && finiteRate(rf) && g > rf;
  const last = completeForecast(input) ? forecast.rows.at(-1) : undefined;
  let issue = '';
  if (!last) issue = '请先完成有效的自由现金流预测。';
  else if (
    p.model !== 'reinvestmentDriven' &&
    p.transitionYears &&
    p.transitionYears > last.yearIndex
  ) {
    const actual = p.model === 'efficiency' ? 'roic' : 'operatingMargin';
    const value = last[actual];
    const target = p.model === 'efficiency' ? p.targetRoic : p.targetMargin;
    if (!finiteRate(value) || !finiteRate(target)) issue = '缺少末年过渡指标。';
    else if (Math.abs(value - target) > 1e-12)
      issue =
        (p.model === 'efficiency' ? 'ROIC' : '营业利润率') +
        ' 尚需 ' +
        (p.transitionYears - last.yearIndex) +
        ' 年从 ' +
        (value * 100).toFixed(2) +
        '% 过渡至 ' +
        (target * 100).toFixed(2) +
        '%，请延长预测期或调整假设。';
  }
  if (!issue && last && last.ebit <= 0)
    issue = '末年 EBIT 须为正，暂不适用永续增长。';
  const mature = !!last && !issue;
  const ebit =
    mature && last && finiteRate(g) && g >= 0 ? last.ebit * (1 + g) : null;
  const nopat =
    finiteRate(ebit) && finiteRate(tax) && tax >= 0 && tax < 1
      ? ebit * (1 - tax)
      : null;
  const rate =
    finiteRate(g) && g >= 0 && finiteRate(roic) && roic > 0 && g <= roic
      ? g / roic
      : null;
  const investment =
    finiteRate(nopat) && nopat > 0 && rate !== null ? nopat * rate : null;
  const fcff =
    investment !== null && nopat !== null ? nopat - investment : null;
  if (!issue) {
    if (!finiteRate(fcff))
      issue =
        '请填写有效的稳定参数，要求 0 ≤ g ≤ ROIC、ROIC > 0、经营税率在 [0%, 100%)。';
    else if (cost.issue) issue = cost.issue;
    else if (finiteRate(g) && cost.wacc !== null && g >= cost.wacc)
      issue = '永续增长率须低于稳定 WACC。';
    else if (highGrowth && growthKey !== a.growthApproval)
      issue = '永续增长率超过 Rf，请核实长期假设。';
  }
  const invalid =
    (finiteRate(g) && g < 0) ||
    (finiteRate(tax) && (tax < 0 || tax >= 1)) ||
    (finiteRate(roic) && roic <= 0) ||
    (finiteRate(g) && finiteRate(roic) && g > roic) ||
    (finiteRate(g) && cost.wacc !== null && g >= cost.wacc) ||
    (last !== undefined && last.ebit <= 0);
  const tv =
    !issue && fcff !== null && finiteRate(g) && cost.wacc !== null
      ? fcff / (cost.wacc - g)
      : null;
  if (!issue && !finiteRate(tv)) issue = '终值超出计算范围。';
  return {
    status: !issue
      ? 'ready'
      : invalid || tv !== null
        ? 'invalid'
        : cost.blocked ||
            cost.unconfirmed ||
            (highGrowth && growthKey !== a.growthApproval) ||
            (last && !mature)
          ? 'review'
          : 'pending',
    last,
    cost,
    growthKey,
    highGrowth,
    issue,
    ebit: finiteRate(ebit) ? ebit : null,
    nopat: finiteRate(nopat) ? nopat : null,
    rate,
    investment,
    fcff,
    terminalValue: finiteRate(tv) ? tv : null,
  } as const;
}

export type StableCapitalCost = ReturnType<typeof stableCapital>;
export type TerminalResult = ReturnType<typeof terminalValue>;
