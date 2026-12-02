import { noteMarkdownParser as markdownParser } from "./markdown-math";

type SyntaxNode = ReturnType<typeof markdownParser.parse>["topNode"];

export type MarkdownTask = { offset: number; checked: boolean };

export function taskMarkerOffset(node: SyntaxNode, source: string): number | null {
  if (node.name === "TaskMarker") return node.from + 1;
  if (node.name === "Paragraph" && node.parent?.name === "ListItem" &&
      node.prevSibling?.name === "ListMark" && /^\[[ xX]\][ \t]*\r?$/.test(source.slice(node.from, node.to))) {
    return node.from + 1;
  }
  return null;
}

export function setMarkdownTask(source: string, offset: number, checked: boolean): string | null {
  if (!Number.isInteger(offset) || offset < 1 || !/^\[[ xX]\]$/.test(source.slice(offset - 1, offset + 2))) return null;
  const tree = markdownParser.parse(source);
  for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
    if (taskMarkerOffset(node, source) !== offset) continue;
    if ((source[offset].toLowerCase() === "x") === checked) return source;
    return source.slice(0, offset) + (checked ? "x" : " ") + source.slice(offset + 1);
  }
  return null;
}

export function markdownBlockRanges(source: string): { from: number; to: number }[] {
  const blocks = [];
  for (let node = markdownParser.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    blocks.push({ from: node.from, to: node.to });
  }
  return blocks;
}

export type MarkdownPiece =
  | { type: "markdown"; from: number; value: string }
  | { type: "quote"; from: number; children: MarkdownPiece[] }
  | { type: "list"; from: number; items: { from: number; marker: string; task: MarkdownTask | null; children: MarkdownPiece[] }[] };

export function interactiveMarkdown(source: string): MarkdownPiece[] | null {
  const tree = markdownParser.parse(source);
  const containers = new Set<number>();
  let hasTasks = false;
  tree.iterate({ enter: (ref) => {
    if (ref.name !== "TaskMarker" && ref.name !== "Paragraph") return;
    if (taskMarkerOffset(ref.node, source) === null) return;
    hasTasks = true;
    for (let node = ref.node.parent; node && node.name !== "Document"; node = node.parent) containers.add(node.from);
  } });
  if (!hasTasks) return null;

  const refs: string[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "LinkReference") refs.push(source.slice(node.from, node.to));
  }
  const referenceDefinitions = refs.length ? `\n\n${refs.join("\n")}` : "";
  function looseMarkdown(from: number, to: number, quoteDepth: number): MarkdownPiece {
    const value = source.slice(from, to).split("\n").map((line, index) => {
      if (!index) return line;
      for (let level = 0; level < quoteDepth; level++) line = line.replace(/^[ \t]*>[ \t]?/, "");
      return line;
    }).join("\n");
    return { type: "markdown", from, value: value.trim() ? value + referenceDefinitions : "" };
  }
  function render(node: SyntaxNode, quoteDepth: number): MarkdownPiece {
    if (node.name === "Blockquote" && containers.has(node.from)) {
      const children: MarkdownPiece[] = [];
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.name !== "QuoteMark") children.push(render(child, quoteDepth + 1));
      }
      return { type: "quote", from: node.from, children };
    }
    if ((node.name === "BulletList" || node.name === "OrderedList") && containers.has(node.from)) {
      const items: Extract<MarkdownPiece, { type: "list" }>["items"] = [];
      for (let item = node.firstChild; item; item = item.nextSibling) {
        if (item.name !== "ListItem") continue;
        const mark = item.getChild("ListMark");
        const marker = node.name === "OrderedList" && mark ? source.slice(mark.from, mark.to) : "•";
        let task: MarkdownTask | null = null;
        const children: MarkdownPiece[] = [];
        for (let child = item.firstChild; child; child = child.nextSibling) {
          if (child.name === "ListMark" || child.name === "QuoteMark") continue;
          const offset = taskMarkerOffset(child.getChild("TaskMarker") ?? child, source);
          if (offset === null) children.push(render(child, quoteDepth));
          else {
            task = { offset, checked: source[offset].toLowerCase() === "x" };
            let textStart = offset + 2;
            while (textStart < child.to && /[ \t]/.test(source[textStart])) textStart++;
            children.push(looseMarkdown(textStart, child.to, quoteDepth));
          }
        }
        items.push({ from: item.from, marker, task, children });
      }
      return { type: "list", from: node.from, items };
    }
    return looseMarkdown(node.from, node.to, quoteDepth);
  }

  const pieces: MarkdownPiece[] = [];
  let cursor = 0;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (!containers.has(node.from)) continue;
    if (cursor < node.from) pieces.push(looseMarkdown(cursor, node.from, 0));
    pieces.push(render(node, 0));
    cursor = node.to;
  }
  if (cursor < source.length) pieces.push(looseMarkdown(cursor, source.length, 0));
  return pieces;
}
