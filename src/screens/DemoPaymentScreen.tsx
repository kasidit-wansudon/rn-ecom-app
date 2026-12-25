import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { useState } from 'react';
import { api, messageOf } from '../api';
import { baht } from '../theme';
import { Button, Notice, Page, T } from '../ui';

/** Stands where Stripe's payment sheet opens in the real shop. */
export function DemoPaymentScreen({ route }: StaticScreenProps<{ clientSecret: string; total: number }>) {
  const { clientSecret, total } = route.params;
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const pay = async (method: 'card' | 'promptpay', approve = true) => {
    setBusy(true);
    setProblem(null);
    try {
      await api.demoPay(clientSecret, method, approve);
      navigation.goBack();
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  };
  return (
    <Page>
      <T>This server has no Stripe key, so nothing here moves real money. With a key, Stripe's payment sheet opens instead.</T>
      <T bold size={32} style={{ textAlign: 'center' }}>{baht(total)}</T>
      {problem && <Notice>{problem}</Notice>}
      <Button title="Pay by card" busy={busy} onPress={() => void pay('card')} />
      <Button title="Pay with PromptPay" busy={busy} onPress={() => void pay('promptpay')} />
      <Button quiet title="Use a card that is declined" disabled={busy} onPress={() => void pay('card', false)} />
    </Page>
  );
}
