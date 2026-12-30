import { Card, Divider, Flex, Table, Tooltip, Typography } from 'antd';
import {
  type BaseInputs,
  type InvestmentFact,
  type HistoricalInvestmentPeriod,
  type InvestmentPeriod,
} from '@company-research/shared';
import { valuationNumber as fmt } from '../utils/valuation-format.js';

type Key = keyof InvestmentPeriod['metrics'];
const labels: Record<Key, string> = {
  revenue: '营业收入',
  ebit: '营业利润',
  taxRate: '有效税率 (%)',
  nopat: '税后经营利润',
  cashCapex: '现金资本支出',
  intangible: '无形资产投入',
  financeLease: '新增融资租赁资产',
  da: '折旧与摊销',
  netCapex: '净资本支出',
  netReference: '现金口径净额 · 参考',
  ppeNetReference: 'PP&E 净投入 · 参考',
  openingNwc: '期初非现金营运资本',
  closingNwc: '期末非现金营运资本',
  balanceChange: '营运资本余额差',
  cashFlowCheck: '现金流对照',
  nonCashEffects: '非现金等净影响',
  deltaNwc: '经营性 ΔNWC',
  reinvestment: '再投资额',
  reinvestmentRate: '再投资率 (%)',
  openingCapital: '期初投入资本',
  closingCapital: '期末投入资本',
  averageCapital: '平均投入资本',
  roic: 'ROIC (%)',
  salesToCapital: '销售资本比 (倍)',
};
const keys = Object.keys(labels) as Key[];
const overview: Key[] = [
  'ebit',
  'taxRate',
  'nopat',
  'netCapex',
  'ppeNetReference',
  'openingNwc',
  'closingNwc',
  'balanceChange',
  'deltaNwc',
  'reinvestment',
  'reinvestmentRate',
  'openingCapital',
  'closingCapital',
  'averageCapital',
  'roic',
  'salesToCapital',
];
function format(k: Key, n: number | null) {
  return fmt(
    n == null
      ? null
      : ['taxRate', 'roic', 'reinvestmentRate'].includes(k)
        ? n * 100
        : n,
  );
}
function cell(
  cik: string,
  p: InvestmentPeriod,
  k: Key,
  reference?: HistoricalInvestmentPeriod['reference'],
) {
  const original = p.metrics[k];
  const fallback =
    reference &&
    (k === 'reinvestment' || k === 'reinvestmentRate') &&
    original.status === 'missing'
      ? reference[k]
      : undefined;
  const x = fallback ?? original;
  return (
    <Tooltip
      title={
        <>
          <div>
            {p.start} 至 {p.end}
          </div>
          <div>
            {x.status === 'reference' ? '仅供参考 · ' : ''}
            {fallback &&
              reference &&
              reference.netCapex.value !== null &&
              reference.deltaNwc.value !== null && (
                <div>
                  参考净投入 {fmt(reference.netCapex.value)} + 营运资本投入 (
                  {fmt(reference.deltaNwc.value)}) ={' '}
                  {fmt(reference.reinvestment.value)}
                  {k === 'reinvestmentRate' &&
                    '，再除以 NOPAT ' + fmt(p.metrics.nopat.value)}
                </div>
              )}
            {x.reason}
            {fallback && <div>正式值缺失：{original.reason}</div>}
          </div>
          {x.accessions.map((a) => (
            <div key={a}>
              <a
                style={{ color: 'white', textDecoration: 'underline' }}
                href={
                  'https://www.sec.gov/Archives/edgar/data/' +
                  Number(cik) +
                  '/' +
                  a.replaceAll('-', '') +
                  '/' +
                  a +
                  '-index.html'
                }
                target="_blank"
                rel="noreferrer"
              >
                SEC · {a}
              </a>
            </div>
          ))}
        </>
      }
    >
      <span style={{ cursor: 'help', whiteSpace: 'nowrap' }}>
        {format(k, x.value)}
        {x.status === 'reference' && (
          <Typography.Text type="secondary"> *</Typography.Text>
        )}
      </span>
    </Tooltip>
  );
}
export function historicalMean(facts: InvestmentFact[]) {
  const values = facts.flatMap((x) =>
    x.status === 'verified' && x.value !== null && Number.isFinite(x.value)
      ? [x.value]
      : [],
  );
  return {
    n: values.length,
    mean: values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null,
  };
}

export function HistoricalReinvestment({
  data,
  current,
}: {
  data: BaseInputs;
  current: InvestmentPeriod | null;
}) {
  const history = data.reinvestment;
  if (!history) return null;
  const years = history.annual;
  // Only insert a blank column for an unambiguous gap inside the FY window.
  const slots = years.flatMap((p, i) => {
    const gap = Number(years[i - 1]?.label.slice(2)) - Number(p.label.slice(2));
    const missing =
      gap > 1 && gap < 10
        ? Array.from({ length: gap - 1 }, (_, j) => ({
            title: 'FY' + (Number(p.label.slice(2)) + gap - j - 1),
            period: null,
          }))
        : [];
    return [...missing, { title: p.label, period: p }];
  });
  const visible = keys.filter(
    (key) =>
      !['netReference', 'ppeNetReference', 'nonCashEffects'].includes(key) ||
      years.some((x) => x.metrics[key].value !== null),
  );
  return (
    <Card title="历史再投资及投入资本" extra="百万美元">
      <Flex vertical gap={12}>
        <Typography.Text strong>
          调整后基期{' '}
          {current &&
            ' · ' +
              current.label +
              ' · ' +
              current.start +
              ' 至 ' +
              current.end}
        </Typography.Text>
        {current ? (
          <Table<InvestmentPeriod>
            size="small"
            pagination={false}
            rowKey="end"
            scroll={{ x: 1660 }}
            dataSource={[current]}
            columns={overview
              .filter(
                (k) =>
                  k !== 'ppeNetReference' ||
                  current.metrics.ppeNetReference.value !== null,
              )
              .map((key) => ({
                title: labels[key],
                key,
                align: 'right',
                render: (_, p) => cell(data.cik, p, key),
              }))}
          />
        ) : (
          <Typography.Text type="secondary">
            暂无可匹配的基期数据
          </Typography.Text>
        )}
        <Typography.Text type="secondary">
          再投资额 = 同范围净资本支出 + 经营性 ΔNWC，再投资率 = 再投资额 ÷
          NOPAT。ROIC = NOPAT ÷ 平均投入资本，销售资本比 = 营业收入 ÷
          期末投入资本。星号值仅供参考。
        </Typography.Text>
        <Divider style={{ margin: '4px 0' }} />
        <Typography.Text strong>历史报表 · 最近十个完整财年</Typography.Text>
        <Typography.Text type="secondary">
          * 仅供参考，含未核准的分项小计。—
          表示缺失或不适用。悬停查看口径、缺失原因及 SEC
          来源。再投资额和再投资率优先展示正式值，星号参考值不计入均值或预测。
        </Typography.Text>
        <Table<{ metric: Key }>
          size="small"
          pagination={false}
          rowKey="metric"
          scroll={{ x: 1320 }}
          dataSource={visible.map((metric) => ({ metric }))}
          columns={[
            {
              title: '指标',
              key: 'name',
              fixed: 'left',
              width: 185,
              render: (_, { metric: key }) => labels[key],
            },
            ...slots.map(({ title, period: p }) => ({
              title,
              key: p?.end ?? title,
              align: 'right' as const,
              render: (_: unknown, { metric: key }: { metric: Key }) =>
                p ? cell(data.cik, p, key, p.reference) : '—',
            })),
            {
              title: '均值（样本）',
              key: 'mean',
              align: 'right',
              width: 136,
              render: (_, { metric: key }) => {
                const { n, mean } = historicalMean(
                  years.map((p) => p.metrics[key]),
                );
                return format(key, mean) + '（' + n + '）';
              },
            },
          ]}
        />
      </Flex>
    </Card>
  );
}
