import type { Order, PaymentStart } from '../server/contract';
import { ShownError } from './api';

/** Stripe's payment sheet exists for iOS and Android. The web build is for looking at the demo. */
export async function openStripeSheet(_payment: PaymentStart, _order: Order): Promise<void> {
  throw new ShownError('Please pay in the app on your phone');
}

export function useStripeLinks(): void {}
