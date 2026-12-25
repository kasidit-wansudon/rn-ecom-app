import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'guest';

/** Whoever has the token sees the addresses in the orders: Keychain or Keystore. A browser has neither. */
export const savedToken = {
  read: (): Promise<string | null> => (Platform.OS === 'web' ? AsyncStorage.getItem(KEY) : SecureStore.getItemAsync(KEY)),
  async write(token: string | null): Promise<void> {
    if (Platform.OS === 'web') await (token ? AsyncStorage.setItem(KEY, token) : AsyncStorage.removeItem(KEY));
    else await (token ? SecureStore.setItemAsync(KEY, token) : SecureStore.deleteItemAsync(KEY));
  },
};
