import type { ReactNode } from 'react';
import { InputNumber, Table } from 'antd';
type Rate = number | null;
export function line(cells: [string, ReactNode][]) {
  return (
    <Table
      size="small"
      pagination={false}
      scroll={{ x: cells.length * 160 }}
      dataSource={[{ key: 1 }]}
      columns={cells.map(([title, value]) => ({
        key: title,
        title,
        align: 'center',
        render: () => value,
      }))}
    />
  );
}
export function field(
  label: string,
  value: Rate,
  onChange: (x: Rate) => void,
  percent = false,
) {
  return (
    <InputNumber<number>
      aria-label={label}
      style={{ width: 116 }}
      value={
        value === null
          ? null
          : percent
            ? Number((100 * value).toPrecision(14))
            : value
      }
      suffix={percent ? '%' : undefined}
      onChange={(v) => onChange(v === null ? null : percent ? v / 100 : v)}
    />
  );
}
