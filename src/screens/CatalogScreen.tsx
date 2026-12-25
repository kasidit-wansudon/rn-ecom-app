import { useNavigation } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import type { Product, Sort } from '../../server/contract';
import { api } from '../api';
import { baht, useTheme } from '../theme';
import { Chip, Empty, Loading, Notice, Picture, T } from '../ui';
import { useProducts } from '../useProducts';

const SORTS: [Sort, string][] = [['newest', 'New'], ['cheapest', 'Price ↑'], ['dearest', 'Price ↓']];

export function CatalogScreen() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const columns = Math.min(4, Math.max(2, Math.floor(width / 240)));
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [categories, setCategories] = useState<string[]>([]);
  const { products, state, more, retry, reload } = useProducts({ q, category, sort });

  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  // The filter comes with the first products. While they fail there is nothing to filter.
  const loaded = products.length > 0;
  useEffect(() => {
    if (loaded && categories.length === 0) api.categories().then(setCategories, () => {});
  }, [loaded, categories.length]);

  const filters = (
    <View style={styles.filters}>
      <TextInput
        accessibilityLabel="Search"
        placeholder="Search cups, bowls, glazes"
        placeholderTextColor={theme.muted}
        value={typed}
        onChangeText={setTyped}
        autoCorrect={false}
        clearButtonMode="while-editing"
        style={[styles.search, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {['', ...categories].map((each) => (
          <Chip key={each} title={each || 'All'} selected={category === each} onPress={() => setCategory(each)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {SORTS.map(([value, title]) => <Chip key={value} title={title} selected={sort === value} onPress={() => setSort(value)} />)}
      </ScrollView>
    </View>
  );

  return (
    <FlatList
      key={columns}
      data={products}
      numColumns={columns}
      keyExtractor={(product) => String(product.id)}
      renderItem={({ item }) => <Tile product={item} width={`${100 / columns}%`} />}
      ListHeaderComponent={filters}
      ListFooterComponent={
        state === 'loading' ? <Loading />
        : state === 'failed' ? <Notice action={{ title: 'Try again', onPress: retry }}>The shop did not answer.</Notice>
        : products.length === 0 ? <Empty title="Nothing fits this search." />
        : undefined
      }
      onEndReached={more}
      onEndReachedThreshold={0.6}
      onRefresh={reload}
      refreshing={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
    />
  );
}

function Tile({ product, width }: { product: Product; width: `${number}%` }) {
  const navigation = useNavigation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${product.name}, ${baht(product.price)}${product.stock ? '' : ', sold out'}`}
      onPress={() => navigation.navigate('Product', { product })}
      style={({ pressed }) => [styles.tile, { width }, pressed && { opacity: 0.8 }]}
    >
      <Picture path={product.image} style={[styles.picture, product.stock === 0 && { opacity: 0.45 }]} />
      <T numberOfLines={1}>{product.name}</T>
      <T size={15} tone={product.stock ? 'muted' : 'warning'}>{product.stock ? baht(product.price) : 'Sold out'}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: 8, paddingBottom: 32, width: '100%', maxWidth: 1040, alignSelf: 'center' },
  filters: { paddingHorizontal: 8, paddingBottom: 8, gap: 10 },
  search: { minHeight: 46, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, fontSize: 16 },
  chips: { gap: 8 },
  tile: { padding: 8 },
  picture: { width: '100%', aspectRatio: 1, borderRadius: 8, marginBottom: 6 },
});
