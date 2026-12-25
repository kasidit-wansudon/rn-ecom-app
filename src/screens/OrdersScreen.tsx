import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { Pressable } from 'react-native';
import type { Order } from '../../server/contract';
import { api, messageOf } from '../api';
import { baht } from '../theme';
import { Card, Empty, Loading, Notice, Page, Row, T } from '../ui';

const LABEL: Record<Order['status'], string> = {
  pending: 'Waiting for payment', confirmed: 'Being packed', shipped: 'On its way', delivered: 'Delivered', cancelled: 'Cancelled',
};

export function OrdersScreen() {
  const navigation = useNavigation();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => {
    api.orders().then((list) => { setOrders(list); setProblem(null); }, (error) => setProblem(messageOf(error)));
  }, []);
  useFocusEffect(load);

  return (
    <Page>
      {problem && <Notice action={{ title: 'Try again', onPress: load }}>{problem}</Notice>}
      {!orders && !problem && <Loading />}
      {orders?.length === 0 && <Empty title="You have not ordered anything yet." />}
      {orders?.map((order) => (
        <Pressable key={order.id} accessibilityRole="button" accessibilityLabel={`Order ${order.number}, ${LABEL[order.status]}`} onPress={() => navigation.navigate('Order', { id: order.id })}>
          <Card>
            <Row><T bold>{order.number}</T><T>{baht(order.total)}</T></Row>
            <Row>
              <T size={15} tone="muted">{new Date(order.createdAt).toLocaleDateString()}</T>
              <T size={15} tone={order.status === 'pending' ? 'warning' : order.status === 'cancelled' ? 'muted' : 'good'}>{LABEL[order.status]}</T>
            </Row>
          </Card>
        </Pressable>
      ))}
    </Page>
  );
}
