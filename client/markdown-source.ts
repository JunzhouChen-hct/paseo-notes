import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import { Lexer } from "./vendor/marked";

type Cell = { text?: string; tokens?: Token[] };
type Token = { type: string; raw: string; text?: string; tokens?: Token[]; items?: Token[]; header?: Cell[]; rows?: Cell[][]; depth?: number; href?: string };
type Unit = { token: Token; start: number; end: number; visible: string; listItem: boolean };
type Match = { status: "match"; markdown: string } | { status: "none" | "ambiguous" };

const normalize = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]/g, "");
const namedEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,6});/g, (match, body: string) => {
    if (!body.startsWith("#")) return namedEntities[body] ?? match;
    const hex = body[1] === "x" || body[1] === "X";
    const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
  });
}

function visible(token: Token | Cell): string {
  if ("type" in token) {
    if (token.type === "space" || token.type === "def" || token.type === "hr") return "";
    if (token.type === "list" && token.items) return token.items.map(visible).join("");
    if (token.type === "table" && token.header && token.rows) return [...token.header, ...token.rows.flat()].map(visible).join("");
    if (token.type === "html") return token.raw;
    if (token.type === "image") return token.text || token.href || "";
  }
  if (token.tokens) return token.tokens.map(visible).join("");
  return decodeEntities(token.text ?? "");
}

function plainSlice(text: string, start: number, end: number): string | null {
  const positions: number[] = [];
  for (let index = 0; index < text.length; index++) if (!/[\s\u200b-\u200d\ufeff]/.test(text[index])) positions.push(index);
  if (start < 0 || end > positions.length || start >= end) return null;
  return text.slice(positions[start], positions[end - 1] + 1);
}

function sliceRuns(tokens: Token[], start: number, end: number): string | null {
  let cursor = 0, output = "";
  for (const token of tokens) {
    const length = normalize(visible(token)).length;
    if (!length) {
      if (cursor > start && cursor < end) output += token.raw;
      continue;
    }
    const left = Math.max(0, start - cursor), right = Math.min(length, end - cursor);
    if (left < right) {
      const part = sliceToken(token, left, right);
      if (part === null) return null;
      output += part;
    }
    cursor += length;
    if (cursor >= end) break;
  }
  return output;
}

function sliceToken(token: Token, start: number, end: number): string | null {
  const text = visible(token), length = normalize(text).length;
  if (start === 0 && end === length) return token.raw;
  if (token.tokens) {
    const body = sliceRuns(token.tokens, start, end);
    const children = token.tokens.map((item) => item.raw).join("");
    const at = token.raw.indexOf(children);
    return body !== null && children && at >= 0 ? token.raw.slice(0, at) + body + token.raw.slice(at + children.length) : null;
  }
  if (token.type === "text" && token.raw === text) return plainSlice(text, start, end);
  if (token.type === "codespan") {
    const part = plainSlice(text, start, end);
    if (part === null) return null;
    const fence = "`".repeat(Math.max(0, ...(part.match(/`+/g) ?? []).map((run) => run.length)) + 1);
    const pad = /^`|`$/.test(part) ? " " : "";
    return `${fence}${pad}${part}${pad}${fence}`;
  }
  return null;
}

function sliceUnit(unit: Unit, start: number, end: number): string | null {
  const token = unit.token;
  const length = normalize(unit.visible).length;
  if (start === 0 && end === length) return token.raw;
  if (!token.tokens) return null;
  if (unit.listItem && token.tokens.some((child) => child.type !== "text" && child.type !== "paragraph")) return null;
  const body = sliceRuns(token.tokens, start, end);
  if (body === null) return null;
  if (unit.listItem) {
    const marker = /^(\s*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(token.raw)?.[0];
    return marker ? marker + body : null;
  }
  if (token.type === "heading") return `${"#".repeat(Math.min(6, Math.max(1, token.depth ?? 1)))} ${body}`;
  return token.type === "paragraph" || token.type === "text" ? body : null;
}

function unitsFor(source: string): Unit[] | null {
  const tokens = Lexer.lex(source) as unknown as Token[];
  const units: Unit[] = [];
  let cursor = 0;
  for (const token of tokens) {
    const start = source.indexOf(token.raw, cursor);
    if (start < 0) return null;
    const end = start + token.raw.length;
    if (token.type === "list" && token.items) {
      let itemCursor = start;
      for (const item of token.items) {
        const itemStart = source.indexOf(item.raw, itemCursor);
        if (itemStart < 0 || itemStart + item.raw.length > end) return null;
        const text = visible(item);
        if (normalize(text)) units.push({ token: item, start: itemStart, end: itemStart + item.raw.length, visible: text, listItem: true });
        itemCursor = itemStart + item.raw.length;
      }
    } else {
      const text = visible(token);
      if (normalize(text)) units.push({ token, start, end, visible: text, listItem: false });
    }
    cursor = end;
  }
  return units;
}

export function markdownPlainText(markdown: string): string {
  return unitsFor(markdown.replace(/\r\n?/g, "\n"))?.map((unit) => unit.visible).join("") ?? markdown;
}

function containsInOrder(source: string, wanted: string): boolean {
  let offset = 0;
  for (const character of wanted) {
    const found = source.indexOf(character, offset);
    if (found < 0) return false;
    offset = found + character.length;
  }
  return true;
}

export function markdownFromSelection(markdown: string, selection: string): Match {
  const source = markdown.replace(/\r\n?/g, "\n");
  const wanted = normalize(selection);
  if (!wanted) return { status: "none" };
  if (!containsInOrder(normalize(source), wanted) && !containsInOrder(normalize(decodeEntities(source)), wanted)) return { status: "none" };
  const units = unitsFor(source);
  if (!units?.length) return { status: "none" };
  const text = units.map((unit) => normalize(unit.visible)).join("");
  const start = text.indexOf(wanted);
  if (start < 0) return { status: "none" };
  if (text.indexOf(wanted, start + 1) >= 0) return { status: "ambiguous" };
  const end = start + wanted.length;
  let cursor = 0, first = -1, last = -1, firstOffset = 0, lastOffset = 0;
  for (let index = 0; index < units.length; index++) {
    const length = normalize(units[index].visible).length;
    if (first < 0 && start < cursor + length) { first = index; firstOffset = start - cursor; }
    if (end <= cursor + length) { last = index; lastOffset = end - cursor; break; }
    cursor += length;
  }
  if (first < 0 || last < first) return { status: "none" };
  if (first === last) {
    const part = sliceUnit(units[first], firstOffset, lastOffset);
    return part === null ? { status: "none" } : { status: "match", markdown: part };
  }
  const firstPart = sliceUnit(units[first], firstOffset, normalize(units[first].visible).length);
  const lastPart = sliceUnit(units[last], 0, lastOffset);
  if (firstPart === null || lastPart === null) return { status: "none" };
  const trailing = units[first].token.raw.match(/(?:\n[ \t]*)+$/)?.[0] ?? "";
  const separator = /\n[ \t]*$/.test(firstPart) ? "" : trailing;
  return { status: "match", markdown: firstPart + separator + source.slice(units[first].end, units[last].start) + lastPart };
}

const PAGE_SIZE = 200;
const MAX_PAGES = 20;
export async function recoverSelectionMarkdown(timeline: Pick<PaseoAgentTimelineHandle, "refetch">, selection: string): Promise<string | null> {
  let cursor: { epoch: string; seq: number } | undefined;
  let found: string | null = null;
  const seen = new Set<string>();
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex++) {
    const page = await timeline.refetch({ direction: cursor ? "before" : "tail", ...(cursor ? { cursor } : {}), limit: PAGE_SIZE, projection: "projected" });
    if (page.error || page.staleCursor || page.gap) throw new Error("无法完整读取原对话，请稍后重试。");
    for (const entry of page.entries) {
      if ((entry.item.type !== "assistant_message" && entry.item.type !== "user_message") || typeof entry.item.text !== "string") continue;
      const match = markdownFromSelection(entry.item.text, selection);
      if (match.status === "ambiguous") return null;
      if (match.status === "match") {
        if (found !== null && found !== match.markdown) return null;
        found = match.markdown;
      }
    }
    if (!page.hasOlder) return found;
    if (!page.startCursor) return null;
    const key = `${page.startCursor.epoch}:${page.startCursor.seq}`;
    if (seen.has(key)) return null;
    seen.add(key); cursor = page.startCursor;
  }
  return null;
}
