import { EquityValue } from '../EquityValue/index.js';
import { useMemo, useState } from 'react';
import {
  Card,
  Checkbox,
  Divider,
  Flex,
  Select,
  Table,
  Typography,
  Tooltip,
} from 'antd';
import {
  prepareDiscount,
  type StableAssumptions,
  type TerminalInput,
  type AdjustmentReferences,
} from '@company-research/shared';
import { field, line } from '../capital-fields.js';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';

const pct = (v?: number | null) =>
  v == null ? '—' : valuationPercent(v * 100);
const { Text } = Typography;
export function TerminalValue({
  cik,
  references,
  input,
  pending,
  roic,
  reference,
}: {
  cik: string;
  references?: AdjustmentReferences;
  input: TerminalInput;
  pending: boolean;
  roic?: number | null;
  reference?: boolean;
}) {
  const [a, set] = useState<StableAssumptions>({ mode: 'independent' });
  const change = (patch: Partial<StableAssumptions>) =>
    set((old) => ({ ...old, ...patch }));
  const edit = (
    label: string,
    key:
      | 'growth'
      | 'roic'
      | 'operatingTaxRate'
      | 'leveredBeta'
      | 'preTaxKd'
      | 'debtWeight',
  ) =>
    field(
      label,
      a[key] ?? null,
      (v) =>
        change({
          [key]: v,
          ...(key === 'growth' ? { growthApproval: undefined } : {}),
          ...(key === 'debtWeight' ? { structureApproval: undefined } : {}),
        }),
      key !== 'leveredBeta',
    );
  const r = input.capital;
  const { taxShield, rf } = r.inputs.debt;
  const discount = useMemo(() => prepareDiscount(input), [input]);
  const result = discount(a);
  const t = result.terminal,
    c = t.cost;
  const rows = result.rows.map((y) => ({
    ...y,
    label: '第 ' + y.yearIndex + ' 年',
  }));
  const last = rows.at(-1);
  const discountRows =
    last && t.terminalValue !== null
      ? [
          ...rows,
          {
            ...last,
            label: '终值（第 ' + last.yearIndex + ' 年末）',
            fcff: t.terminalValue,
            presentValue: result.terminalPV,
          },
        ]
      : rows;
  return (
    <>
      <Card title="终值及经营资产价值" extra="百万美元">
        {pending ? (
          <Text type="secondary">正在更新基期及资本成本…</Text>
        ) : (
          <Flex vertical gap={12}>
            <Text strong>稳定增长阶段</Text>
            <Text type="secondary">
              参考 · 美元 Rf {pct(rf)} · 调整后基期 ROIC {pct(roic)}
              {reference ? ' *' : ''} · 显性 WACC {pct(r.wacc)}
              {r.estimated && r.wacc !== null ? '（估算）' : ''} · 预测经营税率{' '}
              {pct(input.assumptions.operatingTaxRate)}
            </Text>
            {line([
              ['永续增长率 g', edit('永续增长率', 'growth')],
              ['稳定 ROIC', edit('稳定 ROIC', 'roic')],
              [
                '稳定经营所得税率',
                edit('稳定经营所得税率', 'operatingTaxRate'),
              ],
              [
                '稳定 WACC 方式',
                <Select
                  aria-label="稳定 WACC 方式"
                  style={{ width: 158 }}
                  value={a.mode}
                  options={[
                    { label: '独立计算', value: 'independent' },
                    { label: '沿用当前 WACC', value: 'linked' },
                  ]}
                  onChange={(mode) => change({ mode })}
                />,
              ],
            ])}
            {t.highGrowth && (
              <Checkbox
                checked={a.growthApproval === t.growthKey}
                onChange={(e) =>
                  change({
                    growthApproval: e.target.checked ? t.growthKey : undefined,
                  })
                }
              >
                永续增长率高于美元 Rf，已核实长期增长假设
              </Checkbox>
            )}
            <Divider style={{ margin: 0 }} />
            <Text strong>稳定资本成本与再投资</Text>
            {!c.linked && (
              <>
                <Text type="secondary">
                  沿用公共风险溢价 · 当前股权 Beta {r.betaL?.toFixed(4) ?? '—'}{' '}
                  · 税前 Kd {pct(r.preTaxKd)} · 债务权重 {pct(r.debtWeight)}
                </Text>
                {line([
                  ['稳定股权 Beta', edit('稳定股权 Beta', 'leveredBeta')],
                  [
                    '稳定税前 Kd',
                    a.debtWeight === 0 ? '—' : edit('稳定税前 Kd', 'preTaxKd'),
                  ],
                  ['目标债务权重', edit('目标债务权重', 'debtWeight')],
                  [
                    '稳定税盾率',
                    a.debtWeight === 0 ? (
                      '—'
                    ) : (
                      <Tooltip title="默认联动公共税盾率，清空恢复联动">
                        {field(
                          '稳定税盾率',
                          a.shieldOverride ?? taxShield,
                          (v) => change({ shieldOverride: v }),
                          true,
                        )}
                      </Tooltip>
                    ),
                  ],
                ])}
                {c.permanent.map(({ security: s, kp }) => {
                  const value = a.preferred?.[s.id];
                  const update = (
                    patch: NonNullable<StableAssumptions['preferred']>[string],
                  ) =>
                    change({
                      preferred: {
                        ...a.preferred,
                        [s.id]: { ...value, ...patch },
                      },
                      structureApproval: undefined,
                    });
                  return (
                    <div key={s.id}>
                      {line([
                        ['永久优先股', s.id],
                        ['当前 Kp', pct(kp)],
                        [
                          '长期权重',
                          field(
                            s.id + '长期权重',
                            value?.weight ?? null,
                            (v) => update({ weight: v }),
                            true,
                          ),
                        ],
                        [
                          '稳定 Kp',
                          field(
                            s.id + '稳定 Kp',
                            value?.kp ?? null,
                            (v) => update({ kp: v }),
                            true,
                          ),
                        ],
                      ])}
                    </div>
                  );
                })}
                {c.special && (
                  <Checkbox
                    disabled={c.blocked || !t.last}
                    checked={!c.unconfirmed && !c.blocked}
                    onChange={(e) =>
                      change({
                        structureApproval: e.target.checked
                          ? c.structureKey
                          : undefined,
                      })
                    }
                  >
                    已核实第 {input.assumptions.years ?? '—'}{' '}
                    年末的证券归属，转换权益计入目标权益，纯债及存续优先股分别计权
                    {c.outstandingConversions.length > 0 &&
                      '。' +
                        c.outstandingConversions.join('、') +
                        ' 届时尚未到强制转换日，确认继续采用权益近似。'}
                  </Checkbox>
                )}
              </>
            )}
            {line([
              ['稳定 Ke', pct(c.ke)],
              ['稳定税后 Kd', c.debtWeight === 0 ? '—' : pct(c.afterTaxKd)],
              ['稳定权益权重', pct(c.equityWeight)],
              ['稳定 WACC', <Text strong>{pct(c.wacc)}</Text>],
            ])}
            {c.linked && c.special && (
              <Text type="secondary">
                沿用第四阶段特殊证券权重及估算口径，权益权重仅列普通股。
              </Text>
            )}
            {t.last && (
              <Text type="secondary">
                显性末年 EBIT {fmt(t.last.ebit)} · NOPAT {fmt(t.last.nopat)} ·
                再投资 {fmt(t.last.reinvestment)} · FCFF {fmt(t.last.fcff)} ·
                经营税率 {pct(t.last.taxRate)} → {pct(a.operatingTaxRate)}
              </Text>
            )}
            {line([
              ['稳定首年 EBIT', fmt(t.ebit)],
              ['NOPAT', fmt(t.nopat)],
              ['再投资率 g / ROIC', pct(t.rate)],
              ['再投资额', fmt(t.investment)],
              ['稳定首年 FCFF', fmt(t.fcff)],
            ])}
            {t.rate === 1 && (
              <Text type="warning">全部利润用于再投资，稳定现金流为零。</Text>
            )}
            <Divider style={{ margin: 0 }} />
            <Text strong>终值计算</Text>
            <Text>
              第 {t.last?.yearIndex ?? '—'} 年末 TV = 稳定首年 FCFF ÷（稳定 WACC
              − g） ={' '}
              <Text strong data-testid="terminal-value">
                {fmt(t.terminalValue)}
              </Text>
            </Text>
            {t.terminalValue !== null &&
              c.wacc !== null &&
              a.growth != null &&
              c.wacc - a.growth < 0.005 && (
                <Text type="warning">
                  稳定 WACC 与增长率相差不足 0.5 个百分点，终值对参数变化敏感。
                </Text>
              )}
            {t.issue && <Text type="warning">{t.issue}</Text>}
            <Divider style={{ margin: 0 }} />
            <Text strong>逐年现金流折现</Text>
            {discountRows.length > 0 ? (
              <Table
                size="small"
                pagination={false}
                scroll={{ x: 700 }}
                rowKey="label"
                dataSource={discountRows}
                columns={[
                  { title: '预测年份', dataIndex: 'label' },
                  {
                    title: 'FCFF / 终值',
                    align: 'right',
                    render: (_, y) => fmt(y.fcff),
                  },
                  {
                    title: '显性 WACC',
                    align: 'right',
                    render: (_, y) => pct(y.wacc),
                  },
                  {
                    title: '折现因子',
                    align: 'right',
                    render: (_, y) => y.factor?.toFixed(6) ?? '—',
                  },
                  {
                    title: '现值',
                    align: 'right',
                    render: (_, y) => fmt(y.presentValue),
                  },
                ]}
              />
            ) : (
              <Text type="secondary">等待完整预测现金流</Text>
            )}
            {result.issue && <Text type="warning">{result.issue}</Text>}
            <Divider style={{ margin: 0 }} />
            <Text strong>经营资产价值汇总</Text>
            {line([
              ['显性期现金流现值', fmt(result.explicitPV)],
              ['终值现值', fmt(result.terminalPV)],
              ['终值占比', pct(result.terminalShare)],
              [
                '经营资产价值',
                <Text strong data-testid="operating-value">
                  {fmt(result.operatingAssetValue)}
                </Text>,
              ],
            ])}
            {result.estimated && r.wacc !== null && (
              <Text type="secondary">
                折现采用第四阶段估算资本结构，沿用其数据日期及核准限制。
              </Text>
            )}
            {result.terminalShare != null && result.terminalShare > 1 && (
              <Text type="secondary">
                显性期现金流现值合计为负，终值占比超过 100%。
              </Text>
            )}
          </Flex>
        )}
      </Card>
      <EquityValue
        cik={cik}
        references={references}
        result={result}
        pending={pending}
      />
    </>
  );
}
