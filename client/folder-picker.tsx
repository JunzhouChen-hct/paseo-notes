import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { Folder } from "../shared/notes";
import { InlineIcon } from "./icon-button";
import { buildNoteTree, folderPath, type FolderNode } from "./tree";

export function FolderPicker({ theme, folders, value, onChange }: { theme: PluginScreenProps["theme"]; folders: Folder[]; value: string | null; onChange(id: string | null): void }) {
  const [open, setOpen] = useState(false);
  const c = theme.colors;
  const choose = (id: string | null) => { onChange(id); setOpen(false); };
  const row = (id: string | null, name: string, depth: number) => <Pressable key={id ?? "root"} accessibilityRole="radio" accessibilityLabel={`选择文件夹 ${id ? folderPath(folders, id) : "未分类"}`} accessibilityState={{ checked: id === value }} onPress={() => choose(id)} style={{ minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: depth * 20 + 4, paddingRight: 4, borderRadius: 6 }}>
    <InlineIcon name={id ? "Folder" : "Inbox"} size={15} color={c.foregroundMuted} /><Text numberOfLines={1} style={{ includeFontPadding: false, flex: 1, minWidth: 0, color: c.foreground, fontSize: 14, lineHeight: 20 }}>{name}</Text>{id === value ? <InlineIcon name="Check" size={15} color={c.accent} /> : null}
  </Pressable>;
  const branch = (node: FolderNode, depth: number): React.ReactNode => <View key={node.folder.id}>{row(node.folder.id, node.folder.name, depth)}{node.folders.map((child) => branch(child, depth + 1))}</View>;
  return <>
    <View style={{ flexDirection: "row" }}><Pressable accessibilityRole="button" accessibilityLabel="选择笔记文件夹" onPress={() => setOpen(true)} style={{ height: Platform.OS === "web" ? 28 : 36, maxWidth: "100%", paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, flexDirection: "row", alignItems: "center", gap: 6 }}><InlineIcon name="Folder" size={13} box={16} color={c.foregroundMuted} /><Text numberOfLines={1} style={{ includeFontPadding: false, flexShrink: 1, color: c.foreground, fontSize: 14, lineHeight: 20 }}>文件夹 · {folderPath(folders, value)}</Text><InlineIcon name="ChevronDown" size={12} box={16} color={c.foregroundMuted} /></Pressable></View>
    <Modal title="选择文件夹" open={open} onOpenChange={setOpen}><Modal.Content>{row(null, "未分类", 0)}{buildNoteTree(folders, [], true).folders.map((node) => branch(node, 0))}</Modal.Content></Modal>
  </>;
}
