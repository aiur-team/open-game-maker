import type * as Package from '@aiur/group-build-order/compareOrder';

export type { OrderReader, RankedOrder } from '@aiur/group-build-order/compareOrder';
export type OrderPackage = Pick<typeof Package, 'compareOrder' | 'summarizePrerequisites'>;
export type CompareOrder = OrderPackage['compareOrder'];
export type OrderResult = ReturnType<CompareOrder>;

/** Aiur's comparison is loaded only for the view that uses it. */
export const loadOrderPackage = async (): Promise<OrderPackage> => import('@aiur/group-build-order/compareOrder');
