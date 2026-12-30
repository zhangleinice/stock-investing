import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  forecastReinvestment as forecast,
  type ReinvestmentAssumptions,
} from '@company-research/shared';

const base = { end: '2025-12-31', ebit: 125, nopat: 100, taxRate: 0.2 };
const inputs: ReinvestmentAssumptions = {
  model: 'reinvestmentDriven',
  years: 5,
  reinvestmentRate: 0.4,
  incrementalRoic: 0.15,
  operatingTaxRate: 0.2,
};
test('§12.5.3: five years at full precision, investment earns a return next year', () => {
  const out = forecast(base, inputs);
  assert.equal(out.growthRate, 0.06);
  assert.deepEqual(
    out.rows.map((x) =>
      [x.nopat, x.reinvestment, x.fcff].map((y) => Number(y.toFixed(2))),
    ),
    [
      [106, 42.4, 63.6],
      [112.36, 44.94, 67.42],
      [119.1, 47.64, 71.46],
      [126.25, 50.5, 75.75],
      [133.82, 53.53, 80.29],
    ],
  );
  for (const [i, x] of out.rows.entries()) {
    const prev = out.rows[i - 1];
    assert.ok(Math.abs(x.nopat - 100 * 1.06 ** (i + 1)) < 1e-10);
    assert.ok(
      Math.abs(
        x.nopat - (prev?.nopat ?? 100) - (prev?.reinvestment ?? 40) * 0.15,
      ) < 1e-10,
    );
    assert.ok(Math.abs(x.ebit - x.operatingTax - x.nopat) < 1e-10);
    assert.ok(Math.abs(x.nopat - x.fcff - x.reinvestment) < 1e-10);
  }
});
test('bridge uses the adjusted effective tax burden only once', () => {
  const rd = { ...base, ebit: 110, nopat: 85, taxRate: 0.25 };
  const out = forecast(rd, { ...inputs, years: 1 });
  assert.equal(out.startingNopat, 88);
  assert.equal(out.taxDifference, 3);
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].nopat, 93.28);
  const next = forecast(rd, { ...inputs, operatingTaxRate: 1 - 85 / 110 });
  assert.equal(next.startingNopat, 85);
  assert.equal(next.growthRate, 0.06);
  assert.equal(rd.nopat, 85);
});
test('zero and 100% investment, negative FCFF, independently editable assumptions', () => {
  const run = (b: number) => forecast(base, { ...inputs, reinvestmentRate: b });
  assert.equal(run(0).rows[4].fcff, 100);
  assert.equal(run(1).rows[4].fcff, 0);
  assert.ok(run(1.1).rows.every((x) => x.fcff < 0));
  assert.ok(run(1.1).issues.length);
  assert.equal(
    forecast(base, { ...inputs, incrementalRoic: 0.5 }).growthRate,
    0.2,
  );
  assert.equal(
    forecast(base, { ...inputs, operatingTaxRate: 0 }).startingNopat,
    125,
  );
});
test('empty, invalid, overflow and incomplete tax states clear the entire series', () => {
  for (const patch of [
    { years: 0 },
    { years: 1.2 },
    { years: Infinity },
    { years: 1e9 },
    { incrementalRoic: 0 },
    { incrementalRoic: -1 },
    { incrementalRoic: 1e100 },
    { reinvestmentRate: -1 },
    { operatingTaxRate: 1 },
    { operatingTaxRate: -0.5 },
    { reinvestmentRate: NaN },
    { years: null },
    { incrementalRoic: null },
    { operatingTaxRate: null },
    { reinvestmentRate: null },
  ]) {
    assert.deepEqual(forecast(base, { ...inputs, ...patch }).rows, []);
  }
  for (const patch of [
    { ebit: -1 },
    { nopat: 0 },
    { taxRate: null },
    { taxRate: Infinity },
    { issue: 'unreconciled' },
    { nopat: null },
  ]) {
    assert.deepEqual(forecast({ ...base, ...patch }, inputs).rows, []);
  }
  assert.equal(forecast(null, inputs).growthRate, 0.06);
  assert.equal(
    forecast(base, { ...inputs, incrementalRoic: null }).growthRate,
    null,
  );
});

import {
  forecastCashFlows,
  type EfficiencyAssumptions,
} from '@company-research/shared';
const assumptions: EfficiencyAssumptions = {
  model: 'efficiency',
  years: 5,
  initialRoic: 0.15,
  targetRoic: 0.25,
  transitionYears: 5,
  reinvestmentRate: 0.4,
  operatingTaxRate: 0.2,
};
function run(patch: Partial<EfficiencyAssumptions> = {}) {
  const a = { ...assumptions, ...patch };
  const output = forecastCashFlows(base, a);
  assert.equal(output.status, 'ready');
  assert.equal(output.growthRate, null);
  assert.equal(output.rows.length, a.years);
  let capital = 100 / a.initialRoic!,
    prior = 100;
  return output.rows.map((row) => {
    assert.ok('roic' in row);
    capital += prior * a.reinvestmentRate!;
    assert.ok(Math.abs(capital * row.roic - row.nopat) < 1e-9);
    assert.equal(row.growthRate, row.investmentGrowth + row.efficiencyGrowth);
    assert.ok(Math.abs(row.nopat - row.ebit + row.operatingTax) < 1e-9);
    assert.ok(Math.abs(row.nopat - row.reinvestment - row.fcff) < 1e-9);
    prior = row.nopat;
    return row;
  });
}
test('§12.5.6: contribution split, capital roll and all five cash flows', () => {
  assert.deepEqual(
    run().map((x) =>
      [
        x.roic * 100,
        x.investmentGrowth * 100,
        x.efficiencyGrowth * 100,
        x.growthRate * 100,
        x.nopat,
        x.reinvestment,
        x.fcff,
      ].map((n) => Number(n.toFixed(2))),
    ),
    [
      [17, 6.8, 13.33, 20.13, 120.13, 48.05, 72.08],
      [19, 7.6, 11.76, 19.36, 143.4, 57.36, 86.04],
      [21, 8.4, 10.53, 18.93, 170.54, 68.21, 102.32],
      [23, 9.2, 9.52, 18.72, 202.47, 80.99, 121.48],
      [25, 10, 8.7, 18.7, 240.32, 96.13, 144.19],
    ],
  );
  const [lecture] = run({
    initialRoic: 0.08,
    targetRoic: 0.1,
    years: 1,
    transitionYears: 1,
    reinvestmentRate: 0.5,
  });
  assert.equal(lecture.investmentGrowth, 0.05);
  assert.ok(Math.abs(lecture.growthRate - 0.3) < 1e-12);
});
test('negative efficiency, early plateau, and transition beyond forecast', () => {
  const down = run({ targetRoic: 0.1 });
  assert.ok(down.every((x) => x.efficiencyGrowth < 0 && x.growthRate < 0));
  assert.equal(down[0].fcff.toFixed(2), '59.36');
  assert.equal(down[4].fcff.toFixed(2), '51.54');
  const early = run({ transitionYears: 2 });
  assert.ok(Math.abs(early[1].efficiencyGrowth - 0.25) < 1e-12);
  assert.ok(
    early
      .slice(2)
      .every((x) => x.efficiencyGrowth === 0 && x.growthRate === 0.1),
  );
  assert.equal(early[4].fcff.toFixed(2), '152.37');
  const slow = run({ transitionYears: 7 });
  assert.equal(slow[4].fcff.toFixed(2), '125.04');
  assert.ok(slow[4].roic < 0.25);
  assert.ok(
    forecastCashFlows(base, { ...assumptions, transitionYears: 7 }).issues
      .length,
  );
});
test('flat return matches the first model without rounding or an extra tax charge', () => {
  const original = forecast(base, inputs);
  for (const [i, x] of run({ targetRoic: 0.15 }).entries()) {
    const { roic, investmentGrowth, efficiencyGrowth, ...cash } = x;
    assert.equal(roic, 0.15);
    assert.equal(investmentGrowth, 0.06);
    assert.equal(efficiencyGrowth, 0);
    assert.deepEqual(cash, original.rows[i]);
  }
  const rd = { ...base, ebit: 110, nopat: 85, taxRate: 0.25 };
  const out = forecastCashFlows(rd, assumptions);
  assert.equal(out.taxDifference, 3);
  assert.ok(
    Math.abs(out.rows[0].nopat - 88 * (1 + 0.4 * 0.17 + 0.02 / 0.15)) < 1e-10,
  );
  assert.deepEqual(
    forecastCashFlows({ ...rd, issue: '未核准' }, assumptions).rows,
    [],
  );
});
test('efficiency guards do not invent defaults, clamp declines or hide financing needs', () => {
  for (const patch of [
    { initialRoic: 0 },
    { initialRoic: -1 },
    { targetRoic: -1 },
    { targetRoic: 0 },
    { initialRoic: null },
    { initialRoic: Number.MIN_VALUE },
    { transitionYears: 0 },
    { transitionYears: 1.5 },
    { transitionYears: null },
    { targetRoic: NaN },
  ]) {
    assert.deepEqual(
      forecastCashFlows(base, { ...assumptions, ...patch }).rows,
      [],
    );
  }
  assert.ok(
    run({ reinvestmentRate: 0 }).every(
      (x) => x.growthRate === x.efficiencyGrowth && x.fcff === x.nopat,
    ),
  );
  assert.ok(run({ reinvestmentRate: 1 }).every((x) => x.fcff === 0));
  assert.ok(run({ reinvestmentRate: 1.2 }).every((x) => x.fcff < 0));
  assert.ok(
    forecastCashFlows(base, { ...assumptions, initialRoic: 0.00001 }).issues
      .length,
  );
});

import type { RevenueAssumptions } from '@company-research/shared';
const lossBase = {
  end: base.end,
  ebit: -5,
  revenue: 100,
  taxRate: null,
  nopat: null,
};
const sales: RevenueAssumptions = {
  model: 'revenue',
  years: 5,
  revenueGrowth: 0.2,
  targetMargin: 0.15,
  transitionYears: 5,
  salesToCapital: 2,
  operatingTaxRate: 0.2,
};
function project(patch: Partial<RevenueAssumptions> = {}, ebit = -5) {
  return forecastCashFlows({ ...lossBase, ebit }, { ...sales, ...patch });
}
test('§12.5.9: operating profit turns positive before free cash flow without tax refunds', () => {
  const out = project();
  assert.equal(out.status, 'ready');
  assert.match(out.issues.join(''), /税损/);
  assert.deepEqual(
    out.rows.map((x) =>
      [
        x.revenue,
        x.operatingMargin,
        x.ebit,
        x.operatingTax,
        x.nopat,
        x.reinvestment,
        x.fcff,
      ].map((v) => Number(v.toFixed(6))),
    ),
    [
      [120, -0.01, -1.2, 0, -1.2, 10, -11.2],
      [144, 0.03, 4.32, 0.864, 3.456, 12, -8.544],
      [172.8, 0.07, 12.096, 2.4192, 9.6768, 14.4, -4.7232],
      [207.36, 0.11, 22.8096, 4.56192, 18.24768, 17.28, 0.96768],
      [248.832, 0.15, 37.3248, 7.46496, 29.85984, 20.736, 9.12384],
    ],
  );
  for (const row of out.rows) {
    assert.equal(row.growthRate, null);
    assert.equal(row.reinvestmentRate, null);
    assert.equal(row.fcff, row.nopat - row.reinvestment);
  }
});
test('positive, flat, declining, early and extended margin paths', () => {
  const a = { revenueGrowth: 0.1, transitionYears: 2, targetMargin: 0.1 };
  const f = (m: number, targetMargin: number) =>
    project({ ...a, targetMargin }, m).rows.map((x) =>
      Number(x.fcff.toFixed(6)),
    );
  assert.equal(f(20, 0.2)[0], 12.6);
  assert.equal(f(20, 0.1)[0], 8.2);
  assert.deepEqual(f(-10, 0.1).slice(0, 2), [-5, 4.18]);
  assert.deepEqual(
    project({ transitionYears: 2 }).rows.map((x) => x.operatingMargin),
    [0.05, 0.15, 0.15, 0.15, 0.15],
  );
  assert.equal(project({ transitionYears: 10 }).rows[4].operatingMargin, 0.05);
  assert.equal(project({ ...a, revenueGrowth: 0 }, 10).rows[0].fcff, 8);
  assert.equal(project({ targetMargin: -1.2 }, 0).rows[4].operatingTax, 0);
});
test('revenue contraction needs explicit confirmation before any cash flows are usable', () => {
  const a = { revenueGrowth: -0.1, targetMargin: 0.1 };
  const preview = project(a, 10);
  assert.equal(preview.status, 'pending');
  assert.deepEqual(preview.rows, []);
  assert.equal(preview.previewRows.length, 5);
  assert.equal(preview.previewRows[0].nopat, 7.2);
  assert.ok(
    preview.previewRows.every(
      (x) => x.fcff === null && x.reinvestment === null,
    ),
  );
  const out = project({ ...a, releaseConfirmed: true }, 10);
  assert.equal(out.rows[0].reinvestment, -5);
  assert.equal(out.rows[0].fcff, 12.2);
  assert.equal(out.previewRows.length, 0);
});
test('invalid or incomplete revenue assumptions never return partial cash flows', () => {
  for (const patch of [
    { years: 1.2 },
    { years: 9999 },
    { transitionYears: 0 },
    { transitionYears: 2.5 },
    { targetMargin: Infinity },
    { salesToCapital: 0 },
    { salesToCapital: -1 },
    { salesToCapital: Number.MIN_VALUE },
    { operatingTaxRate: 1 },
    { operatingTaxRate: -0.01 },
    { revenueGrowth: -1 },
    { revenueGrowth: 1e100 },
  ]) {
    const out = project(patch);
    assert.equal(out.status, 'invalid');
    assert.deepEqual(out.rows, []);
  }
  assert.equal(project({ targetMargin: null }).status, 'pending');
  for (const patch of [
    { issue: '租赁未核准' },
    { ebit: null },
    { revenue: null },
    { revenue: 0 },
  ]) {
    assert.equal(
      forecastCashFlows({ ...lossBase, ...patch }, sales).status,
      'inapplicable',
    );
  }
});
