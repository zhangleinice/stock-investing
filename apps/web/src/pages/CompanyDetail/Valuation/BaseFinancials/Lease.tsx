import {
  Button,
  Collapse,
  Divider,
  Flex,
  Popconfirm,
  Switch,
  Typography,
} from 'antd';
import {
  leaseLabels,
  type assessLease,
  type BaseInputs,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent as percent,
} from '../utils/valuation-format.js';
import { AmountRow } from './AmountRow.js';
const { Text } = Typography;
export function Lease({
  data,
  assessment: a,
  enabled,
  onChange,
  rate,
  fallback,
  expired,
}: {
  data: BaseInputs;
  assessment: ReturnType<typeof assessLease>;
  enabled: boolean;
  onChange: (v: boolean) => void;
  rate: number | null;
  fallback: boolean;
  expired: boolean;
}) {
  const l = data.lease,
    last = l.points?.at(-1),
    estimate = a.eligibility === 'estimable';
  const approximate = a.method !== 'actual',
    interest = a.interest;
  const depreciation =
    l.issue || l.liabilityConflict || interest == null
      ? null
      : (l.depreciation?.value ??
        (interest != null &&
        l.expense.value != null &&
        l.expense.value >= interest
          ? l.expense.value - interest
          : null));
  const net =
    depreciation != null && l.additions.value != null
      ? l.additions.value - depreciation
      : null;
  const value = (v?: number | null, mark = approximate) =>
    fmt(v) + (v != null && mark ? '*' : '');
  const toggle = (
    <Switch
      size="small"
      aria-label="经营租赁调整"
      checked={enabled}
      disabled={!a.adoption}
      onChange={(v) => {
        if (!v || !estimate) onChange(v);
      }}
    />
  );
  return (
    <>
      <Divider style={{ margin: '4px 0' }} />
      <Flex align="center" justify="space-between">
        <Text strong>经营租赁调整</Text>
        {estimate && !enabled && a.adoption ? (
          <Popconfirm
            title="确认采用经营租赁估算？"
            description={
              a.needsRate
                ? '确认原经营税已含此利益，公共税盾率 ' +
                  percent(rate! * 100) +
                  ' 适用于经营租赁融资。'
                : '确认按列示范围采用估算。'
            }
            okText="确认采用"
            cancelText="取消"
            onConfirm={() => onChange(true)}
          >
            {toggle}
          </Popconfirm>
        ) : (
          toggle
        )}
      </Flex>
      <AmountRow
        cells={[
          ['经营租赁负债', fmt(l.debt.value)],
          ['融资租赁负债', fmt(l.financeDebt?.value)],
          ['经营租赁费用', fmt(l.issue ? null : l.expense.value)],
          ['数据完整性状态', leaseLabels[a.eligibility]],
        ]}
      />
      {expired && (
        <Text type="warning">
          租赁依据或税盾率已变化，已恢复关闭口径，请重新核实。
        </Text>
      )}
      {a.reasons.length > 0 && (
        <Text type="secondary">
          {l.issue?.includes('分类发生变化')
            ? '当前租赁费用披露口径不一致，暂时无法调整。本次估值保留原始租赁费用处理。'
            : a.reasons[0] +
              '。' +
              (fallback ? '可切至完整财年查看参考。' : '')}
        </Text>
      )}
      {estimate && a.needsRate && (
        <Flex align="center">
          公共可利用税盾率（个人估算）{' '}
          {rate == null ? '—' : percent(rate * 100)}{' '}
          <Button
            size="small"
            type="link"
            onClick={() => {
              const input = document.querySelector<HTMLInputElement>(
                'input[aria-label="税盾率"]',
              );
              input?.scrollIntoView({ block: 'center' });
              input?.focus({ preventScroll: true });
            }}
          >
            设置公共税盾率
          </Button>
        </Flex>
      )}
      {enabled && (
        <>
          <AmountRow
            cells={[
              ['可融资化经营租赁费用', fmt(l.expense.value)],
              ['对应租赁资产折旧', value(depreciation)],
              ['隐含融资利息', value(interest)],
              ['营业利润调整额', value(interest)],
              ['净资本支出调整额', value(net)],
            ]}
          />
          <Text type="secondary">
            {estimate ? '采用估算，后续估值含估算。' : ''}融资税盾{' '}
            {value(a.adoption?.shield, a.needsRate)}
            。请核对预测假设，不重复计入租赁投入和负债。
          </Text>
        </>
      )}
      <Collapse
        size="small"
        items={[
          {
            key: 'lease',
            label: '经营租赁计算明细',
            children: (
              <Flex vertical gap={10}>
                <Text strong>租赁资产及负债</Text>
                <AmountRow
                  cells={[
                    ['经营租赁流动负债', fmt(l.current?.value)],
                    ['经营租赁非流动负债', fmt(l.noncurrent?.value)],
                    ['经营租赁负债合计', fmt(l.debt.value)],
                    ['融资租赁负债', fmt(l.financeDebt?.value)],
                    ['使用权资产', fmt(l.asset.value)],
                  ]}
                />
                <Text strong>租赁费用及估算</Text>
                <AmountRow
                  cells={[
                    ['融资租赁利息', fmt(l.financeInterest?.value)],
                    ['经营租赁费用', fmt(l.issue ? null : l.expense.value)],
                    ['短期租赁费用', fmt(l.shortTerm?.value)],
                    ['可变租赁费用', fmt(l.variable?.value)],
                  ]}
                />
                <AmountRow
                  cells={[
                    [
                      '加权平均折现率',
                      last?.rate.value != null
                        ? percent(last.rate.value * 100)
                        : '—',
                    ],
                    ['加权平均剩余期限（年）', fmt(l.remainingYears?.value)],
                    ['新增经营租赁资产', fmt(l.additions.value)],
                    ['经营租赁付款', fmt(l.payments?.value)],
                  ]}
                />
                <AmountRow
                  cells={[
                    ['期初经营租赁负债', fmt(l.openingDebt.value)],
                    ['负债变动', fmt(a.change)],
                    ['隐含融资利息', value(interest)],
                    ['租赁资产折旧', value(depreciation)],
                  ]}
                />
                <Text strong>租赁重要性指标</Text>
                <AmountRow
                  cells={[
                    ['费用 / 营业收入', percent(a.ratios[0])],
                    ['费用 / 原始正 EBIT', percent(a.ratios[1])],
                    ['经营租赁负债 / 含租赁融资义务', percent(a.ratios[2])],
                  ]}
                />
                <Collapse
                  size="small"
                  ghost
                  items={[
                    {
                      key: 'calculation',
                      label: '详细计算依据',
                      children: (
                        <Flex vertical gap={8}>
                          {l.points?.map(
                            (x) =>
                              x.rounding && (
                                <Text key={x.end} type="secondary">
                                  {x.end}{' '}
                                  分项与合计披露精度相容，采用直接合计（合计减分项{' '}
                                  {fmt(x.rounding.difference)}）。
                                </Text>
                              ),
                          )}
                          {approximate && interest != null && (
                            <Text type="secondary">
                              *{' '}
                              {a.method === 'quarterly'
                                ? '季度分段估算，各季首尾负债与各自年利率乘积的均值除以 4 后求和'
                                : '期初期末估算，取两端负债与各自年利率乘积的均值'}
                              。
                              {l.points
                                ?.map(
                                  (v) =>
                                    v.end +
                                    ' ' +
                                    fmt(v.debt.value) +
                                    ' × ' +
                                    percent(v.rate.value! * 100),
                                )
                                .join('，')}
                              。
                            </Text>
                          )}
                          {depreciation != null && interest != null && (
                            <Text>
                              经营租赁费用 − 隐含利息 = 折旧，
                              {fmt(l.expense.value)} − {fmt(interest)} ={' '}
                              {fmt(depreciation)}。
                              {net != null &&
                                '新增资产 − 折旧 = ' + value(net) + '。'}
                            </Text>
                          )}
                          {a.residual != null && (
                            <Text>
                              负债变动 −（新增资产 − 付款 + 融资利息）={' '}
                              {value(a.residual)}，差异不自动计入再投资。
                            </Text>
                          )}
                          {a.reasons.length > 0 && (
                            <Text type="secondary">
                              {a.reasons.join('；')}。
                            </Text>
                          )}
                        </Flex>
                      ),
                    },
                  ]}
                />
                <Text type="secondary">
                  {!enabled &&
                    '仅供参考，租金保留在经营费用中，不另扣经营租赁负债。'}
                  融资租赁本金和利息不重复加计。
                </Text>
              </Flex>
            ),
          },
        ]}
      />
    </>
  );
}
