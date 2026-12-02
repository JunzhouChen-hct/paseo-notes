import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef } from "react";
import { Platform, Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { revealFileRpc } from "../shared/file-link";
import { interactiveMarkdown, type MarkdownPiece, type MarkdownTask } from "../shared/markdown-tasks";
import { installFileLinks } from "./file-link";
import { InlineIcon } from "./icon-button";
import { installMarkdownMath, NOTE_CONTENT_ROOT, NOTE_SELECTION_ROOT, prepareMarkdownMath } from "./web";

type TaskControls = { colors: PluginScreenProps["theme"]["colors"]; disabled: boolean; toggle(task: MarkdownTask): void };
type Props = { value: string; agentId: string | null; workspaceId: string | null; style?: StyleProp<ViewStyle>; accessibilityLabel?: string; allowAddToChat?: boolean; tasks?: TaskControls };

function MathMarkdown({ value }: { value: string }) {
  const root = useRef<View>(null);
  const preview = useMemo(() => prepareMarkdownMath(value), [value]);
  useEffect(() => {
    if (preview) return installMarkdownMath(root.current, preview.formulas);
  }, [preview]);
  return preview ? <View ref={root}><Markdown>{preview.markdown}</Markdown></View> : <Markdown>{value}</Markdown>;
}

function RenderMarkdownPieces({ pieces, controls }: { pieces: MarkdownPiece[]; controls: TaskControls }) {
  const { colors, disabled, toggle } = controls;
  return <>{pieces.map((piece) => {
    if (piece.type === "markdown") return piece.value ? <MathMarkdown key={piece.from} value={piece.value} /> : null;
    if (piece.type === "quote") return <View key={piece.from} style={{ borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: 10, gap: 5 }}>
      <RenderMarkdownPieces pieces={piece.children} controls={controls} />
    </View>;
    return <View key={piece.from} style={{ gap: 5 }}>
      {piece.items.map(({ from, task, marker, children }) => <View key={from} style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
        {task ? <Pressable accessibilityRole="checkbox" accessibilityLabel={task.checked ? "取消勾选任务" : "勾选任务"} accessibilityState={{ checked: task.checked, disabled }} disabled={disabled} onPress={() => toggle(task)} style={{ minWidth: 24, minHeight: 24, alignItems: "center", justifyContent: "center" }}>
          <InlineIcon name={task.checked ? "SquareCheck" : "Square"} size={17} color={task.checked ? colors.accent : colors.foregroundMuted} />
        </Pressable> : <Text style={{ minWidth: 24, textAlign: "center", color: colors.foregroundMuted, lineHeight: 24 }}>{marker}</Text>}
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}><RenderMarkdownPieces pieces={children} controls={controls} /></View>
      </View>)}
    </View>;
  })}</>;
}

export function NoteMarkdown({ value, agentId, workspaceId, style, accessibilityLabel, allowAddToChat, tasks }: Props) {
  const root = useRef<View>(null);
  const reveal = useRpc(revealFileRpc);
  const toast = useToast();
  const interactive = tasks !== undefined;
  const pieces = useMemo(() => interactive ? interactiveMarkdown(value) : null, [interactive, value]);
  useEffect(() => {
    const element = root.current as unknown as HTMLElement | null;
    if (Platform.OS !== "web" || !element?.addEventListener) return;
    return installFileLinks(element, (path) => {
      void reveal({ path, agentId, workspaceId })
        .then((result) => { if (result.error) toast.error(`无法打开资源管理器：${result.error}`); })
        .catch((error: unknown) => toast.error(`无法打开资源管理器：${error instanceof Error ? error.message : String(error)}`));
    });
  }, [agentId, workspaceId, reveal, toast]);
  return <View ref={root} style={style} accessibilityLabel={accessibilityLabel} testID={value ? (allowAddToChat ? NOTE_SELECTION_ROOT : NOTE_CONTENT_ROOT) : undefined}>
    {tasks && pieces ? <View style={{ gap: 8 }}><RenderMarkdownPieces pieces={pieces} controls={tasks} /></View> : <MathMarkdown value={value || "空笔记"} />}
  </View>;
}
