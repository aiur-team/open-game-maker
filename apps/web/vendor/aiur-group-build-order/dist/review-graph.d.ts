import type { OrderReview } from './review.js';
type Ticket = OrderReview['tickets'][number];
type Open = (ticket: Ticket, origin: HTMLElement) => void;
/** @internal */
export declare function diagram(source: OrderReview, open?: Open): HTMLDivElement;
export {};
