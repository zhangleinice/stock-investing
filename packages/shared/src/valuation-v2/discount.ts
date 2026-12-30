import {
  completeForecast,
  explicitRate,
  finiteRate,
  terminalValue,
  type StableAssumptions,
  type TerminalInput,
} from './terminal.js';

export function prepareDiscount(input: TerminalInput) {
  const wacc = explicitRate(input.capital);
  const rows = completeForecast(input)
    ? input.forecast.rows.map(({ yearIndex, fcff }) => {
        const df = wacc === null ? null : (1 + wacc) ** -yearIndex;
        const factor = finiteRate(df) && df > 0 ? df : null;
        const pv = factor === null ? null : factor * fcff;
        return {
          yearIndex,
          fcff,
          wacc,
          factor,
          presentValue: finiteRate(pv) ? pv : null,
        };
      })
    : [];
  const factor = rows.at(-1)?.factor;
  const sum = rows.length
    ? rows.reduce((total, y) => total + (y.presentValue ?? NaN), 0)
    : null;
  const explicitPV = finiteRate(sum) ? sum : null;
  return (stable: StableAssumptions) => {
    const terminal = terminalValue(input, stable);
    const pv =
      terminal.terminalValue !== null && factor
        ? terminal.terminalValue * factor
        : null;
    const terminalPV = finiteRate(pv) ? pv : null;
    const total =
      explicitPV !== null && terminalPV !== null
        ? explicitPV + terminalPV
        : null;
    const operatingAssetValue = finiteRate(total) ? total : null;
    const share =
      operatingAssetValue !== null &&
      operatingAssetValue > 0 &&
      terminalPV !== null
        ? terminalPV / operatingAssetValue
        : null;
    const issue =
      wacc === null
        ? '显性 WACC 尚未核准，暂不折现。'
        : rows.length &&
            (explicitPV === null ||
              (terminal.terminalValue !== null && operatingAssetValue === null))
          ? '现值超出计算范围。'
          : '';
    return {
      terminal,
      rows,
      explicitPV,
      terminalPV,
      operatingAssetValue,
      terminalShare: finiteRate(share) ? share : null,
      estimated: input.capital.estimated,
      issue,
      inputs: { ...input, stable },
      formulaVersion: 'terminal-v1',
      status:
        operatingAssetValue !== null
          ? 'ready'
          : input.capital.status === 'review'
            ? 'review'
            : terminal.status !== 'ready'
              ? terminal.status
              : rows.length && wacc !== null
                ? 'invalid'
                : 'pending',
    } as const;
  };
}
export function operatingAssets(
  input: TerminalInput,
  stable: StableAssumptions,
) {
  return prepareDiscount(input)(stable);
}
export type OperatingAssetResult = ReturnType<typeof operatingAssets>;
export type DiscountYear = OperatingAssetResult['rows'][number];
