import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import { markdownPlainText } from "./markdown-source";

export const normalizeLocationText = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]/g, "");

export async function findTimelinePosition(timeline: Pick<PaseoAgentTimelineHandle, "refetch">, selection: string): Promise<{ targetSeq: number; promptSeq: number | null } | null> {
  const wanted = normalizeLocationText(selection);
  if (!wanted) return null;
  let cursor: { epoch: string; seq: number } | undefined;
  let found: { targetSeq: number; endSeq: number } | null = null;
  const prompts: number[] = [], seen = new Set<string>();
  for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
    const page = await timeline.refetch({ direction: cursor ? "before" : "tail", ...(cursor ? { cursor } : {}), limit: 200, projection: "projected" });
    if (page.error || page.staleCursor || page.gap) return null;
    for (const entry of page.entries) {
      if (entry.item.type === "user_message") prompts.push(entry.seqStart);
      if ((entry.item.type !== "assistant_message" && entry.item.type !== "user_message") || typeof entry.item.text !== "string") continue;
      const text = normalizeLocationText(markdownPlainText(entry.item.text));
      const index = text.indexOf(wanted);
      if (index < 0) continue;
      if (found || text.indexOf(wanted, index + 1) >= 0) return null;
      found = { targetSeq: entry.seqStart, endSeq: entry.seqEnd };
    }
    if (!page.hasOlder) {
      if (!found) return null;
      const { targetSeq, endSeq } = found;
      const distance = (seq: number) => seq < targetSeq ? targetSeq - seq : Math.max(0, seq - endSeq);
      const promptSeq = prompts.filter(Number.isFinite).sort((a, b) => distance(a) - distance(b) || b - a)[0] ?? null;
      return { targetSeq, promptSeq };
    }
    if (!page.startCursor) return null;
    const key = `${page.startCursor.epoch}:${page.startCursor.seq}`;
    if (seen.has(key)) return null;
    seen.add(key); cursor = page.startCursor;
  }
  return null;
}
