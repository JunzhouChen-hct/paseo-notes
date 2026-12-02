import { Platform } from "react-native";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder, WidgetType, type DecorationSet } from "@codemirror/view";
import katex from "katex";
import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { formulaAt, markdownMath, noteMarkdownParser, type MarkdownFormula } from "../shared/markdown-math";
import { taskMarkerOffset } from "../shared/markdown-tasks";
import { noteCode, notesRpc, workspaceStatusRpc, type Note } from "../shared/notes";
import { captureSource } from "./locator";
import { markdownFromSelection, recoverSelectionMarkdown } from "./markdown-source";
import { newId, saveChange } from "./store";

interface Rect { left: number; right: number; top: number; bottom: number; width: number; height: number }
interface NodeLike { nodeType: number; parentElement: ElementLike | null }
interface EventLike { target: NodeLike | null; preventDefault(): void; stopPropagation(): void }
interface ContextMenuEventLike extends EventLike { clientX: number; clientY: number }
interface ElementLike extends NodeLike {
  style: { setProperty(name: string, value: string, priority?: string): void };
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  textContent: string | null;
  parentElement: ElementLike | null;
  closest(selector: string): ElementLike | null;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  getClientRects(): ArrayLike<Rect>;
  getBoundingClientRect(): Rect;
  attachShadow(init: { mode: "open" }): ShadowLike;
  appendChild(node: ElementLike): void;
  contains(node: NodeLike | null): boolean;
  addEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
  dispatchEvent(event: CopyEventLike): boolean;
  remove(): void;
}
interface ShadowLike { innerHTML: string; querySelector(selector: string): ElementLike | null }
interface CopyEventLike { defaultPrevented: boolean }
interface TransferLike { getData(type: string): string }
interface DragTransferLike extends TransferLike { readonly types: readonly string[]; effectAllowed: string; dropEffect: string; setData(type: string, value: string): void }
interface DragEventLike extends EventLike { relatedTarget: NodeLike | null; dataTransfer: DragTransferLike | null; stopImmediatePropagation(): void }
declare const DataTransfer: { new(): TransferLike };
declare const ClipboardEvent: { new(type: string, options: { bubbles: boolean; cancelable: boolean; clipboardData: TransferLike }): CopyEventLike };
interface RangeLike { startContainer: NodeLike; endContainer: NodeLike; intersectsNode(node: NodeLike): boolean; getClientRects(): ArrayLike<Rect>; getBoundingClientRect(): Rect }
interface SelectionLike { isCollapsed: boolean; rangeCount: number; toString(): string; getRangeAt(index: number): RangeLike }
declare const document: {
  body: ElementLike;
  createElement(tag: string): ElementLike;
  addEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
};
declare const window: {
  getSelection(): SelectionLike | null;
  getComputedStyle(element: ElementLike): { color: string; backgroundColor: string; fontFamily: string; getPropertyValue(name: string): string };
  innerWidth: number;
  innerHeight: number;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
  matchMedia?(query: string): { matches: boolean };
  addEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: EventLike) => void, capture?: boolean): void;
};

const CHAT = '[data-testid="agent-chat-scroll"]';
const PANE = '[data-testid^="workspace-pane-"]';
const TAB = '[data-testid^="workspace-tab-agent_"][aria-selected="true"]';
const TAB_PREFIX = "workspace-tab-agent_";
export const NOTE_ROW_PREFIX = "notes-note-";
export const NOTE_SELECTION_ROOT = "notes-explorer-markdown";
export const NOTE_CONTENT_ROOT = "notes-markdown-content";
const NOTE_MARKDOWN = `[data-testid="${NOTE_SELECTION_ROOT}"]`;
const NOTE_CONTENT = `${NOTE_MARKDOWN}, [data-testid="${NOTE_CONTENT_ROOT}"]`;
const COMPOSER_INPUT = "textarea[data-composer-input]:not(:disabled):not([readonly])";
const NOTE_ROW_DRAG = "application/x-paseo-note";
const NOTE_TEXT_DRAG = "application/x-paseo-note-selection";

type MarkdownBlockFormat = "bullet-list" | "ordered-list" | "task" | { heading: 1 | 2 | 3 | 4 | 5 | 6 };
export type MarkdownFormat = "bold" | "italic" | MarkdownBlockFormat;
type MarkdownEditorColors = PluginScreenProps["theme"]["colors"];

class TaskCheckbox extends WidgetType {
  constructor(readonly offset: number, readonly checked: boolean, readonly disabled: boolean) { super(); }

  eq(other: TaskCheckbox): boolean { return this.offset === other.offset && this.checked === other.checked && this.disabled === other.disabled; }

  toDOM(view: EditorView): HTMLElement {
    const input = view.dom.ownerDocument.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.disabled = this.disabled;
    input.setAttribute("aria-label", this.checked ? "取消勾选任务" : "勾选任务");
    input.addEventListener("change", () => {
      if (!view.state.readOnly && /^\[[ xX]\]$/.test(view.state.doc.sliceString(this.offset - 1, this.offset + 2))) {
        view.dispatch({ changes: { from: this.offset, to: this.offset + 1, insert: input.checked ? "x" : " " } });
      }
    });
    return input;
  }
}

const bullet = new class extends WidgetType {
  toDOM(view: EditorView): HTMLElement {
    const span = view.dom.ownerDocument.createElement("span");
    span.textContent = "•";
    span.setAttribute("aria-hidden", "true");
    return span;
  }
}();

function renderFormula(node: HTMLElement, { tex, display }: MarkdownFormula, raw: string): void {
  try {
    node.innerHTML = katex.renderToString(tex, { displayMode: display, output: "mathml", trust: false, strict: "ignore" });
  } catch {
    node.textContent = raw;
  }
}

export function prepareMarkdownMath(source: string): { markdown: string; formulas: Map<string, MarkdownFormula & { raw: string }> } | null {
  if (Platform.OS !== "web" || (!source.includes("$") && !source.includes("\\") && !/\bmath\b/i.test(source))) return null;
  let prefix = "https://paseo-notes.invalid/math/";
  while (source.includes(prefix)) prefix += "_/";
  const formulas = new Map<string, MarkdownFormula & { raw: string }>();
  let markdown = "", offset = 0;
  noteMarkdownParser.parse(source).iterate({ enter: ({ node }) => {
    if (node.name === "Link" || node.name === "Image") return false;
    const formula = formulaAt(node, source);
    if (!formula || (formula.display && node.parent?.name !== "Document")) return;
    const href = prefix + formulas.size;
    formulas.set(href, { ...formula, raw: source.slice(formula.from, formula.to) });
    const marker = `[\u200b](${href})`;
    markdown += source.slice(offset, formula.from) + (formula.display ? `\n\n${marker}\n\n` : marker);
    offset = formula.to;
    return false;
  } });
  return formulas.size ? { markdown: markdown + source.slice(offset), formulas } : null;
}

export function installMarkdownMath(node: unknown, formulas: NonNullable<ReturnType<typeof prepareMarkdownMath>>["formulas"]): () => void {
  const root = node as HTMLElement | null;
  const dom = root?.ownerDocument;
  if (Platform.OS !== "web" || !root || !dom?.defaultView) return () => {};
  const cleanups: (() => void)[] = [];
  const preventNavigation = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const refresh = () => {
    for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
      const href = anchor.getAttribute("href");
      if (!href) continue;
      const formula = formulas.get(href);
      if (!formula) continue;
      const preview = dom.createElement("span");
      renderFormula(preview, formula, formula.raw);
      if (formula.display) {
        preview.style.display = "block";
        preview.style.textAlign = "center";
        preview.style.overflowX = "auto";
      }
      const style = anchor.getAttribute("style");
      const tabIndex = anchor.getAttribute("tabindex");
      anchor.style.color = "inherit";
      anchor.style.textDecoration = "none";
      anchor.style.cursor = "text";
      anchor.removeAttribute("href");
      anchor.removeAttribute("tabindex");
      anchor.addEventListener("click", preventNavigation, true);
      anchor.append(preview);
      cleanups.push(() => {
        anchor.removeEventListener("click", preventNavigation, true);
        anchor.setAttribute("href", href);
        if (style === null) anchor.removeAttribute("style"); else anchor.setAttribute("style", style);
        if (tabIndex !== null) anchor.setAttribute("tabindex", tabIndex);
        preview.remove();
      });
    }
  };
  refresh();
  const observer = new dom.defaultView.MutationObserver(refresh);
  observer.observe(root, { childList: true, subtree: true });
  return () => { observer.disconnect(); for (const cleanup of cleanups) cleanup(); };
}

function editPreviewOnClick(node: HTMLElement, view: EditorView, anchor: number): void {
  node.title = "点击编辑 Markdown 源码";
  node.addEventListener("click", () => {
    view.dispatch({ selection: { anchor }, scrollIntoView: true });
    view.focus();
  });
}

class FormulaPreview extends WidgetType {
  constructor(readonly formula: MarkdownFormula, readonly raw: string) { super(); }
  eq(other: FormulaPreview): boolean {
    return this.formula.from === other.formula.from && this.formula.display === other.formula.display && this.raw === other.raw;
  }
  toDOM(view: EditorView): HTMLElement {
    const node = view.dom.ownerDocument.createElement(this.formula.display ? "div" : "span");
    node.className = this.formula.display ? "notes-md-formula-block" : "notes-md-formula-inline";
    renderFormula(node, this.formula, this.raw);
    editPreviewOnClick(node, view, this.formula.from);
    return node;
  }
}

class CodePreview extends WidgetType {
  constructor(readonly code: string, readonly language: string, readonly anchor: number) { super(); }
  eq(other: CodePreview): boolean {
    return this.code === other.code && this.language === other.language && this.anchor === other.anchor;
  }
  toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const block = doc.createElement("div");
    block.className = "notes-md-fence";
    if (this.language) {
      const label = doc.createElement("div");
      label.className = "notes-md-fence-label";
      label.textContent = this.language;
      block.append(label);
    }
    const pre = doc.createElement("pre");
    const code = doc.createElement("code");
    code.textContent = this.code;
    pre.append(code);
    block.append(pre);
    editPreviewOnClick(block, view, this.anchor);
    return block;
  }
}

const previewMarks: Record<string, string> = {
  StrongEmphasis: "notes-md-bold", Emphasis: "notes-md-italic", Strikethrough: "notes-md-strike",
  InlineCode: "notes-md-code", CodeText: "notes-md-code", Link: "notes-md-link", Autolink: "notes-md-link",
  Table: "notes-md-code",
};

function liveMarkdownDecorations(state: EditorState, focused: boolean): DecorationSet {
  const doc = state.doc;
  const source = doc.toString();
  const ranges: ReturnType<Decoration["range"]>[] = [];
  const showSyntax = (from: number, to: number) => focused && state.selection.ranges.some((range) =>
    doc.lineAt(range.from).from <= to && doc.lineAt(range.to).to >= from);
  const canReplaceBlock = (from: number, to: number) =>
    !source.slice(doc.lineAt(from).from, from).trim() && !source.slice(to, doc.lineAt(to).to).trim();
  const hide = (from: number, to: number) => {
    if (to > from && !showSyntax(from, to)) ranges.push(Decoration.replace({}).range(from, to));
  };
  syntaxTree(state).iterate({ enter: ({ name, node, from, to }) => {
    if (to <= from) return;
    const formula = formulaAt(node, source);
    if (formula) {
      const editing = formula.display ? showSyntax(from, to) : focused && state.selection.ranges.some((range) => range.from < to && range.to >= from);
      if (!editing && (!formula.display || canReplaceBlock(from, to))) {
        const start = formula.display ? doc.lineAt(from).from : from;
        const end = formula.display ? doc.lineAt(to).to : to;
        ranges.push(Decoration.replace({ block: formula.display, widget: new FormulaPreview(formula, source.slice(from, to)) }).range(start, end));
        return false;
      }
    }
    if (name === "FencedCode" || name === "CodeBlock") {
      const parts = node.getChildren("CodeText");
      const info = node.getChild("CodeInfo");
      const closed = name === "CodeBlock" || node.getChildren("CodeMark").length >= 2;
      if (!formula && closed && canReplaceBlock(from, to) && !showSyntax(from, to)) {
        const code = parts.map((part) => source.slice(part.from, part.to)).join("");
        const language = info ? source.slice(info.from, info.to).trim() : "";
        ranges.push(Decoration.replace({ block: true, widget: new CodePreview(code, language, parts[0]?.from ?? from) }).range(doc.lineAt(from).from, doc.lineAt(to).to));
        return false;
      }
      for (let line = doc.lineAt(from).number, end = doc.lineAt(to).number; line <= end; line++) {
        ranges.push(Decoration.line({ class: "notes-md-fence-source" }).range(doc.line(line).from));
      }
    }
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    if (heading) ranges.push(Decoration.line({ class: `notes-md-heading-${heading[1]}` }).range(doc.lineAt(from).from));
    if (previewMarks[name]) ranges.push(Decoration.mark({ class: previewMarks[name] }).range(from, to));
    if (name === "EmphasisMark" || name === "StrikethroughMark" || (name === "CodeMark" && node.parent?.name === "InlineCode")) hide(from, to);
    if (name === "HeaderMark" && !node.parent?.name.startsWith("Setext")) {
      const trailing = /^[ \t]*/.exec(source.slice(to, doc.lineAt(to).to))?.[0].length ?? 0;
      hide(from, to + trailing);
    }
    if (name === "QuoteMark") {
      ranges.push(Decoration.line({ class: "notes-md-quote" }).range(doc.lineAt(from).from));
      hide(from, source[to] === " " ? to + 1 : to);
    }
    if (name === "ListMark" && node.parent?.parent?.name === "BulletList" && !showSyntax(from, to)) {
      const body = node.nextSibling;
      if (!body || taskMarkerOffset(body.getChild("TaskMarker") ?? body, source) === null) {
        ranges.push(Decoration.replace({ widget: bullet }).range(from, to));
      }
    }
    if (name === "Link") {
      const start = node.getChild("LinkMark");
      const close = start?.nextSibling?.name === "LinkMark" ? start.nextSibling : node.getChildren("LinkMark")[1];
      if (start && close && start.to < close.from && !source.slice(close.from, to).includes("\n")) {
        hide(start.from, start.to);
        hide(close.from, to);
      }
    }
    const offset = name === "TaskMarker" || name === "Paragraph" ? taskMarkerOffset(node, source) : null;
    if (offset !== null) {
      const taskItem = name === "TaskMarker" ? node.parent?.parent : node.parent;
      const listMark = taskItem?.getChild("ListMark");
      if (listMark && listMark.to < offset - 1) hide(listMark.from, offset - 1);
      if (!showSyntax(offset - 1, offset + 1)) {
        ranges.push(Decoration.replace({ widget: new TaskCheckbox(offset, source[offset].toLowerCase() === "x", state.readOnly) }).range(offset - 1, offset + 2));
      }
    }
  } });
  return Decoration.set(ranges, true);
}

const markdownFocus = StateEffect.define<boolean>();
const liveMarkdownPreview = StateField.define<{ focused: boolean; decorations: DecorationSet }>({
  create: (state) => ({ focused: false, decorations: liveMarkdownDecorations(state, false) }),
  update(previous, transaction) {
    const focus = transaction.effects.find((effect) => effect.is(markdownFocus));
    const focused = focus?.value ?? previous.focused;
    const { state, startState } = transaction;
    if (transaction.docChanged || transaction.selection || focused !== previous.focused || startState.readOnly !== state.readOnly || syntaxTree(startState) !== syntaxTree(state)) {
      return { focused, decorations: liveMarkdownDecorations(state, focused) };
    }
    return previous;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

const markdownLinePrefix = /^(?:(?<heading>#{1,6})(?:[ \t]+|$)|(?:(?<bullet>[-+*])|(?<number>\d{1,9}[.)]))(?:[ \t]+|$)(?:(?<task>\[[ xX]\])(?:[ \t]+|$))?)/;

function blockPrefix(format: MarkdownBlockFormat, index: number): string {
  if (typeof format === "object") return `${"#".repeat(format.heading)} `;
  if (format === "ordered-list") return `${index + 1}. `;
  return format === "task" ? "- [ ] " : "- ";
}

function formatMarkdown(view: EditorView, format: MarkdownFormat): void {
  view.dispatch(view.state.changeByRange((range) => {
    if (format === "bold" || format === "italic") {
      const inline = format === "bold" ? "**" : "*";
      const selected = view.state.doc.sliceString(range.from, range.to);
      return {
        changes: { from: range.from, to: range.to, insert: inline + selected + inline },
        range: EditorSelection.range(range.from + inline.length, range.to + inline.length),
      };
    }
    const doc = view.state.doc;
    const start = doc.lineAt(range.from).number;
    const end = doc.lineAt(range.empty ? range.to : range.to - 1).number;
    const lines = [];
    for (let number = start; number <= end; number++) {
      const line = doc.line(number);
      if (start !== end && !line.text.trim()) continue;
      const indent = /^[ \t]*/.exec(line.text)?.[0].length ?? 0;
      const marker = markdownLinePrefix.exec(line.text.slice(indent));
      const groups = marker?.groups;
      const active = typeof format === "object" ? groups?.heading?.length === format.heading
        : format === "task" ? !!groups?.task
        : !groups?.task && !!(format === "ordered-list" ? groups?.number : groups?.bullet);
      const from = line.from + indent;
      lines.push({ from, to: from + (marker?.[0].length ?? 0), active });
    }
    const remove = lines.every((line) => line.active);
    const changes = view.state.changes(lines.map(({ from, to }, index) => ({ from, to, insert: remove ? "" : blockPrefix(format, index) })));
    const anchor = changes.mapPos(range.anchor, 1);
    const head = changes.mapPos(range.head, 1);
    return { changes, range: EditorSelection.range(anchor, head) };
  }));
  view.focus();
}

export function mountMarkdownEditor(node: unknown, value: string, colors: MarkdownEditorColors, onChange: (markdown: string) => void): { format(format: MarkdownFormat): void; setEditable(enabled: boolean): void; destroy(): void } | null {
  const parent = node as HTMLElement | null;
  if (Platform.OS !== "web" || !parent?.ownerDocument?.createElement) return null;
  const editable = new Compartment();
  const editState = (enabled: boolean) => [EditorView.editable.of(enabled), EditorState.readOnly.of(!enabled)];
  const lineEnding = value.includes("\r\n") && !/(^|[^\r])\n/.test(value) ? "\r\n" : "\n";
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: value,
      extensions: [
        markdown({ base: markdownLanguage, extensions: markdownMath }), history(), keymap.of([...defaultKeymap, ...historyKeymap]),
        editable.of(editState(true)), EditorView.lineWrapping, liveMarkdownPreview,
        EditorView.focusChangeEffect.of((_state, focused) => markdownFocus.of(focused)),
        placeholder("输入内容，或使用上方的格式按钮"),
        EditorView.contentAttributes.of({ "aria-label": "笔记内容（渲染）", spellcheck: "false" }),
        EditorView.updateListener.of((update) => { if (update.docChanged) onChange(update.state.doc.toString().replace(/\n/g, lineEnding)); }),
        EditorView.theme({
          "&": { width: "100%", color: colors.foreground, backgroundColor: colors.surface1 },
          "&.cm-focused": { outline: "none" },
          ".cm-content": { caretColor: colors.accent, fontFamily: "system-ui, sans-serif", lineHeight: "1.65", padding: "4px 0" },
          ".cm-line": { padding: "0" },
          ".cm-cursor": { borderLeftColor: colors.accent },
          ".notes-md-heading-1": { fontSize: "1.65em", fontWeight: "700" },
          ".notes-md-heading-2": { fontSize: "1.4em", fontWeight: "700" },
          ".notes-md-heading-3": { fontSize: "1.25em", fontWeight: "650" },
          ".notes-md-heading-4": { fontSize: "1.15em", fontWeight: "650" },
          ".notes-md-heading-5": { fontSize: "1.05em", fontWeight: "650" },
          ".notes-md-heading-6": { fontSize: "1em", fontWeight: "650", color: colors.foregroundMuted },
          ".notes-md-bold": { fontWeight: "700" },
          ".notes-md-italic": { fontStyle: "italic" },
          ".notes-md-strike": { textDecoration: "line-through" },
          ".notes-md-link": { color: colors.accent, textDecoration: "underline" },
          ".notes-md-quote": { borderLeft: `3px solid ${colors.border}`, paddingLeft: "8px", color: colors.foregroundMuted },
          ".notes-md-code": { fontFamily: "monospace", backgroundColor: colors.surface2 },
          ".notes-md-fence-source": { fontFamily: "monospace", backgroundColor: colors.surface2 },
          ".notes-md-fence": { backgroundColor: colors.surface2, border: `1px solid ${colors.border}`, borderRadius: "6px", padding: "8px 10px", maxWidth: "100%", cursor: "text" },
          ".notes-md-fence pre": { margin: "0", overflowX: "auto", fontFamily: "monospace" },
          ".notes-md-fence-label": { color: colors.foregroundMuted, fontSize: "0.8em", paddingBottom: "4px" },
          ".notes-md-formula-block": { textAlign: "center", overflowX: "auto", padding: "4px 0", cursor: "text" },
          ".notes-md-formula-inline": { cursor: "text" },
          ".cm-placeholder": { color: colors.foregroundMuted },
          "input[type=checkbox]": { accentColor: colors.accent, verticalAlign: "middle", cursor: "pointer" },
        }),
      ],
    }),
  });
  return {
    format: (format) => { if (!view.state.readOnly) formatMarkdown(view, format); },
    setEditable: (enabled) => { if (view.state.readOnly === enabled) view.dispatch({ effects: editable.reconfigure(editState(enabled)) }); },
    destroy: () => view.destroy(),
  };
}

export function supportsHover(): boolean {
  return Platform.OS === "web" && typeof window !== "undefined" && !!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;
}

export function makeNoteDraggable(node: unknown): void {
  if (Platform.OS !== "web" || !node) return;
  const target = node as ElementLike;
  target.setAttribute("draggable", "true");
  target.style.setProperty("cursor", "grab");
}

export function installNoteContextMenu(node: unknown, open: (id: string, x: number, y: number) => void): () => void {
  if (Platform.OS !== "web" || !node) return () => {};
  const root = node as ElementLike;
  const contextMenu = (event: EventLike) => {
    const row = event.target && element(event.target)?.closest(`[data-testid^="${NOTE_ROW_PREFIX}"]`);
    const id = row?.getAttribute("data-testid")?.slice(NOTE_ROW_PREFIX.length);
    if (!row || !root.contains(row) || !id) return;
    event.preventDefault();
    event.stopPropagation();
    const { clientX, clientY } = event as ContextMenuEventLike;
    open(id, clientX, clientY);
  };
  root.addEventListener("contextmenu", contextMenu);
  return () => root.removeEventListener("contextmenu", contextMenu);
}

export function installNoteTreeDrag(node: unknown, callbacks?: {
  start(id: string): boolean;
  canDrop(folderId: string | null): boolean;
  hover(folderId: string | null | undefined): void;
  drop(folderId: string | null): void;
  end(): void;
}): () => void {
  if (Platform.OS !== "web" || !node) return () => {};
  const root = node as ElementLike;
  const folderPrefix = "notes-folder-";
  let dragging = false, source: ElementLike | null = null;
  const end = () => {
    if (!dragging || !callbacks) return;
    dragging = false;
    source?.removeEventListener("dragend", end); source = null;
    callbacks.hover(undefined); callbacks.end();
  };
  const targetFolder = (event: EventLike): { node: ElementLike; id: string | null } | null => {
    const target = event.target && element(event.target)?.closest(`[data-testid^="${folderPrefix}"], [data-testid="notes-drop-root"]`);
    if (!target || !root.contains(target)) return null;
    const id = target.getAttribute("data-testid") ?? "";
    return { node: target, id: id === "notes-drop-root" ? null : id.slice(folderPrefix.length) };
  };
  const start = (event: EventLike) => {
    const target = event.target && element(event.target)?.closest(`[data-testid^="${NOTE_ROW_PREFIX}"]`);
    const id = target?.getAttribute("data-testid")?.slice(NOTE_ROW_PREFIX.length);
    const transfer = (event as DragEventLike).dataTransfer;
    if (!target || !root.contains(target) || !id) return;
    if (!transfer || (callbacks && !callbacks.start(id))) { event.preventDefault(); return; }
    if (callbacks) {
      dragging = true;
      source = target; source.addEventListener("dragend", end);
    }
    transfer.effectAllowed = callbacks ? "copyMove" : "copy";
    transfer.setData(NOTE_ROW_DRAG, id);
    transfer.setData("text/plain", noteCode(id));
  };
  const over = (event: EventLike) => {
    if (!dragging || !callbacks) return;
    const target = targetFolder(event);
    if (!target || !callbacks.canDrop(target.id)) { callbacks.hover(undefined); return; }
    event.preventDefault();
    const transfer = (event as DragEventLike).dataTransfer;
    if (transfer) transfer.dropEffect = "move";
    callbacks.hover(target.id);
  };
  const leave = (event: EventLike) => {
    if (!dragging || !callbacks) return;
    const target = targetFolder(event);
    if (target && !target.node.contains((event as DragEventLike).relatedTarget)) callbacks.hover(undefined);
  };
  const drop = (event: EventLike) => {
    if (!dragging || !callbacks) return;
    const target = targetFolder(event);
    if (!target || !callbacks.canDrop(target.id)) return;
    event.preventDefault(); event.stopPropagation();
    callbacks.drop(target.id);
    end();
  };
  for (const [name, handler] of [["dragstart", start], ["dragenter", over], ["dragover", over], ["dragleave", leave], ["drop", drop], ["dragend", end]] as const) root.addEventListener(name, handler);
  return () => {
    for (const [name, handler] of [["dragstart", start], ["dragenter", over], ["dragover", over], ["dragleave", leave], ["drop", drop], ["dragend", end]] as const) root.removeEventListener(name, handler);
    end();
  };
}

export function installNoteComposerDrop(): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};

  const startSelection = (event: EventLike) => {
    const transfer = (event as DragEventLike).dataTransfer;
    const target = event.target;
    if (!transfer || !target || transfer.types.includes("text/uri-list")) return;
    const note = element(target)?.closest(NOTE_CONTENT);
    const selected = note && window.getSelection();
    if (!note || !selected || selected.isCollapsed || selected.rangeCount !== 1) return;
    const range = selected.getRangeAt(0);
    if (!note.contains(range.startContainer) || !note.contains(range.endContainer) || !range.intersectsNode(target)) return;
    const text = selected.toString();
    if (!text.trim()) return;
    transfer.effectAllowed = "copy";
    transfer.setData(NOTE_TEXT_DRAG, text);
    transfer.setData("text/plain", text);
  };

  const targetComposer = (event: EventLike) => {
    const drag = event as DragEventLike;
    const transfer = drag.dataTransfer;
    const target = event.target && element(event.target)?.closest(COMPOSER_INPUT);
    if (!target || !transfer || (!transfer.types.includes(NOTE_ROW_DRAG) && !transfer.types.includes(NOTE_TEXT_DRAG))) return null;
    return { drag, field: target as unknown as HTMLTextAreaElement, transfer };
  };

  const over = (event: EventLike) => {
    const target = targetComposer(event);
    if (!target) return;
    event.preventDefault();
    target.drag.stopImmediatePropagation();
    target.transfer.dropEffect = "copy";
  };
  const leave = (event: EventLike) => { targetComposer(event)?.drag.stopImmediatePropagation(); };
  const drop = (event: EventLike) => {
    const target = targetComposer(event);
    if (!target) return;
    const { drag, field, transfer } = target;
    const id = transfer.getData(NOTE_ROW_DRAG);
    const text = id ? noteCode(id) : transfer.getData(NOTE_TEXT_DRAG);
    if (!text) return;
    event.preventDefault();
    drag.stopImmediatePropagation();
    field.focus();
    const { selectionStart: start, selectionEnd: end, value } = field;
    const before = id && start > 0 && /\S/.test(value[start - 1]) ? " " : "";
    const after = id && end < value.length && /\S/.test(value[end]) ? " " : "";
    const insert = before + text + after;
    field.setRangeText(insert, start, end, "end");
    field.dispatchEvent(new field.ownerDocument.defaultView!.InputEvent("input", { bubbles: true, inputType: "insertFromDrop", data: insert }));
  };
  // 在宿主的附件拖放处理器接收事件前处理笔记。
  const listeners = [["dragstart", startSelection], ["dragenter", over], ["dragover", over], ["dragleave", leave], ["drop", drop]] as const;
  for (const [name, handler] of listeners) document.addEventListener(name, handler, true);
  return () => { for (const [name, handler] of listeners) document.removeEventListener(name, handler, true); };
}

function element(node: NodeLike): ElementLike | null {
  return node.nodeType === 1 ? node as ElementLike : node.parentElement;
}

function agentForChat(chat: ElementLike): string | null {
  if (!chat.getClientRects().length) return null;
  for (let current = chat.parentElement; current; current = current.parentElement) {
    const tabs = Array.from(current.querySelectorAll(TAB)).filter((tab) => tab.getClientRects().length > 0);
    if (tabs.length > 1) return null;
    if (tabs.length === 1) {
      const id = tabs[0].getAttribute("data-testid") ?? "";
      return id.startsWith(TAB_PREFIX) ? id.slice(TAB_PREFIX.length) || null : null;
    }
    if (current.matches(PANE)) return null;
  }
  return null;
}

function selectionMarkdown(target: ElementLike, plain: string): string {
  if (typeof ClipboardEvent === "undefined" || typeof DataTransfer === "undefined") return plain;
  try {
    const clipboard = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: clipboard });
    target.dispatchEvent(event);
    const markdown = event.defaultPrevented ? clipboard.getData("text/plain") : "";
    const match = markdownFromSelection(markdown, plain);
    return match.status === "match" ? match.markdown : plain;
  } catch {
    return plain;
  }
}

type SelectedText = { text: string; markdown: string; rect: Rect; anchor: ElementLike };
type ChatCapture = SelectedText & { kind: "chat"; agentId: string; source: NonNullable<Note["source"]> };
type Capture = ChatCapture | (SelectedText & { kind: "note" });

function selection(client: PluginClientContext): Capture | null {
  const selected = window.getSelection();
  if (!selected || selected.isCollapsed || selected.rangeCount !== 1) return null;
  const text = selected.toString();
  if (!text.trim()) return null;
  const range = selected.getRangeAt(0);
  const start = element(range.startContainer);
  const end = element(range.endContainer);
  if (!start || !end) return null;
  const rects = Array.from(range.getClientRects()).filter((item) => item.width || item.height);
  const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  if (!rect.width && !rect.height) return null;

  const note = start.closest(NOTE_MARKDOWN);
  if (note) {
    if (end.closest(NOTE_MARKDOWN) !== note || !client.composers({ focused: true }).length) return null;
    return { kind: "note", text, markdown: selectionMarkdown(start, text), rect, anchor: start };
  }

  const chat = start.closest(CHAT);
  if (!chat || end.closest(CHAT) !== chat) return null;
  const agentId = agentForChat(chat);
  return agentId ? { kind: "chat", text, markdown: selectionMarkdown(start, text), agentId, rect, anchor: start, source: captureSource(range as unknown as Range, text) } : null;
}

type Rgba = [number, number, number, number];
function parseColor(value: string): Rgba | null {
  const hex = /^#([\da-f]{6})$/i.exec(value.trim())?.[1];
  if (hex) {
    const color = Number.parseInt(hex, 16);
    return [(color >> 16) & 255, (color >> 8) & 255, color & 255, 1];
  }
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return parts.length < 3 || parts.some(Number.isNaN) ? null : [parts[0], parts[1], parts[2], parts[3] ?? 1];
}
const css = ([r, g, b]: Rgba) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
const mix = (a: Rgba, b: Rgba, amount: number): Rgba => [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount, 1];
const luminance = ([r, g, b]: Rgba) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function applyPalette(host: ElementLike, anchor: ElementLike): void {
  const style = window.getComputedStyle(anchor);
  const themeColor = (name: string) => parseColor(style.getPropertyValue(`--colors-${name}`));
  const candidate: Rgba = themeColor("foreground") ?? parseColor(style.color) ?? [220, 220, 220, 1];
  let background = themeColor("surface0");
  for (let node: ElementLike | null = anchor; node && !background; node = node.parentElement) {
    const color = parseColor(window.getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.95) background = color;
  }
  background ??= luminance(candidate) > 0.5 ? [24, 24, 27, 1] : [250, 250, 250, 1];
  const relativeLuminance = ([r, g, b]: Rgba): number => {
    const linear = (channel: number) => { const value = Math.round(channel) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };
  const contrast = (a: Rgba, b: Rgba) => { const first = relativeLuminance(a), second = relativeLuminance(b); return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05); };
  const black: Rgba = [0, 0, 0, 1], white: Rgba = [255, 255, 255, 1];
  const neutral = (surface: Rgba) => contrast(black, surface) >= contrast(white, surface) ? black : white;
  const foreground = candidate[3] > 0.95 && contrast(candidate, background) >= 4.5 ? candidate : neutral(background);
  const dark = luminance(background) < 0.5;
  const muted = themeColor("foreground-muted") ?? mix(background, foreground, 0.65);
  const border = themeColor("border") ?? mix(background, foreground, dark ? 0.09 : 0.1);
  const hover = themeColor("surface2") ?? mix(background, foreground, 0.09);
  for (const [name, value] of [
    ["--pq-fg", css(foreground)], ["--pq-icon", css(muted)], ["--pq-bg", css(background)],
    ["--pq-scheme", dark ? "dark" : "light"], ["--pq-ring", css(themeColor("accent") ?? foreground)],
    ["--pq-edge", css(mix(border, foreground, dark ? 0.2 : 0.05))],
    ["--pq-hover", css(hover)], ["--pq-pressed", css(mix(hover, muted, 0.14))],
    ["--pq-shadow", `0 1px 2px rgba(0, 0, 0, ${dark ? 0.18 : 0.06})`],
    ["--pq-shadow-hover", `0 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})`],
    ["--pq-font", style.fontFamily || "system-ui, sans-serif"],
  ]) host.style.setProperty(name, value);
}

const ADD_TO_NOTE_ICON = "M12 20H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6M4 8h4m-4 4h4m-4 4h4m6 1h6m-3-3v6";
const ADD_TO_CHAT_ICON = "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM12 7v6m-3-3h6";

const SELECTION_STYLE = `
:host{all:initial}*{box-sizing:border-box}
.panel{font:500 12px/16px var(--paseo-ui-font,var(--pq-font));color:var(--pq-fg);background:var(--pq-bg);color-scheme:var(--pq-scheme);border-radius:8px;box-shadow:0 0 0 0.5px var(--pq-edge),var(--pq-shadow);user-select:none;-webkit-user-select:none}
@media (hover:hover){.panel:hover{box-shadow:0 0 0 0.5px var(--pq-edge),var(--pq-shadow-hover)}}
.bar{display:flex;align-items:center;padding:2px;max-width:calc(100vw - 16px)}
button{appearance:none;display:inline-flex;align-items:center;gap:6px;min-width:0;height:24px;margin:0;padding:0 10px 0 8px;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;cursor:pointer}
button span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button svg{width:14px;height:14px;flex:none;color:var(--pq-icon);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
button:hover:not(:disabled){background:var(--pq-hover)}
button:active:not(:disabled){background:var(--pq-pressed)}
button:focus-visible{outline:2px solid var(--pq-ring);outline-offset:-2px}
@media (prefers-reduced-motion:no-preference){.panel{transition:box-shadow 140ms ease-out}button{transition:background-color 100ms ease-out}}
`;

async function saveSelection(client: PluginClientContext, capture: ChatCapture): Promise<boolean> {
  const handle = client.paseo.agents.ref(capture.agentId);
  const agent = handle.current() ?? (await handle.refresh())?.agent;
  if (!agent) throw new Error("找不到选文所属的对话，未保存笔记。");
  let markdown = capture.markdown;
  let formatUnknown = false;
  if (markdown === capture.text) {
    try {
      const recovered = handle.timeline ? await recoverSelectionMarkdown(handle.timeline, capture.text) : null;
      if (recovered !== null) markdown = recovered;
      else formatUnknown = true;
    } catch {
      formatUnknown = true;
    }
  }
  const workspaceId = agent.workspaceId ?? null;
  let workspace: Awaited<ReturnType<ReturnType<typeof client.paseo.workspaces.ref>["refresh"]>> = null;
  let archivedWorkspace: RpcOutput<typeof workspaceStatusRpc>["entries"][number] | null = null;
  try { workspace = workspaceId ? await client.paseo.workspaces.ref(workspaceId).refresh() : null; } catch { /* 保留已知来源编号 */ }
  if (workspaceId && !workspace) {
    try { archivedWorkspace = (await client.rpc(workspaceStatusRpc, { ids: [workspaceId] })).entries[0] ?? null; } catch { /* 无法读取时保留未知 */ }
  }
  const projectId = workspace?.projectId ?? archivedWorkspace?.projectId ?? null;
  let projectName = workspace?.projectDisplayName ?? "";
  if (projectId && !projectName) {
    try { const project = (await client.paseo.projects.list()).projects.find((item) => item.projectId === projectId); projectName = project?.projectCustomName?.trim() || project?.projectDisplayName || ""; } catch { /* 无法读取时保留未知 */ }
  }
  const origin = { workspaceId, workspaceName: workspace?.title ?? workspace?.name ?? archivedWorkspace?.workspaceName ?? workspaceId ?? "", projectId, projectName };
  const now = new Date().toISOString();
  const title = capture.text.trim().split(/\r?\n/).find((line) => line.trim())?.trim().slice(0, 80) || "对话笔记";
  const note: Note = {
    id: newId(), title, content: markdown, original: markdown, source: capture.source, origin, folderId: null, tags: [], lifecycle: { status: "active" },
    agentId: capture.agentId, agentTitle: agent.title ?? "对话",
    workspaceId: origin.workspaceId, workspaceName: origin.workspaceName,
    projectId: origin.projectId, projectName: origin.projectName,
    createdAt: now, updatedAt: now,
  };
  await saveChange(() => client.rpc(notesRpc.read, {}), (values) => client.rpc(notesRpc.write, values), { kind: "create", note });
  return formatUnknown;
}

export function installSelectionButton(client: PluginClientContext): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  const host = document.createElement("div");
  host.setAttribute("data-paseo-notes-selection", "");
  for (const [key, value] of [["position", "fixed"], ["top", "0"], ["left", "0"], ["z-index", "2147483000"], ["display", "none"], ["margin", "0"], ["padding", "0"], ["background", "none"], ["border", "0"]]) host.style.setProperty(key, value, "important");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${SELECTION_STYLE}</style><div class="panel"><div class="bar" role="toolbar"><button type="button" aria-label="将选中内容添加到笔记"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ADD_TO_NOTE_ICON}"/></svg><span>添加到笔记</span></button></div></div>`;
  const panel = shadow.querySelector(".panel")!;
  const button = shadow.querySelector("button")!;
  const icon = shadow.querySelector("button path")!;
  const label = shadow.querySelector("button span")!;
  document.body.appendChild(host);
  let current: Capture | null = null;
  let timer = 0;
  let pending = false;
  const hide = () => { current = null; host.style.setProperty("display", "none", "important"); };
  const show = () => {
    if (pending) return;
    current = selection(client);
    if (!current) { hide(); return; }
    applyPalette(host, current.anchor);
    const fromNote = current.kind === "note";
    icon.setAttribute("d", fromNote ? ADD_TO_CHAT_ICON : ADD_TO_NOTE_ICON);
    label.textContent = fromNote ? "添加到当前对话" : "添加到笔记";
    button.setAttribute("aria-label", fromNote ? "将选中内容添加到当前对话" : "将选中内容添加到笔记");
    button.setAttribute("title", "");
    host.style.setProperty("display", "block", "important");
    const width = panel.offsetWidth, height = panel.offsetHeight, gap = 8;
    const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
    const left = clamp(current.rect.left + current.rect.width / 2 - width / 2, gap, window.innerWidth - width - gap);
    const above = current.rect.top - height - gap, below = current.rect.bottom + gap;
    const top = below + height <= window.innerHeight - gap || above < gap ? below : above;
    host.style.setProperty("left", `${Math.round(left)}px`, "important");
    host.style.setProperty("top", `${Math.round(clamp(top, gap, window.innerHeight - height - gap))}px`, "important");
  };
  const schedule = () => {
    if (pending) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(show, 10);
  };
  const down = (event: EventLike) => {
    if (host.contains(event.target)) event.preventDefault();
    else if (!pending) hide();
  };
  const click = (event: EventLike) => {
    event.preventDefault(); event.stopPropagation();
    if (!current || pending) return;
    if (current.kind === "note") {
      const [composer] = client.composers({ focused: true });
      if (!composer) { hide(); return; }
      const prompt = composer.prompt;
      const separator = !prompt || prompt.endsWith("\n\n") ? "" : prompt.endsWith("\n") ? "\n" : "\n\n";
      const next = prompt + separator + current.markdown.trim();
      composer.setPrompt(next);
      hide();
      void composer.focus({ selection: { start: next.length, end: next.length } }).catch(() => {});
      return;
    }
    pending = true;
    window.clearTimeout(timer);
    label.textContent = "正在保存…";
    void saveSelection(client, current).then((formatUnknown) => {
      label.textContent = formatUnknown ? "✓ 已保存（格式未识别）" : "✓ 已添加到笔记";
      timer = window.setTimeout(() => { pending = false; hide(); }, 1300);
    }, (error: unknown) => {
      pending = false;
      label.textContent = `保存失败：${error instanceof Error ? error.message : String(error)}`;
      button.setAttribute("title", label.textContent);
    });
  };
  const up = (event: EventLike) => { if (!host.contains(event.target)) schedule(); };
  const key = () => schedule();
  const move = () => { if (!pending) hide(); };
  const selectionChange = () => { if (!pending && window.getSelection()?.isCollapsed !== false) hide(); };
  const preserve = (event: EventLike) => event.preventDefault();
  button.addEventListener("mousedown", preserve);
  button.addEventListener("click", click);
  document.addEventListener("pointerdown", down, true);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("keyup", key, true);
  document.addEventListener("selectionchange", selectionChange);
  window.addEventListener("scroll", move, true);
  window.addEventListener("resize", move);
  return () => {
    window.clearTimeout(timer);
    button.removeEventListener("mousedown", preserve);
    button.removeEventListener("click", click);
    document.removeEventListener("pointerdown", down, true);
    document.removeEventListener("pointerup", up, true);
    document.removeEventListener("keyup", key, true);
    document.removeEventListener("selectionchange", selectionChange);
    window.removeEventListener("scroll", move, true);
    window.removeEventListener("resize", move);
    host.remove();
  };
}
