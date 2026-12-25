import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useContext, type ReactNode } from 'react';
import {
  ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type ImageStyle, type StyleProp, type TextInputProps, type TextProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Totals } from '../server/contract';
import { SERVER } from './api';
import { baht, useTheme } from './theme';

type Tone = 'text' | 'muted' | 'warning' | 'good' | 'primary';

export function T({ tone = 'text', size = 16, bold, style, ...props }: TextProps & { tone?: Tone; size?: number; bold?: boolean }) {
  const theme = useTheme();
  return <Text {...props} style={[{ color: theme[tone], fontSize: size, lineHeight: size * 1.4 }, bold && styles.bold, style]} />;
}

export function Page({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  // Above the tab bar there is no home indicator to keep clear of.
  const paddingBottom = 16 + (useContext(BottomTabBarHeightContext) === undefined ? bottom : 0);
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {children}
      </ScrollView>
      {footer && (
        <View style={[styles.footer, { paddingBottom, backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={styles.column}>{footer}</View>
        </View>
      )}
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>{children}</View>;
}

export function Button({ title, onPress, quiet, disabled, busy }: {
  title: string; onPress: () => void; quiet?: boolean; disabled?: boolean; busy?: boolean;
}) {
  const theme = useTheme();
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        quiet ? { borderColor: theme.primary } : { backgroundColor: theme.primary, borderColor: theme.primary },
        { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
      ]}
    >
      {busy && <ActivityIndicator color={quiet ? theme.primary : theme.accentText} />}
      <Text style={[styles.bold, { fontSize: 16, color: quiet ? theme.primary : theme.accentText }]}>{title}</Text>
    </Pressable>
  );
}

export function Chip({ title, selected, onPress }: { title: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primary : theme.card }]}
    >
      <Text style={{ fontSize: 14, color: selected ? theme.accentText : theme.text }}>{title}</Text>
    </Pressable>
  );
}

export function Stepper({ name, qty, max, onChange }: { name: string; qty: number; max: number; onChange: (qty: number) => void }) {
  const theme = useTheme();
  const step = (label: string, sign: string, to: number, off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} disabled={off} onPress={() => onChange(to)} style={[styles.step, off && { opacity: 0.35 }]}>
      <Text style={{ fontSize: 22, color: theme.primary }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={[styles.stepper, { borderColor: theme.border }]}>
      {step(`One ${name} less`, '−', qty - 1, qty === 0)}
      <T bold accessibilityLabel={`${qty} × ${name}`} style={styles.quantity}>{qty}</T>
      {step(`One ${name} more`, '+', qty + 1, qty >= max)}
    </View>
  );
}

export function Field({ label, problem, ...props }: TextInputProps & { label: string; problem?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <T size={14} tone="muted">{label}</T>
      <TextInput
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: problem ? theme.warning : theme.border }]}
      />
      {problem && <T size={14} tone="warning">{problem}</T>}
    </View>
  );
}

export function Notice({ children, action }: { children: string; action?: { title: string; onPress: () => void } }) {
  const theme = useTheme();
  return (
    <View style={[styles.notice, { borderColor: theme.warning, backgroundColor: theme.card }]}>
      <T accessibilityRole="alert" accessibilityLiveRegion="polite" tone="warning" style={styles.fill}>{children}</T>
      {action && <Button quiet title={action.title} onPress={action.onPress} />}
    </View>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <T tone="muted" style={{ textAlign: 'center' }}>{title}</T>
      {children}
    </View>
  );
}

export const Loading = () => <ActivityIndicator accessibilityLabel="Loading" style={styles.empty} />;

export function Picture({ path, style }: { path: string; style: StyleProp<ImageStyle> }) {
  const theme = useTheme();
  return <Image source={{ uri: SERVER + path }} style={[{ backgroundColor: theme.border }, style]} resizeMode="cover" />;
}

export const Row = ({ children }: { children: ReactNode }) => <View style={styles.row}>{children}</View>;

export function Sums({ subtotal, shipping, total }: Totals) {
  return (
    <View>
      <Row><T tone="muted">Goods</T><T>{baht(subtotal)}</T></Row>
      <Row><T tone="muted">Shipping</T><T>{shipping ? baht(shipping) : 'Free'}</T></Row>
      <Row><T bold>Total</T><T bold size={18}>{baht(total)}</T></Row>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '600' },
  page: { padding: 16, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, padding: 16 },
  column: { width: '100%', maxWidth: 688, alignSelf: 'center', gap: 10 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 14, gap: 8 },
  button: { minHeight: 48, paddingHorizontal: 18, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 8, alignSelf: 'flex-start' },
  step: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  quantity: { minWidth: 28, textAlign: 'center' },
  field: { gap: 4 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontSize: 16 },
  notice: { borderLeftWidth: 4, borderRadius: 4, padding: 12, gap: 10, flexDirection: 'row', alignItems: 'center' },
  empty: { padding: 40, gap: 16, alignItems: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
});
