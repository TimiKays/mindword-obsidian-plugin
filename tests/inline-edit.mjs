import assert from 'node:assert/strict';
import Module from 'node:module';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class Plugin {
  constructor(app) { this.app = app; this.views = []; this.commands = []; this.ribbons = []; this.events = []; }
  registerView(type, factory) { this.views.push({ type, factory }); }
  addRibbonIcon() {}
  addCommand() {}
  registerEvent(ref) { this.events.push(ref); }
}
class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; } }
class Scope {
  constructor(parent) { this.parent = parent; this.bindings = []; }
  register(modifiers, key, func) { this.bindings.push({ modifiers, key, func }); return {}; }
}
class Menu {
  addItem() { return this; }
  setTitle() { return this; }
  setIcon() { return this; }
  onClick() { return this; }
  showAtMouseEvent() {}
}
class Modal { constructor(app) { this.app = app; } }
class Notice { constructor(message) { this.message = message; } }
class TFile {}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return {
    Plugin, ItemView, Modal, Notice, TFile, Menu, Scope,
    MarkdownRenderer: { async render(_app, _markdown, el) { el.setText(_markdown); } },
  };
  return originalLoad.call(this, request, parent, isMain);
};

class FakeEl {
  constructor(tag = 'div', opts = {}) {
    this.tag = tag;
    this.children = [];
    this.classes = new Set();
    this.listeners = new Map();
    this.dataset = {};
    this.attrs = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.value = opts.value ?? '';
    this.textContent = opts.text ?? '';
    this.hidden = false;
    this.parent = null;
    if (opts.cls) for (const c of opts.cls.split(/\s+/)) this.classes.add(c);
    if (opts['data-node-id']) this.dataset.nodeId = opts['data-node-id'];
  }
  addClass(...names) { names.forEach(n => this.classes.add(n)); }
  removeClass(...names) { names.forEach(n => this.classes.delete(n)); }
  toggleClass(name, on) { on ? this.classes.add(name) : this.classes.delete(name); }
  setText(text) { this.textContent = text; }
  hide() { this.hidden = true; }
  show() { this.hidden = false; }
  focus() { globalThis.document.activeElement = this; }
  select() { this.selected = true; }
  setSelectionRange() {}
  remove() {
    this.removed = true;
    if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
  }
  empty() { this.children = []; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, extra = {}) {
    const event = { stopPropagation() {}, preventDefault() {}, target: this, ...extra };
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  createEl(tag, opts = {}) {
    const el = new FakeEl(tag, opts);
    return this.appendChild(el);
  }
  createDiv(opts = {}) { return this.createEl('div', opts); }
  createSpan(opts = {}) { return this.createEl('span', opts); }
  appendChild(el) { el.parent = this; this.children.push(el); return el; }
  matches(selector) {
    const attr = /\[data-node-id="([^"]+)"\]/.exec(selector);
    if (attr && this.dataset.nodeId !== attr[1]) return false;
    const classPart = selector.replace(/\[[^\]]*\]/g, '');
    for (const [, cls] of classPart.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!this.classes.has(cls)) return false;
    }
    return true;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

globalThis.document = { activeElement: null };

const require = createRequire(import.meta.url);
const exported = require(path.join(root, 'main.js'));
const PluginClass = exported.default ?? exported;

const vault = {
  text: '# 根\n## A\n### A1\n## B\n',
  async read() { return this.text; },
  async modify(_file, text) { this.text = text; },
};
const app = { scope: {}, workspace: { on: () => ({}) }, vault };
const plugin = new PluginClass(app);
await plugin.onload();
const view = plugin.views[0].factory({ app });
view.currentFile = { path: '测试.md' };
view.registerShortcuts();
view.contentEl = new FakeEl('div');
const stage = view.contentEl.createDiv({ cls: 'mw-stage' });

// 用与生产一致的编号规则重建可见节点，验证画布上的行内编辑框
function parseHeadings(text) {
  const tree = { id: '', title: '思维导图', level: 0, children: [] };
  const stack = [tree];
  const counts = [0];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const level = m[1].length;
    while (stack.length > 1 && stack[stack.length - 1].level >= level) { stack.pop(); counts.pop(); }
    const parent = stack[stack.length - 1];
    const idx = counts[counts.length - 1]++;
    const node = {
      id: parent.id ? `${parent.id}.${idx}` : `${idx}`,
      title: m[2].trim(),
      level,
      children: [],
    };
    parent.children.push(node);
    stack.push(node);
    counts.push(0);
  }
  return tree;
}
view.render = async () => {
  view.tree = parseHeadings(vault.text);
  stage.children = [];
  const walk = node => {
    for (const child of node.children) {
      const el = stage.createDiv({ cls: 'mw-node', 'data-node-id': child.id });
      el.createDiv({ cls: 'mw-node-title', text: child.title });
      el.addEventListener('dblclick', () => view.beginInlineEdit(child.id));
      walk(child);
    }
  };
  walk(view.tree);
};
await view.render();

function inputOf(nodeId) {
  return stage.querySelector(`.mw-node[data-node-id="${nodeId}"]`)?.querySelector('.mw-node-input') ?? null;
}

// 1. Tab 新增子节点：先插入占位节点，并立刻在节点内部输入
view.selectedId = '0.0'; // A（# 根是 id 为 0 的真实节点）
await view.addChildNode();
assert.ok(vault.text.includes('### 新节点'), '应先出现占位子节点');
const newId = view.editingNodeId;
assert.ok(newId, '新增后应处于行内编辑状态');
const childInput = inputOf(newId);
assert.ok(childInput, '新增节点内应出现输入框');
assert.equal(childInput.value, '新节点');
assert.equal(childInput.selected, true, '占位文字应全选便于直接覆盖');

// 编辑期间快捷键不能误删节点
const deleteBinding = view.scope.bindings.find(b => b.key === 'Delete');
assert.equal(deleteBinding.func({ target: childInput }, {}), true, '行内输入时应让位给输入框');
childInput.dispatch('keydown', { key: 'Delete' });
assert.ok(vault.text.includes('### 新节点'), '输入框内按 Delete 不应删除节点');

// 2. Enter 保存新节点名称，直接写回 Markdown
childInput.value = 'A2';
childInput.dispatch('keydown', { key: 'Enter' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(view.editingNodeId, null);
assert.ok(vault.text.includes('### A2'), '回车后应写回新标题');
assert.ok(!vault.text.includes('新节点'));

// 3. Enter 新增同级节点，按 Esc 取消后占位节点被清掉
view.selectedId = newId;
const textBeforeAdd = vault.text;
await view.addSiblingNode();
const cancelId = view.editingNodeId;
assert.ok(cancelId && cancelId !== newId);
assert.ok(inputOf(cancelId), '同级新节点内应出现输入框');
inputOf(cancelId).dispatch('keydown', { key: 'Escape' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(vault.text, textBeforeAdd, '取消新增应删掉占位节点');

// 3.5 第二层级添加同级且后面还有同级：必须进入新节点本身，不因编号顺延误认旧节点
await view.render();
view.selectedId = '0.0'; // 第二层级 A，后面还有同级的 B
const beforeLevel2 = vault.text;
await view.addSiblingNode();
const level2Id = view.editingNodeId;
assert.ok(level2Id && inputOf(level2Id), '第二层级新增同级后应自动进入编辑');
assert.equal(inputOf(level2Id).value, '新节点', '应编辑新节点，而不是顺延后的旧节点');
assert.ok(vault.text.includes('## B'), '后续同级节点应保留');
inputOf(level2Id).dispatch('keydown', { key: 'Escape' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(vault.text, beforeLevel2, '取消后应恢复原文');

// 4. 双击节点直接改名，不再弹窗
await view.render();
const nodeA = stage.querySelector('.mw-node[data-node-id="0.0"]');
nodeA.dispatch('dblclick');
assert.equal(view.editingNodeId, '0.0');
const renameInput = inputOf('0.0');
assert.ok(renameInput, '双击后应在节点内部出现输入框');
assert.equal(renameInput.value, 'A');
renameInput.value = 'A改';
renameInput.dispatch('keydown', { key: 'Enter' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.ok(vault.text.includes('## A改'), '双击改名应写回 Markdown');

// 5. 失焦也保存
await view.render();
const nodeB = stage.querySelector('.mw-node[data-node-id="0.1"]');
nodeB.dispatch('dblclick');
const blurInput = inputOf('0.1');
blurInput.value = 'B改';
blurInput.dispatch('blur');
await new Promise(resolve => setTimeout(resolve, 0));
assert.ok(vault.text.includes('## B改'), '点走失焦时也应保存');

// 6. 默认视图：展开到第 2 级、详情面板收起、单节点操作按钮移到底部
const freshView = plugin.views[0].factory({ app });
assert.equal(freshView.maxDepth, 2, '进入时默认展开到第 2 级');
assert.equal(freshView.detailsVisible, false, '详情面板默认不显示');
const ui = new FakeEl('div');
const toolbar = ui.createDiv({ cls: 'mw-toolbar' });
const workspace = ui.createDiv({ cls: 'mw-workspace' });
freshView.buildNodeActions(workspace);
assert.ok(!toolbar.querySelector('.mw-node-actions'), '单节点操作按钮不应出现在顶部工具栏');
const bar = workspace.querySelector('.mw-node-actions');
assert.ok(bar, '单节点操作按钮应放在画布底部');
assert.equal(bar.querySelectorAll('button').length, 6);
freshView.tree = parseHeadings('# 根\n## A\n');
freshView.selectedId = '';
freshView.updateNodeActions();
assert.ok(!bar.classes.has('visible'), '未选中节点时底部操作条隐藏');
freshView.selectedId = '0';
freshView.updateNodeActions();
assert.ok(bar.classes.has('visible'), '选中节点时底部操作条浮出');

// 7. 编辑框默认更大，字多自动增高、变宽
await view.render();
const nodeLong = stage.querySelector('.mw-node[data-node-id="0.0"]');
nodeLong.dispatch('dblclick');
const bigInput = inputOf('0.0');
assert.equal(bigInput.tag, 'textarea', '节点内编辑应使用多行文本框');
assert.ok(bigInput.rows >= 4, '编辑框默认高度至少 4 行');
const shortRows = bigInput.rows;
bigInput.value = '这是一段很长的标题文字，'.repeat(12);
bigInput.dispatch('input');
assert.ok(bigInput.rows > shortRows, '字多时编辑框应自动增高');
assert.ok(bigInput.classes.has('wide'), '字很多时编辑框应自动变宽');
bigInput.dispatch('keydown', { key: 'Escape' });

// 8. 工具栏分两行，视图控制按钮都在第二行
freshView.contentEl = new FakeEl('div');
freshView.buildToolbar();
const topRow = freshView.contentEl.querySelector('.mw-toolbar-top');
const bottomRow = freshView.contentEl.querySelector('.mw-toolbar-bottom');
assert.ok(topRow && bottomRow, '工具栏应分成标题行与操作行');
assert.equal(topRow.querySelectorAll('.mw-tool-btn').length, 0, '第一行只放标题');
assert.ok(bottomRow.querySelectorAll('.mw-tool-btn').length >= 10, '层级、缩放等按钮全在第二行');

// 9. 新增节点不抬高全局展开层级，编辑框与节点贴合无偏移
view.maxDepth = 2;
view.selectedId = '0.0';
await view.addChildNode();
assert.equal(view.maxDepth, 2, '新增节点不应把全局展开层级抬到第三级');
const newEditId = view.editingNodeId;
assert.ok(newEditId && inputOf(newEditId), '新节点应进入行内编辑');
inputOf(newEditId).dispatch('keydown', { key: 'Escape' });
await new Promise(resolve => setTimeout(resolve, 0));

await view.render();
const sized = stage.querySelector('.mw-node[data-node-id="0.0"]');
sized.style.width = '120px';
sized.style.height = '28px';
sized.dispatch('dblclick');
assert.equal(sized.style.width, '', '编辑时节点应释放固定宽度，让输入框贴合节点');
assert.equal(sized.style.height, '', '编辑时节点应释放固定高度，让输入框贴合节点');
inputOf('0.0').dispatch('keydown', { key: 'Escape' });
assert.equal(sized.style.width, '120px', '结束编辑后应恢复节点宽度');
assert.equal(sized.style.height, '28px', '结束编辑后应恢复节点高度');

console.log('节点行内编辑测试：PASS（新增节点直接输入、各层级同级编号顺延定位、双击改名、Enter/失焦保存、Esc 取消、快捷键不冲突、大输入框自动撑高、底部操作条与默认视图、工具栏两行、展开层级与编辑框贴合）');
