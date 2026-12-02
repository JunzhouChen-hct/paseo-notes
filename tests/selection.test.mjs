import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

const compiled = await build({ entryPoints: ['client/web.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, plugins: [{ name: 'native-stub', setup(plugin) { plugin.onResolve({ filter: /^react-native$/ }, () => ({ path: 'stub', namespace: 'stub' })); plugin.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const Platform = { OS: "web" }', loader: 'js' })); } }] });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { installNoteComposerDrop, installNoteContextMenu, installNoteTreeDrag, installSelectionButton } = module.exports;
const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
const rect = { left: 25, top: 40, bottom: 60, right: 150, width: 125, height: 20 };

function setup(initial = { notes: [], folders: [] }) {
  const dom = new JSDOM('<body><div data-testid="workspace-pane-1"><button data-testid="workspace-tab-agent_agent-one" aria-selected="true"></button><div data-testid="agent-chat-scroll"><p data-history-row-id="row-one">第一段完整内容</p></div></div><div data-testid="workspace-pane-2"><button data-testid="workspace-tab-agent_agent-two" aria-selected="true"></button><div data-testid="agent-chat-scroll"><p data-history-row-id="row-two">另一段内容</p></div></div></body>');
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  delete globalThis.DataTransfer; delete globalThis.ClipboardEvent;
  dom.window.Range.prototype.getBoundingClientRect = () => rect;
  dom.window.Range.prototype.getClientRects = () => [rect];
  for (const node of document.querySelectorAll('[data-testid="agent-chat-scroll"],button[data-testid]')) node.getClientRects = () => [rect];
  let values = structuredClone(initial); let revision = 0;
  const client = {
    paseo: { agents: { ref: (id) => ({ current: () => null, refresh: async () => ({ agent: { id, workspaceId: `w-${id}`, title: `标题-${id}` } }) }) }, workspaces: { ref: (id) => ({ refresh: async () => ({ id, name: '工作区', projectId: 'p1', projectDisplayName: '项目' }) }) } },
    rpc: async (contract, input) => {
      if (contract.name.endsWith('.read')) return { status: 'ready', revision: String(revision), values };
      assert.equal(input.revision, String(revision)); values = input.values; revision++;
      return { status: 'saved', revision: String(revision), values };
    },
  };
  return { dom, client, values: () => values };
}
function mockCopyEvent(dom) {
  globalThis.DataTransfer = class {
    data = new Map();
    setData(type, value) { this.data.set(type, value); }
    getData(type) { return this.data.get(type) ?? ''; }
  };
  globalThis.ClipboardEvent = class extends dom.window.Event {
    constructor(type, options) { super(type, options); this.clipboardData = options.clipboardData; }
  };
}
function select(start, end) {
  const range = document.createRange(); range.setStart(start.firstChild, 0); range.setEnd(end.firstChild, end.firstChild.length);
  window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
  document.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
}
const selectionHost = () => document.querySelector('[data-paseo-notes-selection]');
const selectionButton = () => selectionHost()?.shadowRoot?.querySelector('button[aria-label="将选中内容添加到笔记"]');

function dragTransfer() {
  const data = new Map();
  return {
    effectAllowed: 'all', dropEffect: 'none',
    get types() { return [...data.keys()]; },
    setData(type, value) { data.set(type, value); },
    getData(type) { return data.get(type) ?? ''; },
  };
}

function dragEvent(dom, target, type, dataTransfer) {
  const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(event);
  return event;
}

test('拖笔记到指定聊天输入框插入编码，拖到文件夹仍移动笔记', () => {
  const { dom } = setup();
  document.body.insertAdjacentHTML('beforeend', '<div id="tree"><div data-testid="notes-note-a/b">笔记</div><div data-testid="notes-folder-folder">目录</div></div><div id="host"><textarea data-composer-input id="first">另一条草稿</textarea><textarea data-composer-input id="second">前后</textarea></div>');
  const tree = document.querySelector('#tree');
  const row = tree.firstElementChild, folder = tree.lastElementChild;
  const hostDrops = [], folderDrops = [];
  const first = document.querySelector('#first'), second = document.querySelector('#second');
  const inputs = [];
  second.addEventListener('input', (event) => inputs.push(event.inputType));
  document.querySelector('#host').addEventListener('drop', (event) => { event.preventDefault(); hostDrops.push(event.type); });
  const stopDrop = installNoteComposerDrop();
  const stopTree = installNoteTreeDrag(tree, { start: () => true, canDrop: () => true, hover: () => {}, drop: (id) => folderDrops.push(id), end: () => {} });
  try {
    first.focus();
    second.setSelectionRange(1, 1);
    const transfer = dragTransfer();
    dragEvent(dom, row, 'dragstart', transfer);
    assert.equal(transfer.getData('text/plain'), 'paseo-note:a%2Fb');
    assert.equal(transfer.effectAllowed, 'copyMove');
    assert.equal(dragEvent(dom, second, 'dragover', transfer).defaultPrevented, true);
    assert.equal(transfer.dropEffect, 'copy');
    dragEvent(dom, second, 'drop', transfer);
    dragEvent(dom, row, 'dragend', transfer);
    assert.equal(second.value, '前 paseo-note:a%2Fb 后');
    assert.equal(first.value, '另一条草稿');
    assert.deepEqual(inputs, ['insertFromDrop']);
    assert.deepEqual(hostDrops, []);
    assert.deepEqual(folderDrops, []);

    const moveTransfer = dragTransfer();
    dragEvent(dom, row, 'dragstart', moveTransfer);
    dragEvent(dom, folder, 'dragover', moveTransfer);
    assert.equal(moveTransfer.dropEffect, 'move');
    dragEvent(dom, folder, 'drop', moveTransfer);
    assert.deepEqual(folderDrops, ['folder']);
    assert.equal(second.value, '前 paseo-note:a%2Fb 后');

    const files = dragTransfer();
    files.setData('Files', '');
    dragEvent(dom, second, 'drop', files);
    second.readOnly = true;
    dragEvent(dom, second, 'drop', transfer);
    assert.equal(hostDrops.length, 2);
    assert.equal(inputs.length, 1);
  } finally { stopTree(); stopDrop(); dom.window.close(); }
});

test('只把笔记内的选中文字拖进聊天框，释放监听后恢复宿主行为', () => {
  const { dom } = setup();
  document.body.insertAdjacentHTML('beforeend', '<div data-testid="notes-explorer-markdown"><p id="note-text">需要拖进聊天的文字</p></div><div data-testid="notes-markdown-content"><p id="another-text">另一条笔记</p></div><textarea data-composer-input>已有草稿\n</textarea>');
  const stop = installNoteComposerDrop();
  const text = document.querySelector('#note-text'), other = document.querySelector('#another-text');
  const field = document.querySelector('textarea');
  try {
    field.setSelectionRange(field.value.length, field.value.length);
    select(text, text);
    const transfer = dragTransfer();
    dragEvent(dom, text, 'dragstart', transfer);
    assert.equal(transfer.effectAllowed, 'copy');
    assert.equal(transfer.getData('text/plain'), text.textContent);
    dragEvent(dom, field, 'drop', transfer);
    assert.equal(field.value, '已有草稿\n需要拖进聊天的文字');
    assert.equal(text.textContent, '需要拖进聊天的文字');

    select(text, other);
    const cross = dragTransfer();
    dragEvent(dom, text, 'dragstart', cross);
    assert.deepEqual(cross.types, []);
    stop();
    assert.equal(dragEvent(dom, field, 'drop', transfer).defaultPrevented, false);
  } finally { stop(); dom.window.close(); }
});

test('右键笔记行时打开对应编码菜单，卸载后移除监听', () => {
  const dom = new JSDOM('<div id="tree"><div data-testid="notes-folder-folder">文件夹</div><div data-testid="notes-note-saved"><span>笔记</span></div></div>');
  const root = dom.window.document.querySelector('#tree');
  const opened = [];
  const stop = installNoteContextMenu(root, (...args) => opened.push(args));
  const rightClick = (selector) => root.querySelector(selector).dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
  try {
    assert.equal(rightClick('[data-testid="notes-folder-folder"]'), true);
    assert.equal(rightClick('span'), false);
    assert.deepEqual(opened, [['saved', 80, 120]]);
    stop();
    assert.equal(rightClick('span'), true);
  } finally { stop(); dom.window.close(); }
});

test('选中对话文本后保存完整原文与对应 pane 的来源', async () => {
  const env = setup(); const stop = installSelectionButton(env.client);
  const paragraphs = document.querySelectorAll('p');
  select(paragraphs[1], paragraphs[1]); await pause();
  const button = selectionButton();
  assert.equal(selectionHost().style.display, 'block');
  button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  const note = env.values().notes[0];
  assert.equal(note.original, '另一段内容'); assert.equal(note.content, note.original);
  assert.equal(note.agentId, 'agent-two'); assert.equal(note.workspaceId, 'w-agent-two'); assert.equal(note.projectId, 'p1');
  assert.deepEqual(note.origin, { workspaceId: 'w-agent-two', workspaceName: '工作区', projectId: 'p1', projectName: '项目' });
  assert.deepEqual(note.source, { rowId: 'row-two', text: '另一段内容', quote: '另一段内容', offset: 0 });
  stop(); assert.equal(selectionHost(), null);
  env.dom.window.close();
});

test('从对话新建选文时保留已有文件夹与笔记标签', async () => {
  const existing = { id: 'saved', title: '已有笔记', content: '内容', original: '原文', origin: null, agentId: 'agent', agentTitle: '', projectId: null, projectName: '', workspaceId: null, workspaceName: '', folderId: 'folder', tags: ['重点'], createdAt: '2026-01-01', updatedAt: '2026-01-01', lifecycle: { status: 'active' } };
  const folder = { id: 'folder', name: '资料', parentId: null };
  const env = setup({ notes: [existing], folders: [folder] }); const stop = installSelectionButton(env.client);
  const paragraph = document.querySelector('p'); select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  assert.deepEqual(env.values().folders, [folder]);
  assert.deepEqual(env.values().notes.find((note) => note.id === existing.id), existing);
  assert.equal(env.values().notes[0].folderId, null); assert.deepEqual(env.values().notes[0].tags, []);
  stop(); env.dom.window.close();
});

test('浮层按内容自适应宽度，定位在最后一行下方并保留选区', async () => {
  const env = setup();
  const stop = installSelectionButton(env.client);
  const host = selectionHost(), panel = host.shadowRoot.querySelector('.panel');
  Object.defineProperties(panel, { offsetWidth: { value: 100 }, offsetHeight: { value: 36 } });
  const last = { left: 130, top: 80, right: 210, bottom: 100, width: 80, height: 20 };
  window.Range.prototype.getClientRects = () => [rect, last];
  const paragraph = document.querySelector('p'); select(paragraph, paragraph); await pause();
  assert.equal(panel.style.width, '');
  assert.equal(host.style.left, '120px'); assert.equal(host.style.top, '108px');
  const button = selectionButton();
  const pointerDown = new window.MouseEvent('pointerdown', { bubbles: true, composed: true, cancelable: true });
  const mouseDown = new window.MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true });
  button.dispatchEvent(pointerDown); button.dispatchEvent(mouseDown);
  assert.equal(pointerDown.defaultPrevented, true); assert.equal(mouseDown.defaultPrevented, true);
  assert.equal(window.getSelection().toString(), paragraph.textContent);
  assert.equal(host.style.display, 'block');
  assert.match(host.shadowRoot.querySelector('style').textContent, /button:hover:not\(:disabled\)\{background:var\(--pq-hover\)\}/);
  button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true, cancelable: true })); await pause();
  assert.equal(env.values().notes[0].original, paragraph.textContent);
  stop(); env.dom.window.close();
});

test('选区取消时关闭浮层', async () => {
  const env = setup(); const stop = installSelectionButton(env.client);
  const paragraph = document.querySelector('p'); select(paragraph, paragraph); await pause();
  assert.equal(selectionHost().style.display, 'block');
  window.getSelection().removeAllRanges(); document.dispatchEvent(new window.Event('selectionchange'));
  assert.equal(selectionHost().style.display, 'none');
  stop(); env.dom.window.close();
});

test('跨对话选区不提供保存按钮，避免错误关联来源', async () => {
  const env = setup(); const stop = installSelectionButton(env.client);
  const paragraphs = document.querySelectorAll('p');
  select(paragraphs[0], paragraphs[1]); await pause();
  assert.equal(selectionHost().style.display, 'none');
  assert.equal(env.values().notes.length, 0);
  stop(); env.dom.window.close();
});

test('宿主提供 Markdown 选区时保存格式，且来源和标题仍来自实际选区', async () => {
  const env = setup(); mockCopyEvent(env.dom);
  const paragraph = document.querySelector('p');
  paragraph.addEventListener('copy', (event) => { event.clipboardData.setData('text/plain', '**第一段**完整内容'); event.preventDefault(); });
  const stop = installSelectionButton(env.client);
  select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  const note = env.values().notes[0];
  assert.equal(note.content, '**第一段**完整内容'); assert.equal(note.original, note.content);
  assert.equal(note.title, '第一段完整内容'); assert.equal(note.agentId, 'agent-one');
  stop(); env.dom.window.close(); delete globalThis.DataTransfer; delete globalThis.ClipboardEvent;
});

test('宿主返回不完整的 Markdown 时退回保存完整选区', async () => {
  const env = setup(); mockCopyEvent(env.dom);
  const paragraph = document.querySelector('p');
  paragraph.addEventListener('copy', (event) => { event.clipboardData.setData('text/plain', '**第一段**'); event.preventDefault(); });
  const stop = installSelectionButton(env.client);
  select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  assert.equal(env.values().notes[0].content, '第一段完整内容');
  stop(); env.dom.window.close(); delete globalThis.DataTransfer; delete globalThis.ClipboardEvent;
});

test('宿主返回包含未选内容的 Markdown 时只保存选区', async () => {
  const env = setup(); mockCopyEvent(env.dom);
  const paragraph = document.querySelector('p');
  paragraph.addEventListener('copy', (event) => { event.clipboardData.setData('text/plain', '无关开头\n\n**第一段完整内容**\n\n无关结尾'); event.preventDefault(); });
  const stop = installSelectionButton(env.client);
  select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  assert.equal(env.values().notes[0].content, '**第一段完整内容**');
  stop(); env.dom.window.close(); delete globalThis.DataTransfer; delete globalThis.ClipboardEvent;
});

test('宿主返回的 Markdown 缺少选中标点时保留原始文本', async () => {
  const env = setup(); mockCopyEvent(env.dom);
  const paragraph = document.querySelector('p'); paragraph.textContent = 'a-b: ✓';
  paragraph.addEventListener('copy', (event) => { event.clipboardData.setData('text/plain', '**ab:** ✓'); event.preventDefault(); });
  const stop = installSelectionButton(env.client);
  select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  assert.equal(env.values().notes[0].content, 'a-b: ✓');
  stop(); env.dom.window.close(); delete globalThis.DataTransfer; delete globalThis.ClipboardEvent;
});

test('Better Paseo 纯文本选区可从原会话恢复 Markdown 再保存', async () => {
  const env = setup();
  const source = '## 建议\n\n1. **视觉优化。** 先检查 [位置](/project/a.cpp:20)\n2. **点云优化。**';
  const visible = '建议\n视觉优化。 先检查 位置\n点云优化。';
  const originalRef = env.client.paseo.agents.ref;
  env.client.paseo.agents.ref = (id) => ({ ...originalRef(id), timeline: { refetch: async () => ({ entries: [{ item: { type: 'assistant_message', text: source } }], hasOlder: false }) } });
  const paragraph = document.querySelector('p'); paragraph.textContent = visible;
  const stop = installSelectionButton(env.client);
  select(paragraph, paragraph); await pause();
  selectionButton().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await pause();
  assert.equal(env.values().notes[0].content, source);
  assert.equal(env.values().notes[0].original, source);
  assert.equal(env.values().notes[0].agentId, 'agent-one');
  stop(); env.dom.window.close();
});
