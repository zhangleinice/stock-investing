import type { OperatingAssetResult } from './discount.js';

export const adjustmentKeys = [
  'cash',
  'securities',
  'holdings',
  'otherAssets',
  'debtClaims',
  'nci',
  'otherLiabilities',
  'preferredClaims',
] as const;
export type AdjustmentKey = (typeof adjustmentKeys)[number];
export interface AdjustmentFact {
  tag: string;
  context: string;
  id: string;
  member: string;
  raw: string;
  scale: number;
  decimals: string;
  amount: number;
  scope: string;
}
export interface AdjustmentRow {
  amount: number | null;
  components: AdjustmentFact[];
  scopes: string[];
  issue?: string;
  conflict?: boolean;
}
export interface AdjustmentReferences {
  cik: string;
  accession: string;
  asOf: string;
  filed: string;
  url: string;
  hash: string;
  version: string;
  rows: Record<AdjustmentKey, AdjustmentRow>;
}
export interface AdjustmentChoice {
  mode: 'reference' | 'manual' | 'none';
  amount?: number | null;
  basis?: string;
  confirmedAgainst: string;
}
export type AdjustmentDraft = Partial<Record<AdjustmentKey, AdjustmentChoice>>;
const linkedClaim = (
  key: AdjustmentKey,
): key is 'debtClaims' | 'preferredClaims' =>
  key === 'debtClaims' || key === 'preferredClaims';
const valid = (n?: number | null): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;
const finite = (n: number) => (Number.isFinite(n) ? n : null);
export function equityAdjustments(
  cik: string,
  result: OperatingAssetResult,
  refs: AdjustmentReferences | undefined,
  draft: AdjustmentDraft,
) {
  const capital = result.inputs.capital,
    company = capital.inputs.capital,
    filing = company?.filing;
  const same = company?.cik === cik;
  const source =
    refs &&
    same &&
    filing &&
    refs.cik === cik &&
    refs.accession === filing.accession &&
    refs.hash === filing.hash &&
    refs.filed === filing.filed &&
    refs.url === filing.url &&
    refs.asOf === filing.end
      ? refs
      : undefined;
  const ready = same && capital.status === 'ready' && valid(capital.wacc);
  const operating =
    ready && result.status === 'ready' && result.operatingAssetValue !== null
      ? finite(result.operatingAssetValue)
      : null;
  const rows = adjustmentKeys.map((key) => {
    const ref = source?.rows[key],
      choice = draft[key],
      linked = linkedClaim(key);
    // An unrelated WACC or price change must not reset independent decisions.
    const fingerprint = JSON.stringify([
      cik,
      filing?.accession,
      filing?.hash,
      source?.version,
      ref,
      result.inputs.end,
    ]);
    const stale = !!choice && choice.confirmedAgainst !== fingerprint;
    const eligible =
      !linked && valid(ref?.amount) && !ref?.conflict && !ref?.issue;
    let value: number | null = null;
    if (linked) {
      const n = capital[key];
      if (ready && valid(n)) value = n;
    } else if (same && !stale && choice && !ref?.conflict) {
      if (choice.mode === 'none') value = 0;
      if (
        choice.mode === 'reference' &&
        valid(ref?.amount) &&
        (eligible || choice.basis?.trim())
      )
        value = ref.amount;
      if (
        choice.mode === 'manual' &&
        valid(choice.amount) &&
        choice.basis?.trim()
      )
        value = choice.amount;
    }
    return {
      key,
      ref,
      linked,
      eligible,
      choice,
      stale,
      fingerprint,
      value,
      duplicate: false,
    };
  });
  // Economic scopes, not coincidentally equal amounts, identify repeated claims.
  const used = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!row.value) continue;
    for (const id of new Set(row.ref?.scopes)) {
      const prior = used.get(id);
      if (prior) {
        prior.duplicate = row.duplicate = true;
        prior.value = row.value = null;
      }
      used.set(id, row);
    }
  }
  function sum(start: number) {
    const group = rows.slice(start, start + 4);
    return group.some((r) => r.value === null)
      ? null
      : finite(group.reduce((a, r) => a + r.value!, 0));
  }
  const additions = sum(0),
    deductions = sum(4);
  const firm =
    operating === null || additions === null
      ? null
      : finite(operating + additions);
  const common =
    firm === null || deductions === null ? null : finite(firm - deductions);
  return {
    source,
    rows,
    operating,
    additions,
    firm,
    deductions,
    common,
    estimated:
      capital.estimated ||
      result.estimated ||
      rows.some(
        (r) =>
          r.choice?.mode === 'manual' ||
          (r.choice?.mode === 'reference' && r.ref?.issue),
      ),
  };
}
