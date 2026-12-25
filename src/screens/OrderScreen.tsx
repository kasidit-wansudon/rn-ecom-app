import { useFocusEffect, useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Order, OrderStatus } from '../../server/contract';
import { api, messageOf } from '../api';
import { openStripeSheet } from '../stripeSheet';
import { baht } from '../theme';
import { Button, Card, Loading, Notice, Page, Row, Sums, T } from '../ui';

const STEPS: [OrderStatus, string][] = [['pending', 'Ordered'], ['confirmed', 'Paid'], ['shipped', 'On its way'], ['delivered', 'Delivered']];
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });

export function OrderScreen({ route }: StaticScreenProps<{ id: number; payNow?: boolean; notice?: string }>) {
  const { id, payNow } = route.params;
  const navigation = useNavigation();
  const [order, setOrder] = useState<Order | null>(null);
  const [notice, setNotice] = useState(route.params.notice ?? null);
  const [busy, setBusy] = useState(false);
  const opened = useRef(!payNow);

  /** An open order asks Stripe through the server, so coming back from the payment shows the result at once. */
  const refresh = useCallback(async () => {
    const latest = await api.order(id);
    const result = latest.status === 'pending' ? await api.confirmPayment(id).catch(() => latest) : latest;
    setOrder(result);
    return result;
  }, [id]);

  const act = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      await refresh().catch(() => {});
      setNotice(messageOf(error));
    }
    setBusy(false);
  }, [refresh]);

  const pay = useCallback((current: Order) => act(async () => {
    const payment = await api.startPayment(id);
    if (payment.provider === 'demo') return navigation.navigate('DemoPayment', { clientSecret: payment.clientSecret, total: current.total });
    await openStripeSheet(payment, current);
    await refresh();
  }), [act, id, navigation, refresh]);

  useFocusEffect(useCallback(() => {
    let here = true;
    refresh().then((current) => {
      if (!here || opened.current || current.status !== 'pending') return;
      opened.current = true;
      void pay(current);
    }, (error) => setNotice(messageOf(error)));
    return () => {
      here = false;
    };
  }, [refresh, pay]));

  if (!order) return <Page>{notice ? <Notice action={{ title: 'Try again', onPress: () => void act(refresh) }}>{notice}</Notice> : <Loading />}</Page>;

  const reached = (status: OrderStatus) => order.history.find((step) => step.status === status)?.at;
  const { address } = order;
  return (
    <Page
      footer={order.status === 'pending' && (
        <>
          <Button title={`Pay ${baht(order.total)}`} busy={busy} onPress={() => void pay(order)} />
          <Button quiet title="Cancel order" disabled={busy} onPress={() => void act(async () => setOrder(await api.cancelOrder(id)))} />
        </>
      )}
    >
      {notice && <Notice>{notice}</Notice>}
      <T bold size={24} accessibilityRole="header">{order.number}</T>
      {order.status === 'pending' && <T tone="warning">{`Not paid yet. We hold the goods until ${time(order.payBefore)}.`}</T>}
      {order.status === 'cancelled' ? (
        <T tone="warning">{order.paymentStatus === 'refunded' ? 'Cancelled. Your payment was sent back.' : 'Cancelled. Nothing was charged.'}</T>
      ) : (
        <Card>
          {STEPS.map(([status, title]) => {
            const at = reached(status);
            return (
              <Row key={status}>
                <View style={styles.step}>
                  <T tone={at ? 'good' : 'muted'}>{at ? '●' : '○'}</T>
                  <T bold={!!at} tone={at ? 'text' : 'muted'}>{title}</T>
                </View>
                {at && <T size={14} tone="muted">{`${day(at)}, ${time(at)}`}</T>}
              </Row>
            );
          })}
        </Card>
      )}
      <Card>
        {order.items.map((item) => <Row key={item.productId}><T style={styles.fill}>{`${item.qty} × ${item.name}`}</T><T>{baht(item.unitPrice * item.qty)}</T></Row>)}
        <Sums {...order} />
        {order.paymentMethod && <T size={14} tone="muted">{`Paid with ${order.paymentMethod === 'promptpay' ? 'PromptPay' : order.paymentMethod}`}</T>}
      </Card>
      <Card>
        <T bold>{address.name}</T>
        <T tone="muted">{`${address.line}\n${address.district}, ${address.province} ${address.postcode}\n${address.phone}`}</T>
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, step: { flexDirection: 'row', gap: 10, alignItems: 'center' } });
