import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

type WorkspaceState = "active" | "archived" | "unknown";
type WorkspaceEntry = { id: string; status: WorkspaceState; workspaceName: string | null; projectId: string | null };

export async function readWorkspaceStatuses(ids: string[]): Promise<WorkspaceEntry[]> {
  const statuses = new Map<string, WorkspaceEntry>();
  try {
    const home = process.env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
    const records: unknown = JSON.parse(await readFile(join(home, "projects", "workspaces.json"), "utf8"));
    if (Array.isArray(records)) for (const record of records) {
      if (!record || typeof record !== "object" || typeof record.workspaceId !== "string") continue;
      const status: WorkspaceState = record.archivedAt === null ? "active" : typeof record.archivedAt === "string" && Number.isFinite(Date.parse(record.archivedAt)) ? "archived" : "unknown";
      const id = record.workspaceId;
      const workspaceName = [record.title, record.displayName].find((value) => typeof value === "string" && value.trim()) ?? null;
      const projectId = typeof record.projectId === "string" && record.projectId ? record.projectId : null;
      statuses.set(id, statuses.has(id) ? { id, status: "unknown", workspaceName: null, projectId: null } : { id, status, workspaceName, projectId });
    }
  } catch { /* 无法确认状态时保留未知 */ }
  return ids.map((id) => statuses.get(id) ?? { id, status: "unknown", workspaceName: null, projectId: null });
}
