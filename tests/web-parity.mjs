import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class Plugin {
  constructor(app) { this.app = app; this.views = []; }
  registerView(type, factory) { this.views.push({ type, factory }); }
  addRibbonIcon() {}
  addCommand() {}
  registerEvent() {}
}
class ItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.scope = { register() {} };
  }
  register() {}
  registerEvent() {}
  registerDomEvent() {}
}
class Scope {
  constructor(parent) { this.parent = parent; this.bindings = []; }
  register(modifiers, key, func) { this.bindings.push({ modifiers, key, func }); return {}; }
}
class Menu { addItem() { return this; } setTitle() { return this; } setIcon() { return this; } onClick() { return this; } showAtMouseEvent() {} }
class Modal {
  constructor(app) { this.app = app; }
  open() { globalThis.__lastModal = this; }
}
class Notice { constructor(message) { this.message = message; } }
class TFile {}
class MarkdownView {}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return {
    Plugin, ItemView, Modal, Notice, TFile, Menu, Scope, MarkdownView,
    MarkdownRenderer: {
      async render(_app, markdown, el) {
        if (/^\s*\|[\s:|-]+\|\s*$/m.test(markdown)) el.createEl('table');
        const img = /!\[([^\]]*)\]\(([^)]+)\)/.exec(markdown);
        if (img) el.createEl('img', { attr: { src: img[2], alt: img[1] } });
        if (/^\s*>\s+\S/m.test(markdown)) {
          const quote = el.createEl('blockquote');
          quote.createEl('p', { text: markdown.split('\n').find(line => /^\s*>\s+/.test(line)).replace(/^\s*>\s?/, '') });
        }
        el.setText(markdown);
      },
    },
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
    this.clientWidth = 1200;
    this.clientHeight = 800;
    this.parent = null;
    this.classList = {
      add: (...names) => names.forEach(n => this.classes.add(n)),
      remove: (...names) => names.forEach(n => this.classes.delete(n)),
    };
    if (opts.cls) for (const c of opts.cls.split(/\s+/)) this.classes.add(c);
    if (opts['data-node-id']) this.dataset.nodeId = opts['data-node-id'];
    if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) {
      if (k === 'title') this.title = v;
      this.attrs[k] = v;
    }
  }
  addClass(...names) { names.forEach(n => this.classes.add(n)); }
  removeClass(...names) { names.forEach(n => this.classes.delete(n)); }
  toggleClass(name, on) { on ? this.classes.add(name) : this.classes.delete(name); }
  setText(text) { this.textContent = text; }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  getBoundingClientRect() { return { width: 1200, height: 800, left: 0, top: 0 }; }
  hide() { this.hidden = true; }
  show() { this.hidden = false; }
  focus() { globalThis.document.activeElement = this; }
  select() { this.selected = true; }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  empty() { this.children = []; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter(item => item !== fn));
  }
  dispatch(type, extra = {}) {
    const event = { stopPropagation() {}, preventDefault() {}, target: this, ...extra };
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    return event;
  }
  createEl(tag, opts = {}) { return this.appendChild(new FakeEl(tag, opts)); }
  createDiv(opts = {}) { return this.createEl('div', opts); }
  createSpan(opts = {}) { return this.createEl('span', opts); }
  appendChild(el) { el.parent = this; this.children.push(el); return el; }
  matches(selector) {
    if (!selector.includes('.') && !selector.includes('[') && selector !== '*') {
      return this.tag === selector;
    }
    const attr = /\[data-node-id="([^"]+)"\]/.exec(selector);
    if (attr && this.dataset.nodeId !== attr[1]) return false;
    const classPart = selector.replace(/\[[^\]]*\]/g, '');
    for (const [, cls] of classPart.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!this.classes.has(cls)) return false;
    }
    return true;
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parent;
    }
    return null;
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

const windowListeners = new Map();
globalThis.window = {
  addEventListener(type, fn) {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(fn);
  },
  removeEventListener(type, fn) { windowListeners.get(type)?.delete(fn); },
  setTimeout() { return 0; },
  clearTimeout() {},
};
globalThis.document = {
  activeElement: null,
  body: new FakeEl('body'),
  createElement: tag => new FakeEl(tag),
  createElementNS: () => new FakeEl('svg'),
};
document.body.classList = { add() {}, remove() {} };
globalThis.requestAnimationFrame = fn => { fn(); return 0; };
const store = new Map();
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
};

const require = createRequire(import.meta.url);
const exported = require(path.join(root, 'main.js'));
const PluginClass = exported.default ?? exported;

const vault = {
  text: '# 计划\n## 第一阶段\n- 需求调研\n- 方案设计\n## 第二阶段\n',
  files: [],
  async read() { return this.text; },
  async modify(_file, text) { this.text = text; },
  getAbstractFileByPath() { return null; },
  getFiles() { return this.files; },
  getResourcePath(file) { return `app://local/${file.path}`; },
  on() { return {}; },
};
const app = {
  scope: {},
  vault,
  metadataCache: { getFirstLinkpathDest: () => null },
  workspace: {
    on: () => ({}),
    getActiveFile: () => null,
    iterateAllLeaves: () => {},
    getLeaf: () => ({ openFile: async () => {} }),
  },
};
const plugin = new PluginClass(app);
await plugin.onload();
const view = plugin.views[0].factory({ app });
view.contentEl = new FakeEl('div');
await view.onOpen();
view.currentFile = { path: '测试.md' };
await view.render();

function emitWindow(type, extra = {}) {
  const event = { preventDefault() {}, stopPropagation() {}, target: null, ...extra };
  for (const fn of [...(windowListeners.get(type) ?? [])]) fn(event);
  return event;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const stage = view.contentEl.querySelector('.mw-stage');
const viewport = view.contentEl.querySelector('.mw-viewport');

// 1. 普通滚轮平移、Ctrl + 滚轮缩放
await tick();
const zoomBefore = view.zoom;
const panYBefore = view.panY;
view.handleWheel({ deltaX: 0, deltaY: 80, ctrlKey: false, preventDefault() {} });
assert.equal(view.zoom, zoomBefore, '普通滚轮不应缩放');
assert.equal(view.panY, panYBefore - 80, '普通滚轮应上下平移画布');
view.handleWheel({ deltaX: 0, deltaY: -100, ctrlKey: true, preventDefault() {} });
assert.ok(view.zoom > zoomBefore, 'Ctrl + 滚轮应缩放');
console.log('1. 滚轮手感与网页版一致 PASS');

// 2. 空格 + 拖动平移画布，且轻按空格折叠/展开选中节点
view.setMaxDepth(4);
await view.render();
view.selectedId = '0.0';
emitWindow('keydown', { code: 'Space', key: ' ' });
assert.equal(view.spaceDown, true);
const panBefore = view.panX;
const nodeEl = stage.querySelector('.mw-node[data-node-id="0.0.0"]');
nodeEl.dispatch('mousedown', { button: 0, clientX: 100, clientY: 100 });
emitWindow('mousemove', { clientX: 140, clientY: 120 });
emitWindow('mouseup', {});
emitWindow('keyup', { code: 'Space', key: ' ' });
assert.equal(view.panX, panBefore + 40, '按住空格在节点上拖动应平移画布');
assert.equal(view.collapsedIds.has('0.0'), false, '空格用于拖动时不应顺带折叠');
emitWindow('keydown', { code: 'Space', key: ' ' });
emitWindow('keyup', { code: 'Space', key: ' ' });
assert.equal(view.collapsedIds.has('0.0'), true, '轻按空格应折叠选中节点');
await view.render();
emitWindow('keydown', { code: 'Space', key: ' ' });
emitWindow('keyup', { code: 'Space', key: ' ' });
assert.equal(view.collapsedIds.has('0.0'), false, '再按空格应展开选中节点');
console.log('2. 空格拖动画布与空格折叠 PASS');

// 3. 方向键导航
await view.render();
view.selectedId = '0.0.0';
view.navigate('ArrowDown');
assert.equal(view.selectedId, '0.0.1', '向下应切到下一个节点');
view.navigate('ArrowLeft');
assert.equal(view.selectedId, '0.0', '向左应回到父节点');
view.navigate('ArrowRight');
assert.equal(view.selectedId, '0.0.0', '向右应进入首个子节点');
console.log('3. 方向键切换节点 PASS');

// 4. 复制粘贴节点块，自动适配目标层级
view.selectedId = '0.0.1';
view.copySelected(false);
await tick();
view.selectedId = '0.1';
view.pasteClipboard();
await tick();
assert.ok(vault.text.includes('### 方案设计'), '粘贴到二级标题下应变成三级标题');
console.log('4. 复制粘贴节点 PASS');

// 5. 图标入口与皮肤下拉
await view.render();
view.clearSelection();
const iconToggle = view.contentEl.querySelector('.mw-icon-btn-toggle');
assert.ok(iconToggle, '顶部应有图标入口按钮');
iconToggle.dispatch('click');
assert.ok(view.iconPickerOpen, '未选中节点时点图标也应自动选中并打开面板');
assert.equal(view.selectedId, '0.0.0', '应自动选中第一个可编辑节点');
const iconBtn = view.contentEl.querySelectorAll('.mw-icon-btn').find(btn => btn.textContent === '✅');
assert.ok(iconBtn, '图标选择器应提供网页版同款图标');
iconBtn.dispatch('click');
await tick();
assert.ok(vault.text.includes('- ✅ 需求调研'), '点图标应写回行首');
assert.ok(
  stage.querySelector('.mw-node[data-node-id="0.0.0"]')?.querySelector('.mw-node-icon'),
  '节点上应显示图标',
);
iconToggle.dispatch('click');
const clearIcon = view.contentEl.querySelector('.mw-icon-clear');
clearIcon.dispatch('click');
await tick();
assert.ok(!vault.text.includes('- ✅ 需求调研'), '清除图标应移除行首图标');
const skinSelect = view.contentEl.querySelector('.mw-skin-select');
assert.ok(skinSelect, '皮肤应为下拉选择');
skinSelect.value = 'warm';
skinSelect.dispatch('change');
assert.ok(view.contentEl.classes.has('mw-skin-warm'), '选择暖纸应切换配色');
skinSelect.value = 'forest';
skinSelect.dispatch('change');
assert.ok(view.contentEl.classes.has('mw-skin-forest'), '选择森林绿应切换配色');
for (const id of ['mist', 'peach', 'ink']) {
  skinSelect.value = id;
  skinSelect.dispatch('change');
  assert.ok(view.contentEl.classes.has(`mw-skin-${id}`), `选择 ${id} 应切换配色`);
  assert.ok(!view.contentEl.classes.has('mw-skin-warm'), '切换皮肤时应清除旧皮肤');
}
assert.equal(skinSelect.children.length, 6, '皮肤下拉应提供 6 套主题');
skinSelect.value = 'default';
skinSelect.dispatch('change');
assert.ok(!view.contentEl.classes.has('mw-skin-ink'), '选回默认应恢复配色');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
assert.ok(!/\.mw-tool-group\s*\{[^}]*border-left/.test(css), '工具栏左侧竖线应去掉');
assert.ok(/\.mw-tool-btn\s*\{[^}]*height:\s*26px/.test(css), '工具栏按钮高度应统一');
console.log('5. 图标入口、6 套皮肤与工具栏样式 PASS');

// 6. 框选多选与批量删除
await view.render();
view.clearSelection();
const boxA = view.visibleBoxes.find(b => b.node.id === '0.0.0');
const boxB = view.visibleBoxes.find(b => b.node.id === '0.0.1');
assert.ok(boxA && boxB, '应有两个可见二级节点');
const minX = Math.min(boxA.x, boxB.x) - 2;
const maxX = Math.max(boxA.x + boxA.w, boxB.x + boxB.w) + 2;
const minY = Math.min(boxA.y - boxA.h / 2, boxB.y - boxB.h / 2) - 2;
const maxY = Math.max(boxA.y + boxA.h / 2, boxB.y + boxB.h / 2) + 2;
view.panX = 0;
view.panY = 0;
view.zoom = 1;
view.applyMarqueeSelection(minX, minY, maxX, maxY, viewport);
assert.ok(view.selectedIds.has('0.0.0') && view.selectedIds.has('0.0.1'), '框选应同时选中两个节点');
const selectedEls = stage.querySelectorAll('.mw-node.selected');
assert.equal(selectedEls.length, 2, '两个节点都应显示选中态');
view.deleteSelected();
await tick();
assert.ok(!vault.text.includes('需求调研'), 'Delete 应删除第一个选中节点');
assert.ok(/## 第一阶段\n## 第二阶段/.test(vault.text), 'Delete 应删除全部选中节点，不留空行或同级');
assert.ok(vault.text.includes('# 计划'), '根节点应保留');
console.log('6. 框选多选与批量删除 PASS');

// 7. 复制粘贴必须包含选中节点自身及其全部子节点
vault.text = '# 计划\n## 第一阶段\n### 需求调研\n#### 访谈用户\n#### 整理结论\n### 方案设计\n## 第二阶段\n';
await view.render();
view.clearSelection();
view.selectedId = '0.0.0';
view.selectedIds = new Set(['0.0.0']);
view.copySelected(false);
await tick();
view.selectedId = '0.1';
view.selectedIds = new Set(['0.1']);
view.pasteClipboard();
await tick();
assert.ok(vault.text.includes('### 需求调研'), '粘贴结果应包含被复制的节点本身');
assert.ok(vault.text.includes('#### 访谈用户'), '粘贴结果应包含子节点');
assert.ok(vault.text.includes('#### 整理结论'), '粘贴结果应包含全部子节点');
assert.equal(view.selectedId, '0.1.0', '粘贴后应选中刚粘贴进来的源节点');
console.log('7. 复制粘贴包含节点自身及全部子节点 PASS');

// 8. 图标与标题文字同行显示，文字不会被挤掉
await view.render();
view.clearSelection();
view.selectedId = '0.0.0';
view.selectedIds = new Set(['0.0.0']);
view.iconPickerOpen = true;
view.iconPickerEl.addClass('visible');
const pickIcon = view.contentEl.querySelectorAll('.mw-icon-btn').find(btn => btn.textContent === '✅');
pickIcon.dispatch('click');
await tick();
const iconTitle = stage
  .querySelector('.mw-node[data-node-id="0.0.0"]')
  ?.querySelector('.mw-node-title');
assert.ok(iconTitle?.querySelector('.mw-node-icon'), '图标应放在标题行内');
assert.ok(
  iconTitle.children.some(child => child.textContent === '需求调研'),
  '标题文字应与图标同行保留',
);
console.log('8. 图标与标题文字同行显示 PASS');

// 9. 光标与输入模式快捷键隔离
view.clearSelection();
const viewportEl = view.contentEl.querySelector('.mw-viewport');
assert.ok(!viewportEl.classes.has('space-pan'), '默认应为框选光标，不是手掌');
for (const fn of windowListeners.get('keydown') ?? []) {
  fn({ code: 'Space', key: ' ', target: null, preventDefault() {} });
}
assert.ok(viewportEl.classes.has('space-pan'), '按住空格才显示手掌光标');
for (const fn of windowListeners.get('keyup') ?? []) {
  fn({ code: 'Space', key: ' ', target: null });
}
assert.ok(!viewportEl.classes.has('space-pan'), '松开空格恢复框选光标');
view.editingNodeId = '0.0.0';
for (const fn of windowListeners.get('keydown') ?? []) {
  fn({ code: 'Space', key: ' ', target: null, preventDefault() {} });
}
assert.ok(!viewportEl.classes.has('space-pan'), '输入模式下按空格不改变光标');
const deleteBinding = view.scope.bindings.find(b => b.key === 'Delete');
assert.equal(deleteBinding.func({ target: null }), true, '输入模式下快捷键应交还给输入框');
view.editingNodeId = null;
console.log('9. 光标形状与输入模式快捷键隔离 PASS');

// 10. 备注预览支持表格与图片
vault.text = [
  '# 计划',
  '## 第一阶段',
  '| 项目 | 状态 |',
  '| --- | --- |',
  '| 调研 | 完成 |',
  '> 一杯咖啡钱，终身使用权。',
  '![示例](https://example.com/demo.png)',
  '## 第二阶段',
].join('\n');
await view.render();
view.detailsVisible = true;
view.syncDetailsPanel();
view.selectedId = '0.0';
view.selectedIds = new Set(['0.0']);
view.updateDetailsPanel();
await tick();
const preview = view.contentEl.querySelector('.mw-details-preview');
assert.ok(preview?.querySelector('table'), '备注中的表格应渲染成表格');
assert.ok(preview?.querySelector('blockquote'), '备注中的引用块应渲染成引用');
const previewImg = preview?.querySelector('img');
assert.ok(previewImg, '备注中的图片应渲染为图片');
assert.equal(previewImg.attrs.src, 'https://example.com/demo.png', '图片地址应可显示');
previewImg.dispatch('click');
assert.ok(globalThis.__lastModal?.url === 'https://example.com/demo.png', '点击预览图片应放大查看');
console.log('10. 备注预览支持表格与图片 PASS');

// 11. 悬停浮窗同样渲染表格与图片，并解析 %20 编码的图片附件
vault.files = [{ name: 'Pasted image 2026122615127.png', path: 'asset/Pasted image 2026122615127.png' }];
vault.text = [
  '# 计划',
  '## 版本概览',
  '![](Pasted%20image%202026122615127.png)',
  '| 版本 | 价格 |',
  '| --- | --- |',
  '| 免费版 | ¥0 |',
  '> 一杯咖啡钱，终身使用权。',
  '## 第二阶段',
].join('\n');
await view.render();
const hoverNote = view.contentEl.querySelector('.mw-hover-note');
const savedSetTimeout = window.setTimeout;
window.setTimeout = fn => { if (typeof fn === 'function') fn(); return 0; };
stage.querySelector('.mw-node[data-node-id="0.0"]').dispatch('mouseenter');
await tick();
window.setTimeout = savedSetTimeout;
assert.ok(hoverNote.classes.has('visible'), '悬停备注应显示浮窗');
assert.ok(hoverNote.querySelector('table'), '悬停浮窗中的表格应渲染成表格');
assert.ok(hoverNote.querySelector('blockquote'), '悬停浮窗中的引用块应渲染成引用');
const hoverImg = hoverNote.querySelector('img');
assert.ok(hoverImg, '悬停浮窗中的图片应渲染为图片');
assert.equal(
  hoverImg.attrs.src,
  'app://local/asset/Pasted image 2026122615127.png',
  '%20 编码的附件路径应能找到实际图片',
);
console.log('11. 悬停浮窗渲染表格、图片与编码附件路径 PASS');

// 12. 备注常见格式样式齐全，靠右的气泡自动翻到左侧
for (const selector of [
  '.mw-hover-note blockquote',
  '.mw-details-preview blockquote',
  '.mw-hover-note table',
  '.mw-hover-note img',
  '.mw-hover-note hr',
  '.mw-hover-note code',
  '.mw-hover-note pre',
  '.mw-hover-note ul',
  '.mw-hover-note .callout',
  '.mw-hover-note mark',
  '.mw-hover-note h1',
]) {
  assert.ok(css.includes(selector), `${selector} 应有对应样式`);
}
assert.ok(
  /\.mw-hover-note blockquote[\s\S]*?border-left:\s*2px solid var\(--blockquote-border-color/.test(css),
  '引用块应沿用 Obsidian 正文的引用竖线样式',
);
const workspaceEl = view.contentEl.querySelector('.mw-workspace');
const originalWidth = workspaceEl.clientWidth;
workspaceEl.clientWidth = 500;
window.setTimeout = fn => { if (typeof fn === 'function') fn(); return 0; };
stage.querySelector('.mw-node[data-node-id="0.0"]').dispatch('mouseenter');
await tick();
window.setTimeout = savedSetTimeout;
assert.ok(parseFloat(hoverNote.style.left) < 420, '右侧空间不足时浮窗应改放节点左侧');
workspaceEl.clientWidth = originalWidth;
console.log('12. 备注常见格式样式与浮窗自动换向 PASS');

console.log('网页版操作对齐测试：PASS');
