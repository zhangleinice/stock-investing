import { Table, Typography } from 'antd';
import type { adjustBase } from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent as pct,
} from '../utils/valuation-format.js';
import { ranges } from './Details.js';

type Result = ReturnType<typeof adjustBase>;
type Metric = {
  label: string;
  before: number | null;
  after: number | null;
  margin?: boolean;
  beforeRef?: boolean;
  afterRef?: boolean;
};

export function comparisonRows(r: Result) {
  const estimated =
    r.leaseBasis === 'estimated' && r.leaseStatus === 'reconciled';
  const rows: Metric[] = [
    { label: '营业收入', before: r.revenue, after: r.revenue },
    {
      label: '营业利润 EBIT',
      before: r.original,
      after: r.adjusted,
      afterRef: estimated,
    },
    {
      label: '营业利润率',
      margin: true,
      before:
        r.original != null && r.revenue != null && r.revenue > 0
          ? r.original / r.revenue
          : null,
      after: r.margin,
      afterRef: estimated,
    },
    {
      label: '净资本支出',
      before: r.netCapex,
      after: r.adjustedNetCapex,
      beforeRef: r.netCapexStatus === 'reference',
      afterRef: r.adjustedNetCapexStatus === 'reference',
    },
  ];
  return rows.map((row) => ({
    ...row,
    change:
      row.after == null || row.before == null
        ? null
        : (row.after - row.before) * (row.margin ? 100 : 1),
  }));
}

function amount(n: number | null, margin?: boolean, reference?: boolean) {
  if (n == null) return '—';
  return (margin ? pct(n * 100) : fmt(n)) + (reference ? '*' : '');
}

export function Comparison({ result }: { result: Result }) {
  return (
    <>
      <Table
        size="small"
        rowKey="label"
        pagination={false}
        scroll={{ x: 560 }}
        dataSource={comparisonRows(result)}
        columns={[
          { title: '指标', dataIndex: 'label' },
          {
            title: '调整前',
            align: 'right',
            render: (_, x) => amount(x.before, x.margin, x.beforeRef),
          },
          {
            title: '调整后',
            align: 'right',
            render: (_, x) => (
              <strong>{amount(x.after, x.margin, x.afterRef)}</strong>
            ),
          },
          {
            title: '调整变化',
            align: 'right',
            render: (_, x) =>
              x.change == null
                ? '—'
                : (x.change === 0
                    ? '0'
                    : (x.change > 0 ? '+' : '') + fmt(x.change)) +
                  (x.margin ? ' 个百分点' : '') +
                  (x.change !== 0 && (x.beforeRef || x.afterRef) ? '*' : ''),
          },
        ]}
      />
      {(result.netCapexStatus === 'reference' ||
        (result.leaseStatus === 'reconciled' &&
          result.leaseBasis === 'estimated')) && (
        <Typography.Text type="secondary">
          {result.netCapexStatus === 'reference' &&
            '* 净资本支出参考范围为' + ranges[result.netScope] + '。'}
          {result.leaseStatus === 'reconciled' &&
            result.leaseBasis === 'estimated' &&
            '* 调整后结果含经营租赁估算。'}
        </Typography.Text>
      )}
    </>
  );
}
