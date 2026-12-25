import { DarkTheme, DefaultTheme, useTheme as useNavigationTheme, type Theme } from '@react-navigation/native';

const extra = {
  light: { muted: '#5d6670', accentText: '#ffffff', warning: '#a03a1c', good: '#2c6a4b' },
  dark: { muted: '#a3adb8', accentText: '#10151c', warning: '#f0a083', good: '#8fcdaa' },
};

/** Navigation themes, so headers and tabs follow the phone's dark mode together with the screens. */
export const themes: Record<'light' | 'dark', Theme> = {
  light: {
    ...DefaultTheme,
    colors: { primary: '#2b4778', background: '#eff1ee', card: '#ffffff', text: '#1d232a', border: '#d6dad6', notification: '#a03a1c' },
  },
  dark: {
    ...DarkTheme,
    colors: { primary: '#a5bdec', background: '#14181d', card: '#1e242b', text: '#eceff2', border: '#343c45', notification: '#f0a083' },
  },
};

export function useTheme() {
  const { colors, dark } = useNavigationTheme();
  return { ...colors, ...extra[dark ? 'dark' : 'light'] };
}

export function baht(satang: number): string {
  const [whole, rest] = (satang / 100).toFixed(2).split('.') as [string, string];
  return `฿${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${rest === '00' ? '' : `.${rest}`}`;
}
