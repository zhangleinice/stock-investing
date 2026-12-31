import { Collapse, Table, Typography } from 'antd';
import type { BaseInputs, adjustBase } from '@company-research/shared';
import { valuationNumber as fmt } from '../utils/valuation-format.js';

type Result = ReturnType<typeof adjustBase>;
type Row = {
  label: string;
  values: (number | null)[];
  counts?: number[];
  window?: number;
  period?: string;
};
const headers = [
  '营业收入',
  '营业利润 EBIT',
  '营业利润率',
  '研发费用',
  '研发费用率',
  '现金资本支出',
];
export function historyRows(data: BaseInputs): Row[] {
  const rows: Row[] = [];
  const periods = [...data.history].sort((a, b) => b.end.localeCompare(a.end));
  let newer: string | undefined;
  for (const p of periods) {
    // Fiscal years can end in different months or contain 53 weeks.
    if (newer) {
      const gap = Math.round(
        (Date.parse(newer) - Date.parse(p.end)) / (365.25 * 86400000),
      );
      for (let i = 1; i < gap && rows.length < 10; i++)
        rows.push({
          label: '缺失财年 ' + (rows.length + 1),
          values: headers.map(() => null),
        });
    }
    if (rows.length >= 10) break;
    const a = data.reinvestment?.annual.find(
      (x) => x.start === p.start && x.end === p.end,
    );
    const revenue = p.revenue.value;
    const rate = (v: number | null) =>
      v !== null && revenue !== null && revenue > 0
        ? (v / revenue) * 100
        : null;
    rows.push({
      label:
        a?.label && /^FY\d{4}$/.test(a.label)
          ? a.label
          : 'FY' + p.end.slice(0, 4),
      period: p.start + ' 至 ' + p.end,
      values: [
        revenue,
        p.ebit.value,
        rate(p.ebit.value),
        p.rd.value,
        rate(p.rd.value),
        a?.metrics.cashCapex.value ?? p.investment?.capex.value ?? null,
      ],
    });
    newer = p.end;
  }
  if (!rows.length) return [];
  return rows.concat(
    [3, 5, 10].map((n) => {
      const columns = headers.map((_, i) =>
        rows
          .slice(0, n)
          .map((x) => x.values[i])
          .filter((v): v is number => v !== null && Number.isFinite(v)),
      );
      return {
        label: '最近' + n + '年均值',
        window: n,
        counts: columns.map((x) => x.length),
        values: columns.map((x) =>
          x.length ? x.reduce((a, b) => a + b, 0) / x.length : null,
        ),
      };
    }),
  );
}
export const ranges = {
  full: '完整口径',
  ppe: '仅固定资产，含新增融资租赁',
  cash: '现金购置减完整 D&A',
  'cash+finance': '现金购置及新增融资租赁减完整 D&A',
};

export function SpendingDetails({
  data,
  result: r,
}: {
  data: BaseInputs;
  result: Result;
}) {
  const p = data.period;
  const m = r.spending?.metrics;
  const b = r.spending?.breakdown;
  const full = r.netScope === 'full',
    ppe = r.netScope === 'ppe';
  const used = r.netCapex !== null;
  const rows = [
    [
      '现金资本支出',
      m ? m.cashCapex.value : p?.investment?.capex.value,
      '＋',
      'PP&E 现金购置',
    ],
    [
      '新增融资租赁资产',
      m?.financeLease.value,
      r.netScope !== 'cash' ? '＋' : null,
      '非现金取得，排除本金偿还',
    ],
    [
      '无形资产投入',
      m?.intangible.value,
      full ? '＋' : null,
      '独立投入，不含合并收购付款',
    ],
    [
      '固定资产折旧',
      b?.depreciation.value,
      ppe ? '−' : null,
      '仅 PP&E 路径单独扣减',
    ],
    ['无形资产摊销', b?.amortization.value, null, '仅列组成，不单独扣减'],
    [
      '完整折旧与摊销',
      m ? m.da.value : p?.investment?.da.value,
      ppe ? null : '−',
      m?.da.reason ?? '同期间 D&A',
    ],
  ] as const;
  const terms = rows.filter((row) => row[2]);
  const formula =
    used && terms.every((row) => row[1] != null)
      ? terms
          .map((row, i) => (i ? ' ' + row[2] + ' ' : '') + fmt(row[1]))
          .join('') + ' = '
      : '';
  return (
    <>
      <Typography.Paragraph type="secondary">
        {data.kind === 'TTM'
          ? 'TTM = 上一完整财年 + 当年累计 − 上年同期累计'
          : data.reason}
      </Typography.Paragraph>
      <Table
        size="small"
        pagination={false}
        rowKey={(x) => x[0]}
        scroll={{ x: 650 }}
        dataSource={rows}
        columns={[
          { title: '组成', render: (_, x) => x[0] },
          {
            title: '方向',
            align: 'center',
            render: (_, x) => (used ? (x[2] ?? '—') : '—'),
          },
          { title: '金额', align: 'right', render: (_, x) => fmt(x[1]) },
          {
            title: '范围及依据',
            render: (_, x) =>
              x[1] == null ? '缺少同期间可核准的独立数据' : x[3],
          },
        ]}
      />
      <Typography.Paragraph style={{ marginTop: 8, marginBottom: 4 }}>
        <strong>
          净资本支出：{formula}
          {fmt(r.netCapex)}
          {r.netCapexStatus === 'reference' ? '*' : ''}
        </strong>
      </Typography.Paragraph>
      <Typography.Text type="secondary">
        {used ? ranges[r.netScope] : '同期间的资本支出与折旧摊销无法配对。'}
        {r.netCapexStatus === 'reference' &&
          '。仅供参考，不用于正式再投资或 FCFF。'}
      </Typography.Text>
      {m?.netCapex.status === 'missing' && m.netCapex.reason && (
        <div>未核准原因：{m.netCapex.reason}</div>
      )}
    </>
  );
}

export function BaseDetails({
  data,
  result,
}: {
  data: BaseInputs;
  result: Result;
}) {
  return (
    <Collapse
      size="small"
      items={[
        {
          key: 'history',
          label: '历史财务数据（最近十个完整财年）',
          children: (
            <>
              <Typography.Paragraph type="secondary">
                原始财报口径，未应用本次估值调整。比例按各年有效比率算术平均，样本不足时标注有效年数
                / 窗口年数。
              </Typography.Paragraph>
              <Table<Row>
                size="small"
                rowKey={(x) => x.period ?? x.label}
                onRow={(x) =>
                  x.window
                    ? { style: { background: '#f5f5f5', fontWeight: 600 } }
                    : {}
                }
                scroll={{ x: 1010 }}
                pagination={false}
                dataSource={historyRows(data)}
                columns={[
                  {
                    title: '完整财年',
                    render: (_, x) => <span title={x.period}>{x.label}</span>,
                  },
                  ...headers.map((title, i) => ({
                    title,
                    key: title,
                    align: 'right' as const,
                    render: (_: unknown, x: Row) => (
                      <>
                        {fmt(x.values[i])}
                        {(i === 2 || i === 4) && x.values[i] != null ? '%' : ''}
                        {x.counts && x.counts[i] !== x.window && (
                          <Typography.Text type="secondary">
                            {' '}
                            ({x.counts[i]}/{x.window})
                          </Typography.Text>
                        )}
                      </>
                    ),
                  })),
                ]}
              />
            </>
          ),
        },
        {
          key: 'net',
          label: '净资本支出计算明细',
          children: <SpendingDetails data={data} result={result} />,
        },
      ]}
    />
  );
}
