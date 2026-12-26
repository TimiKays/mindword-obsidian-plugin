import assert from 'node:assert/strict';
import Module from 'node:module';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class Plugin {
  constructor(app) {
    this.app = app;
    this.views = [];
    this.commands = [];
    this.ribbons = [];
    this.events = [];
  }
  registerView(type, factory) { this.views.push({ type, factory }); }
  addRibbonIcon(icon, title, callback) { this.ribbons.push({ icon, title, callback }); }
  addCommand(command) { this.commands.push(command); }
  registerEvent(ref) { this.events.push(ref); }
}
class ItemView {
  constructor(leaf) { this.leaf = leaf; this.app = leaf.app; }
}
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
class MarkdownView {
  constructor(leaf) {
    this.file = leaf.file;
    this.editor = leaf.editor;
  }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return {
    Plugin, ItemView, Modal, Notice, TFile, MarkdownView, Menu, Scope,
    MarkdownRenderer: { async render(_app, _markdown, el) { el.setText(_markdown); } },
  };
  return originalLoad.call(this, request, parent, isMain);
};

const require = createRequire(import.meta.url);
const exported = require(path.join(root, 'main.js'));
const PluginClass = exported.default ?? exported;
const app = { scope: {}, workspace: { on: () => ({}) } };
const plugin = new PluginClass(app);

await plugin.onload();

assert.equal(plugin.views.length, 1);
assert.equal(plugin.views[0].type, 'mindword-mindmap');
assert.equal(plugin.commands.length, 1);
assert.equal(plugin.commands[0].id, 'open-mindmap-view');
assert.equal(plugin.ribbons.length, 1);
assert.equal(plugin.events.length, 1);

const view = plugin.views[0].factory({ app });
assert.equal(view.getViewType(), 'mindword-mindmap');
assert.equal(view.getDisplayText(), '思维导图');
assert.equal(view.getIcon(), 'network');
view.registerShortcuts();
assert.deepEqual(view.scope.bindings.map(b => b.key), [
  'Tab', 'Enter', 'Delete', 'Backspace', 'F2',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'C', 'c', 'X', 'x', 'V', 'v',
]);
for (const binding of view.scope.bindings) {
  assert.equal(binding.func({ target: null }, {}), false, `${binding.key} 应接管默认行为`);
}

// 选中节点时联动文档定位
const calls = [];
const editor = {
  lastLine: () => 50,
  getLine: line => ['# 标题', '## 背景'][line] ?? '标题文字',
  setCursor: pos => calls.push(['setCursor', pos]),
  setSelection: (from, to) => calls.push(['setSelection', from, to]),
  scrollIntoView: range => calls.push(['scrollIntoView', range]),
};
const lineEl = {
  textContent: '# 标题文字',
  classes: new Set(),
  styles: new Map(),
  style: {
    setProperty(k, v) { lineEl.styles.set(k, v); },
    removeProperty(k) { lineEl.styles.delete(k); },
  },
  addClass(c) { this.classes.add(c); },
  removeClass(c) { this.classes.delete(c); },
};
const docFile = { path: '笔记.md' };
const docView = new MarkdownView({ file: docFile, editor });
docView.contentEl = { querySelectorAll: () => [lineEl] };
const linkedApp = {
  scope: {},
  workspace: {
    on: () => ({}),
    iterateAllLeaves: cb => cb({ view: docView }),
    getLeaf: () => { throw new Error('文档已打开时不应新建分栏'); },
  },
};
const linkedPlugin = new PluginClass(linkedApp);
await linkedPlugin.onload();
const linkedView = linkedPlugin.views[0].factory({ app: linkedApp });
linkedView.currentFile = docFile;
linkedView.locateNodeInDocument({ lineStart: 17 });
assert.deepEqual(calls[0], ['setSelection', { line: 17, ch: 0 }, { line: 17, ch: 4 }]);
assert.deepEqual(calls[1], ['scrollIntoView', {
  from: { line: 17, ch: 0 },
  to: { line: 17, ch: 4 },
}]);
assert.ok(lineEl.classes.has('mw-locate-line'), '目标行应加上独立高亮样式');
assert.equal(lineEl.styles.size, 0, '高亮样式应来自 CSS 类，不写死内联样式');
linkedView.syncLocate = false;
linkedView.locateNodeInDocument({ lineStart: 30 });
assert.equal(calls.length, 2);

console.log('插件加载冒烟测试：PASS（视图注册、命令、图标、菜单、文档定位联动均正常）');
