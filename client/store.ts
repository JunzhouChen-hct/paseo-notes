import { applyChange, notesSchema, type NoteChange } from "../shared/notes";

type ReadResult = { status: "ready"; revision: string; values: unknown } | { status: "invalid"; revision: string; error: string };
type WriteResult = { status: "saved"; revision: string; values: unknown } | { status: "conflict" | "invalid"; error: string };

export async function saveChange(
  read: () => Promise<ReadResult>,
  write: (input: { revision: string; values: ReturnType<typeof notesSchema.parse> }) => Promise<WriteResult>,
  change: NoteChange,
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await read();
    if (state.status !== "ready") throw new Error(`笔记数据无法读取：${state.error}`);
    const values = applyChange(notesSchema.parse(state.values), change);
    const result = await write({ revision: state.revision, values });
    if (result.status === "saved") return;
    if (result.status === "invalid") throw new Error(result.error);
  }
  throw new Error("其他窗口正在保存笔记，请重试。");
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
