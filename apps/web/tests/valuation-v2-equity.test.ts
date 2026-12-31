import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  equityAdjustments,
  adjustmentKeys,
  type AdjustmentDraft,
  type AdjustmentRow,
  type AdjustmentReferences,
  type OperatingAssetResult,
} from '@company-research/shared';
import {
  EquityValue,
  equityNumber,
} from '../src/pages/CompanyDetail/Valuation/EquityValue/index.js';

const cik = '0000000001';
function fixture() {
  const filing = {
    accession: 'a',
    end: '2026-09-30',
    hash: 'h',
    filed: '2026-10-12',
    url: 'https://www.sec.gov/',
  };
  const references: AdjustmentReferences = {
    cik,
    asOf: filing.end,
    ...filing,
    version: '1',
    rows: Object.fromEntries<AdjustmentRow>(
      adjustmentKeys.map((key) => [
        key,
        { amount: 10, components: [], scopes: [key] },
      ]),
    ) as AdjustmentReferences['rows'],
  };
  const result = {
    status: 'ready',
    operatingAssetValue: 100,
    inputs: {
      end: filing.end,
      capital: {
        inputs: { capital: { cik, filing }, market: {} },
        status: 'ready',
        wacc: 0.1,
        debtClaims: 20,
        preferredClaims: 5,
      },
    },
  } as unknown as OperatingAssetResult;
  return { cik, references, result, pending: false };
}
test('one table with eight rows, linked claims read only, no permanent inputs', () => {
  const props = fixture();
  const html = renderToStaticMarkup(createElement(EquityValue, props));
  assert.match(
    html,
    /估值调整及内在价值.*财报参考值.*实际采用值.*状态及说明.*调整后企业价值.*普通股股权价值/,
  );
  assert.equal((html.match(/第四阶段联动/g) ?? []).length, 2);
  assert.equal((html.match(/无需调整<\/span>/g) ?? []).length, 6);
  assert.doesNotMatch(html.split('股份稀释及每股内在价值')[0], /<input/);
  assert.match(html, /股份稀释及每股内在价值.*不额外调整.*尚未额外考虑/);
  assert.doesNotMatch(
    html,
    /aria-label="(目标股类|稀释后总股数|员工期权经济价值)"/,
  );
  assert.equal(equityNumber(1761630.65 + 400328 - 167240.925), '1,994,717.73');
});
test('confirmation guards, overlapping scopes, stale sources and linked debt', () => {
  const { references: r, result } = fixture();
  const draft: AdjustmentDraft = {};
  const calc = () => equityAdjustments(cik, result, r, draft);
  r.rows.securities.issue = '受限';
  for (const row of calc().rows)
    draft[row.key] = { mode: 'reference', confirmedAgainst: row.fingerprint };
  assert.equal(calc().common, null);
  draft.securities!.basis = '已核实';
  assert.equal(calc().common, 95);
  result.inputs.capital.debtClaims = 30;
  assert.equal(calc().common, 85);
  r.rows.securities.scopes = ['cash'];
  draft.securities!.confirmedAgainst = calc().rows[1].fingerprint;
  assert.equal(calc().rows[0].duplicate, true);
  assert.equal(calc().common, null);
  draft.securities!.mode = 'none';
  assert.equal(calc().common, 75);
  r.rows.cash.amount = 12;
  assert.equal(calc().rows[0].stale, true);
  assert.equal(calc().firm, null);
  r.hash = 'other';
  assert.equal(calc().source, undefined);
});
