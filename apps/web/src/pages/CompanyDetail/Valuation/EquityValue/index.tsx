import { SafetyMargin } from './SafetyMargin.js';
import { Dilution } from './Dilution.js';
import { useState } from 'react';
import {
  Button,
  Divider,
  Card,
  Flex,
  Input,
  Space,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import {
  equityAdjustments,
  intrinsicValue,
  type AdjustmentDraft,
  type DilutionInput,
  type AdjustmentKey,
  type AdjustmentReferences,
  type OperatingAssetResult,
} from '@company-research/shared';
import { field, line } from '../capital-fields.js';
import { valuationNumber as fmt } from '../utils/valuation-format.js';

const labels: Record<AdjustmentKey, string> = {
  cash: '现金及现金等价物',
  securities: '有价证券',
  holdings: '对其他企业的非控制性持股',
  otherAssets: '其他非经营性资产',
  debtClaims: '融资债务及相关索偿权',
  nci: '非控制性权益',
  otherLiabilities: '尚未计入经营现金流的其他负债',
  preferredClaims: '优先股及其他相关索偿权',
};
const { Text } = Typography;
type Row = ReturnType<typeof equityAdjustments>['rows'][number];
// Suppress binary subtraction noise only for display at half-cent boundaries.
export const equityNumber = (n: number | null) =>
  fmt(n === null ? null : Number(n.toPrecision(15)));
export function EquityValue({
  cik,
  result,
  references,
  pending,
}: {
  cik: string;
  result: OperatingAssetResult;
  references?: AdjustmentReferences;
  pending: boolean;
}) {
  const [dilution, setDilution] = useState<DilutionInput>({ method: 'none' });
  const [draft, set] = useState<AdjustmentDraft>({});
  const v = equityAdjustments(cik, result, references, draft);
  const { source } = v,
    capital = result.inputs.capital;
  const intrinsic = intrinsicValue(
    v.common,
    capital.inputs.capital,
    capital.inputs.prices,
    dilution,
  );
  const available = v.rows.filter((r) => r.eligible && !r.choice);
  const update = (r: Row, choice: AdjustmentDraft[AdjustmentKey]) =>
    set((old) => ({ ...old, [r.key]: choice }));
  function controls(r: Row) {
    const { choice, key, ref, fingerprint: confirmedAgainst } = r;
    if (r.linked) return <Text strong>{fmt(r.value)}</Text>;
    const adopt = () =>
      update(r, {
        mode: 'reference',
        confirmedAgainst,
        basis: ref?.issue ? '已核实范围并采用披露近似' : undefined,
      });
    if (choice?.mode === 'manual' && !r.stale)
      return (
        <Space size={4} wrap>
          {field(labels[key] + '采用金额', choice.amount ?? null, (amount) =>
            update(r, { ...choice, amount }),
          )}
          <Input
            style={{ width: 140 }}
            aria-label={labels[key] + '依据'}
            placeholder="范围及依据"
            value={choice.basis ?? ''}
            onChange={(e) => update(r, { ...choice, basis: e.target.value })}
          />
          <Button type="link" size="small" onClick={() => update(r, undefined)}>
            重置
          </Button>
        </Space>
      );
    return (
      <Space size={4} wrap>
        <Text strong>{fmt(r.value)}</Text>
        {(!choice || r.stale) && ref?.amount != null && !ref.conflict && (
          <Button size="small" type="link" onClick={adopt}>
            {r.eligible ? '采用' : '核实后采用'}
          </Button>
        )}
        {!ref?.conflict && (
          <Button
            size="small"
            type="link"
            onClick={() =>
              update(r, {
                mode: 'manual',
                amount: choice?.amount ?? r.value ?? ref?.amount,
                basis: choice?.mode === 'manual' ? choice.basis : undefined,
                confirmedAgainst,
              })
            }
          >
            修改
          </Button>
        )}
        {!ref?.conflict && (!choice || r.stale) && (
          <Button
            size="small"
            type="link"
            onClick={() =>
              update(r, {
                mode: 'none',
                confirmedAgainst,
                basis: '个人确认无需另计',
              })
            }
          >
            无需调整
          </Button>
        )}
        {choice && (
          <Button size="small" type="link" onClick={() => update(r, undefined)}>
            重置
          </Button>
        )}
      </Space>
    );
  }
  function status(r: Row) {
    if (r.ref?.conflict) return '待复核';
    if (r.linked) return r.value === null ? '待核准资本成本' : '第四阶段联动';
    if (r.duplicate) return '范围重复';
    if (r.stale) return '数据已变更，请复核';
    if (!r.choice) return '待确认';
    if (r.choice.mode === 'none') return '无需调整';
    if (r.choice.mode === 'reference')
      return r.ref?.issue ? '已确认近似' : '已采用';
    return r.value === null ? '请填写非负金额和依据' : '个人估计';
  }
  function details(r: Row) {
    return (
      <>
        {source && (
          <div>
            <a
              style={{ color: 'white', textDecoration: 'underline' }}
              href={source.url}
              target="_blank"
              rel="noreferrer"
            >
              SEC · {source.accession}
            </a>{' '}
            · {source.asOf}（披露 {source.filed}）
          </div>
        )}
        {r.ref?.components.map((x) => (
          <div key={x.scope}>
            {x.tag} {x.member}{' '}
            {x.context === 'CompanyFacts' ? 'CompanyFacts' : ''} ·{' '}
            {fmt(x.amount)}
            {!r.ref?.scopes.includes(x.scope) && '（核对项，不另加减）'}
          </div>
        ))}
        {r.key === 'cash' &&
          '仅采用未计入经营价值的可支配现金，排除必要经营现金及受限部分。'}
        {r.key === 'otherLiabilities' &&
          '排除经营税、营运资本、已确认的租赁与证券索偿。'}
        {r.key === 'holdings' && '仅加回未计入证券和预测的对外权益价值。'}
        {r.key === 'debtClaims' && (
          <>
            债务价值（
            {
              {
                book: '账面近似',
                discounted: '现金流折现',
                manual: '个人估算',
              }[capital.debtMethod]
            }
            ，
            {capital.debtMethod === 'manual'
              ? capital.inputs.market.date
              : source?.asOf}
            ）含已核准租赁，另含转换权 {fmt(capital.conversionOptionValue)}
            ，不得另扣整券。
          </>
        )}
        {r.key === 'preferredClaims' && (
          <>
            永久优先股 {fmt(capital.preferredValue)} + 强制转换{' '}
            {fmt(capital.mandatoryValue)} · {capital.inputs.priceDate}
            ，不再扣清算额或转换股份。
          </>
        )}
        {r.ref?.issue} {r.choice?.basis}
        {r.stale && (
          <div>
            原决定{' '}
            {r.choice &&
              { manual: '个人估计', none: '无需调整', reference: '采用参考值' }[
                r.choice.mode
              ]}{' '}
            {fmt(r.choice?.amount)}
          </div>
        )}
      </>
    );
  }
  return (
    <Card title="估值调整及内在价值" extra="百万美元">
      {pending ? (
        <Text type="secondary">正在更新估值输入…</Text>
      ) : (
        <Flex vertical gap={12}>
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Text strong>
              普通股股权价值 = 经营资产价值 + 加回合计 − 扣减合计
            </Text>
            <Tooltip
              title={
                available.length
                  ? '确认可单独计价且未进入经营预测：' +
                    available.map((r) => labels[r.key]).join('、')
                  : '暂无可批量采用的参考值'
              }
            >
              <Button
                size="small"
                disabled={!available.length}
                onClick={() =>
                  set((old) => ({
                    ...old,
                    ...Object.fromEntries(
                      available.map((r) => [
                        r.key,
                        { mode: 'reference', confirmedAgainst: r.fingerprint },
                      ]),
                    ),
                  }))
                }
              >
                采用可用参考值
              </Button>
            </Tooltip>
          </Flex>
          <Text type="secondary">
            {source ? '财报基准日 ' + source.asOf : '申报参考暂缺'} ·
            仅调整尚未计价的部分，已含在经营预测或其他行的项目请选择「无需调整」。
          </Text>
          <Table<Row>
            size="small"
            pagination={false}
            scroll={{ x: 990 }}
            dataSource={v.rows}
            columns={[
              { title: '调整项目', render: (_, r) => labels[r.key] },
              {
                title: '方向',
                width: 60,
                align: 'center',
                render: (_, r, i) => (i < 4 ? '＋' : '−'),
              },
              {
                title: '财报参考值',
                align: 'right',
                render: (_, r) =>
                  fmt(
                    r.key === 'debtClaims'
                      ? capital.inputs.capital?.debt?.financingDebt
                      : r.ref?.amount,
                  ),
              },
              {
                title: '实际采用值',
                width: 365,
                render: (_, r) => controls(r),
              },
              {
                title: '来源及状态',
                render: (_, r) => (
                  <Tooltip title={details(r)}>
                    <Text
                      type={
                        r.stale || r.duplicate || r.ref?.conflict
                          ? 'warning'
                          : 'secondary'
                      }
                      style={{ cursor: 'help' }}
                    >
                      {status(r)}
                      {r.ref?.issue &&
                      (r.ref.conflict || r.ref.components.length > 0)
                        ? ' · ' + r.ref.issue
                        : ''}
                    </Text>
                  </Tooltip>
                ),
              },
            ]}
          />
          {line([
            ['经营资产价值', equityNumber(v.operating)],
            ['加回合计', equityNumber(v.additions)],
            ['调整后企业价值', equityNumber(v.firm)],
            ['扣减合计', equityNumber(v.deductions)],
            [
              '普通股股权价值',
              <Text strong data-testid="common-equity">
                {equityNumber(v.common)}
              </Text>,
            ],
          ])}
          {v.common === null && (
            <Text type="secondary">
              {v.operating === null
                ? '请先完成上游资本成本及经营资产价值核准。'
                : '待处理：' +
                  v.rows
                    .filter((r) => r.value === null)
                    .map((r) => labels[r.key])
                    .join('、')}
            </Text>
          )}
          {v.estimated && (
            <Text type="secondary">含估算或个人采用值，沿用上游核准限制。</Text>
          )}
          <Divider style={{ margin: 0 }} />
          <Dilution
            result={intrinsic}
            common={v.common}
            capital={capital}
            draft={dilution}
            change={setDilution}
          />
        </Flex>
      )}
      <SafetyMargin
        result={intrinsic}
        priceDate={capital.inputs.priceDate}
        pending={pending}
      />
    </Card>
  );
}
