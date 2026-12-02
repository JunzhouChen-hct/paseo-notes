import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChange, migrateNotes, notesSchema, trashExpiresAt } from '../shared/notes.ts';
import { saveChange, startTrashCleanup } from '../client/store.ts';

const note = (id = 'a') => ({ id, title: '选文', content: '第一行\n第二行', original: '第一行\n第二行', origin: null, agentId: 'agent-a', agentTitle: '对话', projectId: 'project-a', projectName: '项目', workspaceId: 'workspace-a', workspaceName: '工作区', folderId: null, tags: [], createdAt: '2026-01-01', updatedAt: '2026-01-01', lifecycle: { status: 'active' } });
const edit = (previous, content = '修改后的副本') => ({ kind: 'update', previous, title: '重新命名', content, projectId: 'project-a', projectName: '项目', workspaceId: 'workspace-a', workspaceName: '工作区', folderId: previous.folderId, tags: previous.tags, at: '2026-01-02' });

test('编辑只改变笔记副本，保留原文及跳转身份', () => {
  const original = { ...note(), origin: { projectId: 'project-a', projectName: '项目', workspaceId: 'workspace-a', workspaceName: '工作区' }, source: { rowId: 'row-one', text: '第一行\n第二行', quote: '第一行\n第二行', offset: 0 } };
  const result = applyChange({ notes: [original], folders: [] }, { ...edit(original), projectId: 'project-b', workspaceId: 'workspace-b' });
  assert.equal(result.notes[0].content, '修改后的副本');
  assert.equal(result.notes[0].title, '重新命名');
  assert.equal(result.notes[0].original, original.original);
  assert.equal(result.notes[0].agentId, original.agentId);
  assert.deepEqual(result.notes[0].source, original.source);
  assert.deepEqual(result.notes[0].origin, original.origin);
  assert.deepEqual(notesSchema.parse({ notes: [original], folders: [] }).notes[0].source, original.source);
  assert.equal(original.content, '第一行\n第二行');
  assert.deepEqual(notesSchema.parse({}), { notes: [], folders: [] });
});

test('勾选任务只替换 Markdown 标记，保留 CRLF、代码示例和其他笔记字段', () => {
  const content = ['- [ ] 同名', '  - [X] 同名', '', '> - [ ]', '', '```md', '- [ ] 同名', '```'].join('\r\n');
  const original = { ...note(), content, original: content };
  const document = { notes: [original], folders: [] };
  const toggle = { kind: 'task.set', id: original.id, previousContent: content, offset: content.indexOf('[X]') + 1, checked: false, at: '2026-01-02' };
  const changed = applyChange(document, toggle);
  assert.deepEqual(changed.notes[0], { ...original, content: content.replace('[X]', '[ ]'), updatedAt: toggle.at });
  assert.throws(() => applyChange(changed, toggle), /其他窗口修改/);
  assert.throws(() => applyChange(document, { ...toggle, offset: content.lastIndexOf('[ ]') + 1, checked: true }), /找不到任务/);
  assert.equal(applyChange(document, { ...toggle, offset: content.indexOf('> - [ ]') + 5, checked: true }).notes[0].content, content.replace('> - [ ]', '> - [x]'));
});

const trashTime = Date.parse('2026-01-02T00:00:00Z');
const lifecycle = (item, action, at = trashTime) => ({ kind: 'lifecycle', action, id: item.id, previous: item.lifecycle, at });

test('手动笔记可不关联对话，删除只将指定笔记移到回收站', () => {
  const manual = { ...note('manual'), original: null, agentId: null, agentTitle: '', content: '' };
  const document = applyChange(applyChange({ notes: [note()], folders: [] }, { kind: 'create', note: manual }), lifecycle(manual, 'trash'));
  assert.equal(document.notes[0].lifecycle.status, 'trash');
  assert.deepEqual(document.notes[1], note());
  assert.deepEqual(applyChange(document, lifecycle(document.notes[0], 'restore')).notes[0], manual);
  assert.throws(() => applyChange({ notes: [manual], folders: [] }, { kind: 'create', note: manual }), /冲突/);
});

test('归档笔记恢复到归档，过期和旧的删除确认无法作用于当前笔记', () => {
  const original = { ...note(), folderId: 'archive-folder' };
  const initial = { notes: [original, note('keep')], folders: [{ id: 'archive-folder', name: '资料', parentId: null }] };
  const archived = applyChange(initial, lifecycle(original, 'archive'));
  assert.throws(() => applyChange(archived, lifecycle(original, 'trash')), /状态已改变/);
  const trash = applyChange(archived, lifecycle(archived.notes[0], 'trash'));
  const trashed = trash.notes[0];
  const cutoff = trashExpiresAt(trashed.lifecycle);
  assert.equal(cutoff, trashTime + 90 * 24 * 60 * 60 * 1000);
  assert.equal(applyChange(trash, { kind: 'trash.expire', at: cutoff - 1 }), trash);
  const restored = applyChange(trash, lifecycle(trashed, 'restore', cutoff - 1));
  assert.deepEqual(restored, archived);
  assert.deepEqual(applyChange(restored, lifecycle(restored.notes[0], 'unarchive')), initial);
  const retrash = applyChange(restored, lifecycle(restored.notes[0], 'trash', trashTime + 1));
  assert.throws(() => applyChange(retrash, lifecycle(trashed, 'purge')), /状态已改变/);
  assert.throws(() => applyChange(trash, lifecycle(trashed, 'restore', cutoff)), /保留期限/);
  const expired = applyChange(trash, { kind: 'trash.expire', at: cutoff });
  assert.deepEqual(expired.notes, [note('keep')]);
  assert.deepEqual(applyChange(trash, lifecycle(trashed, 'purge', cutoff - 1)), expired);
});

test('客户端连接后按宿主时间清理过期笔记，保留期限内的笔记', { timeout: 2000 }, async () => {
  const first = note('expired'), second = note('recent');
  let document = { notes: [first, second], folders: [] };
  document = applyChange(document, lifecycle(first, 'trash'));
  const hostTime = trashExpiresAt(document.notes[0].lifecycle);
  document = applyChange(document, lifecycle(second, 'trash', hostTime - 1));
  let releaseCalled = false;
  let written;
  const saved = new Promise((resolve) => { written = resolve; });
  const stop = startTrashCleanup({
    subscribe(_contract, _input, publish) {
      publish({ status: 'ready', hostTime, revision: '1', values: document });
      return Object.assign(() => { releaseCalled = true; }, { ready: Promise.resolve() });
    },
    async rpc(contract, input) {
      if (contract.name === 'notes.time') return { now: hostTime };
      if (contract.name.endsWith('.read')) return { status: 'ready', revision: '1', values: document };
      document = input.values;
      written();
      return { status: 'saved', revision: '2', values: document };
    },
  });
  try {
    await saved;
    assert.deepEqual(document.notes.map((item) => item.id), ['recent']);
  } finally { stop(); }
  assert.equal(releaseCalled, true);
});

test('并发新增引起版本冲突时重读合并，避免丢失其他笔记', async () => {
  let data = { notes: [note()], folders: [] };
  let revision = 0;
  let first = true;
  const read = async () => ({ status: 'ready', revision: String(revision), values: structuredClone(data) });
  const write = async (input) => {
    if (first) { first = false; data.notes.unshift(note('other')); revision++; return { status: 'conflict', error: 'changed' }; }
    assert.equal(input.revision, String(revision));
    data = input.values; revision++;
    return { status: 'saved', revision: String(revision), values: data };
  };
  await saveChange(read, write, edit(note()));
  assert.deepEqual(data.notes.map((item) => item.id), ['other', 'a']);
  assert.equal(data.notes[1].content, '修改后的副本');
});

test('另一窗口修改或删除同一笔记后，不覆盖其内容', async () => {
  const previous = note();
  const changed = applyChange({ notes: [previous], folders: [] }, edit(previous, '另一窗口的内容'));
  let writes = 0;
  await assert.rejects(() => saveChange(async () => ({ status: 'ready', revision: '2', values: changed }), async () => { writes++; }, edit(previous)), /其他窗口修改/);
  await assert.rejects(() => saveChange(async () => ({ status: 'ready', revision: '3', values: { notes: [], folders: [] } }), async () => { writes++; }, edit(previous)), /已被删除/);
  assert.equal(writes, 0);
});

test('旧笔记迁移保留原文和来源，并拒绝旧客户端覆盖分类数据', () => {
  const { folderId, tags, origin, lifecycle, ...legacy } = { ...note(), source: { rowId: 'row', text: '文字', quote: '文字', offset: 0 } };
  const migrated = migrateNotes({ notes: [legacy] }, 1);
  assert.deepEqual(migrated, { notes: [{ ...legacy, folderId: null, tags: [], origin: null, lifecycle }], folders: [] });
  const categorized = { notes: [{ ...legacy, folderId: 'folder', tags: ['重点'] }], folders: [{ id: 'folder', name: '资料', parentId: null }] };
  assert.deepEqual(migrateNotes(categorized, 2), { ...categorized, notes: [{ ...categorized.notes[0], origin: null, lifecycle }] });
  assert.equal(notesSchema.safeParse(categorized).success, false);
  assert.deepEqual(notesSchema.parse(migrated), migrated);
  assert.equal(notesSchema.safeParse({ notes: [legacy] }).success, false);
  assert.equal(notesSchema.safeParse({ notes: [] }).success, false);
  assert.equal(notesSchema.safeParse({ notes: [legacy], folders: [] }).success, false);
  const sourced = { ...categorized, notes: [{ ...categorized.notes[0], origin: { projectId: 'original', projectName: '来源', workspaceId: null, workspaceName: '' } }] };
  assert.deepEqual(migrateNotes(sourced, 3), { ...sourced, notes: [{ ...sourced.notes[0], lifecycle }] });
  assert.equal(notesSchema.safeParse(sourced).success, false);
  assert.throws(() => migrateNotes({ notes: [legacy] }, 4), /不支持/);
});

test('文件夹可多级创建、重命名和删除，删除时保留笔记及子文件夹', () => {
  const parent = { id: 'parent', name: '标定', parentId: null };
  const child = { id: 'child', name: '跑道', parentId: 'parent' };
  let doc = { notes: [note()], folders: [] };
  doc = applyChange(doc, { kind: 'folder.create', folder: parent });
  doc = applyChange(doc, { kind: 'folder.create', folder: child });
  assert.throws(() => applyChange(doc, { kind: 'folder.create', folder: { id: 'duplicate', name: '标定', parentId: null } }), /同名/);
  assert.throws(() => applyChange(doc, { kind: 'folder.create', folder: { id: 'orphan', name: '丢失', parentId: 'missing' } }), /不存在/);
  const renamed = { ...child, name: '场景' };
  doc = applyChange(doc, { kind: 'folder.rename', previous: child, name: renamed.name });
  doc = applyChange(doc, { ...edit(doc.notes[0]), folderId: parent.id, tags: [' 计划 ', '计划', 'Python', 'python'] });
  assert.deepEqual(doc.notes[0].tags, ['计划', 'Python']);
  const original = doc.notes[0].original;
  doc = applyChange(doc, { kind: 'folder.delete', previous: parent, at: '2026-01-03' });
  assert.deepEqual(doc.folders, [{ ...renamed, parentId: null }]);
  assert.equal(doc.notes[0].folderId, null); assert.equal(doc.notes[0].original, original);
  assert.equal(doc.notes[0].agentId, 'agent-a');
  assert.throws(() => applyChange(doc, { ...edit(doc.notes[0]), folderId: parent.id }), /不存在/);
});

test('删除文件夹遇到同级同名子文件夹时不移动或丢失内容', () => {
  const parent = { id: 'p', name: '父目录', parentId: null }, child = { id: 'c', name: '内容', parentId: 'p' }, sibling = { id: 's', name: '内容', parentId: null };
  const doc = { notes: [{ ...note(), folderId: 'p' }], folders: [parent, child, sibling] };
  assert.throws(() => applyChange(doc, { kind: 'folder.delete', previous: parent, at: '2026-01-03' }), /同名/);
  assert.equal(doc.notes[0].folderId, 'p'); assert.equal(doc.folders[1].parentId, 'p');
});

test('并发新建笔记时重读并保留另一个窗口创建的文件夹', async () => {
  let data = { notes: [note()], folders: [] }, revision = 0, first = true;
  const folder = { id: 'folder', name: '并发文件夹', parentId: null };
  await saveChange(async () => ({ status: 'ready', revision: String(revision), values: structuredClone(data) }), async (input) => {
    if (first) { first = false; data.folders.push(folder); revision++; return { status: 'conflict', error: 'changed' }; }
    data = input.values; revision++; return { status: 'saved', revision: String(revision), values: data };
  }, { kind: 'create', note: note('second') });
  assert.deepEqual(data.folders, [folder]); assert.deepEqual(data.notes.map((item) => item.id), ['second', 'a']);
});
