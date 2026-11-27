import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import type { Note } from "../shared/notes";
import { InlineIcon } from "./icon-button";

export type Project = { id: string; name: string; path?: string; key?: string };
export type Workspace = { id: string; name: string; projectId: string | null; projectName: string; status?: "active" | "archived" | "unknown" };

type Props = {
  theme: PluginScreenProps["theme"];
  hostId: string;
  mode?: "filter" | "association";
  projects: Project[];
  workspaces: Workspace[];
  notes: Note[];
  projectIds: string[];
  workspaceIds: string[];
  tagIds?: string[];
  onProjectsChange(ids: string[]): void;
  onWorkspacesChange(ids: string[]): void;
  onTagsChange?(ids: string[]): void;
};

type FilterKind = "project" | "workspace" | "tag";
type MenuRow = { id: string; name: string; kind: FilterKind; count: number; selected: boolean; project?: Project; status?: Workspace["status"]; select(): void };
type MenuGroup = { id: string; title?: string; project?: Project; rows: MenuRow[] };
type KeyEvent = { key: string; isComposing?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; preventDefault(): void; stopPropagation(): void };
type PointerEvent = { target: unknown };
declare const document: {
  addEventListener(type: string, listener: (event: never) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: never) => void, capture?: boolean): void;
};

const MENU = { width: 280, workspaceWidth: 260, maxHeight: 420, radius: 12, padV: 10, inset: 10, rowHeight: 32, detailRowHeight: 44, titleHeight: 28, searchHeight: 36, gap: 8 } as const;
const IDENTITY_COLORS = ["#7a6aa8", "#3d7ea6", "#388068", "#a4673a", "#b05c80", "#6a70b8", "#368080", "#b06260", "#8f7838", "#5179b0"] as const;
const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
const kindLabel = (kind: FilterKind | null) => kind === "project" ? "项目" : kind === "tag" ? "标签" : "工作区";

function ProjectIcon({ project, hostId, size = 16 }: { project: Project; hostId: string; size?: number }) {
  const key = project.key || JSON.stringify([hostId, project.id]);
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const segments = project.name.trim().split("/").filter(Boolean);
  const initial = (segments[segments.length - 1] || project.name.trim()).charAt(0).toUpperCase();
  return <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.25), backgroundColor: IDENTITY_COLORS[hash % IDENTITY_COLORS.length], alignItems: "center", justifyContent: "center" }}><Text style={{ includeFontPadding: false, fontSize: Math.round(size * 0.66), lineHeight: size, fontWeight: "600", color: "#fff" }}>{initial}</Text></View>;
}

function textWidth(text: string): number {
  let width = 0;
  for (const char of text) width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(char) ? 2 : 1;
  return width;
}

function pathLines(path: string, columns: number): number {
  const parts = path.split("/");
  const tokens: string[] = [];
  parts.map((part, index) => index < parts.length - 1 ? `${part}/` : part).forEach((piece) => {
    if (textWidth(piece) <= columns) { tokens.push(piece); return; }
    piece.split("-").forEach((part, index, all) => {
      const token = index < all.length - 1 ? `${part}-` : part;
      if (index === 0 && tokens.length) tokens[tokens.length - 1] += token;
      else tokens.push(token);
    });
  });
  let lines = 1, used = 0;
  for (const token of tokens) {
    const width = textWidth(token);
    if (used > 0 && used + width > columns) { lines++; used = 0; }
    used += width;
    while (used > columns) { used -= columns; lines++; }
  }
  return lines;
}

function displayPath(path: string): string {
  const home = /^\/(?:Users|home)\/[^/]+(?=\/|$)/.exec(path) ?? /^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/i.exec(path);
  const short = home ? `~${path.slice(home[0].length)}` : path;
  const columns = 28;
  const fits = (value: string) => pathLines(value, columns) <= 1;
  if (fits(short)) return short;
  const segments = short.split("/");
  const last = segments.pop() ?? short;
  const head = segments.length > 2 ? segments.slice(0, 2).join("/") : null;
  const rest = head ? segments.slice(2) : segments;
  const lead = head ? `${head}/…/` : "…/";
  if (!fits(`${lead}${last}`)) {
    if (fits(`…/${last}`)) return `…/${last}`;
    const parts = last.split("-").map((part, index, all) => index < all.length - 1 ? `${part}-` : part);
    for (let from = 2; from < parts.length; from++) {
      const candidate = `…/${parts[0]}…${parts.slice(from).join("")}`;
      if (fits(candidate)) return candidate;
    }
    for (let from = 1; from < parts.length; from++) {
      const candidate = `…/…${parts.slice(from).join("")}`;
      if (fits(candidate)) return candidate;
    }
    const chars = [...last], room = Math.max(2, columns - 3);
    const left = Math.floor(room * 0.4);
    return `…/${chars.slice(0, left).join("")}…${chars.slice(-(room - left)).join("")}`;
  }
  let tail = last;
  for (let index = rest.length - 1; index >= 0; index--) {
    const next = `${rest[index]}/${tail}`;
    if (!fits(`${lead}${next}`)) break;
    tail = next;
  }
  return `${lead}${tail}`;
}

function OptionRow({ row, active, theme, hostId, association, onHover, onSelect }: { row: MenuRow; active: boolean; theme: Props["theme"]; hostId: string; association: boolean; onHover(active: boolean): void; onSelect(): void }) {
  const c = theme.colors;
  const detail = row.project?.path ? displayPath(row.project.path) : null;
  return <Pressable accessibilityRole={association ? "radio" : "checkbox"} accessibilityLabel={`${association ? "关联" : "筛选"}${kindLabel(row.kind)} ${row.name}`} accessibilityState={{ checked: row.selected }} aria-checked={row.selected} onHoverIn={() => onHover(true)} onHoverOut={() => onHover(false)} onPress={onSelect} style={({ pressed }) => ({ height: detail ? MENU.detailRowHeight : MENU.rowHeight, marginHorizontal: MENU.inset, paddingHorizontal: 8, borderRadius: 6, flexDirection: "row", alignItems: "center", gap: MENU.gap, backgroundColor: active || pressed ? c.surface1 : "transparent" })}>
    {row.kind === "project" && row.project ? <View style={{ width: 18, height: 20, alignItems: "center", justifyContent: "center" }}><ProjectIcon project={row.project} hostId={hostId} /></View> : <InlineIcon name={row.kind === "tag" ? "Tag" : "FolderGit2"} size={16} box={18} color={c.foregroundMuted} />}
    {detail ? <View style={{ flex: 1, minWidth: 0, gap: 2 }}><Text numberOfLines={1} style={{ includeFontPadding: false, fontSize: 14, lineHeight: 18, color: c.foreground }}>{row.name}</Text><Text numberOfLines={1} style={{ includeFontPadding: false, fontSize: 12, lineHeight: 16, color: c.foregroundMuted }}>{detail}</Text></View> : <Text numberOfLines={1} style={{ includeFontPadding: false, flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: c.foreground }}>{row.name}</Text>}
    {row.status === "archived" || row.status === "unknown" ? <Text style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 16 }}>{row.status === "archived" ? "已归档" : "状态未知"}</Text> : null}
    {!association ? <Text style={{ includeFontPadding: false, fontSize: 12, lineHeight: 18, color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{row.count}</Text> : null}
    {row.selected ? <InlineIcon name="Check" size={14} box={16} color={c.accent} /> : <View style={{ width: 16 }} />}
  </Pressable>;
}

export function NoteFilters({ theme, hostId, mode = "filter", projects, workspaces, notes, projectIds, workspaceIds, tagIds = [], onProjectsChange, onWorkspacesChange, onTagsChange }: Props) {
  const association = mode === "association";
  const [open, setOpen] = useState<FilterKind | null>(null);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(-1);
  const [anchor, setAnchor] = useState<{ x: number; y: number; height: number } | null>(null);
  const rootRef = useRef<View>(null);
  const projectRef = useRef<View>(null);
  const workspaceRef = useRef<View>(null);
  const tagRef = useRef<View>(null);
  const searchRef = useRef<TextInput>(null);
  const windowSize = useWindowDimensions();
  const c = theme.colors;
  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const counts = useMemo(() => {
    const projects = new Map<string, number>();
    const workspaces = new Map<string, number>();
    const tags = new Map<string, number>();
    for (const note of notes) {
      if (note.projectId) projects.set(note.projectId, (projects.get(note.projectId) ?? 0) + 1);
      if (note.workspaceId) workspaces.set(note.workspaceId, (workspaces.get(note.workspaceId) ?? 0) + 1);
      for (const tag of note.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    return { projects, workspaces, tags };
  }, [notes]);
  const changeProjects = (ids: string[]) => {
    onProjectsChange(ids);
    if (ids.length || association) {
      const allowed = new Set(workspaces.filter((workspace) => workspace.projectId && ids.includes(workspace.projectId)).map((workspace) => workspace.id));
      onWorkspacesChange(workspaceIds.filter((id) => allowed.has(id)));
    }
  };
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...names: (string | undefined)[]) => {
    const text = names.filter(Boolean).join(" ").toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  };
  const groups: MenuGroup[] = [];
  if (open === "project") {
    const rows = projects.filter((project) => matches(project.name, project.path)).map((project): MenuRow => ({ id: project.id, name: project.name, kind: "project", count: counts.projects.get(project.id) ?? 0, selected: projectIds.includes(project.id), project, select: () => changeProjects(association ? [project.id] : toggle(projectIds, project.id)) }));
    if (rows.length) groups.push({ id: "projects", rows });
  } else if (open === "workspace") {
    const grouped = new Map<string, MenuGroup>();
    for (const workspace of workspaces) {
      if (projectIds.length && (!workspace.projectId || !projectIds.includes(workspace.projectId))) continue;
      const project = projectsById.get(workspace.projectId ?? "");
      const title = project?.name || workspace.projectName || "未关联项目";
      if (!matches(title, workspace.name)) continue;
      const key = workspace.projectId ?? "";
      const group = grouped.get(key) ?? { id: key, title, project, rows: [] };
      group.rows.push({ id: workspace.id, name: workspace.name, kind: "workspace", status: workspace.status, count: counts.workspaces.get(workspace.id) ?? 0, selected: workspaceIds.includes(workspace.id), select: () => onWorkspacesChange(association ? [workspace.id] : toggle(workspaceIds, workspace.id)) });
      grouped.set(key, group);
    }
    groups.push(...[...grouped.values()].sort((a, b) => (a.title ?? "").localeCompare(b.title ?? "")));
  } else if (open === "tag") {
    const rows = [...counts.tags.entries()].filter(([tag]) => matches(tag)).sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]): MenuRow => ({ id: tag, name: tag, kind: "tag", count, selected: tagIds.includes(tag), select: () => onTagsChange?.(toggle(tagIds, tag)) }));
    if (rows.length) groups.push({ id: "tags", rows });
  }
  const rows = groups.flatMap((group) => group.rows);
  const rowIndexes = new Map(rows.map((row, index) => [row, index]));
  const latest = useRef({ search, active, rows });
  latest.current = { search, active, rows };
  const toggleMenu = (menu: FilterKind) => {
    setSearch(""); setActive(-1); setAnchor(null);
    setOpen(open === menu ? null : menu);
  };
  const selectRow = (row: MenuRow) => { row.select(); if (association) setOpen(null); else if (Platform.OS === "web") searchRef.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const ref = open === "project" ? projectRef : open === "tag" ? tagRef : workspaceRef;
    const timer = setTimeout(() => ref.current?.measureInWindow((x, y, _width, height) => setAnchor({ x, y, height })), 0);
    return () => clearTimeout(timer);
  }, [open, windowSize.width, windowSize.height]);
  useEffect(() => {
    if (!open || Platform.OS !== "web" || typeof document === "undefined") return;
    const pointer = (event: PointerEvent) => {
      const root = rootRef.current as unknown as { contains?(target: unknown): boolean } | null;
      if (root && !root.contains?.(event.target)) setOpen(null);
    };
    const key = (event: KeyEvent) => {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
      const current = latest.current;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (current.search) { setSearch(""); setActive(-1); } else setOpen(null);
      } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && current.rows.length) {
        event.preventDefault(); event.stopPropagation();
        const next = event.key === "ArrowDown" ? 1 : -1;
        setActive(current.active < 0 ? (next > 0 ? 0 : current.rows.length - 1) : (current.active + next + current.rows.length) % current.rows.length);
      } else if (event.key === "Enter" && current.active >= 0 && current.rows[current.active]) {
        event.preventDefault(); event.stopPropagation(); selectRow(current.rows[current.active]);
      }
    };
    document.addEventListener("pointerdown", pointer as (event: never) => void, true);
    document.addEventListener("keydown", key as (event: never) => void, true);
    return () => { document.removeEventListener("pointerdown", pointer as (event: never) => void, true); document.removeEventListener("keydown", key as (event: never) => void, true); };
  }, [open]);

  const width = Math.min(open === "workspace" ? MENU.workspaceWidth : MENU.width, Math.max(160, windowSize.width - 16));
  const top = (anchor?.height ?? (Platform.OS === "web" ? 28 : 36)) + 6;
  const offset = anchor ? Math.max(8 - anchor.x, Math.min(0, windowSize.width - anchor.x - width - 8)) : 0;
  const maxHeight = anchor ? Math.min(MENU.maxHeight, Math.max(116, windowSize.height - anchor.y - top - 8)) : MENU.maxHeight;
  const panelHeight = Platform.OS === "web" ? maxHeight : Math.min(MENU.maxHeight, windowSize.height - 32);
  const hasSelection = open === "project" ? projectIds.length > 0 : open === "tag" ? tagIds.length > 0 : workspaceIds.length > 0;
  const color = c.surface0.trim();
  const hex = /^#([0-9a-f]{6})/i.exec(color)?.[1];
  const dark = hex ? (0.299 * parseInt(hex.slice(0, 2), 16) + 0.587 * parseInt(hex.slice(2, 4), 16) + 0.114 * parseInt(hex.slice(4, 6), 16)) / 255 < 0.5 : true;
  const shadow = dark ? "0px 4px 24px rgba(0, 0, 0, 0.45), 0px 1px 3px rgba(0, 0, 0, 0.3)" : "0px 4px 24px rgba(0, 0, 0, 0.08), 0px 1px 3px rgba(0, 0, 0, 0.04)";
  const panel = <View testID="notes-filter-menu" style={{ width, maxHeight: panelHeight, borderRadius: MENU.radius, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, boxShadow: shadow, elevation: 8, overflow: "hidden" }}>
    <View style={{ paddingTop: MENU.padV }}><View style={{ height: MENU.searchHeight, flexDirection: "row", alignItems: "center", gap: MENU.gap, paddingHorizontal: MENU.inset + 8 }}>
      <InlineIcon name="Search" size={14} box={18} color={c.foregroundMuted} />
      <TextInput ref={searchRef} accessibilityLabel={`搜索${kindLabel(open)}`} value={search} onChangeText={(value) => { setSearch(value); setActive(value.trim() ? 0 : -1); }} placeholder="搜索" placeholderTextColor={c.foregroundMuted} autoFocus={Platform.OS === "web"} autoCorrect={false} autoCapitalize="none" style={{ flex: 1, minWidth: 0, padding: 0, fontSize: 14, lineHeight: 20, color: c.foreground, ...(Platform.OS === "web" ? { outlineStyle: "none" } as object : null) }} />
      {search ? <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" onPress={() => { setSearch(""); setActive(-1); searchRef.current?.focus(); }}><Icon name="X" size={14} color={c.foregroundMuted} /></Pressable> : null}
    </View><View style={{ height: 1, backgroundColor: c.border }} /></View>
    <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: Math.max(40, panelHeight - MENU.padV - MENU.searchHeight - 1 - (hasSelection ? 34 : 0)), ...(Platform.OS === "web" ? { scrollbarWidth: "thin", scrollbarColor: dark ? "#494949 transparent" : "#aaa transparent" } as object : null) }} contentContainerStyle={{ paddingVertical: MENU.padV }}>
      {groups.map((group, groupIndex) => <View key={group.id}>
        {groupIndex > 0 ? <View style={{ height: 1, marginVertical: 6, backgroundColor: c.border }} /> : null}
        {group.title ? <View style={{ height: MENU.titleHeight, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: MENU.inset + 8 }}>{group.project ? <ProjectIcon project={group.project} hostId={hostId} size={14} /> : null}<Text numberOfLines={1} style={{ fontSize: 12, fontWeight: "500", color: c.foregroundMuted }}>{group.title}</Text></View> : null}
        {group.rows.map((row) => { const index = rowIndexes.get(row) ?? -1; return <OptionRow key={row.id} row={row} theme={theme} hostId={hostId} association={association} active={active === index} onHover={(hovered) => setActive(hovered ? index : -1)} onSelect={() => selectRow(row)} />; })}
      </View>)}
      {!rows.length ? <Text style={{ fontSize: 14, color: c.foregroundMuted, paddingHorizontal: MENU.inset + 8, paddingVertical: 8 }}>没有匹配的{kindLabel(open)}</Text> : null}
    </ScrollView>
    {hasSelection ? <Pressable accessibilityRole="button" accessibilityLabel={association ? `不关联${kindLabel(open)}` : `清除${kindLabel(open)}筛选`} onPress={() => { if (open === "project") changeProjects([]); else if (open === "tag") onTagsChange?.([]); else onWorkspacesChange([]); if (association) setOpen(null); }} style={{ paddingHorizontal: 18, paddingVertical: 8, borderTopWidth: 1, borderColor: c.border }}><Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{association ? `不关联${kindLabel(open)}` : `清除${kindLabel(open)}筛选`}</Text></Pressable> : null}
  </View>;
  const button = (kind: FilterKind, label: string, icon: string, count: number) => {
    const selectedName = kind === "project" ? projects.find((item) => item.id === projectIds[0])?.name : workspaces.find((item) => item.id === workspaceIds[0])?.name;
    return <View ref={kind === "project" ? projectRef : kind === "tag" ? tagRef : workspaceRef} key={kind} style={{ zIndex: open === kind ? 20 : 0 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={association ? `选择关联${label}` : `按${label}筛选`} accessibilityState={{ expanded: open === kind }} aria-expanded={open === kind} onPress={() => toggleMenu(kind)} style={{ height: Platform.OS === "web" ? 28 : 36, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: open === kind ? c.surface1 : "transparent", flexDirection: "row", alignItems: "center", gap: 6 }}>
      <InlineIcon name={icon} size={13} box={16} color={c.foregroundMuted} /><Text numberOfLines={1} style={{ includeFontPadding: false, color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "500", maxWidth: association ? Math.max(100, Math.min(220, windowSize.width / 2 - 60)) : undefined }}>{label}{association ? selectedName ? ` · ${selectedName}` : "" : count ? ` · ${count}` : ""}</Text><InlineIcon name="ChevronDown" size={12} box={16} color={c.foregroundMuted} />
    </Pressable>
    {open === kind && Platform.OS === "web" ? <View testID="notes-filter-popover" style={{ position: "absolute", left: offset, top, zIndex: 30 }}>{panel}</View> : null}
    </View>;
  };
  return <View ref={rootRef} style={{ zIndex: 20 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      {!association && onTagsChange ? button("tag", "标签", "Tag", tagIds.length) : null}
      {button("project", "项目", "FolderKanban", projectIds.length)}
      {button("workspace", "工作区", "FolderGit2", workspaceIds.length)}
      {!association && (projectIds.length || workspaceIds.length || tagIds.length) ? <Pressable accessibilityRole="button" accessibilityLabel="清除筛选" onPress={() => { onProjectsChange([]); onWorkspacesChange([]); onTagsChange?.([]); }} style={{ paddingHorizontal: 8, height: 28, justifyContent: "center" }}><Text style={{ color: c.foregroundMuted, fontSize: 12 }}>清除筛选</Text></Pressable> : null}
    </View>
    {Platform.OS !== "web" ? <Modal transparent visible={open !== null} onRequestClose={() => setOpen(null)} animationType="fade"><View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}><Pressable accessibilityRole="button" accessibilityLabel="收起筛选菜单" onPress={() => setOpen(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />{panel}</View></Modal> : null}
  </View>;
}
