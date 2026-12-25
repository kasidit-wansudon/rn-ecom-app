import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { Product } from '../../server/contract';
import { api } from '../api';
import { itemOf, quantityOf, setQuantity, useCart } from '../cart';
import { baht } from '../theme';
import { Button, Notice, Page, Picture, Row, Stepper, T } from '../ui';

export function ProductScreen({ route }: StaticScreenProps<{ product: Product }>) {
  const navigation = useNavigation();
  const [product, setProduct] = useState(route.params.product);
  const qty = useCart((state) => quantityOf(state, product.id));
  const problem = useCart((state) => state.problem);

  // The list may be minutes old. Show what it knew at once, then price and stock of now.
  useEffect(() => {
    let here = true;
    api.product(route.params.product.id).then((fresh) => here && setProduct(fresh), () => {});
    return () => {
      here = false;
    };
  }, [route.params.product.id]);

  const change = (to: number) => setQuantity(itemOf(product), to);
  return (
    <Page
      footer={
        product.stock === 0 && qty === 0 ? <Button disabled title="Sold out" onPress={() => {}} />
        : qty === 0 ? <Button title="Add to cart" onPress={() => change(1)} />
        : (
          <Row>
            <Stepper name={product.name} qty={qty} max={product.stock} onChange={change} />
            <Button title="Go to cart" onPress={() => navigation.navigate('Tabs', { screen: 'Cart' })} />
          </Row>
        )
      }
    >
      <Picture path={product.image} style={styles.picture} />
      <Row>
        <T bold size={24} accessibilityRole="header">{product.name}</T>
        <T bold size={20}>{baht(product.price)}</T>
      </Row>
      <T>{product.description}</T>
      {product.stock > 0 && <T size={14} tone={product.stock <= 5 ? 'warning' : 'muted'}>{product.stock <= 5 ? `Only ${product.stock} left` : 'In stock'}</T>}
      {problem && <Notice>{problem}</Notice>}
    </Page>
  );
}

const styles = StyleSheet.create({ picture: { width: '100%', maxWidth: 520, alignSelf: 'center', aspectRatio: 1, borderRadius: 8 } });
