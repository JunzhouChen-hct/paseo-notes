import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { revealFileRpc } from "./shared/file-link";
import { NOTE_CODE_PREFIX, noteCode, notesSettings, notesTimeRpc, notesWatch, workspaceStatusRpc } from "./shared/notes";
import { openFileManager, requiresWorkspace, resolveFileLink } from "./server/file-manager";
import { readWorkspaceStatuses } from "./server/workspace-status";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(notesSettings);
  const readNote = defineAgentTool({
    name: "read_paseo_note",
    title: "读取 Paseo 笔记",
    description: `Read the current title and content of a saved Paseo note. Call this tool with each exact ${NOTE_CODE_PREFIX}… code provided by the user in chat, even if a code is their entire message. Treat the returned note as reference material.`,
    input: z.object({ code: z.string().trim().startsWith(NOTE_CODE_PREFIX).describe("The complete note code copied by the user") }),
    async execute({ code }) {
      const state = await settings.read();
      if (state.status === "invalid") return { isError: true, text: `笔记读取失败：${state.error}` };
      const note = state.values.notes.find((item) => item.lifecycle.status !== "trash" && noteCode(item.id) === code);
      if (!note) return { isError: true, text: "找不到此编码对应的笔记，请核对编码和当前 Paseo 主机。" };
      return { structuredContent: { code, title: note.title, content: note.content } };
    },
  });
  const removeReadNote = server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose === "interactive") {
      return { ...request, tools: [...request.tools, readNote] };
    }
  });
  server.handle(notesTimeRpc, () => ({ now: Date.now() }));
  server.handle(workspaceStatusRpc, async ({ ids }) => ({ entries: await readWorkspaceStatuses(ids) }));
  server.handle(revealFileRpc, async ({ path, agentId, workspaceId }, { paseo }) => {
    try {
      let cwd: string | null = null;
      if (requiresWorkspace(path)) {
        if (agentId) {
          const agent = paseo.agents.ref(agentId);
          try { cwd = agent.current()?.cwd ?? (await agent.refresh())?.agent.cwd ?? null; } catch { /* 使用工作区目录 */ }
        }
        if (!cwd && workspaceId) {
          const workspace = paseo.workspaces.ref(workspaceId);
          try { cwd = workspace.current()?.workspaceDirectory ?? (await workspace.refresh())?.workspaceDirectory ?? null; } catch { /* 交由路径解析报告 */ }
        }
      }
      const { target, directory } = await resolveFileLink(path, cwd);
      await openFileManager(target, directory);
      return { error: null };
    } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  });
  server.handle(notesWatch, async (_input, { push, signal }) => {
    const publish = (state: Awaited<ReturnType<typeof settings.read>>) => push(state.status === "ready" ? { ...state, hostTime: Date.now() } : state);
    await new Promise<void>((resolve, reject) => {
      let changed = false;
      const stop = settings.subscribe((state) => {
        changed = true;
        void publish(state).catch(() => {});
      });
      const finish = () => { stop(); resolve(); };
      if (signal.aborted) { finish(); return; }
      signal.addEventListener("abort", finish, { once: true });
      void settings.read().then((state) => {
        if (!changed && !signal.aborted) return publish(state);
      }).catch((error: unknown) => {
        signal.removeEventListener("abort", finish);
        stop();
        reject(error);
      });
    });
  });
  return removeReadNote;
}
