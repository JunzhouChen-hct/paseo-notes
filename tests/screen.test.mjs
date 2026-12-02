import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
import React from 'react';
import { create, act } from 'react-test-renderer';
const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)('@tanstack/react-query');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = await build({ entryPoints: ['client/screen.tsx'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react/jsx-runtime', '@tanstack/react-query'], plugins: [{ name: 'surface-stubs', setup(plugin) {
  plugin.onResolve({ filter: /^react-native$/ }, () => ({ path: 'native', namespace: 'stub' }));
  plugin.onResolve({ filter: /^@getpaseo\/plugin\/client$/ }, () => ({ path: 'client', namespace: 'stub' }));
  plugin.onResolve({ filter: /^@getpaseo\/plugin\/client\/ui$/ }, () => ({ path: 'ui', namespace: 'stub' }));
  plugin.onLoad({ filter: /^native$/, namespace: 'stub' }, () => ({ contents: 'export const Modal="Modal", Pressable="Pressable", ScrollView="ScrollView", Text="Text", TextInput="TextInput", View="View", Platform={get OS(){return globalThis.__notesPlatform ?? "web"}}, useWindowDimensions=()=>({width:1100,height:800,scale:1,fontScale:1});', loader: 'js' }));
  plugin.onLoad({ filter: /^ui$/, namespace: 'stub' }, () => ({ contents: 'import React from "react"; export const Icon="Icon", Markdown="Markdown", useToast=()=>({error(){},show(){}}), copyText=async (value)=>{globalThis.__notesHost.clipboard=value}; export function Modal({open,children,...props}) { return open ? React.createElement("HostModal",props,children) : null; } Modal.Content=({children})=>React.createElement("ModalContent",null,children);', loader: 'js' }));
  plugin.onLoad({ filter: /^client$/, namespace: 'stub' }, () => ({ contents: `import {useEffect} from 'react'; export const usePaseo = () => globalThis.__notesHost.paseo; export const useRpc = (contract) => (input) => globalThis.__notesHost.rpc(contract.name, input); export function useSubscription(_contract, _input, callback) { useEffect(() => globalThis.__notesHost.listen(callback), []); return {status:'live'}; }`, loader: 'js' }));
} }] });
const bundled = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), bundled, bundled.exports);
const { NotesPanel, NotesScreen } = bundled.exports;
const delay = () => new Promise((resolve) => setTimeout(resolve, 30));
const colors = { surface0: '#000', surface1: '#111', surface2: '#222', border: '#444', foreground: '#fff', foregroundMuted: '#ccc', accent: '#08f', accentForeground: '#fff', statusSuccess: '#0f0', statusWarning: '#ff0', statusDanger: '#f00' };
const props = { theme: { colors }, layout: { compact: true, platform: 'web' }, host: { id: 'host-one', label: 'host' }, params: {}, navigation: { openAgent(input) { globalThis.__notesHost.jumps.push(input); }, openWorkspace() {} } };

function host() {
  const state = { notes: [], folders: [], revision: 0, listeners: [], jumps: [], timeline: [] };
  const snapshot = () => ({ status: 'ready', values: { notes: state.notes, folders: state.folders }, revision: String(state.revision), hostTime: Date.now() });
  const publish = () => { for (const listener of state.listeners) listener(snapshot()); };
  return {
    state, jumps: state.jumps, publish,
    paseo: { agents: { ref: () => ({ timeline: { refetch: async () => ({ entries: state.timeline, hasOlder: false }) } }) }, projects: { list: async () => ({ projects: [{ projectId: 'p1', projectDisplayName: '项目一', projectRootPath: '/home/user/proj/one', projectKey: 'key-one' }, { projectId: 'p2', projectDisplayName: '项目二', projectRootPath: '/home/user/proj/two' }] }) }, workspaces: { list: async () => ({ entries: [{ id: 'w1', title: '工作区一', name: '工作区一', projectId: 'p1', projectDisplayName: '项目一' }, { id: 'w2', title: '工作区二', name: '工作区二', projectId: 'p1', projectDisplayName: '项目一' }, { id: 'w3', title: '工作区三', name: '工作区三', projectId: 'p2', projectDisplayName: '项目二' }], pageInfo: { nextCursor: null } }) } },
    listen(callback) { state.listeners.push(callback); callback(snapshot()); return () => { state.listeners = state.listeners.filter((item) => item !== callback); }; },
    async rpc(name, input) {
      if (name.endsWith('.read')) return { status: 'ready', values: { notes: state.notes, folders: state.folders }, revision: String(state.revision) };
      if (name === 'notes.time') return { now: Date.now() };
      if (name === 'workspace.status') return { entries: input.ids.map((id) => ({ id, status: 'active', workspaceName: null, projectId: null })) };
      if (input.revision !== String(state.revision)) return { status: 'conflict', error: 'conflict' };
      state.notes = input.values.notes; state.folders = input.values.folders; state.revision++;
      publish();
      return { status: 'saved', values: { notes: state.notes, folders: state.folders }, revision: String(state.revision) };
    },
    push(note) { state.notes = [{ folderId: null, tags: [], origin: null, lifecycle: { status: 'active' }, ...note }, ...state.notes]; state.revision++; publish(); },
  };
}

const find = (renderer, label) => renderer.root.findAll((node) => node.props.accessibilityLabel === label)[0];
const press = async (renderer, label) => { const node = find(renderer, label); assert.ok(node, `找不到 ${label}`); await act(async () => { node.props.onPress(); await delay(); }); };
const fill = async (renderer, label, value) => { const node = find(renderer, label); assert.ok(node, `找不到 ${label}`); await act(async () => { node.props.onChangeText(value); }); };

test('侧栏可新建、复制编码、编辑、筛选，并从右键菜单归档、删除和恢复', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  const dom = new JSDOM('<div id="tree"><div data-testid=""><span></span></div></div>');
  const tree = dom.window.document.querySelector('#tree');
  const createNodeMock = (node) => node.props.testID === 'notes-tree' ? tree : null;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesPanel, { ...props, workspaceId: 'w1', layout: { ...props.layout, compact: false } })), { createNodeMock }); await delay(); });
  await press(renderer, '新建笔记');
  await fill(renderer, '笔记名称', '排查记录'); await press(renderer, '源码'); await fill(renderer, '笔记内容', '最初内容');
  await press(renderer, '选择关联项目'); await press(renderer, '关联项目 项目一');
  await press(renderer, '选择关联工作区'); await press(renderer, '关联工作区 工作区一'); await press(renderer, '保存');
  assert.equal(api.state.notes.length, 1);
  assert.equal(api.state.notes[0].projectId, 'p1'); assert.equal(api.state.notes[0].workspaceId, 'w1'); assert.equal(api.state.notes[0].agentId, null);
  const code = `paseo-note:${api.state.notes[0].id}`;
  await press(renderer, '复制笔记编码');
  assert.equal(api.clipboard, code);
  await press(renderer, '编辑'); await press(renderer, '源码'); await fill(renderer, '笔记内容', '编辑之后'); await press(renderer, '保存');
  assert.equal(api.state.notes[0].content, '编辑之后');
  await press(renderer, '复制笔记编码');
  assert.equal(api.clipboard, code);
  await press(renderer, '返回笔记列表'); await press(renderer, '按项目筛选'); await press(renderer, '筛选项目 项目一');
  await press(renderer, '按工作区筛选'); await press(renderer, '筛选工作区 工作区一');
  await fill(renderer, '搜索笔记', code);
  assert.ok(find(renderer, '打开笔记 排查记录'));
  tree.firstElementChild.dataset.testid = `notes-note-${api.state.notes[0].id}`;
  const rightClick = async (label, actions) => {
    await act(async () => {
      const event = new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 1099, clientY: 799 });
      tree.querySelector('span').dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    });
    const menu = renderer.root.findByProps({ accessibilityRole: 'menu' });
    assert.equal(menu.props.style.top, 800 - actions.length * 38 - 2 - 8);
    assert.deepEqual(menu.findAllByProps({ accessibilityRole: 'menuitem' }).map((item) => item.props.accessibilityLabel), actions);
    await press(renderer, label);
  };
  const active = ['复制笔记编码', '归档笔记', '删除笔记'];
  const archived = ['复制笔记编码', '取消归档', '删除笔记'];
  const trash = ['恢复笔记', '彻底删除'];
  await rightClick('归档笔记', active);
  assert.equal(api.state.notes[0].lifecycle.status, 'archived');
  assert.equal(find(renderer, '打开笔记 排查记录'), undefined);
  assert.equal(renderer.root.findAllByType('HostModal').length, 0);
  await press(renderer, '归档');
  await rightClick('取消归档', archived);
  assert.equal(api.state.notes[0].lifecycle.status, 'active');
  await press(renderer, '笔记');
  await rightClick('归档笔记', active);
  await press(renderer, '归档');
  await rightClick('删除笔记', archived);
  assert.equal(api.state.notes[0].lifecycle.status, 'trash');
  assert.equal(renderer.root.findAllByType('HostModal').length, 0);
  await press(renderer, '回收站');
  await rightClick('恢复笔记', trash);
  assert.equal(api.state.notes[0].lifecycle.status, 'archived');
  await press(renderer, '归档');
  await rightClick('删除笔记', archived);
  await press(renderer, '回收站');
  await rightClick('彻底删除', trash);
  assert.equal(renderer.root.findByType('HostModal').props.title, '彻底删除笔记');
  await press(renderer, '取消');
  assert.equal(api.state.notes.length, 1);
  await rightClick('彻底删除', trash);
  await press(renderer, '确认彻底删除');
  assert.equal(api.state.notes.length, 0);
  await act(async () => { renderer.unmount(); }); queryClient.clear(); dom.window.close();
});

test('选文笔记编辑后仍可查看原文并跳转到原会话', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'source', title: '对话片段', content: '原始内容', original: '原始内容', agentId: 'agent-one', agentTitle: '会话', projectId: 'p1', projectName: '项目一', workspaceId: 'w1', workspaceName: '工作区一', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  await press(renderer, '打开笔记 对话片段'); await press(renderer, '编辑'); await press(renderer, '源码'); await fill(renderer, '笔记内容', '编辑后的副本'); await press(renderer, '保存');
  await press(renderer, '查看原始选文');
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '原始内容').length);
  await press(renderer, '前往原对话');
  assert.deepEqual(api.state.jumps, [{ agentId: 'agent-one', serverId: 'host-one' }]);
  assert.equal(api.state.notes[0].content, '编辑后的副本'); assert.equal(api.state.notes[0].original, '原始内容');
  assert.equal(find(renderer, '从原对话恢复格式'), undefined);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('旧的纯文本选文没有恢复按钮，查看原文时只恢复显示格式', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'source', title: '已有选文', content: '标题\n第一项', original: '标题\n第一项', agentId: 'agent-one', agentTitle: '会话', projectId: 'p1', projectName: '项目一', workspaceId: 'w1', workspaceName: '工作区一', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  api.state.timeline = [{ item: { type: 'assistant_message', text: '## 标题\n\n1. **第一项**' } }];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  await press(renderer, '打开笔记 已有选文');
  assert.equal(find(renderer, '从原对话恢复格式'), undefined);
  assert.equal(api.state.notes[0].content, original.content);
  assert.equal(api.state.notes[0].original, original.original); assert.equal(api.state.notes[0].agentId, original.agentId);
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === original.content).length);
  await press(renderer, '查看原始选文');
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '## 标题\n\n1. **第一项**').length);
  assert.equal(api.state.notes[0].original, original.original);
  await press(renderer, '前往原对话');
  assert.deepEqual(api.state.jumps, [{ agentId: 'agent-one', serverId: 'host-one' }]);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('查看旧笔记的原始选文时恢复显示格式，但不更改存储内容', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'source', title: '已编辑选文', content: '用户编辑的内容', original: '标题\n第一项', agentId: 'agent-one', agentTitle: '会话', projectId: 'p1', projectName: '项目一', workspaceId: 'w1', workspaceName: '工作区一', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  api.state.timeline = [{ item: { type: 'assistant_message', text: '## 标题\n\n1. **第一项**' } }];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  await press(renderer, '打开笔记 已编辑选文'); await press(renderer, '查看原始选文');
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '## 标题\n\n1. **第一项**').length);
  assert.deepEqual(api.state.notes[0], { folderId: null, tags: [], origin: null, lifecycle: { status: 'active' }, ...original });
  await press(renderer, '查看笔记内容');
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === original.content).length);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('读取原文期间其他窗口编辑笔记时不会覆盖用户内容', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'source', title: '并发选文', content: '标题\n第一项', original: '标题\n第一项', agentId: 'agent-one', agentTitle: '会话', projectId: 'p1', projectName: '项目一', workspaceId: 'w1', workspaceName: '工作区一', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  let finishRead;
  api.paseo.agents.ref = () => ({ timeline: { refetch: () => new Promise((resolve) => { finishRead = resolve; }) } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  await press(renderer, '打开笔记 并发选文');
  await act(async () => { find(renderer, '查看原始选文').props.onPress(); });
  await act(async () => {
    api.state.notes = [{ ...api.state.notes[0], content: '另一窗口的编辑', updatedAt: '2026-01-02' }]; api.state.revision++;
    api.publish();
    finishRead({ entries: [{ item: { type: 'assistant_message', text: '## 标题\n\n1. **第一项**' } }], hasOlder: false });
    await delay();
  });
  assert.equal(api.state.notes[0].content, '另一窗口的编辑');
  assert.equal(api.state.notes[0].original, original.original);
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '## 标题\n\n1. **第一项**').length);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('源码和渲染模式都能编辑，切换时保留同一份 Markdown 草稿', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const markdown = '# 标题\n\n**重点**\n\n| 项目 | 状态 |\n| --- | --- |\n| A | 完成 |\n\n```js\nconst a = 1;\n```';
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); });
  await press(renderer, '新建笔记'); await fill(renderer, '笔记名称', 'Markdown 笔记'); await press(renderer, '源码'); await fill(renderer, '笔记内容', markdown);
  await press(renderer, '渲染');
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '# 标题').length);
  const heading = renderer.root.findAll((node) => node.props.accessibilityHint === '轻点编辑此段')[0];
  await act(async () => heading.props.onPress());
  await fill(renderer, '编辑当前 Markdown 段落', '## 新标题');
  await act(async () => find(renderer, '编辑当前 Markdown 段落').props.onBlur());
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === '## 新标题').length);
  const edited = markdown.replace('# 标题', '## 新标题');
  await press(renderer, '源码'); assert.equal(find(renderer, '笔记内容').props.value, edited);
  await press(renderer, '保存');
  assert.equal(api.state.notes[0].content, edited);
  assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === edited).length);
  await press(renderer, '编辑'); await press(renderer, '源码'); assert.equal(find(renderer, '笔记内容').props.value, edited);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('查看笔记时可保存任务勾选，正文和原始选文保持只读', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const markdown = ['# 笔记', '', '- [ ] 第一项', '  - [X] 第二项', '', '```md', '- [ ] 代码示例', '```'].join('\n');
  const original = { id: 'tasks', title: '任务笔记', content: markdown, original: markdown, agentId: null, agentTitle: '', projectId: null, projectName: '', workspaceId: null, workspaceName: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  let renderer;
  try {
    await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
    await press(renderer, '打开笔记 任务笔记');
    assert.equal(find(renderer, '笔记内容'), undefined);
    const boxes = () => renderer.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'checkbox');
    assert.deepEqual(boxes().map((item) => item.props.accessibilityState.checked), [false, true]);
    await press(renderer, '勾选任务');
    assert.equal(api.state.notes[0].content, markdown.replace('[ ] 第一项', '[x] 第一项'));
    assert.equal(api.state.notes[0].original, markdown);
    await press(renderer, '查看原始选文');
    assert.equal(boxes().length, 0);
    assert.ok(renderer.root.findAll((node) => node.type === 'Markdown' && node.props.children === markdown).length);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    queryClient.clear();
  }
});

test('先筛选工作区再新建时，自动带上该工作区所属项目', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); });
  await press(renderer, '按工作区筛选');
  for (let i = 0; i < 10 && !find(renderer, '筛选工作区 工作区一'); i++) await act(async () => { await delay(); });
  await press(renderer, '筛选工作区 工作区一'); await press(renderer, '新建笔记');
  await fill(renderer, '笔记名称', '筛选后新建'); await press(renderer, '保存');
  assert.equal(api.state.notes[0].workspaceId, 'w1');
  assert.equal(api.state.notes[0].projectId, 'p1');
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('关联菜单单选、搜索、按项目约束工作区并支持清除', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); });
  await press(renderer, '新建笔记'); await fill(renderer, '笔记名称', '关联选择');
  await press(renderer, '选择关联工作区'); await fill(renderer, '搜索工作区', '项目二');
  assert.ok(find(renderer, '关联工作区 工作区三')); assert.equal(find(renderer, '关联工作区 工作区一'), undefined);
  await press(renderer, '关联工作区 工作区三');
  assert.equal(find(renderer, '搜索工作区'), undefined);
  await press(renderer, '选择关联项目');
  assert.equal(find(renderer, '关联项目 项目二').props.accessibilityState.checked, true);
  await press(renderer, '关联项目 项目一');
  await press(renderer, '选择关联工作区');
  assert.equal(find(renderer, '关联工作区 工作区三'), undefined);
  assert.equal(find(renderer, '关联工作区 工作区一').props.accessibilityState.checked, false);
  await press(renderer, '关联工作区 工作区一');
  await press(renderer, '选择关联项目'); await press(renderer, '不关联项目');
  await press(renderer, '选择关联工作区');
  assert.equal(find(renderer, '关联工作区 工作区一').props.accessibilityState.checked, false);
  await press(renderer, '关联工作区 工作区一');
  await press(renderer, '选择关联工作区'); await press(renderer, '不关联工作区');
  await press(renderer, '保存');
  assert.equal(api.state.notes[0].projectId, 'p1'); assert.equal(api.state.notes[0].workspaceId, null);
  await press(renderer, '编辑'); await press(renderer, '选择关联项目'); await press(renderer, '关联项目 项目二');
  await press(renderer, '选择关联工作区'); await press(renderer, '关联工作区 工作区三'); await press(renderer, '保存');
  assert.equal(api.state.notes[0].projectId, 'p2'); assert.equal(api.state.notes[0].workspaceId, 'w3');
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('彻底删除失败后弹窗保留错误和笔记，可取消退出', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'one', title: '要删除的笔记', content: '内容', original: null, agentId: null, agentTitle: '', projectId: null, projectName: '', workspaceId: null, workspaceName: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  await press(renderer, '打开笔记 要删除的笔记'); await press(renderer, '删除笔记'); await press(renderer, '回收站');
  const trashed = api.state.notes[0];
  const rpc = api.rpc;
  api.rpc = async (name, input) => { if (name.endsWith('.write')) throw new Error('写入失败'); return rpc(name, input); };
  await press(renderer, '打开笔记 要删除的笔记'); await press(renderer, '彻底删除'); await press(renderer, '确认彻底删除');
  const modal = renderer.root.findByType('HostModal');
  assert.ok(modal.findAll((node) => node.props.accessibilityRole === 'alert' && node.props.children === '写入失败').length);
  assert.deepEqual(api.state.notes, [trashed]);
  await press(renderer, '取消'); assert.equal(renderer.root.findAllByType('HostModal').length, 0);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('树形文件夹管理、笔记归类与标签筛选保留原对话来源', async () => {
  const api = host(); globalThis.__notesHost = api;
  const original = { id: 'source', title: '选文标题', content: '不应在列表显示的正文', original: '原文', source: { rowId: 'row', text: '原文', quote: '原文', offset: 0 }, agentId: 'agent-one', agentTitle: '会话', projectId: 'p1', projectName: '项目一', workspaceId: 'w1', workspaceName: '工作区一', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push(original); });
  const tree = renderer.root.findByProps({ testID: 'notes-tree' });
  assert.equal(tree.findAll((node) => node.type === 'Text' && node.props.children === original.content).length, 0);
  assert.ok(find(renderer, '打开笔记 选文标题'));
  await press(renderer, '新建文件夹'); await fill(renderer, '文件夹名称', '标定'); await press(renderer, '保存文件夹');
  await press(renderer, '在 标定 中新建子文件夹'); await fill(renderer, '文件夹名称', '跑道'); await press(renderer, '保存文件夹');
  assert.equal(api.state.folders.find((folder) => folder.name === '跑道').parentId, api.state.folders.find((folder) => folder.name === '标定').id);
  await press(renderer, '打开笔记 选文标题'); await press(renderer, '编辑');
  await press(renderer, '选择笔记文件夹'); await press(renderer, '选择文件夹 标定 / 跑道');
  await fill(renderer, '输入标签', '重点'); await press(renderer, '添加标签');
  await fill(renderer, '输入标签', '性能'); await press(renderer, '保存');
  assert.deepEqual(api.state.notes[0].tags, ['重点', '性能']);
  assert.equal(api.state.notes[0].folderId, api.state.folders.find((folder) => folder.name === '跑道').id);
  assert.deepEqual(api.state.notes[0].source, original.source); assert.equal(api.state.notes[0].original, original.original); assert.equal(api.state.notes[0].agentId, original.agentId);
  await press(renderer, '返回笔记列表');
  await press(renderer, '折叠文件夹 标定'); assert.equal(find(renderer, '打开笔记 选文标题'), undefined);
  await press(renderer, '展开文件夹 标定'); assert.ok(find(renderer, '打开笔记 选文标题'));
  await press(renderer, '按标签筛选'); await press(renderer, '筛选标签 重点'); assert.ok(find(renderer, '打开笔记 选文标题'));
  await press(renderer, '筛选标签 性能'); assert.ok(find(renderer, '打开笔记 选文标题'));
  await press(renderer, '清除筛选');
  await press(renderer, '重命名文件夹 跑道'); await fill(renderer, '文件夹名称', '跑道分析'); await press(renderer, '保存文件夹');
  await press(renderer, '删除文件夹 标定'); assert.ok(find(renderer, '确认删除文件夹'));
  await press(renderer, '取消'); assert.equal(api.state.folders.length, 2);
  await press(renderer, '删除文件夹 标定'); await press(renderer, '确认删除文件夹');
  assert.deepEqual(api.state.folders.map((folder) => [folder.name, folder.parentId]), [['跑道分析', null]]);
  assert.ok(find(renderer, '打开笔记 选文标题'));
  assert.equal(api.state.notes[0].original, original.original); assert.deepEqual(api.state.notes[0].source, original.source);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('从文件夹内新建笔记并复用、移除标签', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push({ id: 'one', title: '已有笔记', content: '正文', original: null, agentId: null, agentTitle: '', projectId: null, projectName: '', workspaceId: null, workspaceName: '', tags: ['复盘'], createdAt: '2026-01-01', updatedAt: '2026-01-01' }); });
  await press(renderer, '新建文件夹'); await fill(renderer, '文件夹名称', '项目记录'); await press(renderer, '保存文件夹');
  await press(renderer, '在 项目记录 中新建笔记'); await fill(renderer, '笔记名称', '新记录');
  await press(renderer, '使用标签 复盘'); await press(renderer, '移除标签 复盘');
  await press(renderer, '使用标签 复盘'); await press(renderer, '保存');
  const saved = api.state.notes.find((note) => note.title === '新记录');
  assert.deepEqual(saved.tags, ['复盘']); assert.equal(saved.folderId, api.state.folders[0].id);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('筛选时新建的空文件夹仍可见，单个标签筛选会带入新笔记', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); api.push({ id: 'one', title: '已有笔记', content: '正文', original: null, agentId: null, agentTitle: '', projectId: null, projectName: '', workspaceId: null, workspaceName: '', tags: ['重点'], createdAt: '2026-01-01', updatedAt: '2026-01-01' }); });
  await press(renderer, '按标签筛选'); await press(renderer, '筛选标签 重点');
  await press(renderer, '新建文件夹'); await fill(renderer, '文件夹名称', '分类'); await press(renderer, '保存文件夹');
  assert.ok(find(renderer, '折叠文件夹 分类'));
  await press(renderer, '在 分类 中新建笔记'); await fill(renderer, '笔记名称', '筛选中新建'); await press(renderer, '保存');
  const note = api.state.notes.find((item) => item.title === '筛选中新建');
  assert.deepEqual(note.tags, ['重点']); assert.equal(note.folderId, api.state.folders[0].id);
  await press(renderer, '返回笔记列表'); assert.ok(find(renderer, '打开笔记 筛选中新建'));
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('筛选菜单支持搜索、多选、按项目分组与清除', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay();
    for (const [id, title, projectId, projectName, workspaceId, workspaceName] of [
      ['n1', '笔记一', 'p1', '项目一', 'w1', '工作区一'],
      ['n2', '笔记二', 'p1', '项目一', 'w2', '工作区二'],
      ['n3', '笔记三', 'p2', '项目二', 'w3', '工作区三'],
    ]) api.push({ id, title, content: title, original: null, agentId: null, agentTitle: '', projectId, projectName, workspaceId, workspaceName, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
  });
  await press(renderer, '按项目筛选');
  const popover = renderer.root.findAll((node) => node.props.testID === 'notes-filter-popover')[0];
  assert.equal(popover.props.style.position, 'absolute');
  assert.ok(renderer.root.findAll((node) => node.type === 'Text' && node.props.children === '~/proj/one').length);
  await fill(renderer, '搜索项目', '项目二');
  assert.ok(find(renderer, '筛选项目 项目二')); assert.equal(find(renderer, '筛选项目 项目一'), undefined);
  await fill(renderer, '搜索项目', '');
  await press(renderer, '筛选项目 项目一'); await press(renderer, '筛选项目 项目二');
  assert.ok(find(renderer, '筛选项目 项目一').props.accessibilityState.checked);
  assert.ok(find(renderer, '筛选项目 项目二').props.accessibilityState.checked);
  assert.ok(find(renderer, '打开笔记 笔记一')); assert.ok(find(renderer, '打开笔记 笔记三'));
  await press(renderer, '按工作区筛选');
  await fill(renderer, '搜索工作区', '项目二');
  assert.ok(find(renderer, '筛选工作区 工作区三')); assert.equal(find(renderer, '筛选工作区 工作区一'), undefined);
  await fill(renderer, '搜索工作区', '');
  await press(renderer, '筛选工作区 工作区一'); await press(renderer, '筛选工作区 工作区三');
  assert.ok(find(renderer, '打开笔记 笔记一')); assert.ok(find(renderer, '打开笔记 笔记三')); assert.equal(find(renderer, '打开笔记 笔记二'), undefined);
  await fill(renderer, '搜索笔记', '笔记三');
  assert.equal(find(renderer, '打开笔记 笔记一'), undefined); assert.ok(find(renderer, '打开笔记 笔记三'));
  await fill(renderer, '搜索笔记', '');
  await press(renderer, '按项目筛选'); await press(renderer, '筛选项目 项目二');
  await press(renderer, '按工作区筛选');
  assert.equal(find(renderer, '筛选工作区 工作区三'), undefined);
  assert.ok(find(renderer, '筛选工作区 工作区一').props.accessibilityState.checked);
  assert.ok(find(renderer, '打开笔记 笔记一')); assert.equal(find(renderer, '打开笔记 笔记三'), undefined);
  await press(renderer, '清除工作区筛选');
  assert.ok(find(renderer, '打开笔记 笔记一')); assert.ok(find(renderer, '打开笔记 笔记二')); assert.equal(find(renderer, '打开笔记 笔记三'), undefined);
  await press(renderer, '筛选工作区 工作区二');
  await press(renderer, '按项目筛选'); await press(renderer, '清除项目筛选');
  assert.ok(find(renderer, '打开笔记 笔记二')); assert.equal(find(renderer, '打开笔记 笔记一'), undefined);
  await press(renderer, '按工作区筛选');
  await press(renderer, '清除筛选');
  assert.ok(find(renderer, '打开笔记 笔记一')); assert.ok(find(renderer, '打开笔记 笔记二')); assert.ok(find(renderer, '打开笔记 笔记三'));
  await press(renderer, '按工作区筛选'); assert.equal(find(renderer, '搜索工作区'), undefined);
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('多选项目时新建笔记只继承明确选中的单个工作区', async () => {
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); });
  await press(renderer, '按项目筛选'); await press(renderer, '筛选项目 项目一'); await press(renderer, '筛选项目 项目二');
  await press(renderer, '按工作区筛选'); await press(renderer, '筛选工作区 工作区三'); await press(renderer, '新建笔记');
  await fill(renderer, '笔记名称', '多选后新建'); await press(renderer, '保存');
  assert.equal(api.state.notes[0].projectId, 'p2'); assert.equal(api.state.notes[0].workspaceId, 'w3');
  await act(async () => { renderer.unmount(); }); queryClient.clear();
});

test('移动端筛选使用可关闭的弹层', async () => {
  globalThis.__notesPlatform = 'ios';
  const api = host(); globalThis.__notesHost = api;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let renderer;
  try {
    await act(async () => { renderer = create(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(NotesScreen, props))); await delay(); });
    await press(renderer, '按项目筛选');
    assert.equal(renderer.root.findByType('Modal').props.visible, true);
    await press(renderer, '筛选项目 项目一');
    assert.equal(find(renderer, '筛选项目 项目一').props['aria-checked'], true);
    await press(renderer, '收起筛选菜单');
    assert.equal(renderer.root.findByType('Modal').props.visible, false);
  } finally {
    if (renderer) await act(async () => { renderer.unmount(); });
    queryClient.clear(); delete globalThis.__notesPlatform;
  }
});
