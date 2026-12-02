import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { installFileLinks, localLink } from '../client/file-link.ts';
import { fileManagerCommand, openFileManager, requiresWorkspace, resolveFileLink } from '../server/file-manager.ts';

test('识别本地文件链接并保留普通网页链接的行为', () => {
  for (const [href, expected] of [
    ['/home/user/a%20b.cpp:42', '/home/user/a b.cpp:42'],
    ['src/main.cpp:10-20', 'src/main.cpp:10-20'],
    ['file:///tmp/a%20b.txt#L20', '/tmp/a b.txt#L20'],
    ['file://localhost/tmp/a.txt', '/tmp/a.txt'],
    ['file:///C%3A/work/a.txt', 'C:/work/a.txt'],
    ['C:\\work\\a.cpp:7', 'C:\\work\\a.cpp:7'],
    ['README', 'README'],
  ]) assert.equal(localLink(href), expected);
  for (const href of ['https://example.com/a:42', 'mailto:test@example.com', '#heading', 'file://server/share/a.txt', '//server/share', 'javascript:alert(1)', '%2F%2Fserver/share']) assert.equal(localLink(href), null);
});

test('只拦截笔记中的本地链接，支持嵌套文字并在卸载后移除监听', () => {
  const dom = new JSDOM('<div id="root"><a id="local" href="/tmp/a%20b.cpp:42"><b>文件</b></a><a id="web" href="https://example.com">网页</a></div>');
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const root = document.querySelector('#root'), paths = [];
  let localHost = 0, webHost = 0;
  document.querySelector('#local').addEventListener('click', (event) => { localHost++; event.preventDefault(); });
  document.querySelector('#web').addEventListener('click', (event) => { webHost++; event.preventDefault(); });
  const stop = installFileLinks(root, (path) => paths.push(path));
  const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  document.querySelector('#local b').dispatchEvent(event);
  assert.equal(event.defaultPrevented, true); assert.deepEqual(paths, ['/tmp/a b.cpp:42']); assert.equal(localHost, 0);
  document.querySelector('#web').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(webHost, 1); assert.equal(paths.length, 1);
  stop(); document.querySelector('#local').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(localHost, 1);
  dom.window.close(); delete globalThis.window; delete globalThis.document;
});

test('文件和目录按实际存在的名称解析，必要时去除行号', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paseo-notes-link-test-'));
  const names = ['a file', 'a file:42', 'report#L2.txt', 'trailing '];
  try {
    for (const name of names) await writeFile(join(root, name), '');
    assert.deepEqual(await resolveFileLink('a file:42', root), { target: join(root, 'a file:42'), directory: false });
    assert.deepEqual(await resolveFileLink('a file:42:10', root), { target: join(root, 'a file:42'), directory: false });
    assert.deepEqual(await resolveFileLink('report#L2.txt#L10', root), { target: join(root, 'report#L2.txt'), directory: false });
    assert.deepEqual(await resolveFileLink('trailing ', root), { target: join(root, 'trailing '), directory: false });
    assert.deepEqual(await resolveFileLink(root, null), { target: root, directory: true });
    await assert.rejects(() => resolveFileLink('relative.txt', null), /工作区目录/);
    await assert.rejects(() => resolveFileLink(join(root, '不存在.cpp:12'), null), /路径不存在/);
    await assert.rejects(() => resolveFileLink('//server/share', root), /本地路径/);
    assert.equal(requiresWorkspace('a file:42'), true); assert.equal(requiresWorkspace(root), false);
  } finally {
    assert.ok(root.startsWith(join(tmpdir(), 'paseo-notes-link-test-')));
    const entries = await readdir(root);
    assert.ok(entries.every((name) => names.includes(name)));
    for (const name of entries) await unlink(join(root, name));
    await rmdir(root);
  }
});

test('各平台只启动系统文件管理器，文件不会被执行', () => {
  assert.deepEqual(fileManagerCommand('linux', '/tmp/a file.sh', false), { command: 'xdg-open', args: ['/tmp'] });
  assert.deepEqual(fileManagerCommand('linux', '/tmp/folder', true), { command: 'xdg-open', args: ['/tmp/folder'] });
  assert.deepEqual(fileManagerCommand('darwin', '/tmp/a file.sh', false), { command: 'open', args: ['-R', '/tmp/a file.sh'] });
  assert.deepEqual(fileManagerCommand('win32', 'C:\\work\\a file.exe', false), { command: 'explorer.exe', args: ['/select,', 'C:\\work\\a file.exe'] });
});

test('Linux 文件管理器按参数启动，路径中的特殊字符不会作为命令执行', { skip: process.platform !== 'linux' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'paseo-notes-opener-test-'));
  const executable = join(root, 'xdg-open'), output = join(root, 'args.json');
  const oldPath = process.env.PATH, oldOutput = process.env.PASEO_NOTES_TEST_OUTPUT;
  try {
    await writeFile(executable, `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.PASEO_NOTES_TEST_OUTPUT, JSON.stringify(process.argv.slice(2)));\n`);
    await chmod(executable, 0o700);
    process.env.PATH = `${root}:${oldPath ?? ''}`; process.env.PASEO_NOTES_TEST_OUTPUT = output;
    const directory = join(root, 'folder $(not-a-command)');
    await openFileManager(join(directory, 'a file.cpp'), false);
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), [directory]);
  } finally {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldOutput === undefined) delete process.env.PASEO_NOTES_TEST_OUTPUT; else process.env.PASEO_NOTES_TEST_OUTPUT = oldOutput;
    assert.ok(root.startsWith(join(tmpdir(), 'paseo-notes-opener-test-')));
    const entries = await readdir(root);
    assert.ok(entries.every((name) => ['args.json', 'xdg-open'].includes(name)));
    for (const name of entries) await unlink(join(root, name));
    await rmdir(root);
  }
});

test('相对链接优先使用原对话目录，失败时使用工作区目录', async () => {
  const ops = [];
  globalThis.__notesFileManager = {
    requiresWorkspace: (path) => !path.startsWith('/'),
    resolveFileLink: async (path, cwd) => { ops.push({ path, cwd }); return { target: '/resolved/file.cpp', directory: false }; },
    openFileManager: async (target, directory) => { ops.push({ target, directory }); },
  };
  const compiled = await build({ entryPoints: ['index.server.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, plugins: [{ name: 'file-manager-stub', setup(plugin) {
    plugin.onResolve({ filter: /^\.\/server\/file-manager$/ }, () => ({ path: 'manager', namespace: 'stub' }));
    plugin.onLoad({ filter: /^manager$/, namespace: 'stub' }, () => ({ contents: 'export const requiresWorkspace=(...a)=>globalThis.__notesFileManager.requiresWorkspace(...a), resolveFileLink=(...a)=>globalThis.__notesFileManager.resolveFileLink(...a), openFileManager=(...a)=>globalThis.__notesFileManager.openFileManager(...a);', loader: 'js' }));
  } }] });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  const handlers = new Map();
  module.exports.default({ registerSettings: () => ({}), addHook: () => () => {}, handle: (contract, handler) => handlers.set(contract.name, handler) });
  const handler = handlers.get('file.reveal'); assert.ok(handler);
  let agentFails = false, agentReads = 0, workspaceReads = 0;
  const paseo = {
    agents: { ref: () => ({ current: () => null, refresh: async () => { agentReads++; if (agentFails) throw new Error('无会话'); return { agent: { cwd: '/agent/cwd' } }; } }) },
    workspaces: { ref: () => ({ current: () => null, refresh: async () => { workspaceReads++; return { workspaceDirectory: '/workspace/cwd' }; } }) },
  };
  try {
    assert.deepEqual(await handler({ path: 'src/a.cpp:10', agentId: 'a', workspaceId: 'w' }, { paseo }), { error: null });
    assert.deepEqual(ops.splice(0), [{ path: 'src/a.cpp:10', cwd: '/agent/cwd' }, { target: '/resolved/file.cpp', directory: false }]);
    assert.equal(workspaceReads, 0);
    agentFails = true;
    assert.deepEqual(await handler({ path: 'src/a.cpp', agentId: 'a', workspaceId: 'w' }, { paseo }), { error: null });
    assert.equal(ops[0].cwd, '/workspace/cwd'); assert.equal(workspaceReads, 1); ops.length = 0;
    const reads = agentReads;
    await handler({ path: '/absolute/a.cpp:10', agentId: 'a', workspaceId: 'w' }, { paseo });
    assert.equal(agentReads, reads); assert.equal(ops[0].cwd, null);
    globalThis.__notesFileManager.openFileManager = async () => { throw new Error('打开失败'); };
    assert.deepEqual(await handler({ path: '/absolute/a.cpp', agentId: null, workspaceId: null }, { paseo }), { error: '打开失败' });
  } finally { delete globalThis.__notesFileManager; }
});

test('Markdown 容器把链接和笔记来源交给 RPC，并展示打开错误', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const dom = new JSDOM('<div id="root"><a href="src/a.cpp:10"><b>代码</b></a></div>');
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const root = document.querySelector('#root'), calls = [], errors = [];
  globalThis.__notesFileRpc = async (input) => { calls.push(input); return { error: '路径不存在' }; };
  globalThis.__notesFileToast = (message) => errors.push(message);
  const compiled = await build({ entryPoints: ['client/note-markdown.tsx'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react/jsx-runtime'], plugins: [{ name: 'surface-stubs', setup(plugin) {
    plugin.onResolve({ filter: /^react-native$/ }, () => ({ path: 'native', namespace: 'stub' }));
    plugin.onResolve({ filter: /^@getpaseo\/plugin\/client$/ }, () => ({ path: 'client', namespace: 'stub' }));
    plugin.onResolve({ filter: /^@getpaseo\/plugin\/client\/ui$/ }, () => ({ path: 'ui', namespace: 'stub' }));
    plugin.onLoad({ filter: /^native$/, namespace: 'stub' }, () => ({ contents: 'export const View="View", Pressable="Pressable", Text="Text", Platform={OS:"web"};', loader: 'js' }));
    plugin.onLoad({ filter: /^client$/, namespace: 'stub' }, () => ({ contents: 'export const useRpc=()=>globalThis.__notesFileRpc;', loader: 'js' }));
    plugin.onLoad({ filter: /^ui$/, namespace: 'stub' }, () => ({ contents: 'export const Icon="Icon", Markdown="Markdown", useToast=()=>({error:globalThis.__notesFileToast});', loader: 'js' }));
  } }] });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  let renderer;
  try {
    await act(async () => { renderer = create(React.createElement(module.exports.NoteMarkdown, { value: '[代码](src/a.cpp:10)', agentId: 'agent-one', workspaceId: 'workspace-one' }), { createNodeMock: (node) => node.type === 'View' ? root : null }); });
    await act(async () => { root.querySelector('b').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
    assert.deepEqual(calls, [{ path: 'src/a.cpp:10', agentId: 'agent-one', workspaceId: 'workspace-one' }]);
    assert.deepEqual(errors, ['无法打开资源管理器：路径不存在']);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    dom.window.close(); delete globalThis.window; delete globalThis.document; delete globalThis.__notesFileRpc; delete globalThis.__notesFileToast;
  }
});
