import { line, field } from '../capital-fields.js';
import { Securities } from './Securities.js';
import { DebtCost } from './DebtCost.js';
import { useState, useEffect, type ReactNode } from 'react';
import {
  Button,
  Card,
  Checkbox,
  Divider,
  Flex,
  Input,
  InputNumber,
  Select,
  Switch,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import {
  initialDebtDraft,
  type DebtDraft,
  type BaseInputs,
  type adjustBase,
  betaCandidate,
  calculateWacc,
  initialDebtMarket,
  type DebtMarketDraft,
  type SpecialDraft,
  businessBeta,
  type BusinessWeight,
  type EquityPrice,
  type MacroReferences,
  type CapitalInputs,
  type BaseCapital,
} from '@company-research/shared';
import { getMacroReferences } from '../../../../services/api.js';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';

type Rate = number | null;
type Key = 'rf' | 'erp' | 'crp';
type Macro = MacroReferences[keyof MacroReferences];
type Business = BusinessWeight & { key: number };
const pct = (x: Rate) => valuationPercent(x === null ? null : x * 100);
const beta = (x: Rate) => x?.toFixed(4) ?? '—';
const today = () => new Date().toISOString().slice(0, 10);
const emptyBusiness = (key: number): Business => ({
  key,
  name: '',
  industry: '',
  confirmation: '',
  weight: key === 0 ? 1 : null,
});
type Draft = {
  method: 'bottomUp' | 'manual';
  debtDraft: DebtDraft;
  market?: DebtMarketDraft;
  priceDate?: string;
  special?: SpecialDraft;
  manualBeta: Rate;
  manualBasis: string;
  rows: Business[];
  ordinary: boolean;
  prices: Record<string, EquityPrice>;
  debtApproval: string;
  shield: Rate;
  overrides: Partial<Record<Key, { value: Rate; date: string; basis: string }>>;
  approvals: Partial<Record<Key, string>>;
  country: string;
  extra: boolean;
};
export function useEquityDraft(revision: number) {
  const [draft, set] = useState<Draft>({
    method: 'bottomUp',
    debtDraft: initialDebtDraft,
    manualBeta: null,
    manualBasis: '',
    rows: [emptyBusiness(0)],
    ordinary: false,
    prices: {},
    debtApproval: '',
    shield: null,
    overrides: {},
    approvals: {},
    country: '',
    extra: false,
  });
  const [response, save] = useState<{
    revision: number;
    refs?: MacroReferences;
  }>();
  useEffect(() => {
    const ac = new AbortController();
    getMacroReferences(ac.signal)
      .then((refs) => {
        if (!ac.signal.aborted) save({ revision, refs });
      })
      .catch(() => {
        if (!ac.signal.aborted) save({ revision });
      });
    return () => ac.abort();
  }, [revision]);
  return {
    draft,
    update: (change: Partial<Draft>) => set((old) => ({ ...old, ...change })),
    refs: response?.revision === revision ? response.refs : undefined,
    pending: response?.revision !== revision,
  };
}
export type EquityControls = ReturnType<typeof useEquityDraft>;
const { Text } = Typography;
function source(r?: Macro) {
  if (!r || r.status === 'missing') return '无参考';
  return (
    <Tooltip title={r.source.fields + ' · ' + r.fetchedAt + ' · ' + r.version}>
      <a href={r.source.url} target="_blank" rel="noreferrer">
        {r.precision === 'month' ? r.dataDate.slice(0, 7) : r.dataDate}
        {r.status === 'stale' ? ' · 过期' : ''}
      </a>
    </Tooltip>
  );
}
const options = (labels: string[]) =>
  labels.map((value) => ({ label: value, value }));
type CapitalProps = {
  controls: EquityControls;
  input?: CapitalInputs;
  base: BaseInputs;
  adjustment: ReturnType<typeof adjustBase>;
  adjusted?: BaseCapital;
  pending: boolean;
};
export function prepareCapital({
  controls,
  input,
  base,
  adjustment,
  adjusted,
  pending,
}: CapitalProps) {
  const { draft: d, update, refs } = controls;
  const industries = refs?.industryBetas.data ?? [],
    countries = refs?.countryRiskPremiums.data ?? [];
  const industry = refs?.industryBetas;
  const candidate = betaCandidate(industries, input?.sic ?? null);
  const column: 'unlevered' | 'cashAdjusted' = d.ordinary
    ? 'unlevered'
    : 'cashAdjusted';
  const version =
    industry && industry.status !== 'missing'
      ? [input?.sic, column, industry.version, industry.status].join('|')
      : '';
  const confirmRow = (row: Business, change: Partial<Business>) =>
    update({ rows: d.rows.map((r) => (r === row ? { ...r, ...change } : r)) });
  const sum = d.rows.reduce((a, b) => a + (b.weight ?? NaN), 0);
  const manual = d.method === 'manual';
  const u = businessBeta(d.rows, industries, version, column);
  const f = input?.filing;
  const market = d.market ?? initialDebtMarket;
  const editMarket = (patch: Partial<DebtMarketDraft>) =>
    update({ market: { ...market, ...patch } });
  const crp = countries.find((c) => c.country === d.country)?.crp ?? null;
  const rates = [
    {
      key: 'rf' as const,
      name: '无风险利率 Rf',
      r: refs?.riskFreeRate,
      ref: refs?.riskFreeRate.data?.rate ?? null,
    },
    {
      key: 'erp' as const,
      name: '美国 ERP',
      r: refs?.impliedErp,
      ref: refs?.impliedErp.data?.erp ?? null,
    },
    ...(d.extra
      ? [
          {
            key: 'crp' as const,
            name: '额外 CRP',
            r: refs?.countryRiskPremiums,
            ref: crp,
          },
        ]
      : []),
  ].map((row) => {
    const { key, r, ref } = row;
    const override = d.overrides[key];
    const accepted =
      r && r.status !== 'missing' && d.approvals[key] === r.version;
    const auto = key !== 'crp' && (r?.status === 'ready' || accepted);
    return {
      ...row,
      override,
      accepted,
      value: override ? override.value : auto ? ref : null,
    };
  });
  const result = calculateWacc({
    capital: input,
    adjusted,
    prices: d.prices,
    priceDate: d.priceDate,
    special: d.special,
    market,
    bookApproval: d.debtApproval,
    beta: { method: d.method, value: manual ? d.manualBeta : u },
    erp: rates[1].value,
    crp: d.extra ? rates[2].value : false,
    debt: {
      cik: base.cik,
      asOf: today(),
      period: base.period,
      adjustment,
      rf: rates[0].value,
      taxShield: d.shield,
      rfSource:
        d.overrides.rf ??
        (refs?.riskFreeRate.data
          ? {
              date: refs.riskFreeRate.dataDate,
              basis: refs.riskFreeRate.source.url,
              version: refs.riskFreeRate.version,
            }
          : undefined),
      ratings: refs?.ratingSpreads,
      draft: d.debtDraft,
    },
  });
  const disabled = pending || controls.pending;

  return {
    result,
    disabled,
    industries,
    countries,
    industry,
    candidate,
    column,
    version,
    confirmRow,
    sum,
    manual,
    u,
    f,
    market,
    editMarket,
    rates,
  };
}
export function CostOfCapital(
  props: CapitalProps & { prepared?: ReturnType<typeof prepareCapital> },
) {
  const { controls, input, base } = props;
  const { draft: d, update } = controls;
  const {
    result,
    disabled,
    industries,
    countries,
    industry,
    candidate,
    column,
    version,
    confirmRow,
    sum,
    manual,
    u,
    f,
    market,
    editMarket,
    rates,
  } = props.prepared ?? prepareCapital(props);
  const classes = input?.shareClasses ?? [];
  const quote = (id: string, estimate: boolean): EquityPrice =>
    d.prices[id] ?? {
      price: null,
      priceDate: d.priceDate ?? '',
      kind: estimate ? 'estimate' : 'manual',
      basis: '',
    };
  const dates = new Set(classes.map((c) => d.prices[c.classId]?.priceDate));
  const quoteIssue =
    dates.size > 1
      ? '所有股类须在同一天定价'
      : classes.some((c) => {
            const date = d.prices[c.classId]?.priceDate;
            return date && (date > today() || date < (f?.filed ?? ''));
          })
        ? '价格日须在披露日与估值日之间'
        : '请填写正股价、价格日，涉及估计或拆股时须补充依据';
  return (
    <Card title="加权平均资本成本（WACC）">
      <Flex vertical gap={12}>
        <Flex align="center" wrap gap={12}>
          <Text strong>公共参数</Text>可利用税盾率
          {field('税盾率', d.shield, (shield) => update({ shield }), true)}
          {d.shield !== null && (d.shield < 0 || d.shield > 1) ? (
            <Text type="warning">税盾率应在 0% 至 100% 之间</Text>
          ) : (
            <Text type="secondary">无税盾时填写 0%</Text>
          )}
          <Switch
            size="small"
            aria-label="额外国家风险"
            checked={d.extra}
            onChange={(extra) => update({ extra })}
          />
          额外国家风险
          {d.extra && (
            <Text type="secondary">仅填写美国 ERP 未覆盖的风险增量</Text>
          )}
        </Flex>
        <Table
          size="small"
          pagination={false}
          scroll={{ x: 670 }}
          dataSource={rates}
          columns={[
            {
              title: '参数',
              render: (_, row) => (
                <Flex align="center" gap={8}>
                  {row.name}
                  {row.key === 'crp' && (
                    <Select
                      showSearch
                      allowClear
                      placeholder="参考国家"
                      style={{ width: 150 }}
                      value={d.country || undefined}
                      options={options(countries.map((x) => x.country))}
                      onChange={(country) =>
                        update({
                          country: country ?? '',
                          overrides: { ...d.overrides, crp: undefined },
                        })
                      }
                    />
                  )}
                </Flex>
              ),
            },
            {
              title: '原值 · 数据日期',
              render: (_, row) => (
                <SpaceRow>
                  {pct(row.ref)} {source(row.r)}
                </SpaceRow>
              ),
            },
            {
              title: '本次采用',
              render: (_, row) => {
                const { key, r, override } = row;
                return (
                  <SpaceRow>
                    {field(
                      row.name,
                      row.value,
                      (value) =>
                        update({
                          overrides: {
                            ...d.overrides,
                            [key]: {
                              value,
                              date: today(),
                              basis: override?.basis ?? '',
                            },
                          },
                        }),
                      true,
                    )}
                    {override ? (
                      <>
                        <Tooltip title={'个人输入 · ' + override.date}>
                          <Input
                            aria-label={row.name + '依据'}
                            placeholder="个人依据"
                            style={{ width: 120 }}
                            value={override.basis}
                            onChange={(e) =>
                              update({
                                overrides: {
                                  ...d.overrides,
                                  [key]: { ...override, basis: e.target.value },
                                },
                              })
                            }
                          />
                        </Tooltip>
                        <Button
                          size="small"
                          type="link"
                          onClick={() =>
                            update({
                              overrides: { ...d.overrides, [key]: undefined },
                            })
                          }
                        >
                          {key === 'crp' ? '清空' : '恢复参考'}
                        </Button>
                      </>
                    ) : key === 'crp' ? (
                      <Text type="secondary">手填增量</Text>
                    ) : r?.status === 'stale' ? (
                      <Checkbox
                        checked={!!row.accepted}
                        onChange={(e) =>
                          update({
                            approvals: {
                              ...d.approvals,
                              [key]: e.target.checked ? r.version : undefined,
                            },
                          })
                        }
                      >
                        采用过期值
                      </Checkbox>
                    ) : null}
                  </SpaceRow>
                );
              },
            },
          ]}
        />
        <Flex align="center" wrap gap={12}>
          <Text strong>股权资本成本</Text>
          <Text type="secondary">
            Ke = Rf + βL × ERP{d.extra ? ' + 额外 CRP' : ''}
          </Text>
          <Select
            aria-label="Beta 计算方式"
            style={{ width: 180 }}
            value={d.method}
            onChange={(method) => update({ method })}
            options={[
              { value: 'bottomUp', label: 'Bottom-up Beta' },
              { value: 'manual', label: '手动 Beta' },
            ]}
          />
          {manual ? (
            <>
              股权 βL{' '}
              {field('股权 Beta', d.manualBeta, (manualBeta) =>
                update({ manualBeta }),
              )}
              <Input
                aria-label="Beta 依据"
                style={{ width: 180 }}
                placeholder="个人判断或来源"
                value={d.manualBasis}
                onChange={(e) => update({ manualBasis: e.target.value })}
              />
            </>
          ) : (
            <>
              <Tooltip
                title={
                  (candidate?.basis ?? '请按实际业务选择行业') +
                  ' · SEC Submissions 获取日 ' +
                  (input?.sicDate ?? '未知')
                }
              >
                <Text type="secondary">
                  SIC {input?.sic ?? '—'} ·{' '}
                  {candidate
                    ? (candidate.exact ? '候选' : '近似候选') +
                      ' ' +
                      candidate.row.industry
                    : '未匹配'}{' '}
                </Text>
              </Tooltip>
              {candidate && (
                <Button
                  size="small"
                  onClick={() =>
                    confirmRow(d.rows[0], {
                      industry: candidate.row.industry,
                      confirmation: version,
                    })
                  }
                >
                  采用候选行业
                </Button>
              )}
            </>
          )}
        </Flex>
        {!manual && (
          <>
            <SpaceRow>
              美国行业 {source(industry)}{' '}
              <Tooltip title="仅现金影响可忽略时确认。全部行业同步更换口径。">
                <Checkbox
                  checked={d.ordinary}
                  onChange={(e) => update({ ordinary: e.target.checked })}
                >
                  现金影响可忽略，采用普通无杠杆 Beta
                </Checkbox>
              </Tooltip>
            </SpaceRow>
            <Table
              size="small"
              pagination={false}
              scroll={{ x: 760 }}
              dataSource={d.rows}
              columns={[
                {
                  title: '业务名称',
                  render: (_, row) => (
                    <Input
                      style={{ width: 135 }}
                      placeholder="业务"
                      value={row.name}
                      onChange={(e) =>
                        confirmRow(row, { name: e.target.value })
                      }
                    />
                  ),
                },
                {
                  title: '行业（选择即确认）',
                  render: (_, row) => (
                    <SpaceRow>
                      <Select
                        showSearch
                        placeholder="选择行业"
                        style={{ width: 225 }}
                        value={row.industry || undefined}
                        options={options(industries.map((i) => i.industry))}
                        onSelect={(industry) =>
                          confirmRow(row, { industry, confirmation: version })
                        }
                      />
                      {row.industry && row.confirmation !== version && (
                        <Button
                          size="small"
                          onClick={() =>
                            confirmRow(row, { confirmation: version })
                          }
                        >
                          重新确认
                        </Button>
                      )}
                    </SpaceRow>
                  ),
                },
                {
                  title: d.ordinary ? '行业 βU' : '剔除现金 βU',
                  render: (_, row) =>
                    beta(
                      industries.find((i) => i.industry === row.industry)?.[
                        column
                      ] ?? null,
                    ),
                },
                {
                  title: '业务价值权重',
                  render: (_, row) =>
                    field(
                      '业务权重',
                      row.weight,
                      (weight) => confirmRow(row, { weight }),
                      true,
                    ),
                },
                {
                  title: '',
                  render: (_, row) =>
                    d.rows.length > 1 ? (
                      <Button
                        size="small"
                        type="link"
                        onClick={() =>
                          update({ rows: d.rows.filter((r) => r !== row) })
                        }
                      >
                        移除
                      </Button>
                    ) : null,
                },
              ]}
            />
            <SpaceRow>
              <Button
                size="small"
                onClick={() =>
                  update({
                    rows: [...d.rows, emptyBusiness(d.rows.at(-1)!.key + 1)],
                  })
                }
              >
                添加业务
              </Button>
              权重合计 {pct(sum)}{' '}
              {u === null && (
                <Text type="warning">
                  {!industries.length
                    ? '行业参考缺失，可改用手动 Beta'
                    : '请确认行业及有效 βU，非负权重合计须为 100%'}
                </Text>
              )}
            </SpaceRow>
            <Text type="secondary">
              βL = βU × [1 + (1 − 税盾率) ×
              D/E]。总市值和毛债务近似经营杠杆，大额非经营现金可能导致偏差。
            </Text>
          </>
        )}
        <Flex justify="space-around" align="center" wrap gap={12}>
          {!manual && (
            <Text>公司 βU {disabled ? '—' : beta(result.betaU)}</Text>
          )}
          <Text>股权 βL {disabled ? '—' : beta(result.betaL)}</Text>
          <Text strong style={{ fontSize: 18 }}>
            股权资本成本 Ke {disabled ? '—' : pct(result.ke)}
          </Text>
        </Flex>
        {rates.some(
          (r) => r.value === null || (r.key !== 'rf' && r.value < 0),
        ) && (
          <Text type="warning">
            请确认或填写有效的{' '}
            {rates
              .filter(
                (r) => r.value === null || (r.key !== 'rf' && r.value < 0),
              )
              .map((r) => r.name)
              .join('、')}
          </Text>
        )}
        <Divider style={{ margin: 0 }} />
        <DebtCost
          input={result.debtInput}
          result={result.cost}
          equity={result.equityValue}
          sic={input?.sic}
          kind={base.kind}
          pending={disabled}
          onChange={(debtDraft) => update({ debtDraft })}
        />
        <Divider style={{ margin: 0 }} />
        <SpaceRow>
          <Text strong>资本结构及权重</Text>
          <Text type="secondary">
            百万股 / 百万美元 · 按股数对应的拆股基准报价
          </Text>
          {f && (
            <a href={f.url} target="_blank" rel="noreferrer">
              SEC {f.filed} ·{' '}
              {input?.shareSource === 'periodEnd' ? '期末' : '申报'}股数
            </a>
          )}
        </SpaceRow>
        <SpaceRow>
          统一价格日
          <Input
            aria-label="统一价格日"
            type="date"
            min={f?.filed}
            max={today()}
            style={{ width: 160 }}
            value={d.priceDate ?? ''}
            onChange={(e) => {
              const date = e.target.value;
              const reset = !!d.priceDate;
              update({
                priceDate: date,
                prices: Object.fromEntries(
                  Object.entries(d.prices).map(([id, q]) => [
                    id,
                    { ...q, priceDate: date, price: reset ? null : q.price },
                  ]),
                ),
                special:
                  reset && d.special
                    ? {
                        prices: Object.fromEntries(
                          Object.entries(d.special.prices).map(([id, q]) => [
                            id,
                            { ...q, price: null },
                          ]),
                        ),
                      }
                    : d.special,
              });
            }}
          />
          <Text type="secondary">美元报价 · 更换日期需重新填写价格</Text>
        </SpaceRow>
        {classes.length ? (
          <Table
            size="small"
            pagination={false}
            rowKey="classId"
            scroll={{ x: 720 }}
            dataSource={classes}
            columns={[
              {
                title: '股类',
                render: (_, c) => (
                  <Tooltip title={c.member ?? '普通股'}>{c.label}</Tooltip>
                ),
              },
              {
                title: '在外股数 · 统计日',
                render: (_, c) => (
                  <Tooltip
                    title={c.rawShares.toLocaleString() + ' 股 · ' + c.context}
                  >
                    {c.sharesMillions} · {c.asOf}
                  </Tooltip>
                ),
              },
              {
                title: '股价（美元）',
                render: (_, c) => {
                  const q = quote(c.classId, c.estimateRequired);
                  const set = (change: Partial<EquityPrice>) =>
                    update({
                      prices: {
                        ...d.prices,
                        [c.classId]: { ...q, ...change },
                      },
                    });
                  return (
                    <SpaceRow>
                      {field(c.label + '股价', q.price, (price) =>
                        set({ price }),
                      )}
                      <Checkbox
                        checked={q.splitFactor !== undefined}
                        onChange={(e) =>
                          set({
                            splitFactor: e.target.checked ? null : undefined,
                            splitEvidence: undefined,
                          })
                        }
                      >
                        跨拆股
                      </Checkbox>
                      {q.splitFactor !== undefined && (
                        <>
                          <Tooltip title="价格日股数 / 披露日股数，如一拆二填写 2">
                            <InputNumber
                              aria-label="股数折算因子"
                              placeholder="股数倍数"
                              value={q.splitFactor}
                              onChange={(splitFactor) => set({ splitFactor })}
                            />
                          </Tooltip>
                          <Input
                            aria-label="拆股依据"
                            placeholder="拆股依据"
                            style={{ width: 115 }}
                            value={q.splitEvidence ?? ''}
                            onChange={(e) =>
                              set({ splitEvidence: e.target.value })
                            }
                          />
                        </>
                      )}
                      {!c.estimateRequired && (
                        <Checkbox
                          checked={q.kind === 'estimate'}
                          onChange={(e) =>
                            set({
                              kind: e.target.checked ? 'estimate' : 'manual',
                            })
                          }
                        >
                          估计
                        </Checkbox>
                      )}
                      {(c.estimateRequired || q.kind === 'estimate') && (
                        <Input
                          aria-label="估计依据"
                          placeholder="估计依据"
                          style={{ width: 115 }}
                          value={q.basis}
                          onChange={(e) => set({ basis: e.target.value })}
                        />
                      )}
                    </SpaceRow>
                  );
                },
              },
              {
                title: '股类市值',
                render: (_, c) => fmt(result.equityByClass[c.classId]),
              },
            ]}
          />
        ) : (
          <Text type="warning">
            {input?.issues.join('、') || '实际在外股数缺失'}
          </Text>
        )}
        {classes.length > 0 && result.equityValue === null && (
          <Text type="secondary">{quoteIssue}</Text>
        )}
        {result.securities.active && (
          <Securities
            result={result}
            update={(special) => update({ special })}
          />
        )}
        <MarketValue
          result={result}
          market={market}
          edit={editMarket}
          approve={(debtApproval) => update({ debtApproval })}
          pending={disabled}
        />
      </Flex>
    </Card>
  );
}
function SpaceRow({ children }: { children: ReactNode }) {
  return (
    <Flex wrap gap={8} align="center">
      {children}
    </Flex>
  );
}

function MarketValue({
  result: r,
  market,
  edit,
  approve,
  pending,
}: {
  result: ReturnType<typeof calculateWacc>;
  market: DebtMarketDraft;
  edit: (patch: Partial<DebtMarketDraft>) => void;
  approve: (key: string) => void;
  pending: boolean;
}) {
  const { capital, bookApproval } = r.inputs;
  const refs = capital?.debtReferences;
  const { method } = market;
  const manual = method === 'manual';
  const book = (
    <Tooltip
      key="book"
      title={
        '含已核准融资租赁及适用的经营租赁增量 · ' +
        (capital?.filing?.accession ?? '—')
      }
    >
      {fmt(r.book?.value)} · {capital?.filing?.end ?? '—'}
    </Tooltip>
  );
  return (
    <>
      <SpaceRow>
        <Text strong>债务市场价值</Text>
        <Select
          aria-label="债务市场价值计算方式"
          style={{ width: 200 }}
          value={method}
          options={[
            { value: 'book', label: '账面价值近似法' },
            { value: 'discounted', label: '现金流折现估算法' },
            { value: 'manual', label: '手动输入债务市场价值' },
          ]}
          onChange={(method) => edit({ method })}
        />
        {refs?.fairValue != null && (
          <Tooltip
            title={
              'LongTermDebtFairValue · ' +
              capital?.filing?.end +
              ' · 仅作参考，可能未含短借及租赁，不能直接代替全部债务'
            }
          >
            <Text type="secondary">
              披露的长期债务公允价值 {fmt(refs.fairValue)}
            </Text>
          </Tooltip>
        )}
      </SpaceRow>
      {method === 'book' && (
        <SpaceRow>
          账面融资债务 {book}
          {r.book && (
            <Checkbox
              checked={bookApproval === r.book.key}
              onChange={(e) => approve(e.target.checked ? r.book!.key : '')}
            >
              确认近似
            </Checkbox>
          )}
        </SpaceRow>
      )}
      {method === 'discounted' && (
        <>
          {line([
            ['账面本金近似', book],
            [
              '年度利息',
              <Tooltip
                key="interest"
                title={
                  r.debtInput.period?.start +
                  ' 至 ' +
                  r.debtInput.period?.end +
                  ' · FY / TTM 同期口径'
                }
              >
                {fmt(r.interest)}
              </Tooltip>,
            ],
            ['税前 Kd', pct(r.preTaxKd)],
            [
              '平均剩余期限（年）',
              r.automaticYears != null
                ? fmt(r.automaticYears)
                : field('债务剩余期限', r.years, (years) =>
                    edit({ years, termScope: r.termKey }),
                  ),
            ],
            ['估算市值', fmt(r.debtValue)],
          ])}
          <Text type="secondary">
            {r.automaticYears != null
              ? refs?.termSource === 'reported'
                ? 'SEC 披露的综合剩余期限'
                : '按本金加权'
              : '期限不足时请估计剩余债务年限（剔除已拆分可转债）'}
            。按综合债券折现，近期大额融资可能使历史利息偏低。
          </Text>
        </>
      )}
      {manual &&
        line([
          [
            '完整市值（百万美元）',
            field('完整债务市值', market.amount, (amount) =>
              edit({ amount, confirmation: '' }),
            ),
          ],
          [
            '估值日期',
            <Input
              key="date"
              aria-label="债务估值日期"
              type="date"
              max={r.debtInput.asOf}
              value={market.date}
              onChange={(e) => edit({ date: e.target.value, confirmation: '' })}
            />,
          ],
          [
            '采用依据',
            <Input
              key="basis"
              aria-label="市值依据"
              value={market.basis}
              onChange={(e) =>
                edit({ basis: e.target.value, confirmation: '' })
              }
            />,
          ],
          [
            '范围',
            <Checkbox
              key="scope"
              checked={market.confirmation === r.scopeKey}
              onChange={(e) =>
                edit({ confirmation: e.target.checked ? r.scopeKey : '' })
              }
            >
              已核实全部债务及租赁
            </Checkbox>,
          ],
        ])}
      {line([
        ['股权市值 E', fmt(r.equityValue)],
        ['债务市值 D', fmt(r.debtValue)],
        ['D/E', pct(r.debtEquity)],
        [r.securities.active ? '普通股权重' : '股权权重', pct(r.equityWeight)],
        ['债务权重', pct(r.debtWeight)],
      ])}
      {r.securities.ready && (
        <SpaceRow>
          加杠杆 D/Q {pct(r.leverage)} · 权益成本组 Q {fmt(r.equityBase)} ·
          特殊权益权重 {pct(r.specialWeight)}
        </SpaceRow>
      )}
      <SpaceRow>
        {!refs?.special && (
          <Checkbox
            checked={market.special}
            onChange={(e) => edit({ special: e.target.checked })}
          >
            存在重大优先股或待核准的混合资本
          </Checkbox>
        )}
        {capital?.sic?.startsWith('6') && (
          <Text type="warning">金融企业请核实一般企业资本结构模型的适用性</Text>
        )}
      </SpaceRow>
      <Divider style={{ margin: 0 }} />
      <SpaceRow>
        <Text strong>WACC 计算结果</Text>
        <Text type="secondary">
          {r.securities.active
            ? '普通股贡献 + 特殊权益贡献 + 税后债务贡献'
            : 'Ke × 股权权重 + 税后 Kd × 债务权重'}
        </Text>
      </SpaceRow>
      {line([
        ['Ke', pct(r.ke)],
        ['税前 Kd', pct(r.preTaxKd)],
        ['税后 Kd', pct(r.afterTaxKd)],
        [
          r.securities.active ? '普通股贡献' : '股权贡献',
          pct(r.equityContribution),
        ],
        ...(r.securities.active
          ? [
              [
                '特殊权益贡献',
                r.securities.ready ? pct(r.specialContribution) : '—',
              ] as [string, ReactNode],
            ]
          : []),
        ['债务贡献', pct(r.debtContribution)],
        [
          r.securities.active ? '最终 WACC（估算）' : '最终 WACC',
          <Text key="wacc" strong style={{ fontSize: 18 }} data-testid="wacc">
            {pending ? '—' : pct(r.wacc)}
          </Text>,
        ],
      ])}
      {!pending && r.issues.length > 0 && (
        <Text type="warning">{r.issues.join('。')}</Text>
      )}
    </>
  );
}
