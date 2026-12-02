import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import { markdownBlockRanges } from "../shared/markdown-tasks";
import { ActionButton } from "./icon-button";
import { mountMarkdownEditor, type MarkdownFormat } from "./web";

type Props = {
  theme: PluginScreenProps["theme"];
  value: string;
  onChange(value: string): void;
  minHeight: number;
  disabled: boolean;
};

const formats: { value: MarkdownFormat; label: string; icon: string }[] = [
  { value: "bold", label: "加粗", icon: "Bold" },
  { value: "italic", label: "斜体", icon: "Italic" },
  { value: "bullet-list", label: "无序列表", icon: "List" },
  { value: "ordered-list", label: "有序列表", icon: "ListOrdered" },
  { value: "task", label: "任务", icon: "ListTodo" },
];
const headingLevels = [1, 2, 3, 4, 5, 6] as const;

function BlockMarkdownEditor({ theme, value, onChange, disabled }: Props) {
  const [active, setActive] = useState<{ from: number; to: number } | null>(null);
  const c = theme.colors;
  function renderBlocks(source: string, offset: number) {
    const blocks = markdownBlockRanges(source);
    if (!blocks.length && source.trim()) blocks.push({ from: 0, to: source.length });
    return blocks.map(({ from, to }) => (
      <Pressable key={offset + from} accessibilityRole="button" accessibilityHint="轻点编辑此段" onPress={() => setActive({ from: offset + from, to: offset + to })} disabled={disabled} style={{ minHeight: 34, justifyContent: "center", paddingVertical: 4 }}>
        <Markdown>{source.slice(from, to)}</Markdown>
      </Pressable>
    ));
  }
  const editing = active ?? (!value.trim() ? { from: 0, to: value.length } : null);
  const text = editing && value.slice(editing.from, editing.to);
  const addBlock = () => {
    const lineBreak = value.includes("\r\n") ? "\r\n" : "\n";
    const end = value.endsWith(lineBreak + lineBreak) ? value : value + (value.endsWith(lineBreak) ? lineBreak : lineBreak + lineBreak);
    setActive({ from: end.length, to: end.length });
    onChange(end);
  };
  return <View style={{ gap: 6 }}>
    {editing ? <>
      {renderBlocks(value.slice(0, editing.from), 0)}
      <TextInput key={editing.from} accessibilityLabel="编辑当前 Markdown 段落" autoFocus={active !== null} multiline editable={!disabled} value={text ?? ""} placeholder="输入 Markdown 或普通文本" placeholderTextColor={c.foregroundMuted} textAlignVertical="top"
        style={{ color: c.foreground, fontSize: 14, lineHeight: 20, minHeight: 40, borderBottomWidth: 1, borderColor: c.accent, padding: 4 }}
        onChangeText={(next) => {
          setActive({ from: editing.from, to: editing.from + next.length });
          onChange(value.slice(0, editing.from) + next + value.slice(editing.to));
        }}
        onBlur={() => setActive(null)} />
      {renderBlocks(value.slice(editing.to), editing.to)}
    </> : renderBlocks(value, 0)}
    {value.trim() && !editing ? <ActionButton theme={theme} label="添加段落" icon="Plus" disabled={disabled} onPress={addBlock} /> : null}
  </View>;
}

export function MarkdownEditor(props: Props) {
  const { theme, value, onChange, minHeight, disabled } = props;
  const c = theme.colors;
  const root = useRef<View>(null);
  const latest = useRef({ value, onChange, disabled });
  latest.current = { value, onChange, disabled };
  const editor = useRef<ReturnType<typeof mountMarkdownEditor>>(null);
  const [web, setWeb] = useState(Platform.OS === "web");
  const [headingsOpen, setHeadingsOpen] = useState(false);
  useEffect(() => {
    const mounted = mountMarkdownEditor(root.current, latest.current.value, c, (next) => latest.current.onChange(next));
    editor.current = mounted;
    mounted?.setEditable(!latest.current.disabled);
    setWeb(mounted !== null);
    return () => { mounted?.destroy(); editor.current = null; };
  }, [c]);
  useEffect(() => { editor.current?.setEditable(!disabled); }, [disabled]);
  const applyFormat = (format: MarkdownFormat) => {
    setHeadingsOpen(false);
    editor.current?.format(format);
  };

  return <View style={{ flexGrow: 1, minHeight, gap: 8, borderWidth: 1, borderRadius: 8, borderColor: c.border, backgroundColor: c.surface1, padding: 12 }}>
    {web ? <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        <ActionButton theme={theme} label="标题" icon="Heading" variant={headingsOpen ? "primary" : "secondary"} disabled={disabled} onPress={() => setHeadingsOpen((open) => !open)} />
        {formats.map(({ value, label, icon }) => <ActionButton key={label} theme={theme} label={label} icon={icon} disabled={disabled} onPress={() => applyFormat(value)} />)}
      </View>
      {headingsOpen ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        {headingLevels.map((heading) => <ActionButton key={heading} theme={theme} label={`H${heading}`} disabled={disabled} onPress={() => applyFormat({ heading })} />)}
      </View> : null}
    </> : null}
    {Platform.OS === "web" ? <View ref={root} testID="notes-markdown-editor" style={{ flexGrow: 1, minWidth: 0, minHeight: web ? minHeight - 70 : 0 }} /> : null}
    {!web ? <BlockMarkdownEditor {...props} /> : null}
  </View>;
}
