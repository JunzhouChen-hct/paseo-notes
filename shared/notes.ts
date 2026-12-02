import { defineRpc, defineSettings, defineSubscription, settingsRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { setMarkdownTask } from "./markdown-tasks";

const legacyNoteSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  content: z.string(),
  original: z.string().nullable(),
  source: z.object({ rowId: z.string().nullable(), text: z.string(), quote: z.string(), offset: z.number().int().nonnegative().nullable() }).optional(),
  agentId: z.string().nullable(),
  agentTitle: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string(),
  workspaceId: z.string().nullable(),
  workspaceName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const categorizedNoteSchema = legacyNoteSchema.extend({
  folderId: z.string().min(1).nullable(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20),
});
const sourcedNoteSchema = categorizedNoteSchema.extend({
  origin: z.object({ projectId: z.string().nullable(), projectName: z.string(), workspaceId: z.string().nullable(), workspaceName: z.string() }).nullable(),
});
const noteLifecycleSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("active") }),
  z.object({ status: z.literal("archived") }),
  z.object({ status: z.literal("trash"), deletedAt: z.iso.datetime(), restoreTo: z.enum(["active", "archived"]) }),
]);
export const noteSchema = sourcedNoteSchema.extend({ lifecycle: noteLifecycleSchema });
export const folderSchema = z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(100), parentId: z.string().min(1).nullable() });
export type Note = z.infer<typeof noteSchema>;
export type Folder = z.infer<typeof folderSchema>;
export type NoteLifecycle = Note["lifecycle"];
export type NoteArea = NoteLifecycle["status"];
export type NoteLifecycleAction = "archive" | "unarchive" | "trash" | "restore" | "purge";
export const noteLifecycleActions: Record<NoteArea, readonly NoteLifecycleAction[]> = {
  active: ["archive", "trash"],
  archived: ["unarchive", "trash"],
  trash: ["restore", "purge"],
};
export const trashRetentionDays = 90;
const trashRetentionMs = trashRetentionDays * 24 * 60 * 60 * 1000;
export const NOTE_CODE_PREFIX = "paseo-note:";
export const noteCode = (id: string): string => `${NOTE_CODE_PREFIX}${encodeURIComponent(id)}`;

const defaultEmptyNotes = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0 ? { notes: [], folders: [] } : value;
export const notesSchema = z.preprocess(defaultEmptyNotes, z.object({ notes: z.array(noteSchema), folders: z.array(folderSchema) }));
export type Notes = z.infer<typeof notesSchema>;
export function migrateNotes(values: unknown, fromVersion: number): Notes {
  if (fromVersion === 1) {
    const old = z.object({ notes: z.array(legacyNoteSchema).default([]) }).parse(values);
    return { notes: old.notes.map((note) => ({ ...note, folderId: null, tags: [], origin: null, lifecycle: { status: "active" } })), folders: [] };
  }
  if (fromVersion === 2) {
    const old = z.preprocess(defaultEmptyNotes, z.object({ notes: z.array(categorizedNoteSchema), folders: z.array(folderSchema) })).parse(values);
    return { ...old, notes: old.notes.map((note) => ({ ...note, origin: null, lifecycle: { status: "active" } })) };
  }
  if (fromVersion === 3) {
    const old = z.preprocess(defaultEmptyNotes, z.object({ notes: z.array(sourcedNoteSchema), folders: z.array(folderSchema) })).parse(values);
    return { ...old, notes: old.notes.map((note) => ({ ...note, lifecycle: { status: "active" } })) };
  }
  throw new Error("不支持的笔记数据版本。");
}
export const notesSettings = defineSettings({ id: "notes", scope: "host", version: 4, schema: notesSchema, migrate: migrateNotes });
export const notesRpc = settingsRpc(notesSettings.id);
export const notesTimeRpc = defineRpc({
  name: "notes.time",
  input: z.object({}),
  output: z.object({ now: z.number().int().nonnegative() }),
});

export const workspaceStatusRpc = defineRpc({
  name: "workspace.status",
  input: z.object({ ids: z.array(z.string().min(1)).max(10000) }),
  output: z.object({ entries: z.array(z.object({ id: z.string(), status: z.enum(["active", "archived", "unknown"]), workspaceName: z.string().nullable(), projectId: z.string().nullable() })) }),
});

export const notesWatch = defineSubscription({
  name: "notes.watch",
  input: z.object({}),
  event: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ready"), revision: z.string(), values: notesSchema, hostTime: z.number().int().nonnegative() }),
    z.object({ status: z.literal("invalid"), revision: z.string(), error: z.string() }),
  ]),
});

export type NoteChange =
  | { kind: "create"; note: Note }
  | { kind: "update"; previous: Note; title: string; content: string; projectId: string | null; projectName: string; workspaceId: string | null; workspaceName: string; folderId: string | null; tags: string[]; at: string }
  | { kind: "task.set"; id: string; previousContent: string; offset: number; checked: boolean; at: string }
  | { kind: "lifecycle"; action: NoteLifecycleAction; id: string; previous: NoteLifecycle; at: number }
  | { kind: "trash.expire"; at: number }
  | { kind: "folder.create"; folder: Folder }
  | { kind: "folder.rename"; previous: Folder; name: string }
  | { kind: "folder.delete"; previous: Folder; at: string };

export function normalizeTags(values: string[]): string[] {
  const tags: string[] = [], seen = new Set<string>();
  for (const value of values) {
    const name = value.trim(), key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    if (name.length > 50) throw new Error("标签最多 50 个字符。");
    tags.push(name); seen.add(key);
  }
  if (tags.length > 20) throw new Error("每条笔记最多添加 20 个标签。");
  return tags;
}

function validateFolderName(folders: Folder[], parentId: string | null, name: string, excludedId?: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("请填写文件夹名称。");
  if (trimmed.length > 100) throw new Error("文件夹名称最多 100 个字符。");
  if (folders.some((folder) => folder.id !== excludedId && folder.parentId === parentId && folder.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) throw new Error("同一级已存在同名文件夹。");
  return trimmed;
}

function requireFolder(folders: Folder[], id: string | null): void {
  if (id !== null && !folders.some((folder) => folder.id === id)) throw new Error("文件夹已不存在，请重新选择。");
}

export function trashExpiresAt(lifecycle: NoteLifecycle): number {
  return lifecycle.status === "trash" ? Date.parse(lifecycle.deletedAt) + trashRetentionMs : Infinity;
}

function applyLifecycleChange(document: Notes, change: Extract<NoteChange, { kind: "lifecycle" }>): Notes {
  const note = document.notes.find((item) => item.id === change.id);
  if (!note) throw new Error("笔记已被删除。");
  const { lifecycle } = note;
  const { action, previous, at } = change;
  if (lifecycle.status !== previous.status ||
      (lifecycle.status === "trash" && previous.status === "trash" && lifecycle.deletedAt !== previous.deletedAt) ||
      !noteLifecycleActions[lifecycle.status].includes(action)) {
    throw new Error("笔记状态已改变，请刷新后重试。");
  }
  if (trashExpiresAt(lifecycle) <= at) throw new Error("笔记已超过回收站保留期限。");
  if (action === "purge") return { ...document, notes: document.notes.filter((item) => item.id !== note.id) };
  let next: NoteLifecycle;
  if (lifecycle.status === "trash") next = { status: lifecycle.restoreTo };
  else if (action === "trash") next = { status: "trash", deletedAt: new Date(at).toISOString(), restoreTo: lifecycle.status };
  else next = { status: action === "archive" ? "archived" : "active" };
  return { ...document, notes: document.notes.map((item) => item.id === note.id ? { ...item, lifecycle: next } : item) };
}

export function applyChange(document: Notes, change: NoteChange): Notes {
  if (change.kind === "lifecycle") return applyLifecycleChange(document, change);
  if (change.kind === "trash.expire") {
    const notes = document.notes.filter((note) => trashExpiresAt(note.lifecycle) > change.at);
    return notes.length === document.notes.length ? document : { ...document, notes };
  }
  const { folders } = document;
  if (change.kind === "folder.create") {
    if (folders.some((folder) => folder.id === change.folder.id)) throw new Error("文件夹编号冲突，请重试。");
    requireFolder(folders, change.folder.parentId);
    const name = validateFolderName(folders, change.folder.parentId, change.folder.name);
    return { ...document, folders: [...folders, { ...change.folder, name }] };
  }
  if (change.kind === "folder.rename" || change.kind === "folder.delete") {
    const current = folders.find((folder) => folder.id === change.previous.id);
    if (!current) throw new Error("文件夹已不存在，请刷新后重试。");
    if (JSON.stringify(folderSchema.parse(current)) !== JSON.stringify(folderSchema.parse(change.previous))) throw new Error("文件夹已在其他窗口修改，请重新打开后重试。");
    if (change.kind === "folder.rename") {
      const name = validateFolderName(folders, current.parentId, change.name, current.id);
      return { ...document, folders: folders.map((folder) => folder.id === current.id ? { ...folder, name } : folder) };
    }
    for (const child of folders.filter((folder) => folder.parentId === current.id)) validateFolderName(folders, current.parentId, child.name, current.id);
    return { ...document, folders: folders.filter((folder) => folder.id !== current.id).map((folder) => folder.parentId === current.id ? { ...folder, parentId: current.parentId } : folder), notes: document.notes.map((note) => note.folderId === current.id ? { ...note, folderId: current.parentId, updatedAt: change.at } : note) };
  }
  if (change.kind === "create") {
    if (document.notes.some((note) => note.id === change.note.id)) throw new Error("笔记编号冲突，请重试。");
    requireFolder(folders, change.note.folderId);
    return { ...document, notes: [{ ...change.note, tags: normalizeTags(change.note.tags) }, ...document.notes] };
  }
  if (change.kind === "task.set") {
    const current = document.notes.find((note) => note.id === change.id);
    if (!current || current.lifecycle.status === "trash") throw new Error("笔记已删除，无法修改任务状态。");
    if (current.content !== change.previousContent) throw new Error("笔记内容已在其他窗口修改，请重新勾选。");
    const content = setMarkdownTask(current.content, change.offset, change.checked);
    if (content === null) throw new Error("找不到任务复选框，请重新打开笔记。");
    if (content === current.content) return document;
    return { ...document, notes: document.notes.map((note) => note.id === current.id ? { ...note, content, updatedAt: change.at } : note) };
  }
  const current = document.notes.find((note) => note.id === change.previous.id);
  if (!current) throw new Error("笔记已被删除，无法保存。");
  if (JSON.stringify(noteSchema.parse(current)) !== JSON.stringify(noteSchema.parse(change.previous))) throw new Error("笔记已在其他窗口修改，请取消编辑并重新打开后再保存。");
  const title = change.title.trim();
  if (!title) throw new Error("请填写笔记名称。");
  requireFolder(folders, change.folderId);
  const updated: Note = {
    ...current,
    title,
    content: change.content,
    projectId: change.projectId,
    projectName: change.projectName,
    workspaceId: change.workspaceId,
    workspaceName: change.workspaceName,
    folderId: change.folderId,
    tags: normalizeTags(change.tags),
    updatedAt: change.at,
  };
  return { ...document, notes: document.notes.map((note) => note.id === current.id ? updated : note) };
}
