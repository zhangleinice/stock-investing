import type { BasePeriod } from './base.js';

export interface NormalizationEvent {
  key: string;
  name: string;
  period: string;
  recognition?: { start: string; end: string };
  paymentMonth?: string;
  nature: 'expense' | 'payment' | 'balance' | 'unverified';
  classification?: 'generalAdmin' | 'mainlyResearch' | 'operatingTotal';
  nonOperatingAmount?: number;
  amount: number | null;
  ebitAmount: number | null;
  status: string;
  direction?: 'add' | 'subtract';
  evidence: string;
  sources: {
    url: string;
    accession: string;
    filed: string;
    hash?: string;
    researchId?: string;
  }[];
}
export interface NormalizationCoverage {
  events: NormalizationEvent[];
  unit: 'USD millions';
  filings: number;
  research: number;
}
export interface ProfitItem {
  id: string;
  name: string;
  direction: 'add' | 'subtract';
  amount: number | null;
  basis: string;
  source?: string;
  sourceKey?: string;
  revision?: string;
  accepted: boolean;
}
interface ScopeReview {
  overlap?: 'none' | 'known';
  researchAmount?: number | null;
  leaseClear?: boolean;
}
export interface ProfitDraft extends ScopeReview {
  enabled: boolean;
  method: 'items' | 'margin' | 'direct';
  items: ProfitItem[];
  margin?: number | null;
  direct?: number | null;
  reviews?: Partial<Record<ProfitDraft['method'], ScopeReview>>;
}
export const emptyProfit = (): ProfitDraft => ({
  enabled: false,
  method: 'items',
  items: [],
});
export const evidenceKey = (event: NormalizationEvent) =>
  JSON.stringify([
    event.key,
    event.ebitAmount,
    event.direction,
    event.recognition,
    event.classification,
    event.sources[0],
    event.evidence,
  ]);
export function normalizeProfit(
  p: BasePeriod | null,
  d: ProfitDraft,
  capitalize: boolean,
  lease: boolean,
) {
  const original = p?.ebit.value ?? null;
  let adds = 0,
    subtracts = 0,
    excluded = 0,
    profit = original;
  let error: string | undefined;
  const names = new Set<string>(),
    sources = new Set<string>();
  const active = d.items.filter((i) => i.accepted);
  let unclassifiedAdds = 0;
  let checkScope = d.method !== 'items';
  if (d.enabled) {
    if (d.method === 'items') {
      if (!active.length) error = '请添加并确认至少一项调整。';
      for (const i of active) {
        const name = i.name.trim().toLowerCase().replace(/\s+/g, '');
        const event = p?.normalization?.events.find(
          (e) => e.key === i.sourceKey,
        );
        if (!name || !i.basis.trim()) error = '请填写调整名称和依据。';
        else if (names.has(name) || (i.sourceKey && sources.has(i.sourceKey)))
          error = '同一事项不能重复采用。';
        else if (i.amount == null || !Number.isFinite(i.amount) || i.amount < 0)
          error = '调整金额须为非负数。';
        else if (
          i.sourceKey &&
          (!event?.direction || evidenceKey(event) !== i.revision)
        )
          error = '事项依据已变更，请移除后重新核实。';
        else if (
          event &&
          (event.ebitAmount !== i.amount || event.direction !== i.direction) &&
          i.basis.trim() === event.status
        )
          error = '已修改候选金额或方向，请补充个人依据。';
        else if (i.direction === 'add') {
          adds += i.amount;
          if (!event) unclassifiedAdds += i.amount;
        } else subtracts += i.amount;
        names.add(name);
        if (i.sourceKey) sources.add(i.sourceKey);
        if (
          event?.classification !== 'generalAdmin' ||
          i.amount !== event.ebitAmount ||
          i.direction !== event.direction
        )
          checkScope = true;
      }
      if (original !== null) profit = original + adds - subtracts;
    } else if (d.method === 'margin') {
      const revenue = p?.revenue.value;
      if (!revenue || revenue <= 0 || !Number.isFinite(d.margin))
        error = '请核实正营业收入并填写正常化营业利润率。';
      else profit = revenue * (d.margin! / 100);
    } else profit = d.direct ?? null;
    if (!Number.isFinite(profit) || original === null)
      error ??= '请填写有效的正常化营业利润。';
    if (!error && checkScope && lease && !d.leaseClear)
      error = '请先核实经营租赁费用未重复调整。';
    if (!error && checkScope && capitalize) {
      if (!d.overlap)
        error = '请核实已加回的研发费用范围，无法拆分时请勿同时采用。';
      else if (d.overlap === 'known') {
        const q = d.researchAmount;
        if (
          q == null ||
          !Number.isFinite(q) ||
          q <= 0 ||
          p?.rd.value == null ||
          q > p.rd.value ||
          (d.method === 'items' && q > unclassifiedAdds)
        )
          error = '研发重叠额必须为正，且不超过当期研发费用和已加回金额。';
        else excluded = q;
      }
    }
  }
  return {
    checkScope,
    error,
    adds,
    subtracts,
    excluded,
    profit: error ? null : profit,
  };
}
