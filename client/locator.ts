/// <reference lib="dom" />
import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import type { Note } from "../shared/notes";
import { findTimelinePosition, normalizeLocationText } from "./locator-timeline";
import { markdownPlainText } from "./markdown-source";

type Source = NonNullable<Note["source"]>;
const CHAT = '[data-testid="agent-chat-scroll"]';
const PANE = '[data-testid^="workspace-pane-"]';
const ROW = "[data-history-row-id]";
const IGNORE = 'button,[role="button"],[aria-hidden="true"],input,textarea,svg,script,style';

function selectable(node: Node): boolean {
  const parent = node.parentElement;
  return !!parent && !parent.closest(IGNORE) && window.getComputedStyle(parent).userSelect !== "none";
}

function selectableRangeText(root: Element, range: Range): string {
  const walker = document.createTreeWalker(root, window.NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!selectable(node) || !range.intersectsNode(node)) continue;
    const value = node.nodeValue ?? "";
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : value.length;
    text += value.slice(start, end);
  }
  return text;
}

export function captureSource(range: Range, text: string): Source {
  const fallback = { rowId: null, text, quote: text, offset: null };
  const start = range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement;
  const row = start?.closest(ROW);
  const rowId = row?.getAttribute("data-history-row-id");
  if (!row || !rowId) return fallback;
  try {
    const before = range.cloneRange(); before.selectNodeContents(row); before.setEnd(range.startContainer, range.startOffset);
    const inside = range.cloneRange();
    if (!row.contains(range.endContainer)) inside.setEnd(row, row.childNodes.length);
    return { rowId, text, quote: selectableRangeText(row, inside) || text, offset: normalizeLocationText(selectableRangeText(row, before)).length };
  } catch { return fallback; }
}

function findRange(row: Element, quote: string, preferredOffset: number | null): Range | null {
  const wanted = normalizeLocationText(quote);
  if (!wanted) return null;
  const walker = document.createTreeWalker(row, window.NodeFilter.SHOW_TEXT);
  const positions: { node: Node; offset: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!selectable(node)) continue;
    const value = node.nodeValue ?? "";
    for (let offset = 0; offset < value.length; offset++) {
      if (!normalizeLocationText(value[offset])) continue;
      text += value[offset]; positions.push({ node, offset });
    }
  }
  const matches: number[] = [];
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) matches.push(at);
  const at = matches.length === 1 ? matches[0] : preferredOffset !== null && matches.includes(preferredOffset) ? preferredOffset : -1;
  if (at < 0) return null;
  const start = positions[at], end = positions[at + wanted.length - 1];
  if (!start || !end) return null;
  const range = document.createRange(); range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset + 1);
  return range;
}

export function findRenderedSource(chat: Element, source: Source, verified: boolean): Range | null {
  const rows = Array.from(chat.querySelectorAll(ROW));
  const exact = source.rowId ? rows.filter((row) => row.getAttribute("data-history-row-id") === source.rowId) : [];
  if (exact.length === 1) return findRange(exact[0], source.quote, source.offset);
  if (!verified || exact.length > 1) return null;
  const across = findRange(chat, source.text, null);
  const start = across?.startContainer.parentElement?.closest(ROW), end = across?.endContainer.parentElement?.closest(ROW);
  if (!across || !start || !end) return null;
  if (start === end) return across;
  const first = rows.indexOf(start), last = rows.indexOf(end);
  if (first < 0 || last <= first) return null;
  for (let index = first; index < last; index++) {
    const current = rows[index], next = rows[index + 1];
    if (current.nextElementSibling !== next) return null;
    const currentIndex = current.getAttribute("data-index"), nextIndex = next.getAttribute("data-index");
    if (currentIndex !== null && nextIndex !== null && Number(nextIndex) !== Number(currentIndex) + 1) return null;
  }
  return across;
}

function activeChat(agentId: string): { pane: Element; chat: HTMLElement } | null {
  const tabs = Array.from(document.querySelectorAll('[data-testid^="workspace-tab-agent_"][aria-selected="true"]'))
    .filter((tab) => tab.getAttribute("data-testid") === `workspace-tab-agent_${agentId}` && tab.getClientRects().length);
  if (tabs.length !== 1) return null;
  const pane = tabs[0].closest(PANE);
  const chats = pane ? Array.from(pane.querySelectorAll<HTMLElement>(CHAT)).filter((chat) => chat.getClientRects().length) : [];
  return pane && chats.length === 1 ? { pane, chat: chats[0] } : null;
}

function highlight(range: Range): void {
  const api = (window as unknown as { CSS?: { highlights?: { set(name: string, value: unknown): void; get(name: string): unknown; delete(name: string): void } }; Highlight?: new (...ranges: Range[]) => unknown });
  const registry = api.CSS?.highlights;
  if (!registry || !api.Highlight) return;
  const name = "paseo-notes-source", value = new api.Highlight(range), style = document.createElement("style");
  style.textContent = `::highlight(${name}){background-color:rgba(70,130,255,.55);color:white}`;
  document.head.appendChild(style); registry.set(name, value);
  window.setTimeout(() => { if (registry.get(name) === value) registry.delete(name); style.remove(); }, 4000);
}

function reveal(chat: HTMLElement, range: Range): void {
  const rect = range.getBoundingClientRect(), box = chat.getBoundingClientRect();
  chat.scrollTop += rect.top - box.top - Math.min(80, box.height / 3);
  highlight(range);
}

function notifyUnavailable(message: string): void {
  const notice = document.createElement("div");
  notice.setAttribute("role", "status"); notice.textContent = message;
  notice.style.cssText = "position:fixed;z-index:2147483000;right:20px;bottom:20px;padding:10px 14px;border:1px solid #777;border-radius:8px;background:#303030;color:#fff;font:13px/18px system-ui,sans-serif;box-shadow:0 8px 24px #0006";
  document.body.appendChild(notice); window.setTimeout(() => notice.remove(), 4500);
}

export function openNoteSource(note: Note, timeline: Pick<PaseoAgentTimelineHandle, "refetch">, open: () => void, workspaceArchived = false): void {
  const openError = workspaceArchived ? "未能打开原对话。工作区已归档，请在 Paseo 中查看恢复选项后重试。" : "未能打开原对话，请确认对话和工作区是否可用。";
  const locationError = "已打开原对话，未能定位选文。";
  try { open(); } catch { if (typeof document !== "undefined") notifyUnavailable(openError); return; }
  if (typeof document === "undefined" || typeof window === "undefined" || !note.agentId || note.original === null) return;
  const agentId = note.agentId;
  const text = note.source?.text ?? markdownPlainText(note.original);
  const source: Source = note.source ?? { rowId: null, text, quote: text, offset: null };
  if (!normalizeLocationText(source.quote)) return;
  let cancelled = false;
  const cancel = (event: Event) => { if (event.isTrusted) cancelled = true; };
  for (const type of ["pointerdown", "wheel", "touchstart", "keydown"]) document.addEventListener(type, cancel, true);
  const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
  void (async () => {
    try {
      let active: ReturnType<typeof activeChat> = null;
      for (let count = 0; count < 60 && !cancelled; count++) { active = activeChat(agentId); if (active) break; await pause(100); }
      if (!active || cancelled) { if (!cancelled) notifyUnavailable(openError); return; }
      let match = findRenderedSource(active.chat, source, false);
      if (match) { reveal(active.chat, match); return; }
      const position = await findTimelinePosition(timeline, text).catch(() => null);
      if (cancelled) return;
      active = activeChat(agentId);
      if (!active || !position) { notifyUnavailable(active ? locationError : openError); return; }
      match = findRenderedSource(active.chat, source, true);
      if (match) { reveal(active.chat, match); return; }
      const tick = position.promptSeq === null ? null : active.pane.querySelector<HTMLElement>(`[data-testid="chat-outline-tick-${position.promptSeq}"]`);
      const direction = tick && position.promptSeq! <= position.targetSeq ? 1 : -1;
      if (tick) { tick.click(); await pause(1200); }
      else { active.chat.scrollTop = active.chat.scrollHeight; await pause(200); }
      let stalled = 0, previousHeight = -1;
      for (let count = 0; count < 100 && !cancelled; count++) {
        active = activeChat(agentId);
        if (!active) { notifyUnavailable(openError); return; }
        match = findRenderedSource(active.chat, source, true);
        if (match) { reveal(active.chat, match); return; }
        const chat = active.chat, before = chat.scrollTop, height = chat.scrollHeight;
        chat.scrollTop += direction * Math.max(180, Math.round(chat.clientHeight * 0.7));
        if (chat.scrollTop === before && height === previousHeight) stalled++; else stalled = 0;
        previousHeight = height;
        if (stalled >= 15) break;
        await pause(200);
      }
      if (!cancelled) notifyUnavailable(locationError);
    } finally {
      for (const type of ["pointerdown", "wheel", "touchstart", "keydown"]) document.removeEventListener(type, cancel, true);
    }
  })().catch(() => { if (!cancelled) notifyUnavailable(openError); });
}
