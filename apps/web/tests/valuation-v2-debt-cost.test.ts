import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  initialDebtDraft,
  adjustBase,
  type DebtMethod,
  type BaseInputs,
} from '@company-research/shared';
import {
  CostOfCapital,
  type EquityControls,
} from '../src/pages/CompanyDetail/Valuation/CostOfCapital/index.js';

const empty = { value: null, sources: [] };
const base: BaseInputs = {
  cik: '0000000001',
  history: [],
  kind: 'MISSING',
  reason: '缺少基期',
  period: null,
  research: [],
  lease: {
    expense: empty,
    asset: empty,
    debt: empty,
    openingDebt: empty,
    additions: empty,
  },
};
function show(method: DebtMethod, beta: EquityControls['draft']['method']) {
  const draft: EquityControls['draft'] = {
    method: beta,
    manualBeta: 1.2,
    manualBasis: 'test',
    rows: [],
    ordinary: false,
    prices: {},
    debtApproval: '',
    shield: 0.21,
    overrides: {},
    approvals: {},
    country: '',
    extra: false,
    debtDraft: {
      ...initialDebtDraft,
      method,
      ytm: { rate: 0.06, date: '2020-01-01', basis: 'example' },
    },
  };
  return renderToStaticMarkup(
    createElement(CostOfCapital, {
      controls: { draft, refs: undefined, pending: false, update: () => {} },
      base,
      adjustment: adjustBase(base, {}),
      pending: false,
    }),
  );
}
test('one shared shield and Rf across both beta choices and all debt methods', () => {
  for (const beta of ['manual', 'bottomUp'] as const) {
    for (const method of ['synthetic', 'actual', 'ytm'] as const) {
      const html = show(method, beta);
      for (const label of [
        '税盾率',
        '无风险利率 Rf',
        '债务成本计算方式',
        '债务市场价值计算方式',
      ])
        assert.equal(html.split('aria-label="' + label + '"').length, 2);
      assert.match(html, /资本结构及权重.*WACC 计算结果.*最终 WACC/);
      assert.equal(html.includes('利息保障倍数'), method === 'synthetic');
      assert.equal(html.includes('长期评级对象'), method === 'actual');
      assert.equal(html.includes('债券到期收益率'), method === 'ytm');
      if (method === 'ytm') {
        assert.match(html, /税前 Kd 6.00%/);
        assert.match(html, /税后 Kd 4.74%/);
      } else assert.match(html, /税前 Kd —/);
    }
  }
});
