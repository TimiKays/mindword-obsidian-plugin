import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'tests', '.tmp');
mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'markdown-tree.cjs');

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'markdown-tree.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile,
});
const layoutOutfile = path.join(outDir, 'mindmap-layout.cjs');
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'mindmap-layout.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: layoutOutfile,
});

const require = createRequire(import.meta.url);
const {
  parseMarkdownToTree,
  findNode,
  renameNode,
  insertChildNode,
  insertSiblingNode,
  relocateNode,
  deleteNode,
  moveNode,
  updateNodeNote,
  filterVisibleTree,
  extractImageRefs,
} = require(outfile);
const { computeLayout, LEVEL_GAP, centerViewTransform, zoomAtTransform } = require(layoutOutfile);

const sample = [
  '# 项目谋划',
  '',
  '开头段落，保留原样。',
  '',
  '## 背景',
  '背景正文。',
  '### 政策依据',
  '- 条目一',
  '### 现实需求',
  '',
  '## 风险分析',
  '风险正文。',
  '### 资金风险',
  '风险详情段落。',
  '',
  '```text',
  '# 这不是标题',
  '```',
  '',
  '## 结尾',
  '最后一段。',
].join('\n');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('markdown-tree 双向转换测试：');

test('按标题层级解析，id 与父子关系正确', () => {
  const tree = parseMarkdownToTree(sample, '测试笔记');
  assert.equal(tree.children.length, 1);
  const root = tree.children[0];
  assert.equal(root.title, '项目谋划');
  assert.equal(root.id, '0');
  assert.deepEqual(root.children.map(c => c.title), ['背景', '风险分析', '结尾']);
  assert.equal(root.children[0].children[0].id, '0.0.0');
  assert.equal(root.children[0].children[0].title, '政策依据');
});

test('代码块内的 # 行不解析为标题', () => {
  const tree = parseMarkdownToTree(sample);
  assert.ok(!tree.children[0].children.some(c => c.title === '这不是标题'));
});

test('标题块结束位置准确，删除叶子节点不会误删后续标题', () => {
  const tree = parseMarkdownToTree(sample);
  const risk = findNode(tree, '0.1.0');
  assert.equal(risk.title, '资金风险');
  const lines = sample.split('\n');
  assert.equal(lines[risk.lineEnd], '## 结尾');
  const after = deleteNode(sample, '0.1.0');
  assert.ok(after.includes('## 结尾'));
  assert.ok(!after.includes('### 资金风险'));
  assert.ok(after.includes('风险正文。'));
  assert.ok(!after.includes('风险详情段落。'));
});

test('改名只替换标题行，正文与子节点保留', () => {
  const after = renameNode(sample, '0.0', '项目背景');
  assert.ok(after.includes('## 项目背景'));
  assert.ok(!after.includes('## 背景\n'));
  assert.ok(after.includes('背景正文。'));
  assert.ok(after.includes('### 政策依据'));
});

test('新增子节点插在父标题块末尾且层级正确', () => {
  const after = insertChildNode(sample, '0.0', '技术依据');
  assert.ok(after.includes('### 技术依据'));
  const tree = parseMarkdownToTree(after);
  assert.deepEqual(findNode(tree, '0.0').children.map(c => c.title), ['政策依据', '现实需求', '技术依据']);
});

test('删除节点连同子树一起移除，后续同级完好', () => {
  const after = deleteNode(sample, '0.0');
  assert.ok(!after.includes('## 背景'));
  assert.ok(!after.includes('### 政策依据'));
  assert.ok(!after.includes('背景正文。'));
  assert.ok(after.includes('## 风险分析'));
  assert.ok(after.includes('## 结尾'));
});

test('同级下移交换整个标题块，正文随标题一起移动', () => {
  const after = moveNode(sample, '0.0', 'down');
  const tree = parseMarkdownToTree(after);
  assert.deepEqual(tree.children[0].children.map(c => c.title), ['风险分析', '背景', '结尾']);
  assert.ok(after.indexOf('风险正文。') < after.indexOf('背景正文。'));
});

test('同级上移交换整个标题块', () => {
  const after = moveNode(sample, '0.1', 'up');
  const tree = parseMarkdownToTree(after);
  assert.deepEqual(tree.children[0].children.map(c => c.title), ['风险分析', '背景', '结尾']);
});

test('保留 CRLF 换行风格', () => {
  const crlf = '# 标题\r\n正文\r\n## 子标题\r\n';
  const after = renameNode(crlf, '0', '新标题');
  assert.ok(after.includes('\r\n'));
  assert.ok(after.startsWith('# 新标题\r\n'));
});

test('层级上限为 6 级', () => {
  const tree = parseMarkdownToTree('# A\n## B\n### C\n#### D\n##### E\n###### F\n');
  const deep = findNode(tree, '0.0.0.0.0');
  const after = insertChildNode('# A\n## B\n### C\n#### D\n##### E\n###### F\n', deep.id, 'G');
  assert.ok(after.includes('###### G'));
});

const withNotes = [
  '# 产品方案',
  '',
  '总体说明，含一张图 ![[封面.png|300]]。',
  '',
  '## 背景',
  '背景说明，参考 [资料](https://example.com) 与 ![流程图](images/flow.png)。',
  '',
  '### 政策依据',
  '政策正文。',
  '',
  '## 风险',
  '风险备注。',
].join('\n');

test('备注只取标题下的直属正文，不含子标题内容', () => {
  const tree = parseMarkdownToTree(withNotes, '产品方案');
  const bg = findNode(tree, '0.0');
  assert.ok(bg.note.includes('背景说明'));
  assert.ok(!bg.note.includes('政策正文'));
  assert.ok(findNode(tree, '0.0.0').note.includes('政策正文'));
  assert.ok(findNode(tree, '0').note.includes('总体说明'));
  assert.ok(!findNode(tree, '0').note.includes('背景说明'));
});

test('提取 Obsidian 内链与 Markdown 图片，自动去重', () => {
  const tree = parseMarkdownToTree(withNotes, '产品方案');
  assert.deepEqual(findNode(tree, '0').images.map(i => i.raw), ['封面.png']);
  assert.deepEqual(findNode(tree, '0.0').images.map(i => i.raw), ['images/flow.png']);
  assert.equal(findNode(tree, '0.0').images[0].alt, '流程图');
  const dup = extractImageRefs('![[a.png]] 和 ![另一张](a.png)');
  assert.equal(dup.length, 1);
});

test('按层级上限收起节点，节点自身始终保留', () => {
  const tree = parseMarkdownToTree(withNotes, '产品方案');
  const level1 = filterVisibleTree(tree, { maxDepth: 1, collapsed: new Set(), expanded: new Set() });
  assert.equal(level1.children[0].title, '产品方案');
  assert.equal(level1.children[0].children.length, 0);
  const level2 = filterVisibleTree(tree, { maxDepth: 2, collapsed: new Set(), expanded: new Set() });
  assert.equal(level2.children[0].children.length, 2);
  assert.equal(level2.children[0].children[0].children.length, 0);
  const all = filterVisibleTree(tree, { maxDepth: Number.POSITIVE_INFINITY, collapsed: new Set(), expanded: new Set() });
  assert.equal(all.children[0].children[0].children[0].title, '政策依据');
});

test('收起单个节点只隐藏它的子节点，节点本身不消失', () => {
  const tree = parseMarkdownToTree(withNotes, '产品方案');
  const folded = filterVisibleTree(tree, {
    maxDepth: Number.POSITIVE_INFINITY,
    collapsed: new Set(['0.0']),
    expanded: new Set(),
  });
  assert.deepEqual(folded.children[0].children.map(c => c.title), ['背景', '风险']);
  assert.equal(folded.children[0].children[0].children.length, 0);
  assert.equal(folded.children[0].children[1].children.length, 0);
});

test('单独展开一个节点时，只展开这一支，下一层仍按全局层级收起', () => {
  const tree = parseMarkdownToTree(withNotes, '产品方案');
  const state = { maxDepth: 1, collapsed: new Set(), expanded: new Set(['0']) };
  const view = filterVisibleTree(tree, state);
  const children = view.children[0].children;
  assert.deepEqual(children.map(c => c.title), ['背景', '风险']);
  assert.equal(children[0].children.length, 0);
  assert.equal(children[1].children.length, 0);
});

test('修改备注只替换直属正文，标题与子节点完好', () => {
  const after = updateNodeNote(withNotes, '0.0', '新的背景说明 ![[新图.png]]');
  assert.ok(after.includes('## 背景\n\n新的背景说明 ![[新图.png]]\n\n### 政策依据'));
  assert.ok(after.includes('政策正文。'));
  assert.ok(after.includes('## 风险'));
  const tree = parseMarkdownToTree(after, '产品方案');
  assert.equal(findNode(tree, '0.0').images[0].raw, '新图.png');
});

test('连线水平长度恒定，不受父节点或同层文字长短影响', () => {
  const md = [
    '# 总标题',
    '## 短',
    '### 短一',
    '#### 甲',
    '## 这一段标题特别长用来撑宽同层节点从而检验连线是否会被拉长',
    '### 也是一个相对较长的第四层标题用来检验上一层级文字长度的影响',
    '#### 乙',
  ].join('\n');
  const tree = parseMarkdownToTree(md, '总标题');
  const { boxes, edges } = computeLayout(tree);
  assert.ok(edges.length >= 5);
  for (const edge of edges) {
    assert.equal(edge.to.x - (edge.from.x + edge.from.w), LEVEL_GAP);
  }
  // 不同分支的子节点各自紧贴父节点，因此起点可以不同
  const shortChild = boxes.find(b => b.node.title === '短一');
  const longChild = boxes.find(b => b.node.title?.startsWith('也是一个相对较长'));
  assert.notEqual(shortChild.x, longChild.x);
});

test('小图在大视口中居中，且缩放以鼠标位置为锚点', () => {
  const center = centerViewTransform(900, 600, 400, 200, 1);
  assert.equal(center.panX, 250);
  assert.equal(center.panY, 200);
  const zoomed = zoomAtTransform(center, 1.5, 300, 200, 0.25, 2.5);
  assert.equal(zoomed.zoom, 1.5);
  // 缩放前后鼠标下的内容点位置不变
  assert.equal((300 - zoomed.panX) / zoomed.zoom, (300 - center.panX) / center.zoom);
  assert.equal((200 - zoomed.panY) / zoomed.zoom, (200 - center.panY) / center.zoom);
});

test('新增同级节点插在当前节点之后且层级一致', () => {
  const md = ['# 总标题', '## 背景', '背景正文', '## 风险', '风险正文'].join('\n');
  const after = insertSiblingNode(md, '0.0', '目标');
  assert.ok(after.includes('## 背景\n背景正文\n## 目标\n## 风险'));
  const tree = parseMarkdownToTree(after, '总标题');
  assert.deepEqual(tree.children[0].children.map(c => c.title), ['背景', '目标', '风险']);
});

test('拖拽移动节点：成为另一个节点的子节点并自动调整层级', () => {
  const md = [
    '# 总标题',
    '## 背景',
    '### 政策',
    '政策正文',
    '## 风险',
    '风险正文',
  ].join('\n');
  const after = relocateNode(md, '0.1', '0.0', 'child');
  assert.ok(after.includes('### 风险\n风险正文'));
  assert.ok(!after.split('\n').includes('## 风险'));
  const tree = parseMarkdownToTree(after, '总标题');
  assert.deepEqual(tree.children[0].children[0].children.map(c => c.title), ['政策', '风险']);
  assert.equal(tree.children[0].children[0].children[1].note, '风险正文');
});

test('拖拽移动节点：放到目标之前或之后，保留整块正文与子标题', () => {
  const md = [
    '# 总标题',
    '## 背景',
    '### 政策',
    '政策正文',
    '## 风险',
    '风险正文',
  ].join('\n');
  const before = relocateNode(md, '0.1', '0.0', 'before');
  const beforeTree = parseMarkdownToTree(before, '总标题');
  assert.deepEqual(beforeTree.children[0].children.map(c => c.title), ['风险', '背景']);
  assert.equal(beforeTree.children[0].children[0].note, '风险正文');
  assert.equal(beforeTree.children[0].children[1].children[0].title, '政策');
  const after = relocateNode(md, '0.0', '0.1', 'after');
  const afterTree = parseMarkdownToTree(after, '总标题');
  assert.deepEqual(afterTree.children[0].children.map(c => c.title), ['风险', '背景']);
  assert.equal(afterTree.children[0].children[1].children[0].note, '政策正文');
});

test('拖拽移动节点：不能把父节点移入自己的子孙，也不能超 6 级', () => {
  const md = ['# 总标题', '## 甲', '### 乙', '#### 丙', '##### 丁', '###### 戊', '###### 己'].join('\n');
  assert.equal(relocateNode(md, '0', '0.0', 'child'), md);
  assert.equal(relocateNode(md, '0.0.0', '0.0.0.0.0.0', 'child'), md);
});

console.log(`\n全部通过：${passed} 项`);
