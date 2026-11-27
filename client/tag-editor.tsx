import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { normalizeTags } from "../shared/notes";
import { IconButton, InlineIcon } from "./icon-button";

export function canonicalTag(value: string, suggestions: string[]): string {
  const trimmed = value.trim();
  return suggestions.find((tag) => tag.toLocaleLowerCase() === trimmed.toLocaleLowerCase()) ?? trimmed;
}

export function TagEditor({ theme, tags, input, suggestions, onChange, onInput }: { theme: PluginScreenProps["theme"]; tags: string[]; input: string; suggestions: string[]; onChange(tags: string[]): void; onInput(input: string): void }) {
  const [error, setError] = useState("");
  const c = theme.colors;
  const add = (value: string) => {
    try { onChange(normalizeTags([...tags, canonicalTag(value, suggestions)])); onInput(""); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const available = suggestions.filter((tag) => !tags.some((selected) => selected.toLocaleLowerCase() === tag.toLocaleLowerCase()) && tag.toLocaleLowerCase().includes(input.trim().toLocaleLowerCase())).slice(0, 12);
  return <View style={{ gap: 8 }}>
    {tags.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{tags.map((tag) => <View key={tag} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 7, paddingRight: 4, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}><InlineIcon name="Tag" size={12} box={16} color={c.foregroundMuted} /><Text style={{ includeFontPadding: false, color: c.foreground, fontSize: 13, lineHeight: 18 }}>{tag}</Text><Pressable accessibilityRole="button" accessibilityLabel={`移除标签 ${tag}`} onPress={() => onChange(tags.filter((item) => item !== tag))}><InlineIcon name="X" size={13} color={c.foregroundMuted} /></Pressable></View>)}</View> : null}
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><TextInput accessibilityLabel="输入标签" value={input} onChangeText={(value) => { onInput(value); setError(""); }} onSubmitEditing={() => add(input)} placeholder="输入标签后按回车" placeholderTextColor={c.foregroundMuted} maxLength={50} style={{ flex: 1, minWidth: 0, height: 34, borderWidth: 1, borderColor: c.border, borderRadius: 7, backgroundColor: c.surface1, color: c.foreground, paddingHorizontal: 10, fontSize: 14, lineHeight: 20 }} /><IconButton theme={theme} label="添加标签" icon="Plus" onPress={() => add(input)} /></View>
    {available.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}><Text style={{ includeFontPadding: false, color: c.foregroundMuted, fontSize: 12, lineHeight: 18 }}>已有标签</Text>{available.map((tag) => <Pressable key={tag} accessibilityRole="button" accessibilityLabel={`使用标签 ${tag}`} onPress={() => add(tag)} style={{ paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: c.border, borderRadius: 6 }}><Text style={{ includeFontPadding: false, color: c.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{tag}</Text></Pressable>)}</View> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{error}</Text> : null}
  </View>;
}
