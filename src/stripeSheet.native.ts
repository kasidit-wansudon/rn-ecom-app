import { handleURLCallback, initPaymentSheet, initStripe, PaymentSheetError, presentPaymentSheet } from '@stripe/stripe-react-native';
import { useEffect } from 'react';
import { Linking } from 'react-native';
import type { Order, PaymentStart } from '../server/contract';
import { ShownError } from './api';

const SCHEME = 'rnecomapp'; // the same as in app.json

/** Resolves when the sheet is gone, however it ended. The server knows whether money has moved. */
export async function openStripeSheet(payment: PaymentStart, order: Order): Promise<void> {
  await initStripe({ publishableKey: payment.publishableKey, urlScheme: SCHEME });
  const { error } = await initPaymentSheet({
    merchantDisplayName: 'Pottery shop',
    paymentIntentClientSecret: payment.clientSecret,
    returnURL: `${SCHEME}://stripe`,
    defaultBillingDetails: { name: order.address.name, phone: order.address.phone },
  });
  if (error) throw new ShownError(error.message);
  const result = await presentPaymentSheet();
  if (result.error && result.error.code !== PaymentSheetError.Canceled) throw new ShownError(result.error.message);
}

/** Banks and wallets send the customer back with a link that belongs to Stripe. */
export function useStripeLinks(): void {
  useEffect(() => {
    const pass = (url?: string | null) => void (url && handleURLCallback(url));
    void Linking.getInitialURL().then(pass);
    const subscription = Linking.addEventListener('url', ({ url }) => pass(url));
    return () => subscription.remove();
  }, []);
}
