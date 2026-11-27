import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { NotesScreen } from "./client/screen";
import { installSelectionButton } from "./client/web";

function NotesItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="NotebookPen" active={currentScreen?.screenId === "notes"} onPress={() => openScreen({ screenId: "notes" })} />;
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: "notes", title: "笔记", Component: NotesScreen });
  const removeItem = client.addSidebarHeaderItem({ id: "notes", title: "笔记", Component: NotesItem });
  const removeSelection = installSelectionButton(client);
  return () => { removeSelection(); removeItem(); removeScreen(); };
}
