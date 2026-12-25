import { StackActions, useNavigation } from '@react-navigation/native';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { checkAddress, type Address } from '../../server/contract';
import { forgetAddress, rememberAddress, useAddresses } from '../addresses';
import { api, ApiError, messageOf, NoAnswer } from '../api';
import { refreshCart, syncCart, useCart, visibleCart } from '../cart';
import { baht, useTheme } from '../theme';
import { Button, Card, Empty, Field, Notice, Page, Row, Sums, T } from '../ui';

const BLANK: Address = { name: '', phone: '', line: '', district: '', province: '', postcode: '' };
const FIELDS: [keyof Address, string, object][] = [
  ['name', 'Name', { autoComplete: 'name', textContentType: 'name' }],
  ['phone', 'Phone', { autoComplete: 'tel', keyboardType: 'phone-pad' }],
  ['line', 'House number, street', { autoComplete: 'street-address' }],
  ['district', 'District', {}],
  ['province', 'Province', {}],
  ['postcode', 'Postcode', { autoComplete: 'postal-code', keyboardType: 'number-pad', maxLength: 5 }],
];

// It only has to differ from the other checkouts of the same guest, nobody can do anything by guessing it.
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(12, '0')}`;

export function CheckoutScreen() {
  const theme = useTheme();
  const navigation = useNavigation();
  const { lines, ...sums } = visibleCart(useCart());
  const addresses = useAddresses((state) => state.addresses);
  const [chosen, setChosen] = useState<Address | null>(addresses[0] ?? null);
  const [form, setForm] = useState(BLANK);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // One key for this visit. If an answer gets lost, trying again finds the order instead of making another.
  const key = useRef(newKey());

  const address = chosen ?? form;
  const problems = checked && !chosen ? checkAddress(form) : {};

  async function place() {
    setChecked(true);
    if (Object.keys(checkAddress(address)).length) return;
    setBusy(true);
    setNotice(null);
    try {
      await syncCart();
      if (Object.keys(useCart.getState().wishes).length) throw new NoAnswer();
      const order = await api.placeOrder(key.current, address, sums.total);
      rememberAddress(address);
      void refreshCart();
      navigation.dispatch(StackActions.replace('Order', { id: order.id, payNow: true }));
    } catch (error) {
      if (error instanceof ApiError && error.body.code === 'already_ordered') {
        void refreshCart();
        navigation.dispatch(StackActions.replace('Order', { id: error.body.orderId!, notice: error.message }));
        return;
      }
      if (error instanceof ApiError) await refreshCart();
      setNotice(error instanceof NoAnswer ? 'No answer from the shop. Try again, you will not order twice.' : messageOf(error));
      setBusy(false);
    }
  }

  if (lines.length === 0 && !busy) {
    // An order whose answer got lost has emptied the cart as well.
    return (
      <Page>
        <Empty title="Your cart is empty now. If you have just ordered, you find it in your orders.">
          <Button quiet title="Go to my orders" onPress={() => navigation.navigate('Tabs', { screen: 'Orders' })} />
        </Empty>
      </Page>
    );
  }
  return (
    <Page
      footer={
        <>
          {notice && <Notice>{notice}</Notice>}
          <Button title={`Order for ${baht(sums.total)}`} busy={busy} onPress={() => void place()} />
        </>
      }
    >
      <T bold size={18} accessibilityRole="header">Deliver to</T>
      {addresses.map((each, index) => (
        <Pressable key={index} accessibilityRole="radio" accessibilityState={{ checked: chosen === each }} onPress={() => setChosen(each)}>
          <View style={[styles.address, { backgroundColor: theme.card, borderColor: chosen === each ? theme.primary : theme.border }]}>
            <View style={styles.fill}>
              <T bold>{each.name}</T>
              <T size={15} tone="muted">{`${each.line}, ${each.district}, ${each.province} ${each.postcode}\n${each.phone}`}</T>
            </View>
            {chosen === each && <Button quiet title="Forget" onPress={() => { forgetAddress(each); setChosen(null); }} />}
          </View>
        </Pressable>
      ))}
      {chosen ? <Button quiet title="Other address" onPress={() => setChosen(null)} /> : (
        <Card>
          {FIELDS.map(([name, label, props]) => (
            <Field key={name} label={label} problem={problems[name]} value={form[name]} onChangeText={(text) => setForm((old) => ({ ...old, [name]: text }))} {...props} />
          ))}
        </Card>
      )}
      <T bold size={18} accessibilityRole="header">Your order</T>
      <Card>
        {lines.map((line) => <Row key={line.productId}><T style={styles.fill}>{`${line.qty} × ${line.name}`}</T><T>{baht(line.price * line.qty)}</T></Row>)}
        <Sums {...sums} />
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  address: { borderWidth: 2, borderRadius: 8, padding: 14, gap: 12, flexDirection: 'row', alignItems: 'center' },
});
