import type { PluginClientContext } from "@getpaseo/plugin/client";
import { applyChange, notesRpc, notesSchema, notesTimeRpc, notesWatch, trashExpiresAt, type NoteChange } from "../shared/notes";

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
    const current = notesSchema.parse(state.values);
    const values = applyChange(current, change);
    if (values === current) return;
    const result = await write({ revision: state.revision, values });
    if (result.status === "saved") return;
    if (result.status === "invalid") throw new Error(result.error);
  }
  throw new Error("其他窗口正在保存笔记，请重试。");
}

const maxTrashTimerDelayMs = 24 * 60 * 60 * 1000;
const trashRetryDelayMs = 60 * 1000;

export function startTrashCleanup(client: PluginClientContext): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let cleaning = false;
  let expiresAt = Infinity;
  let hostOffset = 0;
  let retryAt = 0;

  function schedule() {
    clearTimeout(timer);
    if (stopped || cleaning || !Number.isFinite(expiresAt)) return;
    const now = Date.now();
    const delay = Math.max(0, expiresAt - hostOffset - now, retryAt - now);
    timer = setTimeout(delay > maxTrashTimerDelayMs ? schedule : () => void clean(), Math.min(delay, maxTrashTimerDelayMs));
  }

  async function clean() {
    cleaning = true;
    try {
      const { now } = await client.rpc(notesTimeRpc, {});
      hostOffset = now - Date.now();
      if (!stopped && now >= expiresAt) {
        await saveChange(() => client.rpc(notesRpc.read, {}), (input) => client.rpc(notesRpc.write, input), { kind: "trash.expire", at: now });
      }
    } catch { /* 保留原数据，等待下次重试。 */ }
    finally {
      retryAt = Date.now() + trashRetryDelayMs;
      cleaning = false;
      schedule();
    }
  }

  const watch = client.subscribe(notesWatch, {}, (event) => {
    expiresAt = Infinity;
    if (event.status === "ready") {
      hostOffset = event.hostTime - Date.now();
      for (const note of event.values.notes) expiresAt = Math.min(expiresAt, trashExpiresAt(note.lifecycle));
    }
    schedule();
  });
  void watch.ready.catch(() => {});
  return () => {
    stopped = true;
    clearTimeout(timer);
    watch();
  };
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
