import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve, sep } from "node:path";

const NETWORK_PATH = /^(?:[\\/]{2}|[\\/]\?\?[\\/])/;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
const LINE = /(?::\d+(?::\d+)?(?:-\d+(?::\d+)?)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;

export function requiresWorkspace(path: string): boolean {
  return !isAbsolute(path) && !WINDOWS_DRIVE.test(path) && path !== "~" && !/^~[\\/]/.test(path);
}

export async function resolveFileLink(path: string, cwd: string | null): Promise<{ target: string; directory: boolean }> {
  const value = path;
  if (!value.trim() || value.includes("\0") || NETWORK_PATH.test(value)) throw new Error("不是可用的本地路径。");
  const drive = WINDOWS_DRIVE.test(value);
  if (drive && process.platform !== "win32") throw new Error("该路径不属于当前主机。");
  if (!drive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) && !/:\d+(?::\d+)?(?:-\d+(?::\d+)?)?$/.test(value)) throw new Error("不是可用的本地路径。");
  const expanded = value === "~" ? homedir() : /^~[\\/]/.test(value) ? `${homedir()}${sep}${value.slice(2)}` : value;
  if (requiresWorkspace(expanded) && (!cwd || !isAbsolute(cwd) || NETWORK_PATH.test(cwd))) throw new Error("无法确定关联的工作区目录。");
  const stripped = expanded.replace(LINE, "");
  const candidates = new Set([expanded, expanded.replace(/:\d+$/, ""), stripped]);
  for (const candidate of candidates) {
    if (!candidate) continue;
    const target = isAbsolute(candidate) ? resolve(candidate) : resolve(cwd!, candidate);
    try {
      const info = await stat(target);
      return { target, directory: info.isDirectory() };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
  }
  throw new Error(`路径不存在：${value}`);
}

export function fileManagerCommand(platform: NodeJS.Platform, target: string, directory: boolean): { command: string; args: string[] } {
  if (platform === "win32") return { command: "explorer.exe", args: directory ? [target] : ["/select,", target] };
  if (platform === "darwin") return { command: "open", args: directory ? [target] : ["-R", target] };
  return { command: "xdg-open", args: [directory ? target : dirname(target)] };
}

export async function openFileManager(target: string, directory: boolean): Promise<void> {
  const { command, args } = fileManagerCommand(process.platform, target, directory);
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  try {
    await new Promise<void>((resolveOpen, reject) => {
      let finished = false;
      const finish = (error?: Error) => {
        if (finished) return;
        finished = true; clearTimeout(timeout);
        if (error) reject(error); else resolveOpen();
      };
      const timeout = setTimeout(() => finish(new Error("无法确认资源管理器是否已打开。")), 10_000);
      child.once("error", finish);
      child.once("spawn", () => { if (process.platform === "win32") finish(); });
      child.once("exit", (code) => finish(code === 0 ? undefined : new Error(`资源管理器启动失败（${code ?? "未知退出状态"}）。`)));
    });
  } finally { child.unref(); }
}
