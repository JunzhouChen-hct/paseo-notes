import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNoteTree, folderPath } from '../client/tree.ts';

test('筛选后保留命中笔记的上级文件夹，未筛选时保留空文件夹', () => {
  const folders = [{ id: 'a', name: 'A', parentId: null }, { id: 'b', name: 'B', parentId: 'a' }, { id: 'empty', name: '空', parentId: null }];
  const notes = [{ id: 'one', title: '标题', folderId: 'b' }];
  const filtered = buildNoteTree(folders, notes, false);
  assert.deepEqual(filtered.folders.map((node) => node.folder.id), ['a']);
  assert.deepEqual(filtered.folders[0].folders[0].notes, notes);
  assert.equal(buildNoteTree(folders, notes, true).folders.length, 2);
  assert.equal(folderPath(folders, 'b'), 'A / B');
});

test('缺失上级或循环引用不会隐藏笔记，也不会无限递归', () => {
  const folders = [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }, { id: 'c', name: 'C', parentId: 'missing' }];
  const notes = [{ id: 'one', title: '标题', folderId: 'a' }, { id: 'two', title: '未归类', folderId: 'missing' }];
  const tree = buildNoteTree(folders, notes, true);
  assert.equal(tree.folders.length, 3);
  assert.equal(tree.folders.find((node) => node.folder.id === 'a').notes[0].id, 'one');
  assert.equal(tree.notes[0].id, 'two');
  assert.equal(folderPath(folders, 'missing'), '未分类');
});
