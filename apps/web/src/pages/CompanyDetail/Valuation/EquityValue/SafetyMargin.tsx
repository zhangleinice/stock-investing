import { useState } from 'react';
import { Divider, Flex, InputNumber, Tooltip, Typography } from 'antd';
import { safetyMargin, type intrinsicValue } from '@company-research/shared';
import { line } from '../capital-fields.js';
import {
  valuationNumber as fmt,
  valuationPercent,
} from '../utils/valuation-format.js';

const { Text } = Typography;
export function SafetyMargin({
  result,
  priceDate,
  pending,
}: {
  result: ReturnType<typeof intrinsicValue>;
  priceDate?: string;
  pending: boolean;
}) {
  const [targetPercent, setTargetPercent] = useState<number | null>(null);
  if (pending) return null;
  const { perShare, quote, target } = result;
  const date = priceDate ?? quote?.priceDate;
  const estimated = quote?.kind === 'estimate';
  const usable =
    quote &&
    date &&
    quote.priceDate === date &&
    (!estimated || quote.basis.trim()) &&
    (!target?.estimateRequired || estimated);
  const { price, impliedMargin, referencePrice, invalidTarget } = safetyMargin(
    perShare,
    usable ? quote.price : null,
    targetPercent,
  );
  return (
    <>
      <Divider />
      <Flex vertical gap={12}>
        <Flex align="center" gap={12} wrap>
          <Text strong>安全边际</Text>
          <Text type="secondary">
            当前安全边际 = 1 − 当前股价 ÷ 每股内在价值
          </Text>
          <Tooltip
            title={
              estimated
                ? quote.basis
                : '沿用资本结构中该股类的价格和统一价格日。'
            }
          >
            <Text type="secondary" data-testid="margin-quote">
              {target?.label || '—'} · {date || '—'}
              {estimated ? ' · 估算价' : ''}
            </Text>
          </Tooltip>
        </Flex>
        {line([
          [
            '当前股价（美元）',
            <span data-testid="margin-price">{fmt(price)}</span>,
          ],
          ['每股内在价值（美元）', <Text strong>{fmt(perShare)}</Text>],
          [
            '当前安全边际',
            <Text strong data-testid="implied-margin">
              {impliedMargin === null
                ? '—'
                : valuationPercent(impliedMargin * 100)}
            </Text>,
          ],
          [
            '目标安全边际',
            <InputNumber<number>
              aria-label="目标安全边际"
              value={targetPercent}
              suffix="%"
              style={{ width: 116 }}
              status={invalidTarget ? 'error' : undefined}
              onChange={setTargetPercent}
            />,
          ],
          [
            '目标参考价格（美元）',
            <Tooltip title="每股内在价值 ×（1 − 目标安全边际），使用未舍入的每股价值计算。">
              <Text strong data-testid="reference-price">
                {fmt(referencePrice)}
              </Text>
            </Tooltip>,
          ],
        ])}
        {invalidTarget && (
          <Text type="warning">目标安全边际须大于等于 0% 且小于 100%。</Text>
        )}
        {perShare !== null && perShare <= 0 && (
          <Text type="secondary">
            每股内在价值非正，安全边际和目标参考价格不适用。
          </Text>
        )}
      </Flex>
    </>
  );
}
