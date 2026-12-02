import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View, useWindowDimensions, type PressableProps } from "react-native";
import type { Folder, Note } from "../shared/notes";
import { IconButton, InlineIcon } from "./icon-button";
import type { FolderNode } from "./tree";
import { installNoteContextMenu, installNoteTreeDrag, makeNoteDraggable, NOTE_ROW_PREFIX, supportsHover } from "./web";

export type NoteMenuAction = { label: string; icon: string; danger?: boolean; onPress(id: string): void };

type Props = {
  theme: PluginScreenProps["theme"];
  tree: { folders: FolderNode[]; notes: Note[] };
  collapsed: Set<string>;
  selectedId: string | null;
  dragging: Note | null;
  manageFolders: boolean;
  dragNotes: boolean;
  menuActions: readonly NoteMenuAction[];
  onDragStart(id: string): boolean;
  onCanDrop(folderId: string | null): boolean;
  onDrop(folderId: string | null): void;
  onDragEnd(): void;
  onToggle(id: string): void;
  onOpen(note: Note): void;
  onNewNote(folder: Folder): void;
  onCreate(folder: Folder): void;
  onRename(folder: Folder): void;
  onDelete(folder: Folder): void;
};

export function NoteTree({ theme, tree, collapsed, selectedId, dragging, manageFolders, dragNotes, menuActions, onDragStart, onCanDrop, onDrop, onDragEnd, onToggle, onOpen, onNewNote, onCreate, onRename, onDelete }: Props) {
  const c = theme.colors;
  const { width, height } = useWindowDimensions();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [hoveredNote, setHoveredNote] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const root = useRef<View>(null);
  useEffect(() => installNoteContextMenu(root.current, (id, x, y) => setMenu({ id, x, y })), []);
  const dragCallbacks = useRef({ start: onDragStart, canDrop: onCanDrop, hover: setDropTarget, drop: onDrop, end: onDragEnd });
  dragCallbacks.current = { start: onDragStart, canDrop: onCanDrop, hover: setDropTarget, drop: onDrop, end: onDragEnd };
  useEffect(() => {
    if (!dragNotes) return;
    return installNoteTreeDrag(root.current, manageFolders ? {
      start: (id) => dragCallbacks.current.start(id),
      canDrop: (id) => dragCallbacks.current.canDrop(id),
      hover: (id) => dragCallbacks.current.hover(id),
      drop: (id) => dragCallbacks.current.drop(id),
      end: () => dragCallbacks.current.end(),
    } : undefined);
  }, [dragNotes, manageFolders]);
  const canHover = supportsHover();
  const noteRow = (note: Note, depth: number) => <Pressable key={note.id} ref={dragNotes ? makeNoteDraggable : undefined} testID={`${NOTE_ROW_PREFIX}${note.id}`} accessibilityRole="button" accessibilityLabel={`打开笔记 ${note.title}`} accessibilityState={{ selected: selectedId === note.id }} onHoverIn={() => setHoveredNote(note.id)} onHoverOut={() => setHoveredNote(null)} onPress={() => onOpen(note)} style={({ pressed }) => ({ minHeight: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: depth * 20 + 28, paddingRight: 8, borderRadius: 6, backgroundColor: pressed || selectedId === note.id || hoveredNote === note.id ? c.surface1 : "transparent", opacity: dragging?.id === note.id ? 0.65 : 1 })}>
    <InlineIcon name="FileText" size={15} box={18} color={c.foregroundMuted} /><Text numberOfLines={1} style={{ includeFontPadding: false, flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: c.foreground }}>{note.title}</Text>
  </Pressable>;
  const folderRow = (node: FolderNode, depth: number): React.ReactNode => {
    const { folder } = node, expanded = !collapsed.has(folder.id);
    const showActions = !canHover || hovered === folder.id || focused === folder.id;
    return <View key={folder.id}>
      <View testID={`notes-folder-${folder.id}`} {...(canHover ? { onPointerEnter: () => setHovered(folder.id), onPointerLeave: () => setHovered(null), onFocus: () => setFocused(folder.id), onBlur: () => setFocused(null) } as object : null)} style={{ flexDirection: "row", alignItems: "center", paddingLeft: depth * 20, minHeight: 38, gap: 4, borderRadius: 6, borderWidth: 1, borderColor: dropTarget === folder.id ? c.accent : "transparent", backgroundColor: dropTarget === folder.id ? c.surface1 : "transparent" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${expanded ? "折叠" : "展开"}文件夹 ${folder.name}`} accessibilityState={{ expanded }} onPress={() => onToggle(folder.id)} style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 36, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 6, paddingHorizontal: 4, backgroundColor: pressed ? c.surface1 : "transparent" })}>
          <InlineIcon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} box={16} color={c.foregroundMuted} /><InlineIcon name={expanded ? "FolderOpen" : "Folder"} size={16} box={18} color={c.foregroundMuted} /><Text numberOfLines={1} style={{ includeFontPadding: false, flex: 1, minWidth: 0, color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>{folder.name}</Text>
        </Pressable>
        {manageFolders ? <View pointerEvents={showActions ? "auto" : "none"} style={{ flexDirection: "row", gap: 4, opacity: showActions ? 1 : 0 }}>
          <IconButton theme={theme} size={28} label={`在 ${folder.name} 中新建笔记`} icon="FilePlus" onPress={() => onNewNote(folder)} />
          <IconButton theme={theme} size={28} label={`在 ${folder.name} 中新建子文件夹`} icon="FolderPlus" onPress={() => onCreate(folder)} />
          <IconButton theme={theme} size={28} label={`重命名文件夹 ${folder.name}`} icon="Pencil" onPress={() => onRename(folder)} />
          <IconButton theme={theme} size={28} label={`删除文件夹 ${folder.name}`} icon="Trash2" onPress={() => onDelete(folder)} />
        </View> : null}
      </View>
      {expanded ? <>{node.folders.map((child) => folderRow(child, depth + 1))}{node.notes.map((note) => noteRow(note, depth + 1))}</> : null}
    </View>;
  };
  const closeMenu = () => setMenu(null);
  const menuWidth = 160;
  const menuRowHeight = 38;
  const menuHeight = menuRowHeight * menuActions.length + 2;
  const menuInset = 8;
  const menuItemStyle: PressableProps["style"] = ({ pressed }) => ({ minHeight: menuRowHeight, flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 10, backgroundColor: pressed ? c.surface2 : c.surface1 });
  return <View ref={root} testID="notes-tree" style={{ gap: 2 }}>
    {tree.folders.map((folder) => folderRow(folder, 0))}{tree.notes.map((note) => noteRow(note, 0))}
    {dragging?.folderId ? <View testID="notes-drop-root" accessibilityLabel="拖到这里移至未分类" style={{ minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderStyle: "dashed", borderColor: dropTarget === null ? c.accent : c.border, backgroundColor: dropTarget === null ? c.surface1 : "transparent" }}><InlineIcon name="FolderInput" size={16} color={c.foregroundMuted} /><Text style={{ color: c.foregroundMuted, fontSize: 14 }}>拖到这里移至未分类</Text></View> : null}
    {menu ? <Modal transparent visible onRequestClose={closeMenu}>
      <View style={{ flex: 1 }}>
        <Pressable accessibilityLabel="关闭笔记菜单" onPress={closeMenu} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
        <View accessibilityRole="menu" style={{ position: "absolute", left: Math.max(menuInset, Math.min(menu.x, width - menuWidth - menuInset)), top: Math.max(menuInset, Math.min(menu.y, height - menuHeight - menuInset)), width: menuWidth, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1, overflow: "hidden" }}>
          {menuActions.map(({ label, icon, danger, onPress }) =>
            <Pressable key={label} accessibilityRole="menuitem" accessibilityLabel={label} onPress={() => { closeMenu(); onPress(menu.id); }} style={menuItemStyle}>
              <InlineIcon name={icon} size={15} color={danger ? c.statusDanger : c.foregroundMuted} />
              <Text style={{ color: danger ? c.statusDanger : c.foreground }}>{label}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal> : null}
  </View>;
}
