import { GFM, parser, type MarkdownConfig } from "@lezer/markdown";

type SyntaxNode = ReturnType<typeof parser.parse>["topNode"];

const displayDelimiters = [
  { open: "$$", close: "$$" },
  { open: "\\[", close: "\\]" },
];

function displayDelimiter(text: string) {
  return displayDelimiters.find(({ open, close }) => text === open || (text.startsWith(open) && text.endsWith(close) && text.length > open.length + close.length));
}

export const markdownMath: MarkdownConfig = {
  defineNodes: ["NoteMathInline", { name: "NoteMathBlock", block: true }, "NoteMathMark", "NoteMathText"],
  parseInline: [{
    name: "NoteMathInline",
    before: "Escape",
    parse(cx, next, pos) {
      const dollar = next === 36 && cx.char(pos - 1) !== 36 && cx.char(pos + 1) !== 36;
      const paren = next === 92 && cx.char(pos + 1) === 40;
      if (!dollar && !paren) return -1;
      const width = dollar ? 1 : 2;
      const start = pos + width;
      if (dollar && /\s/.test(cx.slice(start, start + 1))) return -1;
      for (let end = start; end < cx.end; end++) {
        const ch = cx.char(end);
        if (ch === 10 || ch === 13 || ch === 96) return -1;
        if ((dollar && ch === 36) || (paren && ch === 92 && cx.char(end + 1) === 41)) {
          if (dollar && (/\s/.test(cx.slice(end - 1, end)) || /[\d$]/.test(cx.slice(end + 1, end + 2)))) return -1;
          if (!cx.slice(start, end).trim()) return -1;
          return cx.addElement(cx.elt("NoteMathInline", pos, end + width, [cx.elt("NoteMathText", start, end)]));
        }
        if (ch === 92) end++;
      }
      return -1;
    },
  }],
  parseBlock: [{
    name: "NoteMathBlock",
    before: "FencedCode",
    endLeaf(cx, line) {
      return cx.parentType().name === "Document" && line.indent - line.baseIndent < 4 && !!displayDelimiter(line.text.slice(line.pos).trimEnd());
    },
    parse(cx, line) {
      if (cx.parentType().name !== "Document" || line.indent - line.baseIndent >= 4) return false;
      const text = line.text.slice(line.pos).trimEnd();
      const delimiter = displayDelimiter(text);
      if (!delimiter) return false;
      const { open, close } = delimiter;
      const from = cx.lineStart + line.pos;
      const children = [cx.elt("NoteMathMark", from, from + open.length)];
      let end = from + text.length;
      if (text !== open) {
        children.push(cx.elt("NoteMathText", from + open.length, end - close.length));
        children.push(cx.elt("NoteMathMark", end - close.length, end));
        cx.nextLine();
      } else {
        while (cx.nextLine()) {
          end = cx.lineStart + line.text.length;
          if (line.text.trim() === close) {
            const start = cx.lineStart + line.pos;
            children.push(cx.elt("NoteMathMark", start, start + close.length));
            cx.nextLine();
            break;
          }
          children.push(cx.elt("NoteMathText", cx.lineStart, end));
        }
      }
      cx.addElement(cx.elt("NoteMathBlock", from, end, children));
      return true;
    },
  }],
};

export const noteMarkdownParser = parser.configure([GFM, markdownMath]);
export type MarkdownFormula = { from: number; to: number; tex: string; display: boolean };

export function formulaAt(node: SyntaxNode, source: string): MarkdownFormula | null {
  const { from, to, name } = node;
  if (name === "NoteMathInline" || name === "NoteMathBlock") {
    if (name === "NoteMathBlock" && node.getChildren("NoteMathMark").length !== 2) return null;
    const tex = node.getChildren("NoteMathText").map((part) => source.slice(part.from, part.to)).join("\n").trim();
    return tex ? { from, to, tex, display: name === "NoteMathBlock" } : null;
  }
  if (name === "FencedCode") {
    const info = node.getChild("CodeInfo");
    if (!info || source.slice(info.from, info.to).trim().toLowerCase() !== "math" || node.getChildren("CodeMark").length < 2) return null;
    const tex = node.getChildren("CodeText").map((part) => source.slice(part.from, part.to)).join("").trim();
    return tex ? { from, to, tex, display: true } : null;
  }
  return null;
}
