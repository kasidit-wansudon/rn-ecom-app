import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Address } from '../server/contract';

/** Kept on the phone only. The one used last comes first. */
export const useAddresses = create<{ addresses: Address[] }>()(
  persist(() => ({ addresses: [] as Address[] }), { name: 'addresses', storage: createJSONStorage(() => AsyncStorage) }),
);

const same = (a: Address, b: Address) => (Object.keys(a) as (keyof Address)[]).every((key) => a[key] === b[key]);

export const rememberAddress = (address: Address) =>
  useAddresses.setState(({ addresses }) => ({ addresses: [address, ...addresses.filter((each) => !same(each, address))].slice(0, 5) }));

export const forgetAddress = (address: Address) =>
  useAddresses.setState(({ addresses }) => ({ addresses: addresses.filter((each) => each !== address) }));
