import { HttpError } from '../app/errors.js';

let inspections = 0;

/** Bound the number of concurrent Git inspections across both source endpoints. */
export async function withCheckoutSlot<T>(inspect: () => Promise<T>): Promise<T> {
  if (inspections >= 4) throw new HttpError(503, 'checkout_busy');
  inspections++;
  try {
    return await inspect();
  } finally {
    inspections--;
  }
}
