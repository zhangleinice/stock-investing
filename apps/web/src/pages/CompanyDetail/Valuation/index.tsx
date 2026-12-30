import { Flex } from 'antd';
import { PersonalReflection } from './PersonalReflection.js';
import type { FinancialPeriod } from '@company-research/shared';
import { BaseFinancials } from './BaseFinancials/index.js';

export function IntrinsicValuation({
  cik,
  latest,
  revision = 0,
}: {
  cik: string;
  latest?: FinancialPeriod;
  revision?: number;
}) {
  return (
    <Flex vertical gap={16}>
      <BaseFinancials key={cik} cik={cik} latest={latest} revision={revision} />
      <PersonalReflection />
    </Flex>
  );
}
