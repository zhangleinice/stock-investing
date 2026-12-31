import { Table, Typography } from 'antd';
import type { ReactNode } from 'react';
const { Text } = Typography;
export function AmountRow({
  cells,
  prominent,
}: {
  prominent?: boolean;
  cells: [string, ReactNode, number?][];
}) {
  return (
    <Table
      size="small"
      pagination={false}
      tableLayout="fixed"
      scroll={{ x: cells.reduce((sum, [, , width = 170]) => sum + width, 0) }}
      rowKey={() => 'amounts'}
      dataSource={[{}]}
      columns={cells.map(([title, value, width]) => ({
        title,
        key: title,
        width,
        align: 'center',
        render: () =>
          prominent ? (
            <Text strong style={{ fontSize: 18 }}>
              {value}
            </Text>
          ) : (
            value
          ),
      }))}
    />
  );
}
