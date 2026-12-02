import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const output = await build({ entryPoints: ['client/markdown-source.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const module = { exports: {} };
new Function('require', 'module', 'exports', output.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { markdownFromSelection, recoverSelectionMarkdown } = module.exports;

test('从选中标题和列表恢复 Markdown、加粗、代码及链接', () => {
  const source = '无关开头\n\n## 建议优先看的四处\n\n1. **视觉优化。** 先检查 [位置](/project/a.cpp:20)\n2. **点云优化。** 测量 `18.4 s`\n\n无关结尾';
  const selected = '建议优先看的四处\n视觉优化。 先检查 位置\n点云优化。 测量 18.4 s';
  const result = markdownFromSelection(source, selected);
  assert.deepEqual(result, { status: 'match', markdown: '## 建议优先看的四处\n\n1. **视觉优化。** 先检查 [位置](/project/a.cpp:20)\n2. **点云优化。** 测量 `18.4 s`' });
});

test('部分选中时保留对应的加粗和链接而不扩展未选文字', () => {
  const result = markdownFromSelection('前文 **关键信息还有更多** 和 [标签内容](https://example.com) 尾巴', '信息还有更多 和 标签内容');
  assert.deepEqual(result, { status: 'match', markdown: '**信息还有更多** 和 [标签内容](https://example.com)' });
});

test('选中列表项的一部分时保留列表标记', () => {
  const result = markdownFromSelection('1. **关键步骤很重要**，需要验证\n2. 下一个步骤', '步骤很重要，需要验证');
  assert.deepEqual(result, { status: 'match', markdown: '1. **步骤很重要**，需要验证' });
});

test('跨列表项部分选中时保留换行与各项格式', () => {
  const result = markdownFromSelection('1. **前后内容**\n2. **第二项文字**\n3. 未选', '后内容\n第二项文');
  assert.deepEqual(result, { status: 'match', markdown: '1. **后内容**\n2. **第二项文**' });
});

test('恢复包含 HTML 字符引用的 Markdown', () => {
  assert.deepEqual(markdownFromSelection('## &lt;标题&gt;\n\nA &amp; B', '<标题>\nA & B'), { status: 'match', markdown: '## &lt;标题&gt;\n\nA &amp; B' });
});

test('重复文本和不支持的部分表格不猜测原文', () => {
  assert.equal(markdownFromSelection('第一处 重复文字\n\n第二处 重复文字', '重复文字').status, 'ambiguous');
  assert.equal(markdownFromSelection('| 名称 | 状态 |\n| --- | --- |\n| A | 完成 |', '名称').status, 'none');
});

test('分页寻找唯一来源，冲突或未完整读取时不恢复', async () => {
  const pages = [
    { entries: [{ item: { type: 'assistant_message', text: '其他内容' } }], hasOlder: true, startCursor: { epoch: 'e', seq: 5 } },
    { entries: [{ item: { type: 'assistant_message', text: '## 标题\n\n**正文**' } }], hasOlder: false },
  ];
  let index = 0;
  assert.equal(await recoverSelectionMarkdown({ refetch: async () => pages[index++] }, '标题\n正文'), '## 标题\n\n**正文**');
  index = 0;
  const ambiguous = [{ entries: [{ item: { type: 'assistant_message', text: '**正文**' } }], hasOlder: true, startCursor: { epoch: 'e', seq: 2 } }, { entries: [{ item: { type: 'assistant_message', text: '*正文*' } }], hasOlder: false }];
  assert.equal(await recoverSelectionMarkdown({ refetch: async () => ambiguous[index++] }, '正文'), null);
  assert.equal(await recoverSelectionMarkdown({ refetch: async () => ({ entries: [], hasOlder: true, startCursor: null }) }, '正文'), null);
});
