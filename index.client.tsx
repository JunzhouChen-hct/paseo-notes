import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { NotesPanel, NotesScreen } from "./client/screen";
import { startTrashCleanup } from "./client/store";
import { installNoteComposerDrop, installSelectionButton } from "./client/web";

function NotesItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="NotebookPen" active={currentScreen?.screenId === "notes"} onPress={() => openScreen({ screenId: "notes" })} />;
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: "notes", title: "笔记", Component: NotesScreen });
  const removeItem = client.addSidebarHeaderItem({ id: "notes", title: "笔记", Component: NotesItem });
  const removePanel = client.addWorkspacePanel({ id: "notes-panel", title: "笔记", icon: "NotebookPen", locations: ["explorer"], Component: NotesPanel });
  const removeSelection = installSelectionButton(client);
  const removeComposerDrop = installNoteComposerDrop();
  const stopTrashCleanup = startTrashCleanup(client);
  return () => { stopTrashCleanup(); removeComposerDrop(); removeSelection(); removePanel(); removeItem(); removeScreen(); };
}
