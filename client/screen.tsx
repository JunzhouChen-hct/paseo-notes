import type { PluginScreenProps, PluginSurfaceProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { RpcOutput } from "@getpaseo/plugin";
import { usePaseo, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { copyText, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, Text, TextInput, View } from "react-native";
import { normalizeTags, noteCode, noteLifecycleActions, notesRpc, notesTimeRpc, notesWatch, trashExpiresAt, trashRetentionDays, workspaceStatusRpc, type Folder, type Note, type NoteArea, type NoteChange, type NoteLifecycleAction, type Notes } from "../shared/notes";
import { NoteFilters, type Project, type Workspace } from "./filters";
import { FolderPicker } from "./folder-picker";
import { ActionButton, IconButton, InlineIcon } from "./icon-button";
import { openNoteSource } from "./locator";
import { MarkdownEditor } from "./markdown-editor";
import { NoteMarkdown } from "./note-markdown";
import { recoverSelectionMarkdown } from "./markdown-source";
import { newId, saveChange } from "./store";
import { canonicalTag, TagEditor } from "./tag-editor";
import { buildNoteTree, folderPath } from "./tree";
import { NoteTree, type NoteMenuAction } from "./tree-view";
import type { MarkdownTask } from "../shared/markdown-tasks";

type Catalog = { projects: Project[]; workspaces: Workspace[] };
type Draft = { title: string; content: string; projectId: string | null; workspaceId: string | null; folderId: string | null; tags: string[] };
type Mode = "list" | "view" | "new" | "edit";
type FolderDialog = { kind: "create"; parent: Folder | null } | { kind: "rename"; previous: Folder };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const noteAreas: { id: NoteArea; label: string; empty: string }[] = [
  { id: "active", label: "笔记", empty: "还没有笔记。可在对话中选中文字，或点击新建笔记。" },
  { id: "archived", label: "归档", empty: "还没有归档笔记。" },
  { id: "trash", label: "回收站", empty: "回收站为空。" },
];
const lifecycleActions: Record<NoteLifecycleAction, Omit<NoteMenuAction, "onPress">> = {
  archive: { label: "归档笔记", icon: "Archive" },
  unarchive: { label: "取消归档", icon: "ArchiveRestore" },
  trash: { label: "删除笔记", icon: "Trash2", danger: true },
  restore: { label: "恢复笔记", icon: "Undo2" },
  purge: { label: "彻底删除", icon: "Trash2", danger: true },
};

export function NotesScreen(props: PluginScreenProps) {
  return <NotesHostScreen key={props.host.id} {...props} />;
}

export function NotesPanel(props: PluginWorkspacePanelProps) {
  return <NotesHostScreen key={props.host.id} {...props} inExplorer />;
}

function NotesHostScreen({ theme, layout, navigation, host, inExplorer = false }: PluginSurfaceProps & { inExplorer?: boolean }) {
  const paseo = usePaseo();
  const toast = useToast();
  const compact = layout.compact || inExplorer;
  const read = useRpc(notesRpc.read);
  const write = useRpc(notesRpc.write);
  const readHostTime = useRpc(notesTimeRpc);
  const readWorkspaceStatus = useRpc(workspaceStatusRpc);
  const [document, setDocument] = useState<Notes | null>(null);
  const [loadError, setLoadError] = useState("");
  const hostTimeOffset = useRef(0);
  const watch = useSubscription(notesWatch, {}, (event) => {
    if (event.status === "invalid") { setLoadError(event.error); return; }
    hostTimeOffset.current = event.hostTime - Date.now();
    setLoadError("");
    setDocument(event.values);
  });
  const catalogQuery = useQuery({
    queryKey: ["notes-catalog", host.id],
    queryFn: async (): Promise<Catalog> => {
      const projectsResult = await paseo.projects.list();
      const workspaces: Workspace[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof paseo.workspaces.list>> = await paseo.workspaces.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } });
        workspaces.push(...page.entries.map((item) => ({ id: item.id, name: item.title || item.name || item.id, projectId: item.projectId || null, projectName: item.projectDisplayName || "" })));
        cursor = page.pageInfo.nextCursor;
      } while (cursor);
      return { projects: projectsResult.projects.map((item) => ({ id: item.projectId, name: item.projectCustomName?.trim() || item.projectDisplayName || item.projectId, path: item.projectRootPath, key: item.projectKey })), workspaces };
    },
  });
  const notes = document?.notes ?? [];
  const folders = document?.folders ?? [];
  const workspaceIds = useMemo(() => [...new Set(notes.flatMap((note) => [note.workspaceId, note.origin?.workspaceId].filter((id): id is string => !!id)))].sort(), [notes]);
  const workspaceStatusQuery = useQuery({
    queryKey: ["notes-workspace-status", host.id, workspaceIds],
    enabled: workspaceIds.length > 0,
    queryFn: async () => {
      const entries: RpcOutput<typeof workspaceStatusRpc>["entries"] = [];
      for (let index = 0; index < workspaceIds.length; index += 1000) entries.push(...(await readWorkspaceStatus({ ids: workspaceIds.slice(index, index + 1000) })).entries);
      return entries;
    },
    refetchInterval: 15000,
  });
  const catalog = useMemo(() => {
    const projects = new Map<string, Project>();
    const workspaces = new Map<string, Workspace>();
    const statuses = new Map((workspaceStatusQuery.data ?? []).map((item) => [item.id, item]));
    for (const note of notes) {
      if (note.projectId) projects.set(note.projectId, { id: note.projectId, name: note.projectName || note.projectId });
      if (note.workspaceId) workspaces.set(note.workspaceId, { id: note.workspaceId, name: statuses.get(note.workspaceId)?.workspaceName || note.workspaceName || note.workspaceId, projectId: note.projectId, projectName: note.projectName, status: statuses.get(note.workspaceId)?.status ?? "unknown" });
    }
    for (const project of catalogQuery.data?.projects ?? []) projects.set(project.id, project);
    for (const workspace of catalogQuery.data?.workspaces ?? []) {
      workspaces.set(workspace.id, { ...workspace, status: statuses.get(workspace.id)?.status === "archived" ? "archived" : "active" });
      if (workspace.projectId && !projects.has(workspace.projectId)) projects.set(workspace.projectId, { id: workspace.projectId, name: workspace.projectName || workspace.projectId });
    }
    return { projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)), workspaces: [...workspaces.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }, [notes, catalogQuery.data, workspaceStatusQuery.data]);
  const [mode, setMode] = useState<Mode>("list");
  const [area, setArea] = useState<NoteArea>("active");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<Note | null>(null);
  const draggingRef = useRef<Note | null>(null);
  const [previous, setPrevious] = useState<Note | null>(null);
  const [draft, setDraft] = useState<Draft>({ title: "", content: "", projectId: null, workspaceId: null, folderId: null, tags: [] });
  const [projectFilters, setProjectFilters] = useState<string[]>([]);
  const [workspaceFilters, setWorkspaceFilters] = useState<string[]>([]);
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [visibleFolders, setVisibleFolders] = useState<Set<string>>(new Set());
  const [folderDialog, setFolderDialog] = useState<FolderDialog | null>(null);
  const [folderDraft, setFolderDraft] = useState("");
  const [folderError, setFolderError] = useState("");
  const [folderToDelete, setFolderToDelete] = useState<Folder | null>(null);
  const [saving, setSaving] = useState(false);
  const savingTask = useRef(false);
  const [error, setError] = useState("");
  const [noteToDelete, setNoteToDelete] = useState<Note | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [draftEditor, setDraftEditor] = useState<"source" | "rendered">("rendered");
  const [originalPreview, setOriginalPreview] = useState<{ id: string; markdown: string } | null>(null);
  const [originalLoading, setOriginalLoading] = useState(false);
  const originalTicket = useRef(0);
  useEffect(() => { setCollapsed(new Set()); setVisibleFolders(new Set()); }, [search, projectFilters, workspaceFilters, tagFilters]);
  const activeArea = area === "active";
  const trashArea = area === "trash";
  const now = Date.now() + hostTimeOffset.current;
  const areaNotes = notes.filter((note) => note.lifecycle.status === area && trashExpiresAt(note.lifecycle) > now);
  const selected = areaNotes.find((item) => item.id === selectedId) ?? null;
  const sourceAgentQuery = useQuery({
    queryKey: ["notes-source-agent", host.id, selected?.agentId],
    enabled: mode === "view" && !!selected?.agentId,
    queryFn: async (): Promise<{ status: "active" | "archived" | "unavailable" | "unknown"; workspaceId: string | null }> => {
      try {
        const result = await paseo.agents.ref(selected!.agentId!).refresh();
        if (!result) return { status: "unavailable", workspaceId: null };
        const status = typeof result.agent.archivedAt === "string" && result.agent.archivedAt ? "archived" : result.agent.archivedAt === null ? "active" : "unknown";
        return { status, workspaceId: result.agent.workspaceId ?? null };
      } catch { return { status: "unknown", workspaceId: null }; }
    },
    refetchInterval: 15000,
  });
  const sourceWorkspaceId = sourceAgentQuery.data?.workspaceId ?? selected?.origin?.workspaceId ?? null;
  const sourceWorkspaceQuery = useQuery({
    queryKey: ["notes-source-workspace", host.id, sourceWorkspaceId],
    enabled: mode === "view" && !!sourceWorkspaceId,
    queryFn: async () => (await readWorkspaceStatus({ ids: [sourceWorkspaceId!] })).entries[0]?.status ?? "unknown",
    refetchInterval: 15000,
  });
  const sourceWorkspaceStatus = sourceWorkspaceQuery.data === "archived" ? "archived" : sourceWorkspaceQuery.data === "active" || catalogQuery.data?.workspaces.some((item) => item.id === sourceWorkspaceId) ? "active" : "unknown";
  const c = theme.colors;
  const text = { color: c.foreground };
  const muted = { color: c.foregroundMuted, fontSize: 14, lineHeight: 20 };
  const field = { borderWidth: 1, borderColor: c.border, borderRadius: 8, color: c.foreground, backgroundColor: c.surface1, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, lineHeight: 20 };
  const query = search.trim().toLocaleLowerCase();
  const shown = areaNotes.filter((note) => (!projectFilters.length || (note.projectId !== null && projectFilters.includes(note.projectId))) && (!workspaceFilters.length || (note.workspaceId !== null && workspaceFilters.includes(note.workspaceId))) && (!tagFilters.length || note.tags.some((tag) => tagFilters.includes(tag))) && (!query || `${note.title}\n${note.content}\n${note.original ?? ""}\n${note.tags.join(" ")}\n${noteCode(note.id)}`.toLocaleLowerCase().includes(query)));
  const filtering = !!(query || projectFilters.length || workspaceFilters.length || tagFilters.length);
  const tree = buildNoteTree(folders, shown, activeArea && (!filtering || dragging !== null), activeArea ? visibleFolders : undefined);
  const tags = [...new Set(areaNotes.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b));

  const projectName = (id: string | null) => catalog.projects.find((item) => item.id === id)?.name ?? "";
  const workspaceName = (id: string | null) => catalog.workspaces.find((item) => item.id === id)?.name ?? "";
  const copyCode = async (id: string) => {
    try {
      await copyText(noteCode(id));
      toast.show("已复制笔记编码", { variant: "success" });
    } catch { toast.error("无法访问剪贴板，可在笔记详情中选中编码复制。"); }
  };
  const change = async (operation: NoteChange) => saveChange(() => read({}), write, operation);
  const toggleTask = async (note: Note, task: MarkdownTask) => {
    if (saving || savingTask.current) return;
    savingTask.current = true;
    setSaving(true); setError("");
    try {
      await change({ kind: "task.set", id: note.id, previousContent: note.content, offset: task.offset, checked: !task.checked, at: new Date().toISOString() });
    } catch (cause) { setError(errorText(cause)); }
    finally { savingTask.current = false; setSaving(false); }
  };
  const startDrag = (id: string): boolean => {
    const note = areaNotes.find((item) => item.id === id);
    if (!note || saving) return false;
    draggingRef.current = note; setDragging(note); setSelectedId(id); setError("");
    return true;
  };
  const endDrag = () => { draggingRef.current = null; setDragging(null); };
  const moveNote = async (folderId: string | null) => {
    const note = draggingRef.current;
    if (!note || note.folderId === folderId || saving) return;
    setSaving(true); setError("");
    try {
      await change({ kind: "update", previous: note, title: note.title, content: note.content, projectId: note.projectId, projectName: note.projectName, workspaceId: note.workspaceId, workspaceName: note.workspaceName, folderId, tags: note.tags, at: new Date().toISOString() });
      if (folderId) setCollapsed((value) => { const next = new Set(value); next.delete(folderId); return next; });
    } catch (cause) { setError(errorText(cause)); }
    finally { setSaving(false); }
  };
  const startNew = (folderId: string | null) => {
    setError(""); setNoteToDelete(null); setDraftEditor("rendered");
    setTagInput("");
    const workspaceId = workspaceFilters.length === 1 ? workspaceFilters[0] : null;
    const workspace = catalog.workspaces.find((item) => item.id === workspaceId);
    setDraft({ title: "", content: "", projectId: workspace?.projectId ?? (projectFilters.length === 1 ? projectFilters[0] : null), workspaceId, folderId, tags: tagFilters.length === 1 ? tagFilters : [] });
    setMode("new");
  };
  const startEdit = (note: Note) => {
    if (saving) return;
    originalTicket.current++; setOriginalLoading(false);
    setError(""); setPrevious(note); setDraftEditor("rendered"); setTagInput("");
    setDraft({ title: note.title, content: note.content, projectId: note.projectId, workspaceId: note.workspaceId, folderId: note.folderId, tags: note.tags });
    setMode("edit");
  };
  const save = async () => {
    if (saving) return;
    const title = draft.title.trim();
    if (!title) { setError("请填写笔记名称。"); return; }
    setSaving(true); setError("");
    const now = new Date().toISOString();
    try {
      const noteTags = normalizeTags([...draft.tags, canonicalTag(tagInput, tags)]);
      if (mode === "new") {
        const note: Note = { id: newId(), title, content: draft.content, original: null, origin: null, agentId: null, agentTitle: "", projectId: draft.projectId, projectName: projectName(draft.projectId), workspaceId: draft.workspaceId, workspaceName: workspaceName(draft.workspaceId), folderId: draft.folderId, tags: noteTags, createdAt: now, updatedAt: now, lifecycle: { status: "active" } };
        await change({ kind: "create", note });
        setSelectedId(note.id);
      } else if (previous) {
        await change({ kind: "update", previous, title, content: draft.content, projectId: draft.projectId, projectName: projectName(draft.projectId) || (draft.projectId === previous.projectId ? previous.projectName : ""), workspaceId: draft.workspaceId, workspaceName: workspaceName(draft.workspaceId) || (draft.workspaceId === previous.workspaceId ? previous.workspaceName : ""), folderId: draft.folderId, tags: noteTags, at: now });
      }
      setShowOriginal(false); setMode("view");
    } catch (cause) { setError(errorText(cause)); }
    finally { setSaving(false); }
  };
  const cancelNoteDelete = () => {
    if (saving) return;
    setNoteToDelete(null); setError("");
  };
  const runNoteAction = async (note: Note, action: NoteLifecycleAction) => {
    if (saving) return;
    originalTicket.current++; setOriginalLoading(false);
    setSaving(true); setError("");
    try {
      const { now } = await readHostTime({});
      await change({ kind: "lifecycle", action, id: note.id, previous: note.lifecycle, at: now });
      setMode("list");
      setSelectedId((id) => id === note.id ? null : id);
      setNoteToDelete(null);
    }
    catch (cause) { setError(errorText(cause)); }
    finally { setSaving(false); }
  };
  const requestNoteAction = (id: string, action: NoteLifecycleAction) => {
    const note = areaNotes.find((item) => item.id === id);
    if (!note || saving) return;
    if (action === "purge") { setError(""); setNoteToDelete(note); }
    else void runNoteAction(note, action);
  };
  const noteActions: NoteMenuAction[] = noteLifecycleActions[area].map((action) => ({
    ...lifecycleActions[action],
    onPress: (id) => requestNoteAction(id, action),
  }));
  const copyAction: NoteMenuAction = { label: "复制笔记编码", icon: "Copy", onPress: (id) => void copyCode(id) };
  const switchArea = (next: NoteArea) => {
    if (area === next || saving) return;
    setArea(next);
    setSelectedId(null);
    setCollapsed(new Set());
    setError("");
  };
  const openFolderDialog = (dialog: FolderDialog) => {
    setFolderError(""); setFolderDraft(dialog.kind === "rename" ? dialog.previous.name : ""); setFolderDialog(dialog);
  };
  const saveFolder = async () => {
    if (!folderDialog || saving) return;
    setSaving(true); setFolderError("");
    try {
      if (folderDialog.kind === "create") {
        const parentId = folderDialog.parent?.id ?? null;
        const id = newId();
        await change({ kind: "folder.create", folder: { id, name: folderDraft, parentId } });
        setVisibleFolders((value) => new Set(value).add(id));
        if (parentId) setCollapsed((value) => { const next = new Set(value); next.delete(parentId); return next; });
      } else await change({ kind: "folder.rename", previous: folderDialog.previous, name: folderDraft });
      setFolderDialog(null);
    } catch (cause) { setFolderError(errorText(cause)); }
    finally { setSaving(false); }
  };
  const removeFolder = async () => {
    if (!folderToDelete || saving) return;
    setSaving(true); setFolderError("");
    try { await change({ kind: "folder.delete", previous: folderToDelete, at: new Date().toISOString() }); setFolderToDelete(null); }
    catch (cause) { setFolderError(errorText(cause)); }
    finally { setSaving(false); }
  };
  const toggleOriginal = (note: Note) => {
    if (showOriginal) { originalTicket.current++; setOriginalLoading(false); setShowOriginal(false); return; }
    setShowOriginal(true);
    if (!note.agentId || note.original === null || originalPreview?.id === note.id) return;
    const ticket = ++originalTicket.current;
    setOriginalLoading(true);
    void recoverSelectionMarkdown(paseo.agents.ref(note.agentId).timeline, note.original).then((markdown) => {
      if (ticket === originalTicket.current && markdown !== null) setOriginalPreview({ id: note.id, markdown });
    }).catch(() => {}).finally(() => { if (ticket === originalTicket.current) setOriginalLoading(false); });
  };
  const action = (label: string, onPress: () => void, primary = false, disabled = false, icon?: string) => <ActionButton key={label} theme={theme} label={label} icon={icon} onPress={onPress} variant={primary ? "primary" : "secondary"} disabled={disabled} />;
  const iconAction = (label: string, icon: string, onPress: () => void, danger = false) => <IconButton key={label} theme={theme} label={label} icon={icon} onPress={onPress} danger={danger} />;
  const heading = (title: string) => <Text style={{ includeFontPadding: false, color: c.foreground, fontSize: 20, lineHeight: 28, fontWeight: "700", flexShrink: 1 }}>{title}</Text>;
  const status = loadError || (watch.status === "error" ? watch.error.message : watch.status === "closed" ? "实时连接已关闭，请重新打开笔记。" : "");
  const editing = mode === "new" || mode === "edit";
  const selectedWorkspace = catalog.workspaces.find((item) => item.id === selected?.workspaceId);
  const workspaceLabel = selectedWorkspace?.status === "archived" ? "（已归档）" : selectedWorkspace?.status === "unknown" ? "（状态未知）" : "";
  const agentLabel = sourceAgentQuery.data?.status === "archived" ? "对话已归档" : sourceAgentQuery.data?.status === "unavailable" ? "对话不可用" : sourceAgentQuery.data?.status === "unknown" ? "对话状态未知" : "";

  return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
    <ScrollView contentContainerStyle={{ padding: compact ? 14 : 24, gap: 14, paddingBottom: editing ? (compact ? 14 : 24) : 48, flexGrow: editing ? 1 : undefined }} keyboardShouldPersistTaps="handled">
      {status ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>笔记读取失败：{status}</Text> : null}
      {catalogQuery.isError ? <Text style={{ color: c.statusWarning }}>项目列表读取失败：{errorText(catalogQuery.error)}。已有笔记仍可查看。</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{error}</Text> : null}
      {!document && !status ? <Text style={muted}>正在读取笔记…</Text> : null}
      {mode === "list" && document ? <>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {noteAreas.map(({ id, label }) => action(label, () => switchArea(id), area === id, saving))}
          </View>
          {activeArea ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{iconAction("新建文件夹", "FolderPlus", () => openFolderDialog({ kind: "create", parent: null }))}{action("新建笔记", () => startNew(null), true, saving)}</View> : null}
        </View>
        {trashArea ? <Text style={muted}>回收站中的笔记会在删除 {trashRetentionDays} 天后自动清理。</Text> : null}
        <View style={{ minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1 }}>
          <InlineIcon name="Search" size={15} color={c.foregroundMuted} />
          <TextInput accessibilityLabel="搜索笔记" value={search} onChangeText={setSearch} placeholder="搜索标题、内容、标签或编码" placeholderTextColor={c.foregroundMuted} style={{ flex: 1, minWidth: 0, paddingVertical: 8, paddingHorizontal: 0, color: c.foreground, fontSize: 14, lineHeight: 20 }} />
        </View>
        <NoteFilters theme={theme} hostId={host.id} projects={catalog.projects} workspaces={catalog.workspaces} notes={areaNotes} projectIds={projectFilters} workspaceIds={workspaceFilters} tagIds={tagFilters} onProjectsChange={setProjectFilters} onWorkspacesChange={setWorkspaceFilters} onTagsChange={setTagFilters} />
        <Text style={muted}>{shown.length} 条笔记</Text>
        <NoteTree key={area} theme={theme} tree={tree} collapsed={collapsed} selectedId={selectedId} dragging={dragging} manageFolders={activeArea} dragNotes={!trashArea} menuActions={trashArea ? noteActions : [copyAction, ...noteActions]}
          onDragStart={startDrag} onCanDrop={(folderId) => !!draggingRef.current && draggingRef.current.folderId !== folderId} onDrop={(folderId) => void moveNote(folderId)} onDragEnd={endDrag}
          onToggle={(id) => setCollapsed((value) => { const next = new Set(value); if (next.has(id)) next.delete(id); else next.add(id); return next; })}
          onOpen={(note) => { originalTicket.current++; setOriginalLoading(false); setOriginalPreview(null); setSelectedId(note.id); setShowOriginal(false); setNoteToDelete(null); setError(""); setMode("view"); }}
          onNewNote={(folder) => startNew(folder.id)} onCreate={(parent) => openFolderDialog({ kind: "create", parent })} onRename={(previous) => openFolderDialog({ kind: "rename", previous })} onDelete={(folder) => { setFolderError(""); setFolderToDelete(folder); }} />
        {!shown.length ? <Text style={muted}>{areaNotes.length || filtering ? "没有符合条件的笔记。" : noteAreas.find(({ id }) => id === area)?.empty}</Text> : null}
        <Modal title={folderDialog?.kind === "rename" ? "重命名文件夹" : "新建文件夹"} open={folderDialog !== null} onOpenChange={(open) => { if (!open && !saving) { setFolderDialog(null); setFolderError(""); } }}><Modal.Content>
          {folderDialog?.kind === "create" && folderDialog.parent ? <Text style={muted}>上级文件夹：{folderPath(folders, folderDialog.parent.id)}</Text> : null}
          <TextInput accessibilityLabel="文件夹名称" value={folderDraft} onChangeText={(value) => { setFolderDraft(value); setFolderError(""); }} placeholder="输入文件夹名称" placeholderTextColor={c.foregroundMuted} maxLength={100} onSubmitEditing={() => void saveFolder()} style={field} />
          {folderError ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{folderError}</Text> : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{action("取消", () => { setFolderDialog(null); setFolderError(""); }, false, saving)}{action(saving ? "正在保存…" : "保存文件夹", () => void saveFolder(), true, saving)}</View>
        </Modal.Content></Modal>
        <Modal title="删除文件夹" open={folderToDelete !== null} onOpenChange={(open) => { if (!open && !saving) { setFolderToDelete(null); setFolderError(""); } }}><Modal.Content>
          <Text style={text}>确定删除“{folderToDelete?.name}”吗？其中的笔记和子文件夹会移到上一级。</Text>
          {folderError ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{folderError}</Text> : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{action("取消", () => { setFolderToDelete(null); setFolderError(""); }, false, saving)}<ActionButton theme={theme} label={saving ? "正在删除…" : "确认删除文件夹"} disabled={saving} onPress={() => void removeFolder()} variant="danger" /></View>
        </Modal.Content></Modal>
      </> : null}
      {mode === "view" ? <>
        {action("返回笔记列表", () => { originalTicket.current++; setOriginalLoading(false); setMode("list"); setError(""); }, false, false, "ArrowLeft")}
        {!selected ? <Text style={muted}>笔记不存在或已删除。</Text> : <>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              {heading(selected.title)}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {activeArea ? iconAction("编辑", "Pencil", () => startEdit(selected)) : null}
                {selected.agentId && navigation ? iconAction("前往原对话", "ExternalLink", () => {
                  if (sourceAgentQuery.data?.status === "unavailable") { setError("原对话当前不可用，仍可查看保存的原始选文。"); return; }
                  openNoteSource(selected, paseo.agents.ref(selected.agentId!).timeline, () => navigation.openAgent({ agentId: selected.agentId!, serverId: host.id }), sourceWorkspaceStatus === "archived");
                }) : null}
                {sourceWorkspaceId && sourceWorkspaceStatus === "archived" && navigation ? iconAction("打开归档工作区", "FolderOpen", () => navigation.openWorkspace({ workspaceId: sourceWorkspaceId, serverId: host.id })) : null}
                {selected.original !== null ? iconAction(showOriginal ? "查看笔记内容" : "查看原始选文", showOriginal ? "FileText" : "Eye", () => toggleOriginal(selected)) : null}
                {noteActions.map(({ label, icon, danger, onPress }) => iconAction(label, icon, () => onPress(selected.id), danger))}
              </View>
            </View>
            {!trashArea ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text selectable style={{ ...muted, flex: 1, minWidth: 0 }}>{noteCode(selected.id)}</Text>
              {iconAction("复制笔记编码", "Copy", () => void copyCode(selected.id))}
            </View> : <Text style={muted}>自动清理时间：{new Date(trashExpiresAt(selected.lifecycle)).toLocaleString()}</Text>}
            <Text style={muted}>{[projectName(selected.projectId) || selected.projectName, selected.workspaceId ? `${workspaceName(selected.workspaceId) || selected.workspaceName || selected.workspaceId}${workspaceLabel}` : ""].filter(Boolean).join(" · ") || "未关联项目"}</Text>
            {selected.agentId ? <Text style={muted}>来源：{[selected.origin?.projectName || selected.origin?.projectId, selected.origin?.workspaceName || selected.origin?.workspaceId, selected.agentTitle || "原对话", selected.origin ? "" : "原始工作区未记录", agentLabel].filter(Boolean).join(" · ")}</Text> : null}
            {sourceWorkspaceStatus === "archived" ? <Text style={muted}>原对话所在工作区已归档，可尝试打开对话，或打开工作区查看恢复选项。</Text> : null}
            {selected.tags.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}><InlineIcon name="Tag" size={14} color={c.foregroundMuted} />{selected.tags.map((tag) => <Text key={tag} style={{ includeFontPadding: false, color: c.foregroundMuted, fontSize: 12, lineHeight: 18, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5, borderWidth: 1, borderColor: c.border }}>{tag}</Text>)}</View> : null}
          </View>
          <View style={{ height: 1, backgroundColor: c.border }} />
          <View style={{ gap: 8 }}>
            <Text style={muted}>{showOriginal ? "保存时的原始选文" : "笔记内容"}{showOriginal && originalLoading ? "（正在查找原文格式…）" : ""}</Text>
            <NoteMarkdown allowAddToChat={inExplorer} value={(showOriginal ? (originalPreview?.id === selected.id ? originalPreview.markdown : selected.original) : selected.content) || ""} agentId={selected.agentId} workspaceId={selected.origin?.workspaceId ?? selected.workspaceId} style={{ padding: 14, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}
              tasks={!showOriginal && !trashArea ? { colors: c, disabled: saving, toggle: (task) => void toggleTask(selected, task) } : undefined} />
          </View>
        </>}
      </> : null}
      {editing ? <>
        {heading(mode === "new" ? "新建笔记" : "编辑笔记")}
        <View style={{ gap: 8 }}>
          <Text style={muted}>名称</Text>
          <TextInput accessibilityLabel="笔记名称" value={draft.title} onChangeText={(title) => setDraft((value) => ({ ...value, title }))} placeholder="给笔记起个名字" placeholderTextColor={c.foregroundMuted} maxLength={200} style={field} />
        </View>
        <View style={{ gap: 8, flexGrow: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <Text style={muted}>内容</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {action("源码", () => setDraftEditor("source"), draftEditor === "source", saving)}
              {action("渲染", () => setDraftEditor("rendered"), draftEditor === "rendered", saving)}
            </View>
          </View>
          {draftEditor === "rendered" ? <MarkdownEditor theme={theme} value={draft.content} onChange={(content) => setDraft((value) => ({ ...value, content }))} minHeight={compact ? 180 : 260} disabled={saving} />
            : <TextInput accessibilityLabel="笔记内容" value={draft.content} onChangeText={(content) => setDraft((value) => ({ ...value, content }))} placeholder="输入 Markdown 或普通文本" placeholderTextColor={c.foregroundMuted} multiline editable={!saving} textAlignVertical="top" style={[field, { minHeight: compact ? 180 : 260, flexGrow: 1, fontFamily: "monospace", ...(Platform.OS === "web" && { caretColor: c.accent }) }]} />}
        </View>
        <View style={{ gap: 8, zIndex: 20 }}>
          <Text style={muted}>关联项目和工作区</Text>
          <NoteFilters mode="association" theme={theme} hostId={host.id} projects={catalog.projects} workspaces={catalog.workspaces} notes={notes} projectIds={draft.projectId ? [draft.projectId] : []} workspaceIds={draft.workspaceId ? [draft.workspaceId] : []} onProjectsChange={(ids) => setDraft((value) => ({ ...value, projectId: ids[0] ?? null, workspaceId: value.projectId === (ids[0] ?? null) ? value.workspaceId : null }))} onWorkspacesChange={(ids) => {
            const workspace = catalog.workspaces.find((item) => item.id === ids[0]);
            setDraft((value) => ({ ...value, workspaceId: ids[0] ?? null, projectId: workspace?.projectId ?? value.projectId }));
          }} />
        </View>
        <View style={{ gap: 8 }}><Text style={muted}>文件夹</Text><FolderPicker theme={theme} folders={folders} value={draft.folderId} onChange={(folderId) => setDraft((value) => ({ ...value, folderId }))} /></View>
        <View style={{ gap: 8 }}><Text style={muted}>标签</Text><TagEditor theme={theme} tags={draft.tags} input={tagInput} suggestions={tags} onChange={(tags) => setDraft((value) => ({ ...value, tags }))} onInput={setTagInput} /></View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>{action(saving ? "正在保存…" : "保存", () => void save(), true, saving)}{action("取消", () => { setError(""); setMode(mode === "new" ? "list" : "view"); }, false, saving)}</View>
      </> : null}
    </ScrollView>
    <Modal title="彻底删除笔记" open={noteToDelete !== null} onOpenChange={(open) => { if (!open) cancelNoteDelete(); }}>
      <Modal.Content>
        <Text style={text}>确定彻底删除“{noteToDelete?.title}”吗？彻底删除后无法恢复。</Text>
        {error ? <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          {action("取消", cancelNoteDelete, false, saving)}
          <ActionButton theme={theme} label={saving ? "正在删除…" : "确认彻底删除"} disabled={saving} onPress={() => { if (noteToDelete) void runNoteAction(noteToDelete, "purge"); }} variant="danger" />
        </View>
      </Modal.Content>
    </Modal>
  </View>;
}
