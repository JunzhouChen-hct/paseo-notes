import { useRpc } from "@getpaseo/plugin/client";
import { Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { revealFileRpc } from "../shared/file-link";
import { installFileLinks } from "./file-link";
import { NOTE_SELECTION_ROOT } from "./web";

type Props = { value: string; agentId: string | null; workspaceId: string | null; style?: StyleProp<ViewStyle>; accessibilityLabel?: string; allowAddToChat?: boolean };

export function NoteMarkdown({ value, agentId, workspaceId, style, accessibilityLabel, allowAddToChat }: Props) {
  const root = useRef<View>(null);
  const reveal = useRpc(revealFileRpc);
  const toast = useToast();
  useEffect(() => {
    const element = root.current as unknown as HTMLElement | null;
    if (Platform.OS !== "web" || !element?.addEventListener) return;
    return installFileLinks(element, (path) => {
      void reveal({ path, agentId, workspaceId })
        .then((result) => { if (result.error) toast.error(`无法打开资源管理器：${result.error}`); })
        .catch((error: unknown) => toast.error(`无法打开资源管理器：${error instanceof Error ? error.message : String(error)}`));
    });
  }, [agentId, workspaceId, reveal, toast]);
  return <View ref={root} style={style} accessibilityLabel={accessibilityLabel} testID={allowAddToChat && value ? NOTE_SELECTION_ROOT : undefined}><Markdown>{value || "空笔记"}</Markdown></View>;
}
