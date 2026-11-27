import type { Folder, Note } from "../shared/notes";

export type FolderNode = { folder: Folder; folders: FolderNode[]; notes: Note[] };

export function buildNoteTree(folders: Folder[], notes: Note[], includeEmpty: boolean, visibleFolders: ReadonlySet<string> = new Set()): { folders: FolderNode[]; notes: Note[] } {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const children = new Map<string | null, Folder[]>();
  const entries = new Map<string | null, Note[]>();
  for (const folder of folders) {
    let parentId = folder.parentId;
    const seen = new Set([folder.id]);
    for (let cursor = parentId; cursor; cursor = byId.get(cursor)?.parentId ?? null) {
      if (seen.has(cursor) || !byId.has(cursor)) { parentId = null; break; }
      seen.add(cursor);
    }
    const list = children.get(parentId) ?? [];
    list.push(folder); children.set(parentId, list);
  }
  for (const note of notes) {
    const parentId = note.folderId && byId.has(note.folderId) ? note.folderId : null;
    const list = entries.get(parentId) ?? [];
    list.push(note); entries.set(parentId, list);
  }
  const makeFolders = (parentId: string | null): FolderNode[] => (children.get(parentId) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).flatMap((folder) => {
    const branch = { folder, folders: makeFolders(folder.id), notes: entries.get(folder.id) ?? [] };
    return includeEmpty || visibleFolders.has(folder.id) || branch.folders.length || branch.notes.length ? [branch] : [];
  });
  return { folders: makeFolders(null), notes: entries.get(null) ?? [] };
}

export function folderPath(folders: Folder[], id: string | null): string {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [], seen = new Set<string>();
  for (let cursor = id; cursor && !seen.has(cursor);) {
    seen.add(cursor);
    const folder = byId.get(cursor);
    if (!folder) break;
    names.unshift(folder.name); cursor = folder.parentId;
  }
  return names.join(" / ") || "未分类";
}
