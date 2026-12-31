import { analyzeSecurities, type SpecialDraft } from './securities.js';
import {
  bookDebt,
  capitalStructure,
  costOfEquity,
  type CapitalInputs,
  type EquityPrice,
} from './capital.js';
import { debtCost, matchedDebtInterest, type DebtInputs } from './debt-cost.js';
import type { BaseCapital } from './base.js';

type Value = number | null;
export interface DebtMarketDraft {
  method: 'book' | 'discounted' | 'manual';
  years: Value;
  termScope?: string;
  amount: Value;
  date: string;
  basis: string;
  confirmation: string;
  special: boolean;
}
export const initialDebtMarket: DebtMarketDraft = {
  method: 'book',
  years: null,
  amount: null,
  date: '',
  basis: '',
  confirmation: '',
  special: false,
};

const valid = (x: Value): x is number => x !== null && Number.isFinite(x);
export function discountedDebt(
  book: Value,
  interest: Value,
  k: Value,
  years: Value,
): Value {
  if (
    !valid(book) ||
    book <= 0 ||
    !valid(interest) ||
    interest < 0 ||
    !valid(k) ||
    k <= -1 ||
    !valid(years) ||
    years <= 0
  )
    return null;
  const x = -years * Math.log1p(k);
  const pv =
    k === 0
      ? book + interest * years
      : book * Math.exp(x) - interest * (Math.expm1(x) / k);
  return Number.isFinite(pv) && pv > 0 ? pv : null;
}

export interface WaccInputs {
  special?: SpecialDraft;
  priceDate?: string;
  capital?: CapitalInputs;
  adjusted?: BaseCapital;
  prices: Record<string, EquityPrice>;
  bookApproval: string;
  market: DebtMarketDraft;
  beta: Parameters<typeof costOfEquity>[1];
  erp: Value;
  crp: Value | false;
  debt: Omit<DebtInputs, 'debtFree' | 'leaseScopeMatched'>;
}
export function calculateWacc(inputs: WaccInputs) {
  const {
    capital,
    adjusted,
    prices,
    bookApproval,
    market,
    beta,
    erp,
    crp,
    debt,
  } = inputs;
  const { asOf, adjustment, period, taxShield, rf } = debt;
  const lease = adjustment.leaseStatus;
  const book = bookDebt(capital, lease, adjusted);
  const leaseOk = lease === 'disabled' || (lease === 'reconciled' && !!book);
  const debtInput = {
    ...debt,
    debtFree: book?.value === 0,
    leaseScopeMatched: lease === 'reconciled' && !!book,
  };
  const cost = debtCost(debtInput);
  const { preTaxKd, afterTaxKd } = cost;
  const refs = capital?.debtReferences;
  const filing = capital?.filing;
  const scopeKey = JSON.stringify([
    debt.cik,
    filing,
    book?.key,
    lease,
    adjustment.leaseScope,
    period?.end,
  ]);
  const issues: string[] = [];
  const date = inputs.priceDate ?? Object.values(prices)[0]?.priceDate ?? '';
  const sec = analyzeSecurities(
    capital,
    inputs.special,
    date,
    JSON.stringify([scopeKey, market.method, market.amount, market.date]),
  );
  const review =
    market.special ||
    capital?.cik !== debt.cik ||
    ((!!refs?.special || sec.active) && !sec.ready);
  if (review)
    issues.push(
      sec.error ||
        (sec.active && !sec.ready
          ? '请核实特殊证券数量、估计口径及跨期融资'
          : refs?.special || '特殊资本结构待核准'),
    );
  const interest =
    period?.end === filing?.end ? matchedDebtInterest(debtInput) : null;
  const automaticYears =
    lease === 'disabled' && !sec.removed ? refs?.years : null;
  const termKey = sec.removed
    ? JSON.stringify([scopeKey, sec.removed, sec.removedInterest])
    : scopeKey;
  const years =
    automaticYears ?? (market.termScope === termKey ? market.years : null);
  let D: Value = null;
  if (!leaseOk) issues.push('经营租赁债务范围尚未完整核准');
  else if (market.method === 'manual') {
    const { amount, date, basis, confirmation } = market;
    if (
      confirmation === scopeKey &&
      valid(amount) &&
      amount >= 0 &&
      (amount === 0) === (book?.value === 0) &&
      basis.trim() &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      date <= asOf &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date
    )
      D = amount;
    else
      issues.push('请核实全部融资债务金额、日期及租赁范围，零值须有无债务依据');
  } else if (!book) issues.push('账面融资债务未核准，可提供独立核实的完整市值');
  else if (market.method === 'book') {
    if (bookApproval === book.key) D = book.value;
    else issues.push('请确认账面近似及融资债务范围');
  } else if (book.value === 0) D = 0;
  else {
    D =
      book.value === sec.removed &&
      interest !== null &&
      interest === sec.removedInterest
        ? 0
        : discountedDebt(
            book.value - sec.removed,
            interest === null ? null : interest - sec.removedInterest,
            preTaxKd,
            years,
          );
    if (sec.removed && D === null)
      issues.push('剩余债务本金、同期利息和期限需独立核准');
    if (interest === null) issues.push('缺少与债务期末匹配的年度利息');
    if (D !== 0 && (!valid(years) || years <= 0))
      issues.push('请填写完整融资债务的加权平均剩余年限');
    if (preTaxKd === null || preTaxKd <= -1) issues.push('缺少有效税前 Kd');
  }
  if (sec.removed && D !== null) {
    if (market.method === 'book') D -= sec.removed;
    if (market.method === 'manual') D -= sec.straight + sec.options;
    if (D < 0 || !book || book.value < sec.removed) {
      issues.push('原债务未覆盖整券，无法排重');
      D = null;
    } else D += sec.straight;
  }
  const structure = capitalStructure(capital, prices, asOf, D, taxShield);
  const E = structure.equityValue;
  const Q = E === null ? null : E + sec.mandatory + sec.options;
  const leverage = Q !== null && D !== null ? D / Q : null;
  const adjustedBeta =
    beta.method === 'bottomUp' &&
    sec.preferred &&
    Q &&
    D !== null &&
    beta.value !== null &&
    (D === 0 || structure.taxShield !== null)
      ? beta.value *
        (1 + ((1 - (structure.taxShield ?? 0)) * D + sec.preferred) / Q)
      : null;
  const eq = costOfEquity(
    { ...structure, debtEquity: leverage },
    adjustedBeta === null ? beta : { method: 'manual', value: adjustedBeta },
    rf,
    erp,
    crp,
  );
  const equity = {
    ...eq,
    betaU: beta.method === 'bottomUp' ? beta.value : null,
    debtEquity: structure.debtEquity,
  };
  const { ke } = equity;
  const total = Q !== null && D !== null ? Q + D + sec.preferred : NaN;
  const weight = (v: Value) =>
    Number.isFinite(total) && v !== null ? v / total : null;
  const equityWeight = weight(E),
    debtWeight = weight(D),
    specialWeight = weight(sec.preferred + sec.mandatory + sec.options);
  const equityContribution =
    equityWeight !== null && ke !== null ? ke * equityWeight : null;
  const debtContribution =
    debtWeight === null
      ? null
      : D === 0
        ? 0
        : afterTaxKd === null
          ? null
          : afterTaxKd * debtWeight;
  const specialContribution =
    ke !== null
      ? weight(sec.dividendCost + ke * (sec.options + sec.mandatory))
      : null;
  const sum =
    equityContribution !== null &&
    debtContribution !== null &&
    specialContribution !== null
      ? equityContribution + debtContribution + specialContribution
      : null;
  const priceMismatch = capital?.shareClasses.some(
    (c) => prices[c.classId]?.priceDate !== date,
  );
  const wacc =
    !review &&
    !priceMismatch &&
    valid(sum) &&
    sum > -1 &&
    equityWeight !== null &&
    debtWeight !== null &&
    specialWeight !== null &&
    Math.abs(equityWeight + debtWeight + specialWeight - 1) <= 1e-8
      ? sum
      : null;
  if (!review && wacc === null && !issues.length)
    issues.push(
      !E
        ? '请核对各股类数量、价格及日期'
        : ke === null
          ? '股权资本成本尚未确定'
          : afterTaxKd === null && D !== 0
            ? '税后债务资本成本尚未确定'
            : '请核对资本金额及折现率',
    );
  const status: 'review' | 'incomplete' | 'ready' = review
    ? 'review'
    : wacc === null
      ? 'incomplete'
      : 'ready';
  return {
    ...equity,
    securities: sec,
    estimated:
      adjustment.leaseBasis === 'estimated' ||
      sec.active ||
      market.method !== 'manual',
    specialWeight: review ? null : specialWeight,
    specialContribution: review ? null : specialContribution,
    leverage,
    totalCapital: !review && Number.isFinite(total) ? total : null,
    equityBase: review ? null : Q,
    preferredValue: review ? null : sec.preferred,
    mandatoryValue: review ? null : sec.mandatory,
    conversionOptionValue: review ? null : sec.options,
    debtClaims: review || D === null ? null : D + sec.options,
    preferredClaims: review ? null : sec.preferred + sec.mandatory,
    securityResults: sec.rows.map((r) => ({
      ...r,
      weight: sec.ready ? weight(r.split?.option ?? r.value) : null,
      cost: r.security.kind === 'permanent' ? r.kp : ke,
      contribution:
        sec.ready && ke !== null
          ? weight((r.kp ?? ke) * (r.split?.option ?? r.value!))
          : null,
      debtWeight: sec.ready && r.split ? weight(r.split.debt) : null,
    })),
    warnings:
      capital?.subsequentFinancing?.filter((x) => !date || x.filed <= date) ??
      [],
    book,
    interest,
    years,
    termKey,
    automaticYears,
    scopeKey,
    debtInput,
    cost,
    preTaxKd,
    afterTaxKd,
    debtMethod: market.method,
    equityWeight,
    debtWeight,
    equityContribution,
    debtContribution,
    wacc,
    status,
    issues,
    inputs,
  };
}
export type WaccResult = ReturnType<typeof calculateWacc>;
