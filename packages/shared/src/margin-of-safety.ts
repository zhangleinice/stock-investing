/** Percent input (30 means 30%); preserve raw precision until presentation. */
export function targetBuyPrice(
  fairValue: number | null,
  marginPercent: number | null,
): number | null {
  if (
    fairValue === null ||
    !Number.isFinite(fairValue) ||
    fairValue <= 0 ||
    marginPercent === null ||
    !Number.isFinite(marginPercent) ||
    marginPercent < 0 ||
    marginPercent >= 100
  )
    return null;
  const value = fairValue * (1 - marginPercent / 100);
  return Number.isFinite(value) ? value : null;
}

/** V2 uses the unrounded value per share. The target is in percent, the implied margin is a ratio. */
export function safetyMargin(
  intrinsic: number | null,
  price: number | null,
  targetPercent: number | null,
) {
  const validPrice =
    price !== null && Number.isFinite(price) && price > 0 ? price : null;
  const implied =
    validPrice !== null &&
    intrinsic !== null &&
    Number.isFinite(intrinsic) &&
    intrinsic > 0
      ? 1 - validPrice / intrinsic
      : null;
  return {
    price: validPrice,
    impliedMargin:
      implied !== null && Number.isFinite(implied * 100) ? implied : null,
    referencePrice: targetBuyPrice(intrinsic, targetPercent),
    invalidTarget:
      targetPercent !== null &&
      (!Number.isFinite(targetPercent) ||
        targetPercent < 0 ||
        targetPercent >= 100),
  };
}
