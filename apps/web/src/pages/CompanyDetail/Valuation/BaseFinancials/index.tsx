import { Comparison } from './Comparison.js';
import { Lease } from './Lease.js';
import { TerminalValue } from '../TerminalValue/index.js';
import {
  CostOfCapital,
  prepareCapital,
  useEquityDraft,
  type EquityControls,
} from '../CostOfCapital/index.js';
import type { FinancialPeriod } from '@company-research/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Card,
  Flex,
  Select,
  Divider,
  Input,
  InputNumber,
  Space,
  Spin,
  Switch,
  Typography,
} from 'antd';
import {
  adjustBase,
  emptyProfit,
  normalizeProfit,
  type ProfitDraft,
  adjustedInvestment,
  assessLease,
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

import { AmountRow } from './AmountRow.js';
import { Research } from './Research.js';
import { Normalization } from './Normalization.js';
import { BaseDetails, ranges } from './Details.js';
function Fact({ fact }: { fact: BaseAmount }) {
  return <>{fmt(fact.value)}</>;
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
  if (!state || (state.data && state.data.cik !== cik)) return <Spin />;
  if (!state.data) return <Alert type="error" title={state.error} />;
  return (
    <Spin spinning={state.revision !== revision}>
      <BasePanel
        key={[
          cik,
          state.data.kind,
          state.data.period?.start,
          state.data.period?.end,
          state.data.fiscalYear?.period?.start,
          state.data.fiscalYear?.period?.end,
        ].join(':')}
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
const { Text } = Typography;

type PanelDraft = Pick<BaseDraft, 'capitalize' | 'life' | 'leaseEnabled'> & {
  annual?: boolean;
  profit?: ProfitDraft;
  annualProfit?: ProfitDraft;
};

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
  const profit = (annual ? draft.annualProfit : draft.profit) ?? emptyProfit();
  const rate = equity?.draft.shield ?? null;
  const assessment = assessLease(active, rate);
  const [approval, approve] = useState<string>();
  const [expired, setExpired] = useState(false);
  const leaseEnabled =
    !!assessment.adoption && approval === assessment.scopeKey;
  useEffect(() => {
    if (approval && !leaseEnabled) {
      approve(undefined);
      setExpired(true);
    }
  }, [approval, leaseEnabled]);
  const previousLease = useRef(leaseEnabled);
  useEffect(() => {
    if (previousLease.current === leaseEnabled) return;
    previousLease.current = leaseEnabled;
    if (!equity) return;
    const { market, debtDraft } = equity.draft;
    equity.update({
      debtApproval: '',
      market: market && { ...market, confirmation: '', termScope: undefined },
      debtDraft: {
        ...debtDraft,
        synthetic: {
          ...debtDraft.synthetic,
          approval: undefined,
          distress: undefined,
        },
      },
    });
  }, [equity, leaseEnabled]);
  const calculation = normalizeProfit(
    p,
    profit,
    !!draft.capitalize,
    leaseEnabled,
  );
  const { capitalize, life } = draft;
  const adjustments = {
    normalize: profit.enabled,
    normalized: calculation.profit,
    excludedResearch: calculation.excluded,
    capitalize,
    life: calculation.error ? undefined : life,
    leaseEnabled,
    lease: leaseEnabled ? assessment.adoption : undefined,
    leaseBasis: leaseEnabled
      ? assessment.eligibility === 'complete'
        ? ('verified' as const)
        : ('estimated' as const)
      : undefined,
    leaseScope: leaseEnabled ? approval : undefined,
  };
  // Only pre-reclassification EBIT can be entered here. Never import manual
  // schedules or assume the reported operating lease cost is fully eligible.
  const r = adjustBase(active, adjustments);
  const current = r.spending
    ? adjustedInvestment(r.spending, r, adjustments)
    : null;
  const forecastProps = {
    data: active,
    adjustmentKey: JSON.stringify(adjustments),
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
    !assessment.adoption &&
    data.fiscalYear &&
    !operatingLeaseEstimate({ ...data, ...data.fiscalYear }).error;
  const switchBasis =
    annual ||
    leaseFY ||
    (draft.capitalize &&
      data.fiscalYear?.period?.rd.value != null &&
      (p?.rd.value == null || missing.length > 0));

  const section = (
    key: 'capitalize' | 'leaseEnabled',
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
      {(key === 'capitalize' || draft[key]) && children}
    </>
  );
  return (
    <Flex vertical gap={16}>
      <Card title="基期财务数据与会计调整" extra="百万美元">
        <Flex vertical gap={12}>
          <Flex align="center" wrap gap={12}>
            <Text strong>基期财务数据</Text>
            {p && (
              <Text type="secondary">
                {manual ? '个人基期' : active.kind} · {p.start} 至 {p.end}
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
              prominent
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
                  <>
                    {fmt(r.netCapex)}
                    {r.netCapexStatus === 'reference' ? '*' : ''}
                  </>,
                ],
              ]}
            />
          )}
          {r.netCapexStatus === 'reference' && (
            <Text type="secondary">
              * 净资本支出参考范围：{ranges[r.netScope]}
            </Text>
          )}
          <BaseDetails data={active} result={r} />
          <Normalization
            data={active}
            draft={profit}
            result={calculation}
            capitalize={!!capitalize}
            lease={!!leaseEnabled}
            update={(next) =>
              setDraft({ ...draft, [annual ? 'annualProfit' : 'profit']: next })
            }
          />
          {section(
            'capitalize',
            '研发费用资本化',
            <Research
              data={active}
              reference={equity?.refs?.researchLives}
              result={r}
              enabled={!!capitalize}
              life={life}
              choose={(life) => setDraft({ ...draft, life })}
              missing={missing}
              fallback={!!switchBasis && !annual}
              blocked={!!calculation.error}
            />,
          )}
          <Lease
            data={active}
            assessment={assessment}
            enabled={leaseEnabled}
            expired={expired}
            rate={rate}
            fallback={!!leaseFY && !annual}
            onChange={(enabled) => {
              approve(enabled ? assessment.scopeKey : undefined);
              setExpired(false);
            }}
          />
          <Divider style={{ margin: '4px 0' }} />
          <Text strong>基期财务调整结果</Text>
          <Comparison result={r} />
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
