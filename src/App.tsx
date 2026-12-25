import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStaticNavigation, type StaticParamList } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { refreshCart, useCart, visibleCart } from './cart';
import { CartScreen } from './screens/CartScreen';
import { CatalogScreen } from './screens/CatalogScreen';
import { CheckoutScreen } from './screens/CheckoutScreen';
import { DemoPaymentScreen } from './screens/DemoPaymentScreen';
import { OrderScreen } from './screens/OrderScreen';
import { OrdersScreen } from './screens/OrdersScreen';
import { ProductScreen } from './screens/ProductScreen';
import { useStripeLinks } from './stripeSheet';
import { themes } from './theme';

const cartLabel = () => {
  const pieces = visibleCart(useCart()).lines.reduce((sum, line) => sum + line.qty, 0);
  return pieces ? `Cart (${pieces})` : 'Cart';
};

const Tabs = createBottomTabNavigator({
  screenOptions: { tabBarIcon: () => null, tabBarIconStyle: { display: 'none' }, tabBarLabelStyle: { fontSize: 15 }, tabBarLabelPosition: 'beside-icon' },
  screens: {
    Shop: CatalogScreen,
    Cart: { screen: CartScreen, options: () => ({ title: 'Cart', tabBarLabel: cartLabel() }) },
    Orders: OrdersScreen,
  },
});

const Stack = createNativeStackNavigator({
  screenOptions: { headerBackButtonDisplayMode: 'minimal' },
  screens: {
    Tabs: { screen: Tabs, options: { headerShown: false } },
    Product: { screen: ProductScreen, options: { title: '' } },
    Checkout: CheckoutScreen,
    DemoPayment: { screen: DemoPaymentScreen, options: { title: 'Play money', presentation: 'modal' } },
    Order: { screen: OrderScreen, options: { title: 'Order' } },
  },
});

declare global {
  namespace ReactNavigation {
    interface RootParamList extends StaticParamList<typeof Stack> {}
  }
}

const Navigation = createStaticNavigation(Stack);

export function App() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  useStripeLinks();

  useEffect(() => {
    const start = () => void refreshCart();
    if (useCart.persist.hasHydrated()) start();
    const hydrated = useCart.persist.onFinishHydration(start);
    const active = AppState.addEventListener('change', (state) => state === 'active' && start());
    return () => {
      hydrated();
      active.remove();
    };
  }, []);

  return (
    <>
      <StatusBar style="auto" />
      <Navigation theme={themes[scheme]} />
    </>
  );
}
