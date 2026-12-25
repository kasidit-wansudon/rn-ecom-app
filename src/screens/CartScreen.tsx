import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { refreshCart, setQuantity, syncCart, useCart, visibleCart } from '../cart';
import { baht } from '../theme';
import { Button, Card, Empty, Notice, Page, Picture, Row, Stepper, Sums, T } from '../ui';

export function CartScreen() {
  const navigation = useNavigation();
  const state = useCart();
  const { lines, ...sums } = visibleCart(state);
  useFocusEffect(useCallback(() => void refreshCart(), []));

  const short = lines.some((line) => line.qty > line.stock);
  const notices = (
    <>
      {state.offline && <Notice action={{ title: 'Try now', onPress: () => void syncCart() }}>No connection. Your changes are kept and sent later.</Notice>}
      {state.problem && <Notice>{state.problem}</Notice>}
    </>
  );
  if (lines.length === 0) {
    return (
      <Page>
        {notices}
        <Empty title="Your cart is empty."><Button quiet title="Look around" onPress={() => navigation.navigate('Tabs', { screen: 'Shop' })} /></Empty>
      </Page>
    );
  }
  return (
    <Page
      footer={
        <>
          <Sums {...sums} />
          <Button title="Check out" disabled={short || state.offline} onPress={() => navigation.navigate('Checkout')} />
        </>
      }
    >
      {notices}
      {lines.map((line) => (
        <Card key={line.productId}>
          <View style={styles.line}>
            <Picture path={line.image} style={styles.picture} />
            <View style={styles.text}>
              <Row><T bold style={styles.name}>{line.name}</T><T>{baht(line.price * line.qty)}</T></Row>
              {line.qty > line.stock && <T size={14} tone="warning">{line.stock ? `Only ${line.stock} left` : 'Sold out, please remove it'}</T>}
              <Stepper name={line.name} qty={line.qty} max={line.stock} onChange={(qty) => setQuantity(line, qty > line.stock ? line.stock : qty)} />
            </View>
          </View>
        </Card>
      ))}
    </Page>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: 14 },
  picture: { width: 84, height: 84, borderRadius: 6 },
  text: { flex: 1, gap: 6 },
  name: { flex: 1 },
});
