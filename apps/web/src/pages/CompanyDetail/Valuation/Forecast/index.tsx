import { useReducer, useState, type ReactNode } from 'react';
import {
  Card,
  Checkbox,
  Flex,
  InputNumber,
  Select,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import {
  forecastCashFlows,
  type ForecastYear,
  type BaseInputs,
  type FinancialPeriod,
  type RevenueYear,
  type InvestmentPeriod,
  type ForecastAssumptions,
  type adjustBase,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';

const fields = [
  ['years', '预测年限（年）'],
  ['reinvestmentRate', '未来再投资率 (%)'],
  ['incrementalRoic', '新增投资 ROIC (%)'],
  ['operatingTaxRate', '未来所得税率 (%)'],
] as const;
const efficiencyFields = [
  fields[0],
  fields[1],
  ['initialRoic', '初始 ROIC (%)'],
  ['targetRoic', '目标 ROIC (%)'],
  ['transitionYears', '过渡年限（年）'],
  fields[3],
] as const;
const revenueFields = [
  fields[0],
  ['revenueGrowth', '营收增长率 (%)'],
  ['targetMargin', '目标营业利润率 (%)'],
  ['transitionYears', '过渡年限（年）'],
  ['salesToCapital', '销售资本比（倍）'],
  fields[3],
] as const;
type Model = ForecastAssumptions['model'];
type Field = (
  typeof fields | typeof efficiencyFields | typeof revenueFields
)[number][0];
type Inputs = Partial<Record<Field, number | null>>;
export const initialDraft: { model: Model; values: Record<Model, Inputs> } = {
  model: 'reinvestmentDriven',
  values: { reinvestmentDriven: {}, efficiency: {}, revenue: {} },
};
type Action = { model: Model } | { key: Field; value: number | null };
export function updateDraft(
  state: typeof initialDraft,
  action: Action,
): typeof initialDraft {
  if ('model' in action) return { ...state, model: action.model };
  const { model, values } = state;
  return {
    ...state,
    values: {
      ...values,
      [model]: { ...values[model], [action.key]: action.value },
    },
  };
}
export function useForecastDraft() {
  const [state, dispatch] = useReducer(updateDraft, initialDraft);
  return { state, dispatch };
}
export type ForecastControls = ReturnType<typeof useForecastDraft> & {
  pending?: boolean;
  latest?: FinancialPeriod;
};
const decimal = (value: number | null | undefined) =>
  value == null ? null : value / 100;
const percent = (value: number | null | undefined) =>
  value == null ? '—' : valuationPercent(value * 100);

type Props = {
  controls?: ForecastControls;
  data: BaseInputs;
  adjustmentKey: string;
  current: InvestmentPeriod | null;
  result: ReturnType<typeof adjustBase>;
};
export function useProjection({
  controls,
  data,
  adjustmentKey,
  current,
  result,
}: Props) {
  const local = useForecastDraft();
  const { state, dispatch } = controls ?? local;
  const { model } = state;
  const values = state.values[model];
  const scope = JSON.stringify([
    data.cik,
    data.kind,
    data.period?.start,
    data.period?.end,
    result.revenue,
    result.adjusted,
    adjustmentKey,
    controls?.pending,
    model,
  ]);
  const [approval, approve] = useState<{
    scope: string;
    state: typeof initialDraft;
  }>();
  const confirmed = approval?.scope === scope && approval.state === state;
  const setConfirmed = (ok: boolean) =>
    approve(ok ? { scope, state } : undefined);
  if (model === 'revenue') {
    const period = data.period;
    const base =
      period && !controls?.pending
        ? {
            end: period.end,
            revenue: result.revenue,
            ebit: result.adjusted,
            taxRate: current?.metrics.taxRate.value ?? null,
            nopat: current?.metrics.nopat.value ?? null,
            issue:
              result.leaseStatus === 'ebitOnly'
                ? '租赁仅完成税前调整，税盾和投入尚未核准。可关闭租赁调整后继续。'
                : !result.effects
                  ? '请先完成已启用的基期调整或关闭相应调整。'
                  : undefined,
          }
        : null;
    const assumptions: ForecastAssumptions = {
      model: 'revenue',
      years: values.years ?? null,
      revenueGrowth: decimal(values.revenueGrowth),
      targetMargin: decimal(values.targetMargin),
      transitionYears: values.transitionYears ?? null,
      salesToCapital: values.salesToCapital ?? null,
      operatingTaxRate: decimal(values.operatingTaxRate),
      releaseConfirmed: confirmed,
    };

    return {
      model,
      assumptions,
      projection: forecastCashFlows(base, assumptions),
      base,
      confirmed,
      setConfirmed,
      state,
      dispatch,
    };
  }
  const efficiency = model === 'efficiency';
  const common = {
    years: values.years ?? null,
    reinvestmentRate: decimal(values.reinvestmentRate),
    operatingTaxRate: decimal(values.operatingTaxRate),
  };
  const assumptions: ForecastAssumptions = efficiency
    ? {
        ...common,
        model,
        initialRoic: decimal(values.initialRoic),
        targetRoic: decimal(values.targetRoic),
        transitionYears: values.transitionYears ?? null,
      }
    : { ...common, model, incrementalRoic: decimal(values.incrementalRoic) };
  const m = current?.metrics;
  const base =
    current && m
      ? {
          end: current.end,
          ebit: m.ebit.value,
          taxRate: m.taxRate.value,
          nopat: m.nopat.value,
          issue:
            result.leaseStatus === 'ebitOnly'
              ? '租赁仅完成税前调整，税盾尚未核准。可关闭租赁调整后继续。'
              : !result.effects
                ? '请先完成已启用的基期调整。'
                : undefined,
        }
      : null;
  const projection = forecastCashFlows(base, assumptions);

  return { model, assumptions, projection, base, state, dispatch };
}
type View = ReturnType<typeof useProjection>;
export function Forecast({
  controls,
  data,
  current,
  result,
  view,
}: Props & { view: View }) {
  const { state, dispatch, model } = view;
  const values = state.values[model],
    activeFields =
      model === 'revenue'
        ? revenueFields
        : model === 'efficiency'
          ? efficiencyFields
          : fields;
  const parameters = (
    <Table<Inputs>
      key={model}
      size="small"
      pagination={false}
      rowKey={() => 'assumptions'}
      scroll={{ x: activeFields.length === 6 ? 960 : 680 }}
      dataSource={[values]}
      columns={activeFields.map(([key, label]) => ({
        key,
        title: label,
        width: 100 / activeFields.length + '%',
        render: () => (
          <InputNumber<number>
            aria-label={label}
            style={{ width: '100%' }}
            value={values[key] ?? null}
            placeholder="请输入"
            onChange={(v) => dispatch({ key, value: v })}
          />
        ),
      }))}
    />
  );
  return (
    <Card title="自由现金流预测" extra="百万美元">
      <Flex vertical gap={12}>
        <Select<Model>
          aria-label="增长模型"
          style={{ width: 240, maxWidth: '100%' }}
          value={model}
          onChange={(model) => dispatch({ model })}
          options={[
            { value: 'reinvestmentDriven', label: '再投资驱动增长' },
            {
              value: 'efficiency',
              label: '新增投资增长 + 效率提升增长',
            },
            {
              value: 'revenue',
              label: '营收与营业利润率预测',
            },
          ]}
        />
        {view.model === 'revenue' ? (
          <RevenueProjection
            view={view}
            data={data}
            current={current}
            controls={controls}
            result={result}
            values={values}
            parameters={parameters}
          />
        ) : (
          <ReturnProjection
            view={view}
            current={current}
            parameters={parameters}
          />
        )}
      </Flex>
    </Card>
  );
}

type ProjectionProps = {
  current: InvestmentPeriod | null;
  parameters: ReactNode;
};
function ReturnProjection({
  view,
  current,
  parameters,
}: ProjectionProps & { view: Exclude<View, { model: 'revenue' }> }) {
  const { base, projection } = view;
  const efficiency = view.model === 'efficiency';
  const m = current?.metrics;
  const fy = current?.label.match(/^FY(\d{4})$/)?.[1];
  const capital = m?.averageCapital.value;
  const hasBridge =
    projection.taxDifference !== null &&
    Math.abs(projection.taxDifference) > 1e-8;
  return (
    <>
      {' '}
      <Typography.Text>
        {efficiency
          ? '总增长率 = 再投资率 × 本年 ROIC + (本年 ROIC − 上年 ROIC) ÷ 上年 ROIC'
          : '增长率 = 再投资率 × 新增投资 ROIC'}{' '}
        · NOPAT = 上期可比 NOPAT × (1 + 增长率) · 再投资额 = NOPAT × 再投资率 ·
        FCFF = NOPAT − 再投资额
      </Typography.Text>
      <Typography.Text type="secondary">
        首年增长假设基期已按个人设定的比例投入，不使用历史再投资率。当年再投资从下一年起贡献利润。
        {efficiency
          ? '同一年存量资本与上年新增投入采用相同税后回报率。ROIC 线性过渡，达标后次年起效率贡献为零。'
          : '未来税率按调整后营业利润确定，变更时请复核税后新增投资回报。'}
      </Typography.Text>
      {current && base && (
        <Typography.Text>
          {current.label} · {current.start} 至 {current.end} 调整后 EBIT{' '}
          {fmt(base.ebit)} 基期所得税率 {percent(base.taxRate)} 调整后 NOPAT{' '}
          {fmt(base.nopat)}
          {efficiency && m && (
            <Tooltip
              title={
                m.roic.reason +
                '。基期采用平均资本，仅供判断，不自动填入初始 ROIC。'
              }
            >
              <span>
                {' '}
                · 调整后基期 ROIC {percent(m.roic.value)}
                {m.roic.status === 'reference' ? ' *' : ''}
              </span>
            </Tooltip>
          )}
        </Typography.Text>
      )}
      {parameters}
      {(!efficiency || hasBridge) && (
        <Flex wrap gap={12} align="center">
          {!efficiency && (
            <Typography.Text strong>
              预期年增长率 {percent(projection.growthRate)}
            </Typography.Text>
          )}
          {hasBridge && (
            <Typography.Text type="secondary">
              按未来有效经营税率换算，预测起点 NOPAT 为{' '}
              {fmt(projection.startingNopat)}（差额{' '}
              {fmt(projection.taxDifference)}，不计入增长）。
            </Typography.Text>
          )}
        </Flex>
      )}
      {projection.issues.map((issue) => (
        <Typography.Text
          key={issue}
          type={projection.status === 'pending' ? 'secondary' : 'warning'}
        >
          {issue}
        </Typography.Text>
      ))}
      {projection.rows.length > 0 && (
        <>
          {(capital == null || capital <= 0) && (
            <Typography.Text type="secondary">
              基期平均投入资本缺失或非正，请独立判断新增投资回报。
            </Typography.Text>
          )}
          {!fy && (
            <Typography.Text type="secondary">
              第 1 年从基期末次日起算，每年为连续十二个月。
            </Typography.Text>
          )}
          <Table<ForecastYear>
            size="small"
            pagination={false}
            scroll={{ x: efficiency ? 1150 : 820 }}
            rowKey="yearIndex"
            dataSource={projection.rows}
            columns={[
              {
                title: '预测年份',
                dataIndex: 'yearIndex',
                render: (i: number) =>
                  fy ? 'FY' + (Number(fy) + i) : '第 ' + i + ' 年',
              },
              ...(efficiency
                ? [
                    {
                      title: 'ROIC',
                      dataIndex: 'roic',
                      align: 'right' as const,
                      render: percent,
                    },
                    {
                      title: '新增投资增长率',
                      dataIndex: 'investmentGrowth',
                      align: 'right' as const,
                      render: percent,
                    },
                    {
                      title: '效率提升增长率',
                      dataIndex: 'efficiencyGrowth',
                      align: 'right' as const,
                      render: percent,
                    },
                  ]
                : []),
              {
                title: efficiency ? '总增长率' : '经营利润增长率',
                align: 'right',
                dataIndex: 'growthRate',
                render: percent,
              },
              {
                title: '所得税率',
                align: 'right',
                dataIndex: 'taxRate',
                render: percent,
              },
              {
                title: 'NOPAT',
                align: 'right',
                dataIndex: 'nopat',
                render: fmt,
              },
              {
                title: '再投资率',
                align: 'right',
                dataIndex: 'reinvestmentRate',
                render: percent,
              },
              {
                title: '再投资额',
                align: 'right',
                dataIndex: 'reinvestment',
                render: fmt,
              },
              {
                title: 'FCFF',
                align: 'right',
                dataIndex: 'fcff',
                render: (v: number) => <strong>{fmt(v)}</strong>,
              },
            ]}
          />
        </>
      )}
    </>
  );
}

function RevenueProjection({
  data,
  current,
  controls,
  result,
  values,
  parameters,
  view,
}: ProjectionProps & {
  data: BaseInputs;
  controls?: ForecastControls;
  result: Props['result'];
  values: Inputs;
  view: Extract<View, { model: 'revenue' }>;
}) {
  const { base, projection, confirmed, setConfirmed } = view;
  const period = data.period;
  const latest = controls?.latest;
  const annual = data.reinvestment?.annual.find(
    (row) => row.start === latest?.periodStart && row.end === latest.periodEnd,
  );
  const ratio = annual?.metrics.salesToCapital;
  const rows = projection.rows.length
    ? projection.rows
    : projection.previewRows;
  const fy = current?.label.match(/^FY(\d{4})$/)?.[1];
  return (
    <>
      <Typography.Text>
        营收 = 上年营收 × (1 + 营收增长率) · EBIT = 营收 × 营业利润率 · NOPAT =
        EBIT − 经营税额 · 再投资额 = 当年营收增量 ÷ 销售资本比 · FCFF = NOPAT −
        再投资额
      </Typography.Text>
      {period && base && (
        <Typography.Text>
          {data.kind === 'MISSING' ? '个人基期' : data.kind} · {period.start} 至{' '}
          {period.end} 营业收入 {fmt(base.revenue)} · 调整后 EBIT{' '}
          {fmt(base.ebit)} · 调整后营业利润率 {percent(result.margin)} ·
          基期所得税率 {percent(base.taxRate)}
        </Typography.Text>
      )}
      {latest && (
        <Typography.Text type="secondary">
          FY{latest.fiscalYear} 报表参考 · 营收同比{' '}
          {valuationPercent(latest.revenueGrowth)} · 营业利润率{' '}
          {valuationPercent(latest.operatingMargin)} ·{' '}
          <Tooltip title={ratio?.reason ?? '期末投入资本缺失或期间不匹配'}>
            <span>
              销售资本比 {ratio?.value == null ? '—' : fmt(ratio.value) + ' 倍'}
              {ratio?.status === 'reference' ? ' *' : ''}
            </span>
          </Tooltip>
        </Typography.Text>
      )}
      <Typography.Text type="secondary">
        利润率从调整后基期线性过渡。税率按调整后经营利润确定，销售资本比按新增收入与新增经营投入估计，包含已启用的研发及租赁调整。
      </Typography.Text>
      {parameters}
      {values.revenueGrowth != null &&
        values.revenueGrowth < 0 &&
        values.revenueGrowth > -100 && (
          <Checkbox
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          >
            确认可按销售资本比释放相应经营资本
          </Checkbox>
        )}
      {projection.issues.map((issue) => (
        <Typography.Text
          key={issue}
          type={projection.status === 'pending' ? 'secondary' : 'warning'}
        >
          {issue}
        </Typography.Text>
      ))}
      {rows.length > 0 && (
        <>
          {!fy && (
            <Typography.Text type="secondary">
              第 1 年从基期末次日起算，每年为连续十二个月。
            </Typography.Text>
          )}
          <Table<RevenueYear | (typeof projection.previewRows)[number]>
            size="small"
            rowKey="yearIndex"
            pagination={false}
            scroll={{ x: 1050 }}
            dataSource={rows}
            columns={[
              {
                title: '预测年份',
                dataIndex: 'yearIndex',
                render: (i: number) =>
                  fy ? 'FY' + (Number(fy) + i) : '第 ' + i + ' 年',
              },
              {
                title: '营收增长率',
                dataIndex: 'revenueGrowth',
                align: 'right',
                render: percent,
              },
              {
                title: '营业收入',
                dataIndex: 'revenue',
                align: 'right',
                render: fmt,
              },
              {
                title: '营业利润率',
                dataIndex: 'operatingMargin',
                align: 'right',
                render: percent,
              },
              { title: 'EBIT', dataIndex: 'ebit', align: 'right', render: fmt },
              {
                title: '所得税率',
                dataIndex: 'taxRate',
                align: 'right',
                render: (v: number, row) => (
                  <Tooltip
                    title={
                      '经营税额 ' +
                      fmt(row.operatingTax) +
                      ' 百万美元。仅对正 EBIT 计税，不抵扣结转亏损。'
                    }
                  >
                    <span>{percent(v)}</span>
                  </Tooltip>
                ),
              },
              {
                title: 'NOPAT',
                dataIndex: 'nopat',
                align: 'right',
                render: fmt,
              },
              {
                title: '再投资额',
                dataIndex: 'reinvestment',
                align: 'right',
                render: fmt,
              },
              {
                title: 'FCFF',
                dataIndex: 'fcff',
                align: 'right',
                render: (v: number | null) => <strong>{fmt(v)}</strong>,
              },
            ]}
          />
        </>
      )}
    </>
  );
}
