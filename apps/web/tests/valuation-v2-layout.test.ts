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
function show(draft: Parameters<typeof BaseCards>[0]['draft'], input = data) {
  const html = renderToStaticMarkup(
    createElement(BaseCards, { data: input, draft, setDraft: () => {} }),
  );
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
}
test('one base card with five sections and dashes for disabled adjustments', () => {
  const text = show({});
  assert.match(
    text,
    /基期财务数据与会计调整.*基期财务数据.*利润正常化研发费用资本化经营租赁调整基期财务调整结果/,
  );
  assert.doesNotMatch(text, /未启用|高级设置|计算明细|待补充/);
  assert.equal(text.match(/调整后 EBIT =/g)?.length, 1);
  assert.match(text, /100\.00———/);
  assert.match(text, /20\.00%/);
});
test('pre-adjustment normalization, zero and automatic amortization', () => {
  const text = show({
    normalize: true,
    normalized: 100,
    capitalize: true,
    life: 2,
  });
  assert.match(text, /100\.000\.0030\.00—/);
  assert.match(text, /130\.00/);
  assert.match(text, /26\.00%/);
  assert.doesNotMatch(text, /高级设置|已含研发|期初研发资产/);
});
test('missing data blocks totals with local warnings', () => {
  const text = show({ capitalize: true, life: 3, leaseEnabled: true });
  assert.match(text, /前 3 期/);
  assert.match(text, /暂不能核准/);
  assert.doesNotMatch(text, /未启用|个人补充|调整后营业利润100/);
  assert.match(text, /调整后营业利润—调整后营业利润率—/);
});
test('FY fallback is explicit and never carries a TTM profit override', () => {
  const input: BaseInputs = {
    ...data,
    kind: 'TTM',
    period: { ...data.period!, ebit: amount(110) },
    research: [amount(60)],
    fiscalYear: data,
  };
  const draft = { normalize: true, normalized: 200, capitalize: true, life: 2 };
  assert.match(show(draft, input), /同季滚动十二个月/);
  assert.match(show({ ...draft, annual: true }, input), /调整后营业利润—/);
  assert.match(
    show({ ...draft, annual: true, annualProfit: 120 }, input),
    /150\.00/,
  );
});
test('lease fallback switches the whole period and labels the estimate', () => {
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
  assert.match(show({ leaseEnabled: true }, ttm), /整体切换至完整财年/);
  const fy = show({ leaseEnabled: true, annual: true }, ttm);
  assert.match(fy, /期初期末估算/);
  assert.match(fy, /调整后营业利润103.75/);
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
  assert.match(text, /研发调整额净资本支出调整额/);
  assert.match(text, /租赁调整额净资本支出调整额/);
  assert.match(text, /0\.00 · 参考/);
  assert.match(text, /调整后净资本支出28\.00/);
  input.lease.additions = amount(null);
  assert.match(
    show(draft, input),
    /缺少同期间新增经营租赁投入.*调整后净资本支出—/,
  );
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
    renderForecast(
      { capitalize: true, life: 2, normalize: true, normalized: 80 },
      'TTM',
    ),
    /预测起点NOPAT为88\.00.*差额-2\.00.*第1年6\.00%20\.00%93\.28/,
  );
  assert.match(renderForecast({ leaseEnabled: true }), /租赁仅完成税前调整/);
  assert.doesNotMatch(renderForecast({ leaseEnabled: true }), /FY20266\.00%/);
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
    render({ normalize: true, normalized: 80, capitalize: true, life: 2 }),
    /550.0021.00%115.5020.00%92.4025.0067.40/,
  );
  assert.doesNotMatch(render({ leaseEnabled: true }), /预测年份/);
  assert.doesNotMatch(render({}, true), /预测年份/);
  state = updateDraft(state, { key: 'revenueGrowth', value: -10 });
  assert.match(render(), /确认可按销售资本比.*450.0020.00%90.0020.00%72.00——/);
  for (const model of ['efficiency', 'reinvestmentDriven', 'revenue'] as const)
    state = updateDraft(state, { model });
  assert.equal(state.values.efficiency.years, 7);
  assert.equal(state.values.reinvestmentDriven.years, 3);
  assert.equal(state.values.revenue.revenueGrowth, -10);
});
