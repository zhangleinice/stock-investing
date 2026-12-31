import { comparisonRows } from '../src/pages/CompanyDetail/Valuation/BaseFinancials/Comparison.js';
import { SpendingDetails } from '../src/pages/CompanyDetail/Valuation/BaseFinancials/Details.js';
import {
  adjustBase,
  normalizeProfit,
  evidenceKey,
  emptyProfit,
  type ProfitDraft,
} from '@company-research/shared';
import { historyRows } from '../src/pages/CompanyDetail/Valuation/BaseFinancials/Details.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BaseInputs } from '@company-research/shared';
import {
  initialDraft,
  updateDraft,
} from '../src/pages/CompanyDetail/Valuation/Forecast/index.js';
import { BaseCards } from '../src/pages/CompanyDetail/Valuation/BaseFinancials/index.js';

const amount = (value: number | null) => ({ value, sources: [] });
const data: BaseInputs = {
  cik: '0000000001',
  kind: 'FY',
  reason: '完整财年',
  period: {
    start: '2025-01-01',
    end: '2025-12-31',
    ebit: amount(100),
    revenue: amount(500),
    rd: amount(60),
  },
  history: [],
  research: [amount(60), amount(40), amount(20)],
  lease: {
    expense: amount(10),
    asset: amount(90),
    debt: amount(80),
    openingDebt: amount(70),
    additions: amount(16),
  },
};
const direct = (direct: number): ProfitDraft => ({
  ...emptyProfit(),
  enabled: true,
  method: 'direct',
  direct,
  overlap: 'none',
});
function show(draft: Parameters<typeof BaseCards>[0]['draft'], input = data) {
  const html = renderToStaticMarkup(
    createElement(BaseCards, { data: input, draft, setDraft: () => {} }),
  );
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
}
test('one base card with collapsed details and dashes for disabled adjustments', () => {
  const text = show({});
  assert.match(
    text,
    /基期财务数据与会计调整.*基期财务数据.*利润正常化.*近10年平均营业利润率.*可能影响营业利润的重大事项.*研发费用资本化.*当期研发费用研发费用率.*经营租赁调整.*数据完整性状态.*经营租赁计算明细.*基期财务调整结果/,
  );
  assert.doesNotMatch(
    text,
    /未启用|高级设置|悬停金额|待补充|范围及依据|最近3年均值/,
  );
  assert.doesNotMatch(text, /调整后 EBIT =|SEC 原文|研究来源|工作簿第/);
  assert.match(text, /指标调整前调整后调整变化.*营业利润 EBIT100\.00100\.000/);
  assert.match(text, /20\.00%/);
});
test('pre-adjustment normalization, zero and automatic amortization', () => {
  const text = show({
    profit: direct(100),
    capitalize: true,
    life: 2,
  });
  assert.match(text, /营业利润 EBIT100\.00130\.00\+30.00/);
  assert.match(text, /130\.00/);
  assert.match(text, /26\.00%/);
  assert.doesNotMatch(text, /高级设置|已含研发|期初研发资产/);
});
test('missing data blocks totals with local warnings', () => {
  const text = show({ capitalize: true, life: 3, leaseEnabled: true });
  assert.match(text, /前 3 期/);
  assert.match(text, /仅提供部分参考/);
  assert.doesNotMatch(text, /未启用|个人补充|调整后营业利润100/);
  assert.match(text, /营业利润 EBIT100.00——营业利润率20.00%——/);
});
test('FY fallback is explicit and never carries a TTM profit override', () => {
  const input: BaseInputs = {
    ...data,
    kind: 'TTM',
    period: { ...data.period!, ebit: amount(110) },
    research: [amount(60)],
    fiscalYear: data,
  };
  const draft = { profit: direct(200), capitalize: true, life: 2 };
  assert.match(show(draft, input), /同季滚动十二个月/);
  assert.match(show({ ...draft, annual: true }, input), /130\.00/);
  assert.match(
    show({ ...draft, annual: true, annualProfit: direct(120) }, input),
    /150\.00/,
  );
});
test('lease fallback provides FY reference only', () => {
  const annual = {
    ...data,
    lease: {
      ...data.lease,
      points: [
        { end: '2024-12-31', rate: amount(0.05), debt: amount(70) },
        { end: '2025-12-31', rate: amount(0.05), debt: amount(80) },
      ],
    },
  };
  const ttm: BaseInputs = {
    ...data,
    kind: 'TTM',
    period: { ...data.period!, ebit: amount(150) },
    lease: { ...data.lease, expense: amount(null) },
    fiscalYear: annual,
  };
  assert.match(show({ leaseEnabled: true }, ttm), /可切至完整财年查看参考/);
  const fy = show({ leaseEnabled: true, annual: true }, ttm);
  assert.match(fy, /仅提供部分参考/);
  assert.match(fy, /营业利润 EBIT100.00100.00/);
  assert.doesNotMatch(fy, /融资利息输入|实际税盾金额/);
});

test('net investment columns handle zero, negative adjustments and missing additions', () => {
  const balance = {
    end: '2025-12-31',
    accession: null,
    invested: null,
    financingDebt: null,
    excludesOperatingLeases: false,
  };
  const input = {
    ...data,
    period: {
      ...data.period!,
      investment: {
        capex: amount(50),
        da: amount(50),
        opening: balance,
        closing: balance,
        approximate: false,
      },
    },
    lease: { ...data.lease, depreciation: amount(8), additions: amount(6) },
  };
  const draft = { capitalize: true, life: 2, leaseEnabled: true };
  const text = show(draft, input);
  assert.match(text, /营业利润调整额净资本支出调整额/);
  assert.doesNotMatch(text, /可融资化经营租赁费用/);
  assert.match(text, /0\.00\*/);
  assert.match(text, /净资本支出.*30\.00/);
  input.lease.additions = amount(null);
  assert.match(show(draft, input), /仅提供部分参考.*净资本支出.*30/);
});

import { historicalMean } from '../src/pages/CompanyDetail/Valuation/HistoricalReinvestment/index.js';
import { investmentFact as fact } from '@company-research/shared';
test('historical sample includes verified zeros only alongside verified years', () => {
  assert.deepEqual(
    historicalMean([
      fact(0, ''),
      fact(12, ''),
      fact(null, ''),
      fact(33, '', [], 'reference'),
    ]),
    { mean: 6, n: 2 },
  );
  assert.deepEqual(historicalMean([]), { mean: null, n: 0 });
});

function periodFixture() {
  const missing = fact(null, 'missing');
  const metrics: import('@company-research/shared').InvestmentPeriod['metrics'] =
    {
      revenue: fact(500, ''),
      ebit: fact(100, ''),
      taxRate: missing,
      nopat: missing,
      cashCapex: missing,
      da: missing,
      intangible: missing,
      financeLease: missing,
      netCapex: missing,
      netReference: missing,
      ppeNetReference: missing,
      openingNwc: missing,
      closingNwc: missing,
      balanceChange: missing,
      nonCashEffects: missing,
      cashFlowCheck: missing,
      deltaNwc: missing,
      openingCapital: missing,
      closingCapital: missing,
      averageCapital: missing,
      reinvestment: missing,
      reinvestmentRate: missing,
      roic: fact(0.125, ''),
      salesToCapital: fact(2, '', [], 'reference'),
    };
  const base = {
    start: '2025-01-01',
    end: '2025-12-31',
    label: 'FY2025',
    metrics,
  };
  const history: import('@company-research/shared').ReinvestmentHistory = {
    currency: 'USD',
    policyVersion: 'reinvestment-v1',
    base,
    annual: [
      base,
      { ...base, label: 'FY2023', start: '2023-01-01', end: '2023-12-31' },
    ],
  };
  return { history, metrics, base };
}
test('forecast reuses adjusted tax basis, separates FY and TTM and clears stale rows', () => {
  const { history, metrics, base } = periodFixture();
  const forecast = {
    state: {
      ...initialDraft,
      values: {
        ...initialDraft.values,
        reinvestmentDriven: {
          years: 1,
          reinvestmentRate: 40,
          incrementalRoic: 15,
          operatingTaxRate: 20,
        },
      },
    },
    dispatch: () => {},
  };
  const renderForecast = (
    draft: Parameters<typeof BaseCards>[0]['draft'],
    label = 'FY2025',
    pending = false,
  ) => {
    const input = {
      ...data,
      lease: { ...data.lease, depreciation: amount(8) },
      reinvestment: {
        ...history,
        base: {
          ...base,
          label,
          metrics: { ...metrics, taxRate: fact(0.25, '') },
        },
      },
    };
    return renderToStaticMarkup(
      createElement(BaseCards, {
        data: input,
        draft,
        setDraft() {},
        forecast: { ...forecast, pending },
      }),
    )
      .replace(/<[^>]*>/g, '')
      .replace(/\s/g, '');
  };
  assert.match(
    renderForecast({}),
    /历史再投资及投入资本.*自由现金流预测.*预期年增长率6\.00%.*FY20266\.00%20\.00%84\.8040\.00%33\.9250\.88/,
  );
  assert.match(
    renderForecast({ capitalize: true, life: 2, profit: direct(80) }, 'TTM'),
    /预测起点NOPAT为88\.00.*差额-2\.00.*第1年6\.00%20\.00%93\.28/,
  );
  assert.doesNotMatch(
    renderForecast({ leaseEnabled: true }),
    /租赁仅完成税前调整/,
  );
  assert.match(renderForecast({ leaseEnabled: true }), /FY20266\.00%/);
  assert.doesNotMatch(renderForecast({}, 'FY2025', true), /FY20266\.00%/);
});
test('2A renders historical gaps and uses only the matching active period', () => {
  const { history, metrics, base } = periodFixture();
  const text = show({}, { ...data, reinvestment: history });
  assert.match(text, /历史再投资及投入资本.*FY2025.*FY2024.*FY2023/);
  assert.match(text, /12\.50—12\.5012\.50（2）/);
  assert.doesNotMatch(text, /暂无可匹配/);
  const reference = {
    netCapex: fact(20, ''),
    deltaNwc: fact(1, ''),
    reinvestment: fact(21, '', [], 'reference'),
    reinvestmentRate: fact(0.21, '', [], 'reference'),
  };
  const mixed = show(
    {},
    {
      ...data,
      reinvestment: {
        ...history,
        annual: [
          { ...base, reference },
          {
            ...history.annual[1],
            reference,
            metrics: {
              ...metrics,
              reinvestment: fact(10, ''),
              reinvestmentRate: fact(0.1, ''),
            },
          },
        ],
      },
    },
  );
  assert.match(mixed, /21\.00 ?\*—10\.0010\.00（1）/);
  assert.equal(mixed.match(/21\.00 ?\*/g)?.length, 2);
  assert.match(
    show(
      {},
      {
        ...data,
        reinvestment: { ...history, base: { ...base, end: '2025-09-30' } },
      },
    ),
    /暂无可匹配/,
  );
});

test('model switches isolate six assumptions; unavailable historical ROIC does not block efficiency', () => {
  const { history, base, metrics } = periodFixture();
  const input = {
    ...data,
    period: { ...data.period!, ebit: amount(125) },
    reinvestment: {
      ...history,
      base: {
        ...base,
        metrics: {
          ...metrics,
          roic: fact(null, '缺资本'),
          taxRate: fact(0.2, ''),
        },
      },
    },
  };
  let state = updateDraft(initialDraft, { key: 'years', value: 2 });
  state = updateDraft(state, { model: 'efficiency' });
  assert.deepEqual(state.values.efficiency, {});
  for (const [key, value] of [
    ['years', 5],
    ['transitionYears', 5],
    ['initialRoic', 15],
    ['targetRoic', 25],
    ['reinvestmentRate', 40],
    ['operatingTaxRate', 20],
  ] as const)
    state = updateDraft(state, { key, value });
  const render = () =>
    renderToStaticMarkup(
      createElement(BaseCards, {
        data: input,
        draft: {},
        setDraft() {},
        forecast: { state, dispatch() {} },
      }),
    )
      .replace(/<[^>]*>/g, '')
      .replace(/\s/g, '')
      .split('自由现金流预测')
      .at(-1)!;
  const text = render();
  assert.match(text, /调整后基期ROIC—.*初始ROIC.*目标ROIC.*过渡年限/);
  assert.match(
    text,
    /FY202617\.00%6\.80%13\.33%20\.13%20\.00%120\.1340\.00%48\.0572\.08.*144\.19/,
  );
  assert.doesNotMatch(text, /预期年增长率/);
  state = updateDraft(state, { model: 'reinvestmentDriven' });
  assert.deepEqual(state.values.reinvestmentDriven, { years: 2 });
  assert.doesNotMatch(render(), /过渡年限|144\.19/);
  state = updateDraft(state, { model: 'efficiency' });
  assert.equal(render(), text);
  state = updateDraft(state, { key: 'transitionYears', value: 2 });
  assert.match(render(), /152\.37/);
  state = updateDraft(state, { key: 'initialRoic', value: null });
  assert.doesNotMatch(render(), /152\.37|预测年份/);
});

test('revenue model uses adjusted EBIT once, needs no 2A ratios and isolates three drafts', () => {
  let state = updateDraft(initialDraft, { key: 'years', value: 3 });
  state = updateDraft(state, { model: 'efficiency' });
  state = updateDraft(state, { key: 'years', value: 7 });
  state = updateDraft(state, { model: 'revenue' });
  for (const [key, value] of [
    ['years', 1],
    ['transitionYears', 2],
    ['targetMargin', 20],
    ['revenueGrowth', 10],
    ['salesToCapital', 2],
    ['operatingTaxRate', 20],
  ] as const)
    state = updateDraft(state, { key, value });
  const render = (
    draft: Parameters<typeof BaseCards>[0]['draft'] = {},
    pending = false,
  ) =>
    renderToStaticMarkup(
      createElement(BaseCards, {
        data,
        draft,
        setDraft() {},
        forecast: { state, dispatch() {}, pending },
      }),
    )
      .replace(/<[^>]*>/g, '')
      .replace(/\s/g, '')
      .split('自由现金流预测')
      .at(-1)!;
  assert.match(render(), /550.0020.00%110.0020.00%88.0025.0063.00/);
  assert.match(
    render({ profit: direct(80), capitalize: true, life: 2 }),
    /550.0021.00%115.5020.00%92.4025.0067.40/,
  );
  assert.match(render({ leaseEnabled: true }), /预测年份/);
  assert.doesNotMatch(render({}, true), /预测年份/);
  state = updateDraft(state, { key: 'revenueGrowth', value: -10 });
  assert.match(render(), /确认可按销售资本比.*450.0020.00%90.0020.00%72.00——/);
  for (const model of ['efficiency', 'reinvestmentDriven', 'revenue'] as const)
    state = updateDraft(state, { model });
  assert.equal(state.values.efficiency.years, 7);
  assert.equal(state.values.reinvestmentDriven.years, 3);
  assert.equal(state.values.revenue.revenueGrowth, -10);
});

test('history preserves gaps and computes unweighted ratios per valid fiscal year', () => {
  const fy = (
    year: number,
    revenue: number,
    profit: number,
    rd: number | null,
  ) => ({
    ...data.period!,
    start: year + '-01-01',
    end: year + '-12-31',
    revenue: amount(revenue),
    ebit: amount(profit),
    rd: amount(rd),
  });
  const rows = historyRows({
    ...data,
    history: [
      fy(2021, 300, 60, 20),
      fy(2025, 100, 50, 0),
      fy(2023, 1000, 100, null),
    ],
  });
  assert.equal(rows[0].label, 'FY2025');
  assert.equal(rows[1].values[0], null);
  const three = rows.at(-3)!;
  assert.deepEqual(three.counts, [2, 2, 2, 1, 1, 0]);
  assert.deepEqual(three.values, [550, 75, 30, 0, 0, null]);
  assert.equal(rows.at(-2)!.counts?.[0], 3);
  assert.equal(rows.at(-1)!.window, 10);
});
test('base details collapsed, no dotted amount hover or long TTM text in header', () => {
  const html = renderToStaticMarkup(
    createElement(BaseCards, {
      data: { ...data, reason: 'TTM 分段依据' },
      draft: {},
      setDraft: () => {},
    }),
  );
  assert.match(html, /历史财务数据.*净资本支出计算明细/);
  assert.doesNotMatch(html, /dotted|悬停金额|TTM 分段依据|范围及依据/);
});

test('confirmed finance additions appear once in the net formula and the two base cards', () => {
  const { history, metrics } = periodFixture();
  metrics.cashCapex = fact(80, '');
  metrics.da = fact(50, '');
  metrics.netReference = fact(30, '', [], 'reference');
  metrics.financeLease = fact(12, '');
  const input = { ...data, reinvestment: history };
  const text = show({}, input);
  assert.match(text, /42\.00\*.*历史再投资及投入资本.*42\.00 \*/);
  const html = renderToStaticMarkup(
    createElement(SpendingDetails, {
      data: input,
      result: adjustBase(input, {}),
    }),
  );
  assert.match(html, /80\.00 ＋ 12\.00 − 50\.00 = 42\.00\*/);
});

test('normalization drafts and scope checks use pre-reclassification earnings', () => {
  const item = {
    id: 'a',
    name: '费用',
    direction: 'add' as const,
    basis: '报表',
    amount: 10,
    accepted: true,
  };
  const d: ProfitDraft = {
    ...emptyProfit(),
    enabled: true,
    margin: -12,
    direct: -1,
    items: [
      item,
      { ...item, id: 'b', name: '收益', direction: 'subtract', amount: 4 },
    ],
  };
  const read = (delta: Partial<ProfitDraft>, cap = false, lease = false) =>
    normalizeProfit(data.period, { ...d, ...delta }, cap, lease);
  assert.equal(read({}).profit, 106);
  assert.equal(read({ items: [item, item] }).profit, null);
  assert.equal(read({ items: [] }).profit, null);
  assert.equal(read({ method: 'margin' }).profit, -60);
  assert.equal(read({ method: 'direct' }).profit, -1);
  assert.equal(read({ enabled: false }, true, true).profit, 100);
  assert.equal(read({}, true).profit, null);
  assert.equal(read({}, false, true).profit, null);
  assert.equal(
    read({ overlap: 'known', researchAmount: 11 }, true).profit,
    null,
  );
  const calc = read({ overlap: 'known', researchAmount: 5 }, true);
  const result = adjustBase(data, {
    normalize: true,
    normalized: calc.profit,
    capitalize: true,
    life: 2,
    excludedResearch: calc.excluded,
  });
  assert.equal(result.adjusted, 131);
  assert.equal(result.effects?.taxBase, 106);
  assert.equal(result.effects?.netCapexChange, 25);
  assert.deepEqual(
    result.cohorts?.map((r) => [r.original, r.excluded, r.eligible]),
    [
      [60, 5, 55],
      [40, 0, 40],
      [20, 0, 20],
    ],
  );
  assert.match(
    show({ capitalize: true, life: 2 }),
    /期末研发资产余额.*研发资产及历年摊销明细/,
  );
  assert.doesNotMatch(show({}), /研发资产及历年摊销明细|个人采用摊销年限/);
  assert.equal(data.research[0].value, 60);
  assert.match(show({ profit: d }), /一次性损益调整法.*106\.00/);
  assert.match(
    show({ profit: { ...d, method: 'margin' } }),
    /正常化营业利润率法.*-60\.00/,
  );
});
test('quick draft needs acceptance and revalidation of evidence; manual edits need reasons', () => {
  const e = {
    key: 'legal',
    nature: 'expense' as const,
    classification: 'generalAdmin' as const,
    name: '诉讼',
    amount: 15,
    ebitAmount: 10,
    direction: 'add' as const,
    status: '费用',
    sources: [],
    period: 'FY',
    evidence: 'note',
  };
  const p = {
    ...data.period!,
    normalization: {
      unit: 'USD millions' as const,
      events: [e],
      filings: 1,
      research: 0,
    },
  };
  const item = {
    id: '1',
    name: e.name,
    direction: e.direction,
    basis: e.status,
    amount: 10,
    accepted: true,
    sourceKey: e.key,
    revision: evidenceKey(e),
  };
  const d = { ...emptyProfit(), enabled: true };
  const calc = (delta: Partial<typeof item>) =>
    normalizeProfit(p, { ...d, items: [{ ...item, ...delta }] }, true, false)
      .profit;
  assert.equal(calc({}), 110);
  assert.equal(calc({ accepted: false }), null);
  assert.equal(calc({ amount: 15 }), null);
  e.evidence = 'revised';
  assert.equal(calc({}), null);
});

test('research roll preserves taxes and offsets reinvestment; only the current cohort is reduced', () => {
  const draft = { normalize: true, normalized: 110 };
  const plain = adjustBase(data, draft);
  for (const life of [1, 2]) {
    const cap = adjustBase(data, {
      ...draft,
      capitalize: true,
      life,
      excludedResearch: 6,
    });
    assert.equal(cap.effects?.taxBase, plain.effects?.taxBase);
    assert.equal(cap.adjusted! - cap.effects!.netCapexChange, plain.adjusted);
    assert.equal(cap.rd!.opening + 54 - cap.rd!.amortization, cap.rd!.closing);
    assert.equal(cap.cohorts![life].remainingRatio, 0);
    assert.equal(cap.cohorts![1].original, 40);
  }
  const restored = adjustBase(data, {
    ...draft,
    normalize: false,
    capitalize: true,
    life: 2,
    excludedResearch: 6,
  });
  assert.equal(restored.cohorts![0].eligible, 60);
  assert.equal(
    adjustBase(data, {
      ...draft,
      capitalize: true,
      life: 2,
      excludedResearch: 61,
    }).adjusted,
    null,
  );
});

test('comparison uses raw values, signed percentage points and separate missing states', () => {
  const raw = adjustBase(data, { normalize: true, normalized: 97.7777 });
  const rows = comparisonRows(raw);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].change, 0);
  assert.equal(rows[1].change, 97.7777 - 100);
  assert.equal(rows[2].change, (97.7777 / 500 - 100 / 500) * 100);
  assert.equal(rows[3].change, null);
  const html = show({ profit: direct(97.7777) });
  assert.match(
    html,
    /营业利润 EBIT100.0097.78-2.22营业利润率20.00%19.56%-0.44 个百分点/,
  );
  const missing = comparisonRows(
    adjustBase(data, { capitalize: true, life: 3 }),
  );
  assert.deepEqual(
    missing.map((x) => x.change),
    [0, null, null, null],
  );
});
test('comparison keeps reference scope for changed and unchanged investments', () => {
  const { history, metrics } = periodFixture();
  metrics.cashCapex = fact(80, '');
  metrics.da = fact(50, '');
  metrics.netReference = fact(30, '', [], 'reference');
  metrics.financeLease = fact(12, '');
  const input = { ...data, reinvestment: history };
  assert.match(show({}, input), /净资本支出42.00\*42.00\*0/);
  assert.match(
    show({ capitalize: true, life: 2 }, input),
    /净资本支出42.00\*72.00\*\+30.00\*/,
  );
});
test('show sample count only when the margin window has gaps', () => {
  const history = [2025, 2024, 2023].map((y) => ({
    ...data.period!,
    start: y + '-01-01',
    end: y + '-12-31',
  }));
  const html = show({}, { ...data, history });
  assert.doesNotMatch(html, /3\/3/);
  assert.match(html, /20.00%（3\/5）/);
  assert.match(html, /20.00%（3\/10）/);
});
