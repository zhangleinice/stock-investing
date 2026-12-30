import { TerminalValue } from '../TerminalValue/index.js';
import {
  CostOfCapital,
  prepareCapital,
  useEquityDraft,
  type EquityControls,
} from '../CostOfCapital/index.js';
import type { FinancialPeriod } from '@company-research/shared';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  Card,
  Flex,
  Statistic,
  Select,
  Divider,
  Input,
  Collapse,
  InputNumber,
  Space,
  Spin,
  Switch,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import {
  adjustBase,
  adjustedInvestment,
  operatingLeaseEstimate,
  type BaseInputs,
  type BaseAmount,
  type BaseDraft,
} from '@company-research/shared';
import {
  Forecast,
  useProjection,
  useForecastDraft,
  type ForecastControls,
} from '../Forecast/index.js';
import { HistoricalReinvestment } from '../HistoricalReinvestment/index.js';
import { getBaseInputs } from '../../../../services/api.js';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';

function Fact({ fact }: { fact: BaseAmount }) {
  if (fact.value === null) return <>—</>;
  if (!fact.sources.length) return <>{fmt(fact.value)}（个人）</>;
  return (
    <Tooltip
      title={
        <>
          {fact.sources.map((s, i) => (
            <div key={i}>
              <a
                style={{ color: 'white', textDecoration: 'underline' }}
                href={s.url}
                target="_blank"
                rel="noreferrer"
              >
                {s.concept} · {s.filed}
              </a>
              <div>
                {i === 2 ? '− ' : i === 1 ? '+ ' : ''}
                {fmt(s.val / 1e6)} · {s.start ? s.start + ' 至 ' : ''}
                {s.end}
              </div>
            </div>
          ))}
        </>
      }
    >
      <span style={{ cursor: 'help', borderBottom: '1px dotted #999' }}>
        {fmt(fact.value)}
      </span>
    </Tooltip>
  );
}

export function BaseFinancials({
  cik,
  latest,
  revision,
}: {
  cik: string;
  latest?: FinancialPeriod;
  revision: number;
}) {
  const forecast = useForecastDraft();
  const equity = useEquityDraft(revision);
  const [state, set] = useState<{
    revision: number;
    data?: BaseInputs;
    error?: string;
  }>();
  useEffect(() => {
    const request = new AbortController();
    getBaseInputs(cik, request.signal)
      .then((data) => {
        if (data.cik !== cik) throw Error('公司标识不匹配');
        if (!request.signal.aborted) set({ revision, data });
      })
      .catch((e) => {
        if (!request.signal.aborted)
          set({ revision, error: String(e.message) });
      });
    return () => request.abort();
  }, [cik, revision]);
  if (!state) return <Spin />;
  if (!state.data) return <Alert type="error" title={state.error} />;
  return (
    <Spin spinning={state.revision !== revision}>
      <BasePanel
        key={cik + state.data.period?.end}
        equity={equity}
        data={state.data}
        forecast={{ ...forecast, latest, pending: state.revision !== revision }}
      />
    </Spin>
  );
}
export function BasePanel({
  data,
  forecast,
  equity,
}: {
  data: BaseInputs;
  forecast?: ForecastControls;
  equity?: EquityControls;
}) {
  const [start, setStart] = useState(''),
    [end, setEnd] = useState('');
  const [revenue, setRevenue] = useState<number | null>(null),
    [ebit, setEbit] = useState<number | null>(null);
  const [draft, setDraft] = useState<PanelDraft>({});
  const controls = { draft, setDraft, forecast, equity };
  if (data.period) return <BaseCards data={data} {...controls} />;
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  const inputs = (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Alert
        type="warning"
        title={data.reason}
        description="可个人补充同一完整十二个月的合并口径数据（百万美元）。"
      />
      <Space wrap>
        起始日
        <Input
          type="date"
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            setDraft({});
          }}
        />
        截止日
        <Input
          type="date"
          value={end}
          onChange={(e) => {
            setEnd(e.target.value);
            setDraft({});
          }}
        />
        营业收入
        <InputNumber value={revenue} onChange={setRevenue} />
        营业利润
        <InputNumber value={ebit} onChange={setEbit} />
      </Space>
    </Space>
  );
  return days >= 350 &&
    days <= 380 &&
    revenue !== null &&
    revenue > 0 &&
    ebit !== null ? (
    <BaseCards
      {...controls}
      manual={inputs}
      data={{
        ...data,
        reason: '个人补充 · 合并口径',
        period: {
          start,
          end,
          revenue: { value: revenue, sources: [] },
          ebit: { value: ebit, sources: [] },
          rd: { value: null, sources: [] },
        },
      }}
    />
  ) : (
    <BaseCards
      forecast={forecast}
      draft={{}}
      setDraft={setDraft}
      data={data}
      manual={inputs}
    />
  );
}
function History({ data }: { data: BaseInputs }) {
  return (
    <Collapse
      size="small"
      items={[
        {
          key: 'history',
          label: `历史财务数据（最近十个完整财年）`,
          children: (
            <Table
              rowKey="end"
              size="small"
              pagination={false}
              dataSource={data.history}
              columns={[
                {
                  title: '完整财年',
                  render: (_, x) => x.start + ' 至 ' + x.end,
                },
                {
                  title: '营业利润',
                  align: 'right',
                  render: (_, x) => <Fact fact={x.ebit} />,
                },
                {
                  title: '研发费用',
                  align: 'right',
                  render: (_, x) => <Fact fact={x.rd} />,
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}
const { Text } = Typography;

type PanelDraft = Pick<
  BaseDraft,
  'normalize' | 'normalized' | 'capitalize' | 'life' | 'leaseEnabled'
> & { annual?: boolean; annualProfit?: number | null };

function AmountRow({ cells }: { cells: [string, ReactNode][] }) {
  return (
    <Table
      size="small"
      pagination={false}
      tableLayout="fixed"
      scroll={{ x: cells.length * 170 }}
      rowKey={() => 'amounts'}
      dataSource={[{}]}
      columns={cells.map(([title, value]) => ({
        title,
        key: title,
        align: 'center',
        render: () => value,
      }))}
    />
  );
}

export function BaseCards({
  data,
  manual,
  forecast,
  equity,
  draft,
  setDraft,
}: {
  data: BaseInputs;
  manual?: ReactNode;
  forecast?: ForecastControls;
  equity?: EquityControls;
  draft: PanelDraft;
  setDraft: (d: PanelDraft) => void;
}) {
  const annual = !!(draft.annual && data.fiscalYear);
  const active = annual ? { ...data, ...data.fiscalYear } : data;
  const p = active.period;
  const normalized = annual ? draft.annualProfit : draft.normalized;
  // Only pre-reclassification EBIT can be entered here. Never import manual
  // schedules or assume the reported operating lease cost is fully eligible.
  const r = adjustBase(active, {
    normalize: draft.normalize,
    normalized,
    capitalize: draft.capitalize,
    life: draft.life,
    leaseEnabled: draft.leaseEnabled,
  });
  const source = annual
    ? data.reinvestment?.fiscalYear
    : data.reinvestment?.base;
  const current =
    source && source.start === p?.start && source.end === p.end
      ? adjustedInvestment(source, r, draft)
      : null;

  const forecastProps = {
    data: active,
    adjustmentKey: JSON.stringify(draft),
    controls: forecast,
    current: forecast?.pending ? null : current,
    result: r,
  };
  const view = useProjection(forecastProps);
  const capitalProps = equity
    ? {
        controls: equity,
        input: data.capitalInputs,
        pending: !!forecast?.pending,
        base: active,
        adjustment: r,
        adjusted: p?.investment && {
          ...p.investment.closing,
          financingDebt: r.capital.ending.financingDebt,
        },
      }
    : null;
  const prepared = capitalProps ? prepareCapital(capitalProps) : null;
  const missing = r.schedule.flatMap((v, i) =>
    v == null || v < 0 ? [i ? '前 ' + i + ' 期' : '当期'] : [],
  );
  const leaseFY =
    draft.leaseEnabled &&
    !r.lease &&
    data.fiscalYear &&
    !operatingLeaseEstimate({ ...data, ...data.fiscalYear }).error;
  const switchBasis =
    annual ||
    leaseFY ||
    (draft.capitalize &&
      data.fiscalYear?.period?.rd.value != null &&
      (p?.rd.value == null || missing.length > 0));
  const { lease } = active;
  const investment = p?.investment;
  const netHint = (
    <>
      现金 PP&E CapEx {fmt(investment?.capex.value)} − 完整 D&A{' '}
      {fmt(investment?.da.value)}
      {investment?.approximate && '（约数）'}
      。仅作参考，资产范围及非现金投入尚待核准。
    </>
  );
  const section = (
    key: 'normalize' | 'capitalize' | 'leaseEnabled',
    label: string,
    children: ReactNode,
  ) => (
    <>
      <Divider style={{ margin: '4px 0' }} />
      <Flex align="center" justify="space-between">
        <Text strong>{label}</Text>
        <Switch
          size="small"
          aria-label={label}
          checked={!!draft[key]}
          disabled={!p}
          onChange={(enabled) => setDraft({ ...draft, [key]: enabled })}
        />
      </Flex>
      {draft[key] && children}
    </>
  );
  const changes: [string, ReactNode][] = [
    ['原始营业利润', fmt(r.original)],
    ['正常化调整差额', draft.normalize ? fmt(r.normalization) : '—'],
    ['研发调整额', draft.capitalize ? fmt(r.rd?.change) : '—'],
    ['租赁调整额', draft.leaseEnabled ? fmt(r.lease?.change) : '—'],
  ];
  return (
    <Flex vertical gap={16}>
      <Card title="基期财务数据与会计调整" extra="百万美元">
        <Flex vertical gap={12}>
          <Flex align="center" wrap gap={12}>
            <Text strong>基期财务数据</Text>
            {p && (
              <Text type="secondary">
                {manual ? '个人基期' : active.kind} · {p.start} 至 {p.end} ·{' '}
                {active.reason}
                {!manual && ' · 悬停金额查看 SEC 来源'}
              </Text>
            )}
            {switchBasis && (
              <Select
                style={{ width: 145 }}
                aria-label="整体估值基期"
                value={annual ? 'FY' : 'TTM'}
                options={[
                  { label: '最新 TTM', value: 'TTM' },
                  { label: '完整财年 FY', value: 'FY' },
                ]}
                onChange={(v) => setDraft({ ...draft, annual: v === 'FY' })}
              />
            )}
          </Flex>
          {manual}
          {p && (
            <AmountRow
              cells={[
                ['营业收入', <Fact fact={p.revenue} />],
                ['营业利润（EBIT）', <Fact fact={p.ebit} />],
                [
                  '营业利润率',
                  valuationPercent(
                    r.original != null && r.revenue != null && r.revenue > 0
                      ? (r.original / r.revenue) * 100
                      : null,
                  ),
                ],
                [
                  '净资本支出',
                  <Tooltip title={netHint}>
                    <span>
                      {fmt(r.netCapex)}
                      {r.netCapex != null && ' · 参考'}
                    </span>
                  </Tooltip>,
                ],
              ]}
            />
          )}
          {p && r.netCapex == null && (
            <Text type="warning">
              缺少同期间的
              {investment?.capex.value == null
                ? '现金资本支出'
                : '完整折旧与摊销'}
              ，暂不能计算净资本支出。
            </Text>
          )}
          <History data={data} />
          <Text type="secondary">
            调整后 EBIT = 原始 EBIT + 正常化调整差额 + 研发调整额 + 租赁调整额
          </Text>
          {section(
            'normalize',
            '利润正常化',
            <>
              <AmountRow
                cells={[
                  changes[0],
                  [
                    '正常化营业利润',
                    <InputNumber
                      style={{ width: 145 }}
                      aria-label="正常化营业利润"
                      placeholder="个人输入"
                      value={normalized ?? null}
                      onChange={(v) =>
                        setDraft(
                          annual
                            ? { ...draft, annualProfit: v }
                            : { ...draft, normalized: v },
                        )
                      }
                    />,
                  ],
                  changes[1],
                ]}
              />
              <Text type={normalized == null ? 'warning' : 'secondary'}>
                请填写研发及租赁调整前的营业利润。近十年营业利润均值{' '}
                {fmt(r.average)}（{r.count} 个有效年度）
              </Text>
            </>,
          )}
          {section(
            'capitalize',
            '研发费用资本化',
            <>
              <AmountRow
                cells={[
                  ['当期研发费用', p && <Fact fact={p.rd} />],
                  [
                    '研发摊销年限',
                    <Select
                      aria-label="研发摊销年限"
                      placeholder="选择年限"
                      style={{ width: 120 }}
                      value={draft.life ?? undefined}
                      onChange={(life) => setDraft({ ...draft, life })}
                      options={Array.from({ length: 10 }, (_, i) => ({
                        value: i + 1,
                        label: i + 1 + ' 年',
                      }))}
                    />,
                  ],
                  ['当期研发摊销', fmt(r.rd?.amortization)],
                  changes[2],
                  [
                    '净资本支出调整额',
                    <Tooltip title="当期研发费用 − 当期研发摊销">
                      <span>{fmt(r.rd?.change)}</span>
                    </Tooltip>,
                  ],
                ]}
              />
              {!r.rd && (
                <Text type="warning">
                  {p?.rd.value != null && !draft.life && '请选择摊销年限。'}
                  {(missing.length > 0 || p?.rd.value == null) &&
                    (active.kind === 'TTM' ? '同季滚动十二个月' : '完整期间') +
                      '研发费用缺少可核准数据（' +
                      (missing.join('、') || '当期') +
                      '）。'}
                  {switchBasis && !annual
                    ? '可在上方将全部基期数据切至完整财年。'
                    : p?.rd.value == null
                      ? '请关闭研发资本化。'
                      : missing.length > 0
                        ? '请调整年限或关闭研发资本化。'
                        : ''}
                </Text>
              )}
            </>,
          )}
          {section(
            'leaseEnabled',
            '经营租赁调整',
            <>
              <AmountRow
                cells={[
                  [
                    '可融资化经营租赁费用',
                    lease.issue ||
                    lease.expense.value == null ||
                    lease.expense.value < 0 ? (
                      '—'
                    ) : (
                      <Fact fact={lease.expense} />
                    ),
                  ],
                  [
                    '对应租赁资产折旧',
                    r.lease?.method === 'actual' && lease.depreciation ? (
                      <Fact fact={lease.depreciation} />
                    ) : (
                      fmt(r.lease?.depreciation)
                    ),
                  ],
                  [
                    '租赁调整额',
                    r.lease ? (
                      <Tooltip
                        title={
                          <>
                            {r.lease.method === 'actual'
                              ? 'SEC 同范围摊销，费用减摊销'
                              : '各段按期初、期末负债乘各自年利率的均值计算，季度各占 ¼ 年。折旧按费用减隐含利息估算。'}
                            {r.lease.method !== 'actual' &&
                              lease.points?.map((x) => (
                                <div key={x.end}>
                                  {x.end} ·{' '}
                                  <a
                                    style={{
                                      color: 'white',
                                      textDecoration: 'underline',
                                    }}
                                    href={x.debt.sources[0]?.url}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {fmt(x.debt.value)}
                                  </a>{' '}
                                  ×{' '}
                                  <a
                                    style={{
                                      color: 'white',
                                      textDecoration: 'underline',
                                    }}
                                    href={x.rate.sources[0]?.url}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {valuationPercent(x.rate.value! * 100)}
                                  </a>
                                </div>
                              ))}
                            税盾、再投资及债务范围仍需核准。
                          </>
                        }
                      >
                        <span style={{ cursor: 'help' }}>
                          {fmt(r.lease.change)} ·{' '}
                          {r.lease.method === 'actual'
                            ? '披露值计算'
                            : r.lease.method === 'quarterly'
                              ? '季度估算'
                              : '期初期末估算'}
                        </span>
                      </Tooltip>
                    ) : (
                      '—'
                    ),
                  ],
                  [
                    '净资本支出调整额',
                    <Tooltip
                      title={
                        <>
                          新增经营租赁使用权资产 {fmt(lease.additions.value)} −
                          对应摊销 {fmt(r.lease?.depreciation)}。仅作参考。
                        </>
                      }
                    >
                      <span>
                        {fmt(r.lease?.netInvestment)}
                        {r.lease?.netInvestment != null &&
                          r.lease.method !== 'actual' &&
                          ' · 估算'}
                      </span>
                    </Tooltip>,
                  ],
                ]}
              />
              {r.lease && r.lease.netInvestment == null && (
                <Text type="warning">
                  缺少同期间新增经营租赁投入，无法计算租赁净资本支出调整。
                </Text>
              )}
              {!r.lease && (
                <Text type="warning">
                  {r.leaseIssue}，暂不能核准调整。
                  {leaseFY
                    ? '可在上方整体切换至完整财年。'
                    : '请关闭此项继续。'}
                </Text>
              )}
            </>,
          )}
          <Divider style={{ margin: '4px 0' }} />
          <Text strong>基期财务调整结果</Text>
          <AmountRow cells={changes} />
          <Flex wrap gap={20} justify="space-between">
            <Statistic title="基期营业收入" value={fmt(r.revenue)} />
            <Statistic
              title="调整后营业利润"
              value={fmt(r.adjusted)}
              styles={{ content: { fontWeight: 600 } }}
            />
            <Statistic
              title="调整后营业利润率"
              value={valuationPercent(r.margin == null ? null : r.margin * 100)}
              styles={{ content: { fontWeight: 600 } }}
            />
            <Tooltip
              title={
                <>原始净资本支出 + 已启用的研发及租赁净投入调整。{netHint}</>
              }
            >
              <Statistic
                title="调整后净资本支出"
                value={fmt(r.adjustedNetCapex)}
                suffix={r.adjustedNetCapex != null ? '（参考）' : undefined}
              />
            </Tooltip>
          </Flex>
        </Flex>
      </Card>
      <HistoricalReinvestment data={active} current={current} />
      <Forecast {...forecastProps} view={view} />
      {capitalProps && prepared && (
        <CostOfCapital {...capitalProps} prepared={prepared} />
      )}
      {prepared && (
        <TerminalValue
          cik={data.cik}
          references={data.adjustmentReferences}
          pending={prepared.disabled}
          input={{
            forecast: view.projection,
            assumptions: view.assumptions,
            capital: prepared.result,
            end: p?.end ?? '',
          }}
          roic={current?.metrics.roic.value}
          reference={current?.metrics.roic.status === 'reference'}
        />
      )}
    </Flex>
  );
}
