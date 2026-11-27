/// <reference lib="dom" />

const NETWORK_PATH = /^(?:[\\/]{2}|[\\/]\?\?[\\/])/;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const LINE = /:\d+(?::\d+)?(?:-\d+(?::\d+)?)?$/;

export function localLink(href: string): string | null {
  const value = href.trim();
  if (!value || value.startsWith("#") || value.startsWith("?")) return null;
  let path = value;
  if (/^file:/i.test(value)) {
    const file = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(value);
    if (!file) return null;
    path = file[1];
  } else if (!WINDOWS_DRIVE.test(value) && SCHEME.test(value)) {
    const scheme = value.slice(0, value.indexOf(":")).toLowerCase();
    if (!LINE.test(value) || ["http", "https", "mailto", "tel", "ftp", "ssh", "data", "javascript", "vscode", "paseo"].includes(scheme)) return null;
  }
  try { path = decodeURIComponent(path); } catch { return null; }
  if (/^file:/i.test(value) && /^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
  return !path || NETWORK_PATH.test(path) ? null : path;
}

export function installFileLinks(root: HTMLElement, open: (path: string) => void): () => void {
  const click = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target instanceof window.Element ? event.target : event.target instanceof window.Node ? event.target.parentElement : null;
    const link = target?.closest("a[href]");
    if (!link || !root.contains(link)) return;
    const path = localLink(link.getAttribute("href") ?? "");
    if (path === null) return;
    event.preventDefault(); event.stopPropagation(); open(path);
  };
  root.addEventListener("click", click, true);
  return () => root.removeEventListener("click", click, true);
}
