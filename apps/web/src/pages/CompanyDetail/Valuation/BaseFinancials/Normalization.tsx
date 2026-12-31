import {
  Button,
  Checkbox,
  Collapse,
  Divider,
  Flex,
  Input,
  InputNumber,
  Select,
  Switch,
  Table,
  Typography,
} from 'antd';
import {
  evidenceKey,
  type ProfitDraft,
  type ProfitItem,
  type BaseInputs,
  type NormalizationEvent,
  type normalizeProfit,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent as percent,
} from '../utils/valuation-format.js';
import { AmountRow } from './AmountRow.js';
import { historyRows } from './Details.js';

const { Text } = Typography;
export function Normalization({
  data,
  draft,
  result,
  update,
  capitalize,
  lease,
}: {
  data: BaseInputs;
  draft: ProfitDraft;
  result: ReturnType<typeof normalizeProfit>;
  update: (d: ProfitDraft) => void;
  capitalize: boolean;
  lease: boolean;
}) {
  const p = data.period;
  const original = p?.ebit.value ?? null;
  const revenue = p?.revenue.value;
  const rate =
    original !== null && revenue && revenue > 0
      ? (original / revenue) * 100
      : null;
  const averages = historyRows(data).filter((x) => x.window);
  const coverage = p?.normalization;
  const events = coverage?.events ?? [];

  const { enabled, items, method } = draft;
  const addedKeys = new Set(items.map((i) => i.sourceKey));
  const eligible = events.filter((e) => e.direction && e.ebitAmount != null);
  const addedCount = eligible.filter((e) => addedKeys.has(e.key)).length;
  const count = eligible.length - addedCount;
  const patch = (d: Partial<ProfitDraft>) => update({ ...draft, ...d });
  const switchMethod = (method: ProfitDraft['method']) => {
    const { overlap, researchAmount, leaseClear } = draft;
    const saved = {
      ...draft.reviews,
      [draft.method]: { overlap, researchAmount, leaseClear },
    };
    patch({
      method,
      reviews: saved,
      overlap: undefined,
      researchAmount: null,
      leaseClear: false,
      ...saved[method],
    });
  };
  const change = (d: Partial<ProfitDraft>) =>
    patch({
      ...d,
      overlap: undefined,
      researchAmount: null,
      leaseClear: false,
    });
  const edit = (index: number, fields: Partial<ProfitItem>) =>
    change({
      items: items.map((item, i) =>
        i === index ? { ...item, ...fields } : item,
      ),
    });
  const summary =
    !coverage?.filings && !coverage?.research
      ? '当前缺少可核对的本地财报与研究缓存。'
      : !coverage?.research
        ? '相关研究缓存未覆盖，仍可依据已有财报或个人判断调整。'
        : '';
  const needsCheck =
    result.checkScope && (method !== 'items' || items.some((i) => i.accepted));
  const money = (v: number | null) => fmt(v);
  return (
    <>
      <Divider style={{ margin: '4px 0' }} />
      <Flex align="center" justify="space-between">
        <Text strong>利润正常化</Text>
        <Switch
          aria-label="利润正常化"
          size="small"
          checked={enabled}
          disabled={!p}
          onChange={(v) => patch({ enabled: v })}
        />
      </Flex>
      <AmountRow
        cells={[
          ['当前营业利润率', percent(rate)],
          ...[3, 5, 10].map((n): [string, string] => {
            const row = averages.find((x) => x.window === n);
            return [
              '近' + n + '年平均营业利润率',
              percent(row?.values[2]) +
                (row?.counts?.[2] === n
                  ? ''
                  : '（' + (row?.counts?.[2] ?? 0) + '/' + n + '）'),
            ];
          }),
        ]}
      />
      <Collapse
        size="small"
        items={[
          {
            key: 'events',
            label:
              '可能影响营业利润的重大事项' +
              (events.length
                ? '（识别 ' +
                  events.length +
                  ' 项 · 可添加 ' +
                  count +
                  ' 项' +
                  (addedCount ? ' · 已加入草稿 ' + addedCount + ' 项' : '') +
                  '）'
                : ''),
            children: (
              <>
                <Text type="secondary">
                  {summary}
                  {events.length
                    ? eligible.length
                      ? '仅供判断。加入草稿后，须开启一次性损益调整并勾选采用。'
                      : '尚无可直接采用的独立营业损益金额。'
                    : '现有资料未识别出相关事项，不代表没有重大事项。'}
                </Text>
                {events.length > 0 && (
                  <Table<NormalizationEvent>
                    rowKey="key"
                    size="small"
                    pagination={false}
                    scroll={{ x: 865 }}
                    dataSource={events}
                    columns={[
                      { title: '事项名称', dataIndex: 'name', width: 160 },
                      {
                        title: '确认期间 / 时点',
                        dataIndex: 'period',
                        width: 140,
                      },
                      {
                        title: '涉及金额',
                        align: 'right',
                        dataIndex: 'amount',
                        render: money,
                        width: 100,
                      },
                      {
                        title: '影响 EBIT 金额',
                        align: 'right',
                        dataIndex: 'ebitAmount',
                        render: money,
                        width: 130,
                      },
                      {
                        title: '性质及核准状态',
                        render: (_, e) => (
                          <>
                            <Text strong>
                              {e.classification === 'mainlyResearch'
                                ? '重复调整风险'
                                : e.direction && e.ebitAmount != null
                                  ? '调整候选'
                                  : '仅供参考'}
                            </Text>{' '}
                            · {e.status}
                          </>
                        ),
                      },
                      {
                        title: '操作',
                        width: 112,
                        render: (_, e) => {
                          const added = addedKeys.has(e.key);
                          if (!e.direction || e.ebitAmount === null)
                            return <Text type="secondary">—</Text>;
                          return (
                            <Button
                              size="small"
                              disabled={added}
                              onClick={() =>
                                patch({
                                  items: [
                                    ...items,
                                    {
                                      id: e.key,
                                      sourceKey: e.key,
                                      revision: evidenceKey(e),
                                      accepted: false,
                                      name: e.name,
                                      direction: e.direction!,
                                      amount: e.ebitAmount,
                                      basis: e.status,
                                      source: e.sources[0].url,
                                    },
                                  ],
                                })
                              }
                            >
                              {added ? '已加入草稿' : '加入草稿'}
                            </Button>
                          );
                        },
                      },
                    ]}
                  />
                )}
              </>
            ),
          },
        ]}
      />
      {enabled && (
        <>
          <Flex align="center" gap={12} wrap>
            <Select
              aria-label="正常化方式"
              style={{ width: 215 }}
              value={method}
              options={[
                { value: 'items', label: '一次性损益调整法' },
                { value: 'margin', label: '正常化营业利润率法' },
                { value: 'direct', label: '直接输入正常化营业利润' },
              ]}
              onChange={switchMethod}
            />
            <Text type="secondary">
              采用研发资本化与经营租赁调整前口径。
              {method === 'items'
                ? '正常化 EBIT = 原始 EBIT + 加回 − 扣除'
                : method === 'margin'
                  ? '正常化 EBIT = 营业收入 × 正常化营业利润率'
                  : ''}
            </Text>
          </Flex>
          {method === 'items' && (
            <>
              {items.length > 0 && (
                <Table<ProfitItem>
                  size="small"
                  pagination={false}
                  rowKey="id"
                  dataSource={items}
                  scroll={{ x: 895 }}
                  columns={[
                    {
                      title: '采用',
                      width: 56,
                      render: (_, i, j) => (
                        <Checkbox
                          aria-label="采用事项"
                          checked={i.accepted}
                          onChange={(e) =>
                            edit(j, { accepted: e.target.checked })
                          }
                        />
                      ),
                    },
                    {
                      title: '调整事项',
                      render: (_, i, j) => (
                        <Input
                          aria-label="调整事项"
                          value={i.name}
                          onChange={(e) => edit(j, { name: e.target.value })}
                        />
                      ),
                    },
                    {
                      title: '方向',
                      width: 98,
                      render: (_, i, j) => (
                        <Select
                          aria-label="调整方向"
                          value={i.direction}
                          options={[
                            { value: 'add', label: '加回' },
                            { value: 'subtract', label: '扣除' },
                          ]}
                          onChange={(v) => edit(j, { direction: v })}
                        />
                      ),
                    },
                    {
                      title: '调整金额',
                      width: 140,
                      render: (_, i, j) => (
                        <InputNumber
                          style={{ width: '100%' }}
                          aria-label="调整金额"
                          value={i.amount}
                          onChange={(v) => edit(j, { amount: v })}
                        />
                      ),
                    },
                    {
                      title: '调整依据',
                      render: (_, i, j) => (
                        <Input.TextArea
                          rows={1}
                          autoSize={{ minRows: 1, maxRows: 3 }}
                          aria-label="调整依据"
                          value={i.basis}
                          onChange={(e) => edit(j, { basis: e.target.value })}
                        />
                      ),
                    },
                    {
                      title: '操作',
                      width: 72,
                      render: (_, i, j) => (
                        <Button
                          type="link"
                          danger
                          onClick={() =>
                            change({ items: items.filter((_, n) => n !== j) })
                          }
                        >
                          删除
                        </Button>
                      ),
                    },
                  ]}
                />
              )}
              <Flex align="center" gap={12} wrap>
                <Button
                  size="small"
                  onClick={() =>
                    change({
                      items: [
                        ...items,
                        {
                          id: crypto.randomUUID(),
                          name: '',
                          direction: 'add',
                          amount: null,
                          basis: '',
                          accepted: true,
                        },
                      ],
                    })
                  }
                >
                  添加调整事项
                </Button>
                <Text type="secondary">
                  另核未付义务。已在未来现金流中扣除的部分，不再计入估值调整的其他负债。
                </Text>
              </Flex>
            </>
          )}
          {capitalize && needsCheck && (
            <Flex align="center" gap={8} wrap>
              研发费用交集
              <Select
                aria-label="研发费用交集"
                placeholder="请核实"
                style={{ width: 180 }}
                value={draft.overlap}
                onChange={(v) => patch({ overlap: v, researchAmount: null })}
                options={[
                  { label: '已核实无重叠', value: 'none' },
                  { label: '已核实重叠金额', value: 'known' },
                ]}
              />
              {draft.overlap === 'known' && (
                <InputNumber
                  aria-label="研发重叠金额"
                  placeholder="已加回的研发费用"
                  style={{ width: 180 }}
                  value={draft.researchAmount}
                  onChange={(v) => patch({ researchAmount: v })}
                />
              )}
            </Flex>
          )}
          {lease && needsCheck && (
            <Checkbox
              checked={!!draft.leaseClear}
              onChange={(e) => patch({ leaseClear: e.target.checked })}
            >
              已核实未重复调整经营租赁费用
            </Checkbox>
          )}
          <AmountRow
            cells={[
              ['原始营业利润', fmt(original)],
              ...(method === 'items'
                ? ([
                    ['加回合计', fmt(result.adds)],
                    ['扣除合计', fmt(result.subtracts)],
                  ] as [string, string][])
                : []),
              ...(method === 'margin'
                ? ([
                    [
                      '正常化营业利润率 (%)',
                      <InputNumber
                        aria-label="正常化营业利润率"
                        value={draft.margin}
                        onChange={(v) => change({ margin: v })}
                      />,
                    ],
                  ] as [string, React.ReactNode][])
                : []),
              [
                '正常化调整差额',
                fmt(
                  result.profit !== null && original !== null
                    ? result.profit - original
                    : null,
                ),
              ],
              [
                '正常化营业利润',
                method === 'direct' ? (
                  <InputNumber
                    aria-label="正常化营业利润"
                    style={{ width: 145 }}
                    value={draft.direct}
                    onChange={(v) => change({ direct: v })}
                  />
                ) : (
                  fmt(result.profit)
                ),
              ],
            ]}
          />
          {result.error && <Text type="warning">{result.error}</Text>}
        </>
      )}
    </>
  );
}
