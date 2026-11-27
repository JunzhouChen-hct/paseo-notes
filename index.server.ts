import type { PluginServerContext } from "@getpaseo/plugin/server";
import { revealFileRpc } from "./shared/file-link";
import { notesSettings, notesWatch, workspaceStatusRpc } from "./shared/notes";
import { openFileManager, requiresWorkspace, resolveFileLink } from "./server/file-manager";
import { readWorkspaceStatuses } from "./server/workspace-status";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(notesSettings);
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
    await new Promise<void>((resolve, reject) => {
      let changed = false;
      const stop = settings.subscribe((state) => {
        changed = true;
        void push(state).catch(() => {});
      });
      const finish = () => { stop(); resolve(); };
      if (signal.aborted) { finish(); return; }
      signal.addEventListener("abort", finish, { once: true });
      void settings.read().then((state) => {
        if (!changed && !signal.aborted) return push(state);
      }).catch((error: unknown) => {
        signal.removeEventListener("abort", finish);
        stop();
        reject(error);
      });
    });
  });
  return () => {};
}
