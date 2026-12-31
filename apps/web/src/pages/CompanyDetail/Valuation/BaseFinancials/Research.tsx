import { useState, type ReactNode } from 'react';
import { Collapse, Flex, Select, Table, Typography } from 'antd';
import {
  researchCandidate,
  type MacroReferences,
  type BaseInputs,
  type adjustBase,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent as percent,
} from '../utils/valuation-format.js';
import { AmountRow } from './AmountRow.js';

type Result = ReturnType<typeof adjustBase>;
type Cohort = NonNullable<Result['cohorts']>[number];
const { Text } = Typography;

export function ResearchDetails({
  data,
  result,
}: {
  data: BaseInputs;
  result: Result;
}) {
  const { cohorts, rd } = result;
  if (!rd || !cohorts) return null;
  const overlap = cohorts[0].excluded;
  const total = (field: 'original' | 'eligible') =>
    cohorts.reduce((sum, row) => sum + row[field], 0);
  const amount = (
    title: string,
    key:
      'original' | 'excluded' | 'eligible' | 'amortization' | 'remainingAsset',
  ) => ({
    title,
    dataIndex: key,
    align: 'right' as const,
    render: (value: number) => fmt(value),
  });
  return (
    <Collapse
      size="small"
      items={[
        {
          key: 'roll',
          label: '研发资产及历年摊销明细',
          children: (
            <Flex vertical gap={8}>
              <Text type="secondary">
                {data.kind === 'TTM'
                  ? '连续同季滚动十二个月，按实际截止日列示。'
                  : '完整财年，按实际截止日列示。'}
                当期投入从下一期开始直线摊销，合计按未舍入金额计算。
              </Text>
              <Table<Cohort>
                size="small"
                pagination={false}
                scroll={{ x: overlap ? 1080 : 790 }}
                rowKey={(r) => String(cohorts.indexOf(r))}
                dataSource={cohorts}
                columns={[
                  {
                    title: '研发投入期间',
                    render: (_, r) => (
                      <Flex vertical>
                        {r.end ? data.kind + ' · ' + r.end : '—'}
                      </Flex>
                    ),
                  },
                  amount('原始研发费用', 'original'),
                  ...(overlap
                    ? [
                        amount('正常化排重金额', 'excluded'),
                        amount('实际可资本化研发费用', 'eligible'),
                      ]
                    : []),
                  amount('当期摊销额', 'amortization'),
                  {
                    title: '未摊销比例',
                    align: 'right',
                    render: (_, r) => percent(r.remainingRatio * 100),
                  },
                  amount('剩余研发资产价值', 'remainingAsset'),
                ]}
                summary={() => (
                  <Table.Summary.Row>
                    {[
                      '合计',
                      fmt(total('original')),
                      ...(overlap
                        ? [fmt(overlap), fmt(total('eligible'))]
                        : []),
                      fmt(rd.amortization),
                      '—',
                      fmt(rd.closing),
                    ].map((v, i) => (
                      <Table.Summary.Cell
                        key={i}
                        index={i}
                        align={i ? 'right' : 'left'}
                      >
                        <Text strong>{v}</Text>
                      </Table.Summary.Cell>
                    ))}
                  </Table.Summary.Row>
                )}
              />
              <Text>
                期初研发资产 {fmt(rd.opening)} + 当期可资本化研发投入{' '}
                {fmt(cohorts[0].eligible)} − 当期研发摊销 {fmt(rd.amortization)}{' '}
                = 期末研发资产 {fmt(rd.closing)}
              </Text>
              <Text type="secondary">
                只调整当前基期，历史指标保留原始报表口径。研发重分类不改变基期经营税款。
              </Text>
            </Flex>
          ),
        },
      ]}
    />
  );
}

export function Research({
  data,
  reference,
  result,
  enabled,
  life,
  choose,
  missing,
  fallback,
  blocked,
}: {
  data: BaseInputs;
  reference?: MacroReferences['researchLives'];
  result: Result;
  enabled: boolean;
  life?: number | null;
  choose: (n: number) => void;
  missing: string[];
  fallback: boolean;
  blocked: boolean;
}) {
  const [manual, setManual] = useState<string>();
  const rows = reference?.data ?? [];
  const candidate = researchCandidate(rows, data.capitalInputs?.sic);
  const selected = manual
    ? rows.find((x) => x.industry === manual)
    : candidate?.row;
  const rd = data.period?.rd.value,
    revenue = result.revenue;
  const cells: [string, ReactNode][] = [
    ['当期研发费用', fmt(rd)],
    [
      '研发费用率',
      percent(
        rd != null && revenue != null && revenue > 0
          ? (100 * rd) / revenue
          : null,
      ),
    ],
  ];
  if (!enabled) return <AmountRow cells={cells} />;
  const match = manual
    ? '手动选择'
    : candidate?.exact
      ? '精确匹配'
      : '近似匹配';
  const roll = result.rd;
  return (
    <>
      <AmountRow
        cells={[
          ...cells,
          [
            '参考行业',
            <Select
              aria-label="研发参考行业"
              style={{ width: '100%', minWidth: 240 }}
              popupMatchSelectWidth={380}
              placeholder="未匹配"
              disabled={!rows.length}
              value={selected?.industry}
              allowClear
              showSearch={{ optionFilterProp: 'label' }}
              options={rows.map((r) => ({
                value: r.industry,
                label: r.industry,
              }))}
              onChange={setManual}
            />,
            290,
          ],
          [
            '行业参考摊销年限',
            selected ? selected.years + ' 年 · ' + match : '—',
          ],
          [
            '个人采用摊销年限',
            <Select
              aria-label="研发摊销年限"
              placeholder="选择年限"
              style={{ width: 118 }}
              value={life ?? undefined}
              onChange={choose}
              options={Array.from({ length: 10 }, (_, i) => ({
                value: i + 1,
                label: i + 1 + ' 年',
              }))}
            />,
          ],
        ]}
      />
      <Text type="secondary">
        {!manual &&
          candidate?.alternative &&
          '另可参考 ' +
            candidate.alternative.industry +
            '（' +
            candidate.alternative.years +
            ' 年）。'}
        {reference?.data ? (
          <>
            Damodaran · {reference.fetchedAt.slice(0, 10)} 获取
            {reference.status === 'stale' ? '（待更新）' : ''} ·{' '}
          </>
        ) : (
          '行业参考缓存不可用。'
        )}
        参考年限不自动采用。
      </Text>
      <AmountRow
        cells={[
          ['当期研发摊销', fmt(roll?.amortization)],
          ['期末研发资产余额', fmt(roll?.closing)],
          ['营业利润调整额', fmt(roll?.change)],
          ['净资本支出调整额', fmt(roll?.change)],
        ]}
      />
      <Text type="secondary">
        研发调整额 ={' '}
        {result.cohorts?.[0].excluded ? '当期可资本化研发费用' : '当期研发费用'}{' '}
        − 当期研发摊销
      </Text>
      {!roll && (
        <Text type="warning">
          {blocked
            ? '请先完成利润正常化及排重核实。'
            : rd == null || missing.length
              ? (data.kind === 'TTM' ? '同季滚动十二个月' : '完整期间') +
                '研发费用缺少可核准数据（' +
                (missing.join('、') || '当期') +
                '）。' +
                (fallback
                  ? '可在上方将全部基期数据切至完整财年。'
                  : rd == null
                    ? '请关闭研发资本化。'
                    : '请调整年限或关闭研发资本化。')
              : '请选择摊销年限。'}
        </Text>
      )}
      <ResearchDetails data={data} result={result} />
    </>
  );
}
