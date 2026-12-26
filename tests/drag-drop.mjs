import assert from 'node:assert/strict';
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
class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; } }
class Scope {
  constructor(parent) { this.parent = parent; this.bindings = []; }
  register(modifiers, key, func) { this.bindings.push({ modifiers, key, func }); return {}; }
}
class Menu { addItem() { return this; } setTitle() { return this; } setIcon() { return this; } onClick() { return this; } showAtMouseEvent() {} }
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
    this.clientWidth = 1200;
    this.clientHeight = 800;
    this.parent = null;
    this.classList = {
      add: (...names) => names.forEach(n => this.classes.add(n)),
      remove: (...names) => names.forEach(n => this.classes.delete(n)),
    };
    if (opts.cls) for (const c of opts.cls.split(/\s+/)) this.classes.add(c);
    if (opts['data-node-id']) this.dataset.nodeId = opts['data-node-id'];
  }
  addClass(...names) { names.forEach(n => this.classes.add(n)); }
  removeClass(...names) { names.forEach(n => this.classes.delete(n)); }
  toggleClass(name, on) { on ? this.classes.add(name) : this.classes.delete(name); }
  setText(text) { this.textContent = text; }
  setAttribute(name, value) { this.attrs[name] = value; }
  getBoundingClientRect() { return { width: 1200, height: 800, left: 0, top: 0 }; }
  hide() { this.hidden = true; }
  show() { this.hidden = false; }
  focus() { globalThis.document.activeElement = this; }
  select() { this.selected = true; }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  empty() { this.children = []; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  dispatch(type, extra = {}) {
    const event = { stopPropagation() {}, preventDefault() {}, target: this, ...extra };
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  createEl(tag, opts = {}) { return this.appendChild(new FakeEl(tag, opts)); }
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

const require = createRequire(import.meta.url);
const exported = require(path.join(root, 'main.js'));
const PluginClass = exported.default ?? exported;

const vault = {
  text: '# 根\n## A\n### A1\n### A2\n## B\n### B1\n## C\n',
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
view.buildToolbar();
const workspace = view.contentEl.createDiv({ cls: 'mw-workspace' });
const viewport = workspace.createDiv({ cls: 'mw-viewport' });
viewport.createDiv({ cls: 'mw-stage' });
workspace.createDiv({ cls: 'mw-hover-note' });
view.buildNodeActions(workspace);
const stage = view.contentEl.querySelector('.mw-stage');

function emitWindow(type, event) {
  for (const fn of windowListeners.get(type) ?? []) fn(event);
}

async function refresh() {
  await view.render();
  return stage.querySelectorAll('.mw-node').map(el => el.dataset.nodeId);
}

/** 在真实布局坐标上模拟把 sourceId 拖到 targetId 的上/中/下 */
async function drag(sourceId, targetId, where) {
  const src = stage.querySelector(`.mw-node[data-node-id="${sourceId}"]`);
  const dst = stage.querySelector(`.mw-node[data-node-id="${targetId}"]`);
  assert.ok(src && dst, `拖拽双方都要在画布上：${sourceId} -> ${targetId}`);
  const left = parseFloat(dst.style.left);
  const top = parseFloat(dst.style.top);
  const h = parseFloat(dst.style.height);
  const w = parseFloat(dst.style.width);
  const ratio = where === 'before' ? 0.1 : where === 'after' ? 0.9 : 0.5;
  const targetX = view.panX + (left + w / 2) * view.zoom;
  const targetY = view.panY + (top + h * ratio) * view.zoom;
  src.dispatch('mousedown', { button: 0, clientX: 100, clientY: 100, altKey: false });
  emitWindow('mousemove', { clientX: 112, clientY: 112 });
  emitWindow('mousemove', { clientX: targetX, clientY: targetY });
  emitWindow('mouseup', {});
  await new Promise(resolve => setTimeout(resolve, 0));
}

// 先展开到第 3 级，让所有测试节点都可见
view.setMaxDepth(3);
console.log('初始可见:', await refresh());

// 1. 同级拖动：把 A2 拖到 A1 前面
await drag('0.0.1', '0.0.0', 'before');
assert.ok(vault.text.indexOf('### A2') < vault.text.indexOf('### A1'), '同级向前拖动应改变顺序');
console.log('1. 同级前后拖动 PASS');

// 2. 跨分支拖动：把 A2（现为 0.0.0）拖到 B 的中间（成为 B 的子节点）
await refresh();
await drag('0.0.0', '0.1', 'child');
const afterChild = vault.text;
assert.ok(/### A2/.test(afterChild), '拖到目标中间应保留节点');
assert.ok(afterChild.indexOf('## B') < afterChild.indexOf('### A2') && afterChild.indexOf('### A2') < afterChild.indexOf('## C'), '拖到目标中间应成为 B 的子节点');
assert.ok(!/## A\n### A2/.test(afterChild), '原父节点下应不再有 A2');
console.log('2. 拖成其他节点的子节点 PASS');

// 3. 拖到目标下边缘：把 A2 从 B 下拖到 B 之后，恢复为二级节点
await refresh();
await drag('0.1.1', '0.1', 'after');
const afterSibling = vault.text;
assert.ok(/## A2/.test(afterSibling), '拖到目标之后应提升为同级标题');
assert.ok(afterSibling.indexOf('## B') < afterSibling.indexOf('## A2') && afterSibling.indexOf('## A2') < afterSibling.indexOf('## C'), '应排在 B 之后、C 之前');
console.log('3. 拖到目标之后 PASS');

// 4. 拖进折叠节点：自动展开目标分支，并选中刚放进去的子节点
await refresh();
view.collapsedIds.add('0.2');
view.expandedIds.delete('0.2');
const beforeCollapse = await refresh();
assert.ok(!beforeCollapse.includes('0.2.0'), '折叠后子节点应隐藏');
await drag('0.1.0', '0.2', 'child');
const afterDrop = await refresh();
assert.ok(afterDrop.includes('0.2.0'), '拖成子节点后应自动展开目标并显示新子节点');
assert.equal(view.selectedId, '0.2.0', '拖动后应选中被移动的节点');
console.log('4. 拖入折叠节点后自动展开 PASS');

// 5. 框选多个节点后，拖动其中一个应整批移动，并保持多选状态
vault.text = '# 根\n## A\n### A1\n### A2\n### A3\n## B\n## C\n';
view.collapsedIds.clear();
view.expandedIds.clear();
view.setMaxDepth(3);
await refresh();
view.selectedIds = new Set(['0.0.0', '0.0.1', '0.0.2']);
view.selectedId = '0.0.0';
await drag('0.0.0', '0.1', 'child');
const afterMulti = vault.text;
assert.ok(/## B\n\n?### A1\n### A2\n### A3/.test(afterMulti), '多选拖成子节点应把三个节点都移过去');
assert.ok(!/## A\n### A1/.test(afterMulti), '原父节点下不应再留 A1');
assert.deepEqual([...view.selectedIds], ['0.1.0', '0.1.1', '0.1.2'], '拖动后应整批保持选中');
console.log('5. 多选节点整批拖动 PASS');

console.log('拖拽移动交互测试：PASS');
