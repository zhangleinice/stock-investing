import {
  Checkbox,
  Flex,
  Input,
  InputNumber,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type {
  SecurityDraft,
  SpecialDraft,
  WaccResult,
} from '@company-research/shared';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';
const names = {
  mandatory: '强制可转换优先股',
  permanent: '永久优先股',
  convertibleBond: '可转换债券',
  unresolved: '条款待核准',
};
const pct = (x: number | null) => (x == null ? '—' : valuationPercent(x * 100));
export function Securities({
  result: r,
  update,
}: {
  result: WaccResult;
  update: (s: SpecialDraft) => void;
}) {
  const { key, error, confirmed } = r.securities;
  const prices = r.inputs.special?.prices ?? {};
  const edit = (id: string, v: SecurityDraft) =>
    update({ prices: { ...prices, [id]: { ...prices[id], ...v } } });
  const rows = r.securityResults;
  const mandatory = rows.some((x) => x.security.kind === 'mandatory');
  return (
    <>
      <Typography.Text strong>优先股及可转换证券</Typography.Text>
      <Table
        size="small"
        pagination={false}
        rowKey={(x) => x.security.id}
        dataSource={rows}
        scroll={{ x: 850 }}
        columns={[
          {
            title: '证券 · 来源',
            render: (_, { security: s }) => (
              <Tooltip
                title={
                  <>
                    {s.title}
                    <br />
                    数量基准 {s.quantityDate} · 名义股息率 {pct(s.rate)}
                    <br />
                    每份对应 {s.ratio ?? '—'} 股 · 清算额 {fmt(s.liquidation)} ·
                    年股息 {s.annualDividend ?? '—'}
                    <br />
                    {s.conversion && (
                      <>
                        预计 {s.conversion.date} 转换，每底层股{' '}
                        {s.conversion.min}–{s.conversion.max} 股{' '}
                        {s.conversion.underlying} 类。{s.conversion.terms}
                      </>
                    )}
                    {s.cappedCall}
                  </>
                }
              >
                <span>
                  {s.ticker} {names[s.kind]}
                  <br />
                  {s.sources.map((x) => (
                    <a
                      key={x.url}
                      href={x.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      SEC {x.filed}{' '}
                    </a>
                  ))}
                </span>
              </Tooltip>
            ),
          },
          {
            title: '数量（百万份）',
            render: (_, { security: s }) =>
              s.kind === 'convertibleBond' ? (
                '整券'
              ) : s.outstanding != null ? (
                s.outstanding
              ) : (
                <Flex vertical>
                  <InputNumber
                    aria-label={s.id + '数量'}
                    style={{ width: 120 }}
                    value={prices[s.id]?.quantity}
                    placeholder={String(s.issued ?? '待核实')}
                    onChange={(quantity) => edit(s.id, { quantity })}
                  />
                  {s.issued != null
                    ? '发行量 ' +
                      s.issued +
                      (confirmed ? ' · 已确认' : ' · 待核实')
                    : '需提供依据'}
                </Flex>
              ),
          },
          {
            title: '单价（美元）/ 整券市值（百万）',
            render: (_, { security: s }) => (
              <InputNumber
                aria-label={s.id + '报价'}
                value={prices[s.id]?.price}
                onChange={(price) => edit(s.id, { price })}
              />
            ),
          },
          { title: '市值（百万）', render: (_, x) => fmt(x.value) },
          { title: '权益成本', render: (_, x) => pct(x.cost) },
          { title: '权益权重', render: (_, x) => pct(x.weight) },
        ]}
      />
      {rows.map(({ security: s, split }) => {
        const q = prices[s.id] ?? {};
        const bond = s.kind === 'convertibleBond';
        const missing = s.kind === 'permanent' && s.annualDividend == null;
        return (
          <Flex key={s.id} wrap gap={8} align="center">
            {missing && (
              <>
                每份年度股息
                <InputNumber
                  value={q.dividend}
                  onChange={(dividend) => edit(s.id, { dividend })}
                />
              </>
            )}
            {bond && (
              <>
                {s.ticker} 纯债收益率
                <InputNumber
                  suffix="%"
                  value={q.yieldRate == null ? null : q.yieldRate * 100}
                  onChange={(v) =>
                    edit(s.id, { yieldRate: v == null ? null : v / 100 })
                  }
                />
                {!s.bondTerms && (
                  <>
                    已含账面额
                    <InputNumber
                      value={q.includedBook}
                      onChange={(includedBook) => edit(s.id, { includedBook })}
                    />
                    {r.debtMethod === 'discounted' && (
                      <>
                        已含利息
                        <InputNumber
                          value={q.includedInterest}
                          onChange={(includedInterest) =>
                            edit(s.id, { includedInterest })
                          }
                        />
                      </>
                    )}
                    <Input
                      style={{ maxWidth: 320 }}
                      value={q.schedule}
                      placeholder="本息（百万） YYYY-MM-DD 金额；…"
                      onChange={(e) => edit(s.id, { schedule: e.target.value })}
                    />
                  </>
                )}
                纯债 {fmt(split?.debt)} · 转换权 {fmt(split?.option)}
              </>
            )}
            {(bond ||
              missing ||
              (s.outstanding == null && (!s.issued || q.quantity != null))) && (
              <Input
                style={{ maxWidth: 260 }}
                value={q.basis}
                placeholder={s.ticker + ' 采用依据'}
                onChange={(e) => edit(s.id, { basis: e.target.value })}
              />
            )}
          </Flex>
        );
      })}
      <Flex wrap gap={8}>
        {r.warnings.map((x) => (
          <a key={x.url} href={x.url} target="_blank" rel="noreferrer">
            季后融资 {x.filed} · {x.amount}
          </a>
        ))}
      </Flex>
      <Typography.Text type="secondary">
        股数与债务可能早于报价日，季后融资不自动叠加。
        {rows.some((x) => x.security.kind === 'convertibleBond')
          ? '仅限已确认普通可转债，按公共价格日填整券含息市值和剩余合同本息，核实原债务已包含整券。'
          : ''}
        {mandatory ? '转换及封顶看涨期权可能影响实际稀释。' : ''}
      </Typography.Text>
      <Checkbox
        disabled={!!error}
        checked={confirmed && !error}
        onChange={(e) =>
          update({ prices, confirmation: e.target.checked ? key : undefined })
        }
      >
        已核实在外量（未补充时沿用发行量）、条款和跨期债务范围，
        {mandatory ? '确认采用权益成本近似' : '确认采用上述估算'}
      </Checkbox>
    </>
  );
}
