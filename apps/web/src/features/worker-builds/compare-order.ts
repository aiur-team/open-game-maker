import type * as Package from '@aiur/group-build-order/compareOrder';

export type { OrderReader, RankedOrder } from '@aiur/group-build-order/compareOrder';
export type CompareOrder = typeof Package.compareOrder;
export type OrderResult = ReturnType<CompareOrder>;

/** Aiur's comparison is loaded only for the view that uses it. */
export const loadCompareOrder = async (): Promise<CompareOrder> =>
  (await import('@aiur/group-build-order/compareOrder')).compareOrder;
