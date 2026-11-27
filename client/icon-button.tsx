import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Platform, Pressable, Text, View } from "react-native";

export function InlineIcon({ name, size = 16, color, box = 20 }: { name: string; size?: number; color: string; box?: number }) {
  return <View style={{ width: box, height: box, flexShrink: 0, alignItems: "center", justifyContent: "center" }}><Icon name={name} size={size} color={color} /></View>;
}

export function ActionButton({ label, icon, onPress, theme, variant = "secondary", disabled = false }: { label: string; icon?: string; onPress(): void; theme: PluginScreenProps["theme"]; variant?: "primary" | "secondary" | "danger"; disabled?: boolean }) {
  const c = theme.colors;
  const backgroundColor = variant === "primary" ? c.accent : variant === "danger" ? c.statusDanger : c.surface1;
  const color = variant === "primary" ? c.accentForeground : variant === "danger" ? "#fff" : c.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ minHeight: 34, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 7, borderWidth: 1, borderColor: variant === "secondary" ? c.border : backgroundColor, backgroundColor, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}>
    {icon ? <InlineIcon name={icon} size={15} color={color} /> : null}
    <Text style={{ includeFontPadding: false, color, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>{label}</Text>
  </Pressable>;
}

export function IconButton({ label, icon, onPress, theme, danger = false, size = 34 }: { label: string; icon: string; onPress(): void; theme: PluginScreenProps["theme"]; danger?: boolean; size?: number }) {
  const c = theme.colors;
  return <Pressable ref={(node) => { if (Platform.OS === "web") (node as unknown as { setAttribute?(name: string, value: string): void } | null)?.setAttribute?.("title", label); }} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ width: size, height: size, borderRadius: 7, borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.surface2 : c.surface1, alignItems: "center", justifyContent: "center" })}><Icon name={icon} size={size < 34 ? 14 : 16} color={danger ? c.statusDanger : c.foreground} /></Pressable>;
}
