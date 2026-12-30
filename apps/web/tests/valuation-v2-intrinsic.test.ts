import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SafetyMargin } from '../src/pages/CompanyDetail/Valuation/EquityValue/SafetyMargin.js';
import { PersonalReflection } from '../src/pages/CompanyDetail/Valuation/PersonalReflection.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  intrinsicValue,
  safetyMargin,
  type CapitalInputs,
  type EquityPrice,
  type DilutionInput,
} from '@company-research/shared';
const none = { method: 'none' } as const;
function capital(...counts: number[]): CapitalInputs {
  return {
    cik: '1',
    sic: null,
    sicDate: null,
    issues: [],
    debt: null,
    shareSource: 'cover',
    filing: {
      accession: 'a',
      end: '2026-09-30',
      filed: '2026-10-29',
      url: '',
      hash: 'h',
    },
    shareClasses: counts.map((sharesMillions, i) => ({
      classId: counts.length === 1 ? 'common' : 'ABC'[i],
      label: '',
      asOf: '2026-10-21',
      rawShares: sharesMillions * 1e6,
      sharesMillions,
      member: null,
      scale: 0,
      context: '',
      decimals: '0',
      estimateRequired: false,
    })),
  };
}
test('economic rights confirmation uses all actual shares, not target, EPS or conversion equivalents', () => {
  const c = capital(5888, 827, 5579);
  const first = intrinsicValue(2008339.63141, c, {}, none);
  assert.equal(first.actual, 12294);
  assert.equal(first.perShare, null);
  const d = { ...none, rightsKey: first.rightsKey };
  for (const targetClass of ['A', 'B', 'C']) {
    const r = intrinsicValue(2008339.63141, c, {}, { ...d, targetClass });
    assert.equal(r.target.classId, targetClass);
    assert.equal(r.perShare, 2008339.63141 / 12294);
    assert.equal(
      intrinsicValue(1994717.73, c, {}, d).perShare?.toFixed(2),
      '162.25',
    );
  }
  c.shareClasses[0].sharesMillions++;
  assert.equal(intrinsicValue(100, c, {}, d).perShare, null);
  c.shareClasses[0].classId = 'B';
  assert.equal(intrinsicValue(100, c, {}, none).actual, null);
});
test('stock awards only used when confirmed, exclude conversion shares, recheck changes', () => {
  for (const [amount, count, awards, expected] of [
    [1736576.62741, 14532.182, 142.405, 118.33905],
    [2008339.63141, 12294, 284, 159.67082],
    [1743330.32893, 7426.194552, 78, 232.31412],
  ]) {
    const c = count === 12294 ? capital(5888, 827, 5579) : capital(count);
    const { scope, rightsKey } = intrinsicValue(amount, c, {}, none);
    const d: DilutionInput = {
      method: 'adjustedShares',
      rightsKey,
      adjustedShares: { scope, total: count + awards, basis: 'sensitivity' },
    };
    const r = intrinsicValue(amount, c, {}, d);
    assert.equal(r.adjusted, amount);
    assert.equal(r.perShare?.toFixed(5), String(expected));
    assert.equal(intrinsicValue(null, c, {}, d).perShare, null);
    d.adjustedShares!.total = count - 1;
    assert.equal(intrinsicValue(amount, c, {}, d).perShare, null);
  }
});
test('treasury stock and independent deduction are exclusive, stale quote invalidates only adopted reference', () => {
  const c = capital(4301.902335);
  c.awards = [
    {
      cik: '1',
      asOf: '2025-12-31',
      filed: '2026-02-10',
      accession: 'b',
      hash: 's',
      context: 'x',
      tag: '',
      member: '',
      url: '',
      kind: 'option',
      sharesMillions: 27,
      strike: 55.74,
    },
  ];
  const q: EquityPrice = {
    price: 70,
    priceDate: '2026-12-24',
    kind: 'manual',
    basis: '',
  };
  const run = (draft: DilutionInput) =>
    intrinsicValue(179069.35993, c, { common: q }, draft);
  const r = run(none);
  assert.equal(r.perShare?.toFixed(2), '41.63');
  assert.equal(r.incremental, 27 * (1 - 55.74 / 70));
  const d: DilutionInput = {
    method: 'adjustedShares',
    adjustedShares: {
      total: r.proposed,
      treasury: true,
      scope: r.treasuryScope,
      basis: 'confirmed',
    },
    independentOption: { value: 500, basis: 'test', scope: r.scope },
  };
  assert.equal(run(d).perShare?.toFixed(5), '41.57247');
  assert.equal(run(d).deduction, null);
  q.price = 50;
  assert.equal(run(d).incremental, 0);
  assert.equal(run(d).perShare, null);
  d.method = 'independentOption';
  assert.equal(run(d).shares, r.actual);
  assert.equal(run(d).perShare?.toFixed(5), '41.50939');
  d.independentOption!.basis = ' ';
  assert.equal(run(d).perShare, null);
  q.splitFactor = 2;
  assert.equal(run(none).actual, null);
  q.splitEvidence = 'verified split';
  assert.equal(run(none).actual, 2 * r.actual!);
  assert.equal(run(none).incremental, null);
});
test('reject invalid denominators and obsolete adoption', () => {
  for (const x of [0, -2, NaN, Infinity])
    assert.equal(intrinsicValue(1, capital(x), {}, none).perShare, null);
  const c = capital(2);
  const d: DilutionInput = {
    method: 'adjustedShares',
    adjustedShares: {
      total: 5,
      basis: 'test',
      scope: intrinsicValue(10, c, {}, none).scope,
    },
  };
  assert.equal(intrinsicValue(10, c, {}, d).perShare, 2);
  c.shareClasses[0].sharesMillions = 3;
  assert.equal(intrinsicValue(10, c, {}, d).perShare, null);
  assert.equal(intrinsicValue(-30, c, {}, none).perShare, -10);
});

test('safety margin separates signed implied ratio from optional percent target', () => {
  for (const price of [75, 100, 125])
    assert.equal(
      safetyMargin(100, price, null).impliedMargin,
      (100 - price) / 100,
    );
  for (const bad of [null, 0, -1, NaN, Infinity]) {
    const m = safetyMargin(bad, 10, 25);
    assert.equal(m.impliedMargin, null);
    assert.equal(m.referencePrice, null);
    assert.equal(safetyMargin(80, bad, 25).referencePrice, 60);
    assert.equal(safetyMargin(80, bad, 25).impliedMargin, null);
  }
  for (const t of [null, -1, 100, 101, NaN, Infinity]) {
    const m = safetyMargin(100, 120, t);
    assert.equal(m.invalidTarget, t !== null);
    assert.equal(m.referencePrice, null);
    assert.equal(m.impliedMargin, 1 - 120 / 100);
  }
  assert.equal(safetyMargin(80, 100, 0).referencePrice, 80);
  assert.ok(
    Math.abs(safetyMargin(100, 100, 99.99).referencePrice! - 0.01) < 1e-10,
  );
});

test('6C uses unrounded common equity and actual shares for all four companies and alternate operating value', () => {
  for (const [common, shares, price, expected, target] of [
    [1736576.62741, 14532.182, 250, -109.21, 89.62],
    [2008339.63141, 12294, 292.91, -79.3, 122.52],
    [1743330.32893, 7426.194552, 400, -70.39, 176.07],
    [179069.35993, 4301.902335, 70, -68.17, 31.22],
    [1761630.65 + 400328 - 167240.925, 12294, 292.91, -80.53, 121.69],
  ]) {
    const c = shares === 12294 ? capital(5888, 827, 5579) : capital(shares);
    const { rightsKey } = intrinsicValue(common, c, {}, none);
    const { perShare } = intrinsicValue(common, c, {}, { ...none, rightsKey });
    const m = safetyMargin(perShare, price, 25);
    assert.equal(m.referencePrice, (common / shares) * 0.75);
    assert.equal(m.referencePrice!.toFixed(2), target.toFixed(2));
    assert.equal((m.impliedMargin! * 100).toFixed(2), expected.toFixed(2));
  }
});

test('6C switches class prices without changing shares, hides stale prices and keeps target blank', () => {
  const c = capital(5888, 827, 5579);
  c.shareClasses[1].estimateRequired = true;
  const { rightsKey } = intrinsicValue(2008339.63141, c, {}, none);
  const date = '2026-12-24';
  const q: EquityPrice = {
    kind: 'manual',
    price: 292.91,
    priceDate: date,
    basis: '',
  };
  const html = (targetClass: string, priceDate = date, pending = false) => {
    const result = intrinsicValue(
      2008339.63141,
      c,
      {
        A: q,
        B: { ...q, kind: 'estimate', basis: 'demo' },
        C: { ...q, price: 289.2 },
      },
      { ...none, rightsKey, targetClass },
    );
    return renderToStaticMarkup(
      createElement(SafetyMargin, { result, priceDate, pending }),
    );
  };
  assert.match(html('A'), /-79.30%/);
  assert.match(html('B'), /估算价/);
  assert.match(html('C'), /-77.03%/);
  assert.match(html('C'), /reference-price"[^>]*>(?:<strong>)?—/);
  assert.doesNotMatch(html('C', '2026-12-25'), /289.20|-77.03%/);
  assert.equal(html('A', date, true), '');
  const reflection = renderToStaticMarkup(createElement(PersonalReflection));
  assert.equal(reflection.match(/<ol /g)?.length, 6);
  assert.doesNotMatch(reflection, /<input|<textarea/);
});
