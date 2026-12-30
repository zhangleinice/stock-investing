import {
  Checkbox,
  Flex,
  Input,
  InputNumber,
  Select,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import {
  type DebtCostResult,
  ratingSymbol,
  suggestedRatingClass,
  type DebtInputs,
  type DebtDraft,
  type RatingClass,
  type DebtMethod,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';
import type { ReactNode } from 'react';

const { Text } = Typography;
const categories = {
  large: '大型非金融企业',
  smaller: '较小或高风险企业',
  financial: '金融服务企业',
};
const methods = {
  synthetic: '合成信用评级',
  actual: '手动实际信用评级',
  ytm: '手动 YTM',
};
const choices = (map: Record<string, string>) =>
  Object.entries(map).map(([value, label]) => ({ value, label }));
const percent = (x: number | null) =>
  valuationPercent(x === null ? null : x * 100);
type Cell = [string, ReactNode];
export function DebtCost({
  input,
  result: r,
  equity,
  sic,
  kind,
  pending,
  onChange,
}: {
  input: DebtInputs;
  result: DebtCostResult;
  equity: number | null;
  sic?: string | null;
  kind: string;
  pending: boolean;
  onChange: (draft: DebtDraft) => void;
}) {
  const { draft, ratings, period, adjustment } = input;
  const { method, synthetic, actual, ytm } = draft;

  const table = ratings?.data;
  const suggestion = suggestedRatingClass(sic, equity);
  const isSynthetic = method === 'synthetic';
  const isYtm = method === 'ytm';
  const band = r.reference;
  const ref = period?.interestExpense;
  const setActual = (patch: Partial<typeof actual>) =>
    onChange({
      ...draft,
      actual: { ...actual, ...patch, approval: undefined },
    });
  const setYtm = (patch: Partial<typeof ytm>) =>
    onChange({ ...draft, ytm: { ...ytm, ...patch } });
  const spread: Cell = [
    '参考违约利差',
    band ? (
      <Tooltip title={'工作簿第 ' + band.row + ' 行'}>
        {percent(band.spread)}
      </Tooltip>
    ) : (
      '—'
    ),
  ];
  const dateField = (value: string, set: (date: string) => void) => (
    <Input
      aria-label="债务数据日期"
      type="date"
      style={{ width: 154 }}
      max={input.asOf}
      value={value}
      onChange={(e) => set(e.target.value)}
    />
  );
  const basisField = (value: string, set: (basis: string) => void) => (
    <Input
      aria-label="债务依据"
      value={value}
      placeholder={isYtm ? '债券及收益率来源' : '评级对象及来源'}
      onChange={(e) => set(e.target.value)}
    />
  );
  const categoryField = (
    value: RatingClass | undefined,
    set: (category: RatingClass) => void,
  ) => (
    <Select
      aria-label="企业类别"
      placeholder="请选择"
      style={{ width: 174 }}
      value={value}
      options={choices(categories)}
      onChange={set}
    />
  );
  function cells(): Cell[] {
    if (isYtm)
      return [
        [
          '长期美元债 YTM',
          <InputNumber<number>
            aria-label="债券到期收益率"
            style={{ width: 130 }}
            value={
              ytm.rate === null
                ? null
                : Number((ytm.rate * 100).toPrecision(14))
            }
            onChange={(n) => setYtm({ rate: n === null ? null : n / 100 })}
            suffix="%"
          />,
        ],
        ['收益率日期', dateField(ytm.date, (date) => setYtm({ date }))],
        [
          '代表性债券及依据',
          basisField(ytm.basis, (basis) => setYtm({ basis })),
        ],
      ];
    if (!isSynthetic) {
      const bands = table ? Object.values(table).flatMap((t) => t.bands) : [];
      const symbols = [
        ...new Set(
          bands.map((b) => ratingSymbol(b, actual.agency)).filter(Boolean),
        ),
      ].reverse();
      const rows: Cell[] = [
        [
          '机构',
          <Select
            aria-label="评级机构"
            value={actual.agency}
            options={choices({ 'S&P': 'S&P', 'Moody’s': 'Moody’s' })}
            onChange={(agency) =>
              setActual({ agency, symbol: '', category: undefined })
            }
          />,
        ],
        [
          '长期评级对象',
          <Select
            aria-label="评级对象"
            value={actual.subject}
            options={choices({ issuer: '发行人', bond: '债项' })}
            onChange={(subject) => setActual({ subject })}
          />,
        ],
        [
          '长期评级',
          <Select
            aria-label="实际评级"
            virtual={false}
            placeholder="选择评级"
            style={{ width: 104 }}
            value={actual.symbol || undefined}
            options={symbols.map((value) => ({ value, label: value }))}
            onChange={(symbol) => setActual({ symbol, category: undefined })}
          />,
        ],
        ['评级日期', dateField(actual.date, (date) => setActual({ date }))],
        ['依据', basisField(actual.basis, (basis) => setActual({ basis }))],
      ];
      if (
        new Set(
          bands
            .filter((b) => ratingSymbol(b, actual.agency) === actual.symbol)
            .map((b) => b.spread),
        ).size > 1
      )
        rows.push([
          '适用类别',
          categoryField(actual.category, (category) => setActual({ category })),
        ]);
      return [...rows, spread];
    }
    const sources = ref?.sources ?? [];
    const next =
      table && r.ratingClass && band
        ? table[r.ratingClass].bands.find((b) => b.lower > band.lower)
        : undefined;
    return [
      [
        '企业类别',
        categoryField(synthetic.category, (category) =>
          onChange({ ...draft, synthetic: { category } }),
        ),
      ],
      ['调整后 EBIT', fmt(adjustment.adjusted)],
      [
        '利息费用',
        <Tooltip
          title={
            <>
              <div>
                报表费用 {fmt(ref?.value)}{' '}
                百万美元，已含融资租赁利息不重复计入。资本化利息未加回，保障倍数可能偏高。
              </div>
              {sources.map((x, i) => (
                <div key={i}>
                  <a
                    style={{ color: 'white', textDecoration: 'underline' }}
                    target="_blank"
                    rel="noreferrer"
                    href={x.url}
                  >
                    {x.concept} · {x.filed}
                  </a>
                  <div>
                    {x.start} 至 {x.end} {fmt(x.val / 1e6)}
                  </div>
                </div>
              ))}
              {adjustment.leaseStatus === 'reconciled' && (
                <div>
                  租赁利息增量 {fmt(adjustment.effects?.interestChange)}
                </div>
              )}
            </>
          }
        >
          <span style={{ cursor: 'help', borderBottom: '1px dotted' }}>
            {fmt(r.interestExpense)}
          </span>
        </Tooltip>,
      ],
      [
        '利息保障倍数',
        r.interestCoverage === null ? '—' : fmt(r.interestCoverage) + '×',
      ],
      [
        '合成评级（估算）',
        band ? (
          <Tooltip
            title={
              'ICR ≥ ' +
              band.lower +
              (next ? ' 且 < ' + next.lower : '') +
              '，原表上限 ' +
              band.upper
            }
          >
            {band.rating}
          </Tooltip>
        ) : (
          '—'
        ),
      ],
      spread,
    ];
  }
  const row = cells();
  const selected = isSynthetic ? synthetic : actual;
  return (
    <Flex vertical gap={12} data-testid="debt-cost">
      <Flex gap={12} wrap align="center">
        <Text strong>债务资本成本</Text>
        <Select
          aria-label="债务成本计算方式"
          style={{ width: 177 }}
          value={method}
          options={choices(methods)}
          onChange={(method: DebtMethod) => onChange({ ...draft, method })}
        />
        <Text type="secondary">
          {isYtm
            ? 'Kd = YTM'
            : (isSynthetic ? 'ICR = EBIT / 利息费用 · ' : '') +
              'Kd = Rf + 违约利差'}{' '}
          · 税后 Kd = Kd × (1 − 税盾率)
        </Text>
      </Flex>
      {!isYtm && (
        <Flex gap={12} align="center" wrap>
          {isSynthetic && (
            <>
              <Text type="secondary">
                {period
                  ? kind +
                    ' ' +
                    period.start +
                    ' 至 ' +
                    period.end +
                    ' · 百万美元'
                  : '暂无可用基期'}
              </Text>
              <Tooltip title="根据 SIC 及股权市值参考 50 亿美元分界，高风险公司请自行确认类别">
                <Text type="secondary">
                  {suggestion
                    ? '参考类别 · ' + categories[suggestion]
                    : '请按企业性质和风险确认类别'}
                </Text>
              </Tooltip>
            </>
          )}
          {ratings?.data && (
            <Tooltip title={ratings.version + ' · ' + ratings.fetchedAt}>
              <a target="_blank" rel="noreferrer" href={ratings.source.url}>
                Damodaran {ratings.dataDate}
                {ratings.status === 'stale' ? ' · 过期' : ''}
              </a>
            </Tooltip>
          )}
        </Flex>
      )}
      <Table
        size="small"
        pagination={false}
        scroll={{ x: row.length * 153 }}
        dataSource={[{ key: 'debt' }]}
        columns={row.map(([title, node]) => ({
          title,
          key: title,
          align: 'center',
          render: () => node,
        }))}
      />
      {!pending && r.approvalKey && (
        <Flex gap={12} align="center" wrap>
          {r.distressed && (
            <Checkbox
              checked={synthetic.distress === r.approvalKey}
              onChange={(e) =>
                onChange({
                  ...draft,
                  synthetic: {
                    ...synthetic,
                    approval: undefined,
                    distress: e.target.checked ? r.approvalKey! : undefined,
                  },
                })
              }
            >
              确认困境企业适用性
            </Checkbox>
          )}
          <Checkbox
            disabled={r.distressed && synthetic.distress !== r.approvalKey}
            checked={selected.approval === r.approvalKey}
            onChange={(e) => {
              const approval = e.target.checked ? r.approvalKey! : undefined;
              onChange(
                isSynthetic
                  ? { ...draft, synthetic: { ...synthetic, approval } }
                  : { ...draft, actual: { ...actual, approval } },
              );
            }}
          >
            {ratings?.status === 'stale'
              ? '确认采用过期版本利差'
              : '确认采用参考利差'}
          </Checkbox>
        </Flex>
      )}
      {!pending &&
        r.issues
          .filter((x) => x !== '请确认采用参考利差')
          .map((issue) => (
            <Text key={issue} type="warning">
              {issue}
            </Text>
          ))}
      <Flex justify="space-around" gap={12} wrap>
        <Text strong>税前 Kd {pending ? '—' : percent(r.preTaxKd)}</Text>
        <Text strong>税后 Kd {pending ? '—' : percent(r.afterTaxKd)}</Text>
      </Flex>
    </Flex>
  );
}
