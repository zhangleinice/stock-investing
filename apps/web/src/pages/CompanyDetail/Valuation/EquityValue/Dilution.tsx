import {
  Button,
  Checkbox,
  Flex,
  Input,
  Select,
  Tooltip,
  Typography,
} from 'antd';
import {
  type intrinsicValue,
  type DilutionInput,
  type EmployeeAward,
  type WaccResult,
} from '@company-research/shared';
import { field, line } from '../capital-fields.js';
import { valuationNumber as fmt } from '../utils/valuation-format.js';
const { Text } = Typography;
const quantity = (x?: number | null) =>
  x == null || !Number.isFinite(x)
    ? '—'
    : x.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
const labels: Record<EmployeeAward['kind'], string> = {
  option: '期权',
  psu: 'PSU',
  rsu: 'RSU 等限制性奖励',
  restricted: '股票奖励',
  nonvested: '奖励合计',
};
const formulas = {
  none: '每股内在价值 = 普通股股权价值 ÷ 实际在外股数',
  adjustedShares: '每股内在价值 = 普通股股权价值 ÷ 已确认稀释后总股数',
  independentOption:
    '每股内在价值 =（普通股股权价值 − 员工期权经济价值）÷ 实际在外股数',
};
export function Dilution({
  result: r,
  common,
  capital,
  draft,
  change,
}: {
  result: ReturnType<typeof intrinsicValue>;
  common: number | null;
  capital: WaccResult;
  draft: DilutionInput;
  change: (d: DilutionInput) => void;
}) {
  const c = capital.inputs.capital;
  const { method, adjustedShares: shares, independentOption: option } = draft;
  const isShares = method === 'adjustedShares';
  const editShares = (total: number | null, basis: string) =>
    change({ ...draft, adjustedShares: { total, basis, scope: r.scope } });
  const editOption = (value: number | null, basis: string) =>
    change({ ...draft, independentOption: { value, basis, scope: r.scope } });
  const latest = r.awards[0];
  const notes = (
    <>
      {r.awards.map((a) => (
        <div key={a.kind}>
          {labels[a.kind]} · {a.tag} {a.member} · {a.context}
        </div>
      ))}
      <div>
        只核对已授予未结算的净增量。排除已结算、已计入股数和已扣减的转换工具，考虑归属、行权收入与代扣。未来持续股权薪酬仍是经营成本。
      </div>
    </>
  );
  const actual = (
    <Tooltip
      title={
        <>
          {r.classes.map((x, i) => (
            <div key={x.classId}>
              {x.label} · {x.asOf} · {quantity(x.sharesMillions)} ×{' '}
              {r.factors[i] ?? '—'}
            </div>
          ))}
          {c?.filing && (
            <a
              style={{ color: 'white' }}
              target="_blank"
              rel="noreferrer"
              href={c.filing.url}
            >
              SEC 原文
            </a>
          )}
        </>
      }
    >
      <span>{quantity(r.actual)}</span>
    </Tooltip>
  );
  return (
    <Flex vertical gap={12}>
      <Flex wrap gap={12} align="center">
        <Text strong>股份稀释及每股内在价值</Text>
        <Select
          aria-label="股份稀释处理方式"
          style={{ width: 180 }}
          value={method}
          options={[
            { value: 'none', label: '不额外调整' },
            { value: 'adjustedShares', label: '调整股数法' },
            { value: 'independentOption', label: '期权独立估值法' },
          ]}
          onChange={(value) => change({ ...draft, method: value })}
        />
        <Text type="secondary">{formulas[method]}</Text>
      </Flex>
      {r.multi && (
        <Flex align="center" gap={12} wrap>
          <Text>目标股类</Text>
          <Select
            aria-label="目标股类"
            style={{ width: 110 }}
            value={r.target.classId}
            options={r.classes.map((x) => ({
              value: x.classId,
              label: x.label,
            }))}
            onChange={(targetClass) => change({ ...draft, targetClass })}
          />
          <Text type="secondary">
            {r.classes
              .map(
                (x, i) =>
                  x.label +
                  ' ' +
                  quantity(x.sharesMillions * (r.factors[i] ?? NaN)),
              )
              .join(' / ')}{' '}
            百万股
          </Text>
          <Checkbox
            checked={r.equal}
            onChange={(e) =>
              change({
                ...draft,
                rightsKey: e.target.checked ? r.rightsKey : undefined,
              })
            }
          >
            确认各类普通股经济权利等价
          </Checkbox>
        </Flex>
      )}
      {method === 'none' ? (
        <Text type="secondary">尚未额外考虑未结算股权激励的稀释影响。</Text>
      ) : (
        <>
          <Flex gap={12} wrap align="center">
            <Tooltip title={notes}>
              <Text type="secondary" style={{ cursor: 'help' }}>
                员工激励披露（百万股）
              </Text>
            </Tooltip>
            {latest ? (
              <a href={latest.url} target="_blank" rel="noreferrer">
                SEC · {latest.asOf}
                {latest.asOf !== c?.filing?.end
                  ? '（历史年报，须复核后续变动）'
                  : ''}
              </a>
            ) : (
              <Text type="secondary">未取得可靠期末披露</Text>
            )}
            <Text>未行权期权 {quantity(r.option?.sharesMillions)}</Text>
            <Text>加权平均行权价（美元） {fmt(r.option?.strike)}</Text>
            <Text>
              未归属{' '}
              {r.awards
                .filter((x) => x.kind !== 'option')
                .map((x) => labels[x.kind] + ' ' + quantity(x.sharesMillions))
                .join(' / ') || '—'}
            </Text>
          </Flex>
          {isShares
            ? line([
                ['实际在外股数', actual],
                [
                  '期权增量参考',
                  <Tooltip
                    title={
                      <>
                        库存股近似 · 期权数 × max(0, 1 − 行权价 / 股价)。报价{' '}
                        {fmt(r.quote?.price)} 美元（{r.quote?.priceDate || '—'}
                        ），忽略时间价值及行权价分布。多股类、拆股口径不明或资料不足时不估算。
                      </>
                    }
                  >
                    <span>{quantity(r.incremental)}</span>
                  </Tooltip>,
                ],
                [
                  '稀释后总股数（百万股）',
                  <Flex justify="center" align="center" wrap gap={4}>
                    {field('稀释后总股数', shares?.total ?? null, (x) =>
                      editShares(
                        x,
                        shares?.treasury ? '' : (shares?.basis ?? ''),
                      ),
                    )}
                    {r.proposed !== null && (
                      <Button
                        size="small"
                        type="link"
                        onClick={() =>
                          change({
                            ...draft,
                            adjustedShares: {
                              total: r.proposed,
                              basis: '已复核，仅采用库存股法期权增量',
                              treasury: true,
                              scope: r.treasuryScope,
                            },
                          })
                        }
                      >
                        确认采用 {quantity(r.proposed)}
                      </Button>
                    )}
                  </Flex>,
                ],
                [
                  '调整依据',
                  <Input
                    aria-label="股数调整依据"
                    placeholder="仅含未计价的净增量"
                    value={shares?.basis ?? ''}
                    onChange={(e) =>
                      editShares(shares?.total ?? null, e.target.value)
                    }
                  />,
                ],
              ])
            : line([
                [
                  '员工期权经济价值（百万美元）',
                  field('员工期权经济价值', option?.value ?? null, (x) =>
                    editOption(x, option?.basis ?? ''),
                  ),
                ],
                [
                  '估值依据',
                  <Input
                    aria-label="期权估值依据"
                    placeholder="独立估计的口径及来源"
                    value={option?.basis ?? ''}
                    onChange={(e) =>
                      editOption(option?.value ?? null, e.target.value)
                    }
                  />,
                ],
              ])}
          <Text type="secondary">
            {isShares
              ? '未归属奖励不自动增发，须排除已发行、已结算及已扣减的转换股份。'
              : '仅扣除尚未计价的员工期权价值，不再扩大股数，其他未归属奖励未另计。'}
          </Text>
        </>
      )}
      {r.issue && <Text type="warning">{r.issue}</Text>}
      {line([
        ['普通股股权价值', fmt(common)],
        ['期权价值扣减', fmt(r.deduction)],
        ['调整后股权价值', fmt(r.adjusted)],
        ['实际在外股数（百万股）', actual],
        ['最终适用股数（百万股）', quantity(r.shares)],
        [
          '每股内在价值（美元）',
          <Text
            strong
            type="success"
            style={{ fontSize: 18 }}
            data-testid="intrinsic-value"
          >
            {fmt(r.perShare)}
          </Text>,
        ],
      ])}
    </Flex>
  );
}
