import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const result = await build({ entryPoints: ['client/locator.ts', 'client/locator-timeline.ts'], outdir: 'out', bundle: true, platform: 'node', format: 'cjs', write: false });
const load = (output) => { const module = { exports: {} }; new Function('require', 'module', 'exports', output.text)(createRequire(import.meta.url), module, module.exports); return module.exports; };
const { captureSource, findRenderedSource, openNoteSource } = load(result.outputFiles.find((file) => file.path.endsWith('/locator.js')));
const { findTimelinePosition } = load(result.outputFiles.find((file) => file.path.endsWith('/locator-timeline.js')));
const entry = (seq, type, text) => ({ seqStart: seq, seqEnd: seq, item: { type, text } });
const page = (entries, extra = {}) => ({ entries, hasOlder: false, ...extra });

function setup() {
  const dom = new JSDOM('<body><div data-testid="workspace-pane-one"><button data-testid="workspace-tab-agent_agent-one" aria-selected="true"></button><div data-testid="agent-chat-scroll"></div></div></body>', { pretendToBeVisual: true });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const chat = document.querySelector('[data-testid="agent-chat-scroll"]');
  const tab = document.querySelector('[data-testid^="workspace-tab-agent_"]');
  const box = { left: 0, top: 100, right: 600, bottom: 400, width: 600, height: 300 };
  tab.getClientRects = chat.getClientRects = () => [box]; chat.getBoundingClientRect = () => box;
  Object.defineProperty(chat, 'clientHeight', { value: 300 });
  dom.window.Range.prototype.getBoundingClientRect = () => ({ ...box, top: 330, bottom: 350, height: 20 });
  return { dom, chat, pane: chat.parentElement };
}

test('定位历史时选择距离原消息最近的对话轮次', async () => {
  const pages = [page([entry(9, 'assistant_message', '## 标题\n\n**选文**'), entry(10, 'user_message', '下个问题')], { hasOlder: true, startCursor: { epoch: 'e', seq: 8 } }), page([entry(1, 'user_message', '上个问题')])];
  let index = 0;
  assert.deepEqual(await findTimelinePosition({ refetch: async () => pages[index++] }, '标题选文'), { targetSeq: 9, promptSeq: 10 });
});

test('重复选文、重复游标或不完整历史不猜测来源', async () => {
  const duplicate = page([entry(1, 'assistant_message', '**重复**'), entry(2, 'assistant_message', '**重复**')]);
  assert.equal(await findTimelinePosition({ refetch: async () => duplicate }, '重复'), null);
  assert.equal(await findTimelinePosition({ refetch: async () => page([entry(1, 'assistant_message', '重复和重复')]) }, '重复'), null);
  assert.equal(await findTimelinePosition({ refetch: async () => page([], { hasOlder: true, startCursor: { epoch: 'e', seq: 2 } }) }, '选文'), null);
  assert.equal(await findTimelinePosition({ refetch: async () => page([entry(1, 'assistant_message', '选文')], { gap: true }) }, '选文'), null);
});

test('保存选文所在行和偏移，可区分同一消息中的重复文字', () => {
  const { dom, chat } = setup();
  chat.innerHTML = '<div data-history-row-id="message-one"><p>相同选文，后面还有相同选文</p></div>';
  const text = chat.querySelector('p').firstChild, start = text.nodeValue.lastIndexOf('相同选文');
  const selection = document.createRange(); selection.setStart(text, start); selection.setEnd(text, start + 4);
  const source = captureSource(selection, selection.toString());
  assert.equal(source.rowId, 'message-one'); assert.equal(source.offset, start);
  const recovered = findRenderedSource(chat, source, false);
  assert.equal(recovered.toString(), '相同选文'); assert.equal(recovered.startOffset, start);
  assert.equal(findRenderedSource(chat, { ...source, offset: null }, false), null);
  dom.window.close();
});

test('定位时忽略不可选择的标题标记和列表序号', () => {
  const { dom, chat } = setup();
  chat.innerHTML = '<div data-history-row-id="row"><p><span style="user-select:none">##</span>标题</p><p><span style="user-select:none">1.</span><b>正文</b></p></div>';
  const row = chat.firstElementChild, selection = document.createRange();
  selection.setStart(row.querySelector('p').lastChild, 0); selection.setEnd(row.querySelector('b').firstChild, 2);
  const source = captureSource(selection, '标题正文');
  assert.equal(source.quote, '标题正文'); assert.equal(source.offset, 0);
  assert.equal(findRenderedSource(chat, source, false).toString().replace('1.', ''), '标题正文');
  dom.window.close();
});

test('旧选文可跨连续渲染行定位，不跨越虚拟列表缺口', () => {
  const { dom, chat } = setup();
  chat.innerHTML = '<div data-history-row-id="row-1" data-index="4">标题</div><div data-history-row-id="row-2" data-index="5"><b>正文</b></div>';
  const source = { rowId: null, text: '标题正文', quote: '标题正文', offset: null };
  assert.equal(findRenderedSource(chat, source, true).toString(), '标题正文');
  chat.lastElementChild.setAttribute('data-index', '8');
  assert.equal(findRenderedSource(chat, source, true), null);
  chat.innerHTML = '<div data-history-row-id="row-1">标题正文标题正文</div><div data-history-row-id="row-2">标题正文</div>';
  assert.equal(findRenderedSource(chat, source, true), null);
  dom.window.close();
});

test('旧 Markdown 笔记通过会话大纲加载历史后滚动并高亮原文', async () => {
  const { dom, chat, pane } = setup();
  const highlights = new Map(); window.CSS = { highlights }; window.Highlight = class { constructor(range) { this.range = range; } };
  const tick = document.createElement('button'); tick.setAttribute('data-testid', 'chat-outline-tick-10'); pane.appendChild(tick);
  let clicked = false, opened = false;
  tick.addEventListener('click', () => { clicked = true; chat.innerHTML = '<div data-history-row-id="source-row"><h2><span style="user-select:none">##</span>标题</h2><p><span style="user-select:none">1.</span><strong>选文</strong></p></div>'; });
  const note = { id: 'old', title: '旧笔记', content: '已经编辑', original: '## 标题\n\n**选文**', agentId: 'agent-one' };
  const timeline = { refetch: async () => page([entry(1, 'user_message', '前一个问题'), entry(9, 'assistant_message', '## 标题\n\n**选文**'), entry(10, 'user_message', '下一个问题')]) };
  try {
    openNoteSource(note, timeline, () => { opened = true; });
    await new Promise((resolve) => setTimeout(resolve, 1450));
    assert.equal(opened, true); assert.equal(clicked, true);
    assert.equal(chat.scrollTop, 150);
    assert.equal(highlights.get('paseo-notes-source').range.toString().replace('1.', ''), '标题选文');
    assert.equal(note.content, '已经编辑'); assert.equal(note.original, '## 标题\n\n**选文**');
  } finally { dom.window.close(); delete globalThis.window; delete globalThis.document; }
});

test('没有会话大纲时逐步浏览已加载历史并定位记录的消息', async () => {
  const { dom, chat } = setup();
  const highlights = new Map(); window.CSS = { highlights }; window.Highlight = class { constructor(range) { this.range = range; } };
  let top = 0;
  Object.defineProperties(chat, {
    scrollHeight: { value: 1000 },
    scrollTop: { get: () => top, set: (value) => { top = Math.max(0, Math.min(700, value)); if (top < 500) chat.innerHTML = '<div data-history-row-id="target-row">定位文字</div>'; } },
  });
  const source = { rowId: 'target-row', text: '定位文字', quote: '定位文字', offset: 0 };
  const note = { id: 'new', title: '新笔记', content: '副本已改', original: '定位文字', source, agentId: 'agent-one' };
  const timeline = { refetch: async () => page([entry(1, 'user_message', '问题'), entry(9, 'assistant_message', '定位文字')]) };
  try {
    openNoteSource(note, timeline, () => {});
    await new Promise((resolve) => setTimeout(resolve, 650));
    assert.equal(highlights.get('paseo-notes-source').range.toString(), '定位文字');
    assert.equal(note.content, '副本已改');
  } finally { dom.window.close(); delete globalThis.window; delete globalThis.document; }
});

test('历史里出现重复选文时只打开会话并提示，避免跳错', async () => {
  const { dom, chat } = setup();
  const note = { id: 'old', title: '旧笔记', content: '副本', original: '重复', agentId: 'agent-one' };
  const timeline = { refetch: async () => page([entry(1, 'assistant_message', '重复'), entry(2, 'assistant_message', '重复')]) };
  let opened = false;
  try {
    openNoteSource(note, timeline, () => { opened = true; });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(opened, true); assert.equal(chat.scrollTop, 0);
    assert.equal(document.querySelector('[role="status"]').textContent, '已打开原对话，未能定位选文。');
  } finally { dom.window.close(); delete globalThis.window; delete globalThis.document; }
});
