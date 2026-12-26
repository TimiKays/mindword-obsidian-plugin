import {
  App,
  ItemView,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Scope,
  TFile,
  WorkspaceLeaf,
} from 'obsidian';
import {
  FoldState,
  MindNode,
  areChildrenVisible,
  deleteNode,
  filterVisibleTree,
  findNode,
  insertChildNode,
  insertSiblingNode,
  moveNode,
  parseMarkdownToTree,
  relocateNode,
  renameNode,
  updateNodeNote,
} from './markdown-tree';
import {
  LayoutBox,
  centerViewTransform,
  computeLayout,
  zoomAtTransform,
} from './mindmap-layout';

export const MINDMAP_VIEW_TYPE = 'mindword-mindmap';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;

/**
 * 按新增的标题行定位新节点编号。
 * 同级插入会让后续节点编号顺延，用「旧编号集合的差集」会把顺延后的旧节点误认成新节点。
 */
function findAddedNodeId(before: string, after: string): string | null {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  let bi = 0;
  let addedLine = -1;
  for (let ai = 0; ai < afterLines.length; ai++) {
    if (bi < beforeLines.length && afterLines[ai] === beforeLines[bi]) {
      bi++;
    } else {
      addedLine = ai;
      break;
    }
  }
  if (addedLine < 0) return null;
  const walk = (node: MindNode): string | null => {
    if (node.lineStart === addedLine) return node.id;
    for (const child of node.children) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  return walk(parseMarkdownToTree(after));
}

class ImagePreviewModal extends Modal {
  constructor(app: App, private url: string, private caption: string) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.caption || '图片预览');
    const wrap = this.contentEl.createDiv({ cls: 'mw-image-preview' });
    wrap.createEl('img', { cls: 'mw-image-preview-img', attr: { src: this.url, alt: this.caption } });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class MindmapView extends ItemView {
  private currentFile: TFile | null = null;
  private tree: MindNode | null = null;
  private selectedId = '';
  private collapsedIds = new Set<string>();
  private expandedIds = new Set<string>();
  private maxDepth = 2;
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private panReady = false;
  private detailsVisible = false;
  private syncLocate = true;
  private layoutWidth = 1;
  private layoutHeight = 1;
  private hoverTimer: number | null = null;
  private highlightedLines: HTMLElement[] = [];
  private wheelHandler: (event: WheelEvent) => void;
  private mouseMoveHandler: (event: MouseEvent) => void;
  private mouseUpHandler: () => void;
  private startPanHandler: ((event: MouseEvent) => void) | null = null;
  private suppressNodeClick = false;
  private editingNodeId: string | null = null;
  private suppressModifyRender = false;
  private detailBtn: HTMLElement | null = null;
  private nodeActionsEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    this.wheelHandler = event => this.handleWheel(event);
    this.mouseMoveHandler = () => undefined;
    this.mouseUpHandler = () => undefined;
  }

  getViewType(): string {
    return MINDMAP_VIEW_TYPE;
  }

  getDisplayText(): string {
    return '思维导图';
  }

  getIcon(): string {
    return 'network';
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass('mw-mindmap-root');
    this.registerShortcuts();
    this.buildToolbar();
    const workspace = this.contentEl.createDiv({ cls: 'mw-workspace' });
    const viewport = workspace.createDiv({ cls: 'mw-viewport' });
    viewport.createDiv({ cls: 'mw-stage' });
    workspace.createDiv({ cls: 'mw-hover-note' });
    this.buildNodeActions(workspace);
    this.buildDetailsPanel(workspace);
    this.syncDetailsPanel();
    this.bindCanvasEvents(viewport, workspace);

    viewport.addEventListener('wheel', this.wheelHandler, { passive: false });

    this.registerEvent(
      this.app.workspace.on('file-open', file => {
        if (file instanceof TFile) {
          const changed = this.currentFile?.path !== file.path;
          this.currentFile = file;
          if (changed) {
            this.clearLineFlash();
            this.editingNodeId = null;
            this.selectedId = '';
            this.collapsedIds.clear();
            this.expandedIds.clear();
            this.maxDepth = 2;
            this.zoom = 1;
            this.panReady = false;
            this.updateLevelButtons();
            this.updateNodeActions();
          }
          void this.render();
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on('modify', file => {
        if (
          file instanceof TFile &&
          this.currentFile?.path === file.path &&
          !this.suppressModifyRender
        ) {
          this.clearLineFlash();
          void this.render();
        }
      }),
    );
    this.currentFile = this.app.workspace.getActiveFile();
    await this.render();
    // 视图刚挂载时尺寸可能尚未稳定，下一帧补一次居中
    requestAnimationFrame(() => {
      if (!this.panReady) this.centerView();
    });
  }

  async onClose(): Promise<void> {
    const viewport = this.contentEl.querySelector('.mw-viewport');
    viewport?.removeEventListener('wheel', this.wheelHandler);
    window.removeEventListener('mousemove', this.mouseMoveHandler);
    window.removeEventListener('mouseup', this.mouseUpHandler);
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    this.clearLineFlash();
  }

  /** 导图视图获得焦点时生效的快捷键 */
  private registerShortcuts(): void {
    this.scope = new Scope(this.app.scope);
    const guard = (event: KeyboardEvent): boolean =>
      this.editingNodeId !== null ||
      Boolean((event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]'));
    this.scope.register([], 'Tab', event => {
      if (guard(event)) return true;
      this.addChildNode();
      return false;
    });
    this.scope.register([], 'Enter', event => {
      if (guard(event)) return true;
      this.addSiblingNode();
      return false;
    });
    this.scope.register([], 'Delete', event => {
      if (guard(event)) return true;
      this.deleteSelected();
      return false;
    });
    this.scope.register([], 'Backspace', event => {
      if (guard(event)) return true;
      this.deleteSelected();
      return false;
    });
    this.scope.register([], 'F2', event => {
      if (guard(event)) return true;
      this.renameSelected();
      return false;
    });
  }

  private buildToolbar(): void {
    const topRow = this.contentEl.createDiv({ cls: 'mw-toolbar mw-toolbar-top' });
    const title = topRow.createSpan({ cls: 'mw-toolbar-title' });
    title.setText('思维导图');

    const toolbar = this.contentEl.createDiv({ cls: 'mw-toolbar mw-toolbar-bottom' });
    const levelGroup = toolbar.createDiv({ cls: 'mw-tool-group mw-level-group' });
    levelGroup.createSpan({ text: '层级', cls: 'mw-group-label' });
    for (const level of [1, 2, 3, 4, 5]) {
      const btn = levelGroup.createEl('button', {
        text: String(level),
        title: `收起到第 ${level} 级`,
        cls: 'mw-tool-btn mw-level-btn',
      });
      btn.dataset.level = String(level);
      btn.addEventListener('click', () => this.setMaxDepth(level));
    }
    const allBtn = levelGroup.createEl('button', {
      text: '全部',
      title: '展开全部层级',
      cls: 'mw-tool-btn mw-level-btn',
    });
    allBtn.dataset.level = 'all';
    allBtn.addEventListener('click', () => this.setMaxDepth(Number.POSITIVE_INFINITY));

    const zoomGroup = toolbar.createDiv({ cls: 'mw-tool-group mw-zoom-group' });
    const zoomOut = zoomGroup.createEl('button', { text: '−', title: '缩小', cls: 'mw-tool-btn' });
    const zoomLabel = zoomGroup.createSpan({ cls: 'mw-zoom-label', text: '100%' });
    const zoomIn = zoomGroup.createEl('button', { text: '+', title: '放大', cls: 'mw-tool-btn' });
    const fitBtn = zoomGroup.createEl('button', { text: '适应', title: '缩放到适合窗口', cls: 'mw-tool-btn' });
    zoomOut.addEventListener('click', () => this.setZoom(this.zoom / 1.2));
    zoomIn.addEventListener('click', () => this.setZoom(this.zoom * 1.2));
    fitBtn.addEventListener('click', () => this.fitToView());

    const detailBtn = toolbar.createEl('button', {
      text: '详情',
      title: '显示或隐藏节点详情面板',
      cls: 'mw-tool-btn',
    });
    detailBtn.addEventListener('click', () => {
      this.detailsVisible = !this.detailsVisible;
      this.syncDetailsPanel();
    });
    this.detailBtn = detailBtn;

    const locateBtn = toolbar.createEl('button', {
      text: '定位文档',
      title: '选中节点时，自动把左侧文档滚动并高亮到对应标题（点击可开关）',
      cls: 'mw-tool-btn',
    });
    locateBtn.toggleClass('active', this.syncLocate);
    locateBtn.addEventListener('click', () => {
      this.syncLocate = !this.syncLocate;
      locateBtn.toggleClass('active', this.syncLocate);
    });
  }

  /** 针对单个节点的操作放在画布底部，只在选中节点时浮出，避免顶部工具栏拥挤 */
  private buildNodeActions(workspace: HTMLElement): void {
    const bar = workspace.createDiv({ cls: 'mw-node-actions' });
    const actions: Array<[string, string, () => void]> = [
      ['+ 子节点', '新增子节点（快捷键 Tab）', () => this.addChildNode()],
      ['+ 同级', '新增同级节点（快捷键 Enter）', () => this.addSiblingNode()],
      ['重命名', '双击或按 F2 直接在节点里改名', () => this.renameSelected()],
      ['↑', '上移', () => this.applyEdit(text => moveNode(text, this.selectedId, 'up'))],
      ['↓', '下移', () => this.applyEdit(text => moveNode(text, this.selectedId, 'down'))],
      ['删除', '删除节点及其内容（快捷键 Delete）', () => this.deleteSelected()],
    ];
    for (const [label, tip, handler] of actions) {
      const btn = bar.createEl('button', { text: label, title: tip, cls: 'mw-tool-btn' });
      btn.addEventListener('click', handler);
    }
    this.nodeActionsEl = bar;
    this.updateNodeActions();
  }

  private updateNodeActions(): void {
    const bar = this.nodeActionsEl;
    if (!bar) return;
    const selected = this.tree && this.selectedId ? findNode(this.tree, this.selectedId) : null;
    bar.toggleClass('visible', Boolean(selected) && this.editingNodeId === null);
  }

  /** 选中导图节点时，把对应的 Markdown 文档定位并高亮到该标题行 */
  private locateNodeInDocument(node: MindNode): void {
    if (!this.syncLocate) return;
    const file = this.currentFile;
    if (!file) return;
    const line = Math.max(0, node.lineStart);

    let target: MarkdownView | null = null;
    this.app.workspace.iterateAllLeaves(leaf => {
      if (target) return;
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === file.path) {
        target = view;
      }
    });
    if (target) {
      this.locateInEditor(target, line);
      return;
    }
    // 文档尚未打开时，在旁边分栏打开，避免盖住导图
    const leaf = this.app.workspace.getLeaf('split', 'vertical');
    void leaf.openFile(file, { active: false }).then(() => {
      const view = leaf.view;
      if (view instanceof MarkdownView) this.locateInEditor(view, line);
    });
  }

  private locateInEditor(view: MarkdownView, line: number): void {
    const editor = view.editor;
    const safeLine = Math.min(line, Math.max(0, editor.lastLine()));
    const from = { line: safeLine, ch: 0 };
    const to = { line: safeLine, ch: editor.getLine(safeLine).length };
    // 定位并选中整行；不调用 focus，焦点留在导图以免误改文档
    if (to.ch > 0) {
      editor.setSelection(from, to);
    } else {
      editor.setCursor(from);
    }
    editor.scrollIntoView({ from, to }, true);
    this.flashLine(view, safeLine, editor.getLine(safeLine));
  }

  private clearLineFlash(): void {
    for (const el of this.highlightedLines) {
      el.removeClass('mw-locate-line');
    }
    this.highlightedLines = [];
  }

  /** 按行号精确定位并加独立底色高亮，不依赖主题与焦点，常驻至下次定位或切换文件 */
  private flashLine(view: MarkdownView, line: number, text: string): void {
    this.clearLineFlash();
    const normalize = (value: string): string =>
      value.replace(/[\u200b-\u200f\ufeff]/g, '').replace(/^#{1,6}\s*/, '').trim();
    const wanted = normalize(text);

    const findLine = (): HTMLElement | null => {
      // 优先用 CodeMirror 自己的行号几何定位，避开 Live Preview 对标题符号的装饰差异
      const cm = (view.editor as unknown as {
        cm?: {
          state: { doc: { line: (n: number) => { from: number } } };
          lineBlockAt?: (pos: number) => { top: number };
          contentDOM?: HTMLElement;
        };
      }).cm;
      if (cm && typeof cm.lineBlockAt === 'function' && cm.contentDOM) {
        try {
          const block = cm.lineBlockAt(cm.state.doc.line(line + 1).from);
          const targetTop = cm.contentDOM.getBoundingClientRect().top + block.top;
          let best: HTMLElement | null = null;
          let bestDist = Number.POSITIVE_INFINITY;
          for (const el of Array.from(cm.contentDOM.querySelectorAll<HTMLElement>('.cm-line'))) {
            const dist = Math.abs(el.getBoundingClientRect().top - targetTop);
            if (dist < bestDist) {
              bestDist = dist;
              best = el;
            }
          }
          if (best && bestDist < 40) return best;
        } catch {
          // 无法取得几何信息时回退到文本匹配
        }
      }
      const candidates = Array.from(view.contentEl.querySelectorAll<HTMLElement>('.cm-line, .el-h, .el-p'));
      for (const el of candidates) {
        if (wanted && normalize(el.textContent ?? '') === wanted) return el;
      }
      for (const el of candidates) {
        if (wanted && normalize(el.textContent ?? '').includes(wanted)) return el;
      }
      return null;
    };

    const apply = (): void => {
      this.clearLineFlash();
      const el = findLine();
      if (!el) return;
      el.addClass('mw-locate-line');
      this.highlightedLines = [el];
    };
    apply();
    // 编辑器滚动或懒加载后行元素可能被重建，补两次重涂
    setTimeout(apply, 90);
    setTimeout(apply, 250);
  }

  private buildDetailsPanel(workspace: HTMLElement): void {
    const panel = workspace.createDiv({ cls: 'mw-details' });
    const header = panel.createDiv({ cls: 'mw-details-header' });
    header.createEl('strong', { text: '节点详情' });
    const close = header.createEl('button', { text: '✕', title: '关闭详情面板', cls: 'mw-details-close' });
    close.addEventListener('click', () => {
      this.detailsVisible = false;
      this.syncDetailsPanel();
    });

    const body = panel.createDiv({ cls: 'mw-details-body' });
    body.createDiv({ cls: 'mw-details-empty', text: '请选择一个节点' });

    const form = body.createDiv({ cls: 'mw-details-form' });
    form.hide();
    const titleRow = form.createDiv({ cls: 'mw-details-row' });
    titleRow.createEl('label', { text: '节点主题' });
    const titleText = titleRow.createDiv({ cls: 'mw-details-title' });
    const titleActions = form.createDiv({ cls: 'mw-details-actions' });
    const renameBtn = titleActions.createEl('button', { text: '改名', cls: 'mw-tool-btn' });
    renameBtn.addEventListener('click', () => this.renameSelected());

    const noteRow = form.createDiv({ cls: 'mw-details-row' });
    noteRow.createEl('label', { text: '节点备注' });
    const noteArea = noteRow.createEl('textarea', { cls: 'mw-details-note' });
    noteArea.placeholder = '标题下的正文会显示为备注，可直接在此修改';
    noteArea.rows = 6;
    const saveNote = noteRow.createEl('button', { text: '保存备注', cls: 'mw-tool-btn mod-cta' });
    saveNote.addEventListener('click', () => {
      const nodeId = this.selectedId;
      if (!nodeId) return;
      this.applyEdit(text => updateNodeNote(text, nodeId, noteArea.value));
      new Notice('备注已保存');
    });

    const imageRow = form.createDiv({ cls: 'mw-details-row' });
    const imageLabel = imageRow.createEl('label', { text: '节点图片' });
    const imageList = imageRow.createDiv({ cls: 'mw-detail-images' });
    imageLabel.hide();
    imageList.hide();
  }

  private syncDetailsPanel(): void {
    const panel = this.contentEl.querySelector<HTMLElement>('.mw-details');
    if (panel) panel.toggleClass('hidden', !this.detailsVisible);
    this.detailBtn?.toggleClass('active', this.detailsVisible);
    this.updateDetailsPanel();
  }

  private updateDetailsPanel(): void {
    const panel = this.contentEl.querySelector<HTMLElement>('.mw-details');
    if (!panel) return;
    const empty = panel.querySelector<HTMLElement>('.mw-details-empty');
    const form = panel.querySelector<HTMLElement>('.mw-details-form');
    const node = this.tree ? findNode(this.tree, this.selectedId) : null;
    if (!node) {
      empty?.show();
      form?.hide();
      return;
    }
    empty?.hide();
    form?.show();
    const titleEl = panel.querySelector<HTMLElement>('.mw-details-title');
    if (titleEl) titleEl.setText(node.title);
    const noteArea = panel.querySelector<HTMLTextAreaElement>('.mw-details-note');
    if (noteArea && document.activeElement !== noteArea) noteArea.value = node.note;

    const imageRow = panel.querySelector<HTMLElement>('.mw-detail-images')?.parentElement;
    const imageLabel = imageRow?.querySelector('label');
    const imageList = panel.querySelector<HTMLElement>('.mw-detail-images');
    if (!imageList) return;
    imageList.empty();
    if (node.images.length === 0) {
      imageLabel?.hide();
      imageList.hide();
      return;
    }
    imageLabel?.show();
    imageList.show();
    for (const image of node.images) {
      const url = this.resolveImageUrl(image.raw);
      const thumb = imageList.createDiv({ cls: 'mw-detail-thumb' });
      if (!url) {
        thumb.addClass('missing');
        thumb.setText('图片未找到');
        thumb.title = image.raw;
        continue;
      }
      const img = thumb.createEl('img', { attr: { src: url, alt: image.alt } });
      img.addEventListener('click', () => {
        new ImagePreviewModal(this.app, url, image.alt).open();
      });
    }
  }

  private resolveImageUrl(raw: string): string | null {
    if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
    const sourcePath = this.currentFile?.path ?? '';
    try {
      const linked = this.app.metadataCache.getFirstLinkpathDest(raw, sourcePath);
      if (linked) return this.app.vault.getResourcePath(linked);
    } catch {
      // 交由下方路径拼接兜底
    }
    const folder = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1) : '';
    const candidate = raw.startsWith('./') ? folder + raw.slice(2) : raw.startsWith('/') ? raw.slice(1) : folder + raw;
    const file = this.app.vault.getAbstractFileByPath(candidate);
    if (file instanceof TFile) return this.app.vault.getResourcePath(file);
    return null;
  }

  private bindCanvasEvents(viewport: HTMLElement, workspace: HTMLElement): void {
    let pointerDown = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origPanX = 0;
    let origPanY = 0;
    let suppressClick = false;

    this.startPanHandler = event => {
      if (event.button !== 0) return;
      pointerDown = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      origPanX = this.panX;
      origPanY = this.panY;
    };
    viewport.addEventListener('mousedown', event => {
      const target = event.target as HTMLElement;
      if (target.closest('.mw-details, button, textarea, input')) return;
      this.startPanHandler?.(event);
    });
    this.mouseMoveHandler = event => {
      if (!pointerDown) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      if (!moved) {
        moved = true;
        viewport.addClass('dragging');
      }
      this.panX = origPanX + dx;
      this.panY = origPanY + dy;
      this.applyTransform();
    };
    this.mouseUpHandler = () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (moved) {
        suppressClick = true;
        viewport.removeClass('dragging');
      }
    };
    viewport.addEventListener(
      'click',
      event => {
        if (!suppressClick) return;
        suppressClick = false;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );
    window.addEventListener('mousemove', this.mouseMoveHandler);
    window.addEventListener('mouseup', this.mouseUpHandler);
    this.register(() => {
      viewport.removeClass('dragging');
    });

    const hoverNote = workspace.querySelector<HTMLElement>('.mw-hover-note');
    if (hoverNote) {
      workspace.addEventListener('mouseleave', () => hoverNote.removeClass('visible'));
    }
    this.registerDomEvent(window, 'resize', () => {
      if (!this.panReady) this.centerView();
    });
  }

  private handleWheel(event: WheelEvent): void {
    if (event.shiftKey) {
      this.panX -= event.deltaY + event.deltaX;
      this.applyTransform();
      event.preventDefault();
      return;
    }
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.setZoom(this.zoom * factor, event.clientX, event.clientY);
  }

  private setZoom(nextZoom: number, clientX?: number, clientY?: number): void {
    const viewport = this.contentEl.querySelector<HTMLElement>('.mw-viewport');
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const vx = clientX !== undefined ? clientX - rect.left : rect.width / 2;
    const vy = clientY !== undefined ? clientY - rect.top : rect.height / 2;
    const next = zoomAtTransform(
      { zoom: this.zoom, panX: this.panX, panY: this.panY },
      nextZoom,
      vx,
      vy,
      MIN_ZOOM,
      MAX_ZOOM,
    );
    this.zoom = next.zoom;
    this.panX = next.panX;
    this.panY = next.panY;
    this.applyTransform();
  }

  private applyTransform(): void {
    const stage = this.contentEl.querySelector<HTMLElement>('.mw-stage');
    if (stage) {
      stage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    }
    const label = this.contentEl.querySelector<HTMLElement>('.mw-zoom-label');
    if (label) label.setText(`${Math.round(this.zoom * 100)}%`);
  }

  /** 把导图放到视口中间；forceZoom 为 true 时同时缩放到完整可见 */
  private centerView(forceZoom = false): void {
    const viewport = this.contentEl.querySelector<HTMLElement>('.mw-viewport');
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    let zoom = this.zoom;
    if (forceZoom) {
      const scale = Math.min(
        (rect.width - 40) / this.layoutWidth,
        (rect.height - 40) / this.layoutHeight,
        1,
      );
      zoom = Math.max(MIN_ZOOM, scale);
    }
    const next = centerViewTransform(
      rect.width,
      rect.height,
      this.layoutWidth,
      this.layoutHeight,
      zoom,
    );
    this.zoom = next.zoom;
    this.panX = next.panX;
    this.panY = next.panY;
    this.applyTransform();
    this.panReady = true;
  }

  private fitToView(): void {
    this.centerView(true);
  }

  private getFoldState(): FoldState {
    return {
      maxDepth: this.maxDepth,
      collapsed: this.collapsedIds,
      expanded: this.expandedIds,
    };
  }

  private setMaxDepth(depth: number): void {
    this.maxDepth = depth;
    this.collapsedIds.clear();
    this.expandedIds.clear();
    this.updateLevelButtons();
    void this.render();
  }

  private updateLevelButtons(): void {
    this.contentEl.querySelectorAll<HTMLElement>('.mw-level-btn').forEach(btn => {
      const value = btn.dataset.level;
      const active = value === 'all'
        ? this.maxDepth === Number.POSITIVE_INFINITY
        : Number(value) === this.maxDepth;
      btn.toggleClass('active', active);
    });
  }

  private async render(): Promise<void> {
    // 正在节点内输入时重绘会清掉输入框，先跳过
    if (this.editingNodeId !== null) return;
    const file = this.currentFile;
    const titleEl = this.contentEl.querySelector('.mw-toolbar-title');
    if (!file) {
      const stage = this.contentEl.querySelector('.mw-stage');
      if (stage) stage.setText('请先打开一篇 Markdown 笔记');
      return;
    }
    if (titleEl) titleEl.setText(`思维导图 · ${file.basename}`);

    let text: string;
    try {
      text = await this.app.vault.read(file);
    } catch {
      return;
    }
    this.tree = parseMarkdownToTree(text, file.basename);
    if (this.selectedId && !findNode(this.tree, this.selectedId)) {
      this.selectedId = '';
    }
    const visible = filterVisibleTree(this.tree, this.getFoldState());
    this.drawStage(visible, this.tree);
    this.updateDetailsPanel();
    this.updateLevelButtons();
    this.updateNodeActions();
  }

  private drawStage(root: MindNode, fullTree: MindNode): void {
    const stage = this.contentEl.querySelector<HTMLElement>('.mw-stage');
    if (!stage) return;
    stage.empty();
    const workspace = this.contentEl.querySelector<HTMLElement>('.mw-workspace');
    const viewport = this.contentEl.querySelector<HTMLElement>('.mw-viewport');
    const hoverNote = this.contentEl.querySelector<HTMLElement>('.mw-hover-note');
    stage.ondragstart = event => event.preventDefault();
    if (hoverNote) hoverNote.removeClass('visible');

    const layout = computeLayout(root);
    const boxes: LayoutBox[] = layout.boxes;
    const edges = layout.edges;
    this.layoutWidth = layout.width;
    this.layoutHeight = layout.height;
    stage.style.width = `${this.layoutWidth}px`;
    stage.style.height = `${this.layoutHeight}px`;
    if (!this.panReady) {
      this.centerView();
    } else {
      this.applyTransform();
    }

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'mw-edges');
    svg.setAttribute('width', String(this.layoutWidth));
    svg.setAttribute('height', String(this.layoutHeight));
    for (const edge of edges) {
      const path = document.createElementNS(ns, 'path');
      const x1 = edge.from.x + edge.from.w + 4;
      const y1 = edge.from.y;
      const x2 = edge.to.x;
      const y2 = edge.to.y;
      const mid = (x1 + x2) / 2;
      path.setAttribute('d', `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`);
      path.setAttribute('class', 'mw-edge');
      svg.appendChild(path);
    }
    stage.appendChild(svg);

    for (const box of boxes) {
      const el = stage.createDiv({ cls: `mw-node level-${Math.min(box.node.level, 5)}` });
      if (box.node.id === this.selectedId) el.addClass('selected');
      el.dataset.nodeId = box.node.id;
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y - box.h / 2}px`;
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;

      const title = el.createDiv({ cls: 'mw-node-title' });
      title.setText(box.node.title);
      const meta = el.createDiv({ cls: 'mw-node-meta' });
      if (box.node.note) meta.createSpan({ text: '📝', title: '含备注' });
      if (box.node.images.length > 0) {
        meta.createSpan({ text: `🖼 ${box.node.images.length}`, title: '含图片' });
      }

      el.addEventListener('click', event => {
        event.stopPropagation();
        if (this.suppressNodeClick) {
          this.suppressNodeClick = false;
          return;
        }
        this.selectedId = box.node.id;
        stage.querySelectorAll('.mw-node.selected').forEach(item => item.removeClass('selected'));
        el.addClass('selected');
        this.updateDetailsPanel();
        this.updateNodeActions();
        this.locateNodeInDocument(box.node);
      });
      el.addEventListener('dblclick', event => {
        event.stopPropagation();
        if (box.node.level === 0) return;
        this.beginInlineEdit(box.node.id);
      });
      el.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        this.showNodeMenu(event, box.node.id);
      });
      el.addEventListener('mousedown', event => {
        if (event.button !== 0 || this.editingNodeId !== null) return;
        event.stopPropagation();
        event.preventDefault();
        if (event.altKey) {
          this.startPanHandler?.(event);
          return;
        }
        this.beginNodeDrag(event, box.node.id, box.node.title, boxes, stage, viewport);
      });
      el.addEventListener('mouseenter', () => {
        if (!hoverNote || !box.node.note) return;
        if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
        const preview = box.node.note
          .replace(/!\[\[[^\]]+\]\]/g, '[图片]')
          .replace(/!\[[^\]]*\]\([^)]+\)/g, '[图片]')
          .replace(/[#*`>]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!preview) return;
        this.hoverTimer = window.setTimeout(() => {
          hoverNote.setText(preview.length > 180 ? preview.slice(0, 180) + '…' : preview);
          const left = this.panX + (box.x + box.w + 12) * this.zoom;
          const top = this.panY + (box.y + 20) * this.zoom;
          const maxLeft = Math.max(0, (workspace?.clientWidth ?? 1000) - 270);
          const maxTop = Math.max(0, (workspace?.clientHeight ?? 600) - 90);
          hoverNote.style.left = `${Math.max(0, Math.min(left, maxLeft))}px`;
          hoverNote.style.top = `${Math.max(0, Math.min(top, maxTop))}px`;
          hoverNote.addClass('visible');
        }, 300);
      });
      el.addEventListener('mouseleave', () => {
        if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
        hoverNote?.removeClass('visible');
      });

      // 折叠/展开小圆点：只影响当前节点这一支
      const full = findNode(fullTree, box.node.id);
      const foldState = this.getFoldState();
      const childrenShown = full ? areChildrenVisible(full, box.node.level, foldState) : false;
      if (full && full.children.length > 0) {
        const toggle = el.createSpan({
          text: childrenShown ? '−' : '+',
          cls: 'mw-expander',
          title: childrenShown ? '收起子节点' : '展开子节点',
        });
        toggle.addEventListener('mousedown', event => event.stopPropagation());
        toggle.addEventListener('dblclick', event => event.stopPropagation());
        toggle.addEventListener('click', event => {
          event.stopPropagation();
          if (childrenShown) {
            this.collapsedIds.add(box.node.id);
            this.expandedIds.delete(box.node.id);
          } else {
            this.expandedIds.add(box.node.id);
            this.collapsedIds.delete(box.node.id);
          }
          void this.render();
        });
      }
    }
  }

  /** 直接在节点内部改名字，Enter 保存、Esc 取消，不再弹窗 */
  private beginInlineEdit(nodeId: string, isNew = false): void {
    const root = this.tree;
    const node = root ? findNode(root, nodeId) : null;
    if (!node || node.level === 0) return;
    this.selectedId = nodeId;
    this.editingNodeId = nodeId;

    const stage = this.contentEl.querySelector<HTMLElement>('.mw-stage');
    const el = stage?.querySelector<HTMLElement>(`.mw-node[data-node-id="${nodeId}"]`);
    const titleEl = el?.querySelector<HTMLElement>('.mw-node-title');
    if (!el || !titleEl) {
      this.editingNodeId = null;
      return;
    }
    stage?.querySelectorAll('.mw-node.selected').forEach(item => item.removeClass('selected'));
    const prevWidth = el.style.width;
    const prevHeight = el.style.height;
    el.style.width = '';
    el.style.height = '';
    el.addClass('selected', 'editing');
    this.updateDetailsPanel();
    this.updateNodeActions();

    const originalTitle = node.title;
    const input = el.createEl('textarea', {
      cls: 'mw-node-input',
      attr: { 'aria-label': '编辑节点名称', rows: '4', cols: '30' },
    });
    input.value = originalTitle;
    titleEl.hide();
    const openedAt = Date.now();
    let settled = false;
    let composing = false;

    // 输入框默认比节点大，字多时自动变宽、增高，避免挤在一行里
    const resizeInput = (): void => {
      const units = Array.from(input.value || '').reduce(
        (sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 2 : 1),
        0,
      );
      const wide = units > 110;
      input.toggleClass('wide', wide);
      const perLine = wide ? 62 : 40;
      input.rows = Math.max(4, Math.min(20, Math.ceil(units / perLine) + 1));
    };
    resizeInput();
    input.addEventListener('input', resizeInput);

    const finish = (save: boolean): void => {
      if (settled) return;
      settled = true;
      this.editingNodeId = null;
      input.remove();
      titleEl.show();
      el.removeClass('editing');
      el.style.width = prevWidth;
      el.style.height = prevHeight;
      this.updateNodeActions();
      if (!save && isNew) {
        // 取消新增：把刚插入的占位节点删掉
        this.applyEdit(text => deleteNode(text, nodeId));
        return;
      }
      const value = (input.value || '').replace(/\s+/g, ' ').trim() || originalTitle;
      if (save && value !== originalTitle) {
        this.applyEdit(text => renameNode(text, nodeId, value));
      } else {
        void this.render();
      }
    };

    input.addEventListener('mousedown', event => event.stopPropagation());
    input.addEventListener('dblclick', event => event.stopPropagation());
    input.addEventListener('click', event => event.stopPropagation());
    input.addEventListener('contextmenu', event => event.stopPropagation());
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => {
      composing = false;
      if (!settled && document.activeElement !== input) finish(true);
    });
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (composing || event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => {
      // 刚弹出的新增输入框可能被 Obsidian 抢占焦点，短暂忽略，避免还没打字就保存
      if (isNew && Date.now() - openedAt < 150) {
        input.focus();
        input.select();
        return;
      }
      if (!composing) finish(true);
    });
    if (isNew) this.ensureNodeInView(el);
    input.focus();
    input.select();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!settled && document.activeElement !== input) {
          input.focus();
          input.select();
        }
      });
    }
  }

  /** 新增节点后把它拉回可视范围，避免编辑框出现在屏幕外 */
  private ensureNodeInView(el: HTMLElement): void {
    const viewport = this.contentEl.querySelector<HTMLElement>('.mw-viewport');
    if (!viewport || typeof viewport.getBoundingClientRect !== 'function') return;
    const rect = viewport.getBoundingClientRect();
    const viewW = rect.width || viewport.clientWidth;
    const viewH = rect.height || viewport.clientHeight;
    if (!viewW || !viewH) return;
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const w = el.offsetWidth || parseFloat(el.style.width) || 300;
    const h = el.offsetHeight || parseFloat(el.style.height) || 80;
    const margin = 24;
    const screenLeft = this.panX + left * this.zoom;
    const screenRight = screenLeft + w * this.zoom;
    const screenTop = this.panY + top * this.zoom;
    const screenBottom = screenTop + h * this.zoom;
    let dx = 0;
    let dy = 0;
    if (screenLeft < margin) dx = margin - screenLeft;
    else if (screenRight > viewW - margin) dx = viewW - margin - screenRight;
    if (screenTop < margin) dy = margin - screenTop;
    else if (screenBottom > viewH - margin) dy = viewH - margin - screenBottom;
    if (dx || dy) {
      this.panX += dx;
      this.panY += dy;
      this.applyTransform();
    }
  }

  /** 先插入占位标题，再让新节点进入行内输入状态 */
  private async insertPlaceholder(transform: (text: string) => string): Promise<string | null> {
    const file = this.currentFile;
    if (!file) {
      new Notice('请先打开一篇 Markdown 笔记');
      return null;
    }
    const before = await this.app.vault.read(file);
    const after = transform(before);
    if (after === before) return null;
    const newId = findAddedNodeId(before, after);
    await this.writeAndRender(file, after);
    return newId;
  }

  /** 只单独展开这一支让新节点露出来，不改动全局展开层级 */
  private revealNode(nodeId: string): void {
    this.expandedIds.add(nodeId);
    this.collapsedIds.delete(nodeId);
  }

  private renameSelected(): void {
    const root = this.tree;
    const node = root ? findNode(root, this.selectedId) : null;
    if (!node || node.level === 0) {
      new Notice('请先选中一个标题节点（双击节点也可改名）');
      return;
    }
    this.beginInlineEdit(node.id);
  }

  private async addChildNode(): Promise<void> {
    const root = this.tree;
    const parent = root ? findNode(root, this.selectedId) : null;
    if (!parent) {
      new Notice('请先选中一个节点');
      return;
    }
    this.revealNode(parent.id);
    const newId = await this.insertPlaceholder(text => insertChildNode(text, parent.id, '新节点'));
    if (newId) this.beginInlineEdit(newId, true);
  }

  private async addSiblingNode(): Promise<void> {
    const root = this.tree;
    const node = root ? findNode(root, this.selectedId) : null;
    if (!node) {
      new Notice('请先选中一个节点');
      return;
    }
    if (node.level > 0) {
      const parentId = node.id.slice(0, node.id.lastIndexOf('.'));
      this.revealNode(parentId);
    }
    const newId = await this.insertPlaceholder(text => insertSiblingNode(text, node.id, '新节点'));
    if (newId) this.beginInlineEdit(newId, true);
  }

  private showNodeMenu(event: MouseEvent, nodeId: string): void {
    this.selectedId = nodeId;
    const stage = this.contentEl.querySelector<HTMLElement>('.mw-stage');
    stage?.querySelectorAll('.mw-node.selected').forEach(item => item.removeClass('selected'));
    const el = stage?.querySelector<HTMLElement>(`.mw-node[data-node-id="${nodeId}"]`);
    el?.addClass('selected');
    this.updateDetailsPanel();

    const menu = new Menu();
    menu.addItem(item => item.setTitle('新增子节点').setIcon('plus').onClick(() => this.addChildNode()));
    menu.addItem(item => item.setTitle('新增同级节点').setIcon('plus').onClick(() => this.addSiblingNode()));
    menu.addItem(item => item.setTitle('重命名').setIcon('pencil').onClick(() => this.renameSelected()));
    menu.addItem(item => item.setTitle('上移').setIcon('arrow-up').onClick(() => {
      this.applyEdit(text => moveNode(text, nodeId, 'up'));
    }));
    menu.addItem(item => item.setTitle('下移').setIcon('arrow-down').onClick(() => {
      this.applyEdit(text => moveNode(text, nodeId, 'down'));
    }));
    menu.addItem(item => item.setTitle('删除节点及其内容').setIcon('trash').onClick(() => {
      this.applyEdit(text => deleteNode(text, nodeId));
    }));
    menu.showAtMouseEvent(event);
  }

  /** 按住节点拖动到另一节点上：落点上半部=排在其前，下半部=排在其后，中间=成为其子节点 */
  private beginNodeDrag(
    event: MouseEvent,
    nodeId: string,
    title: string,
    boxes: LayoutBox[],
    stage: HTMLElement,
    viewport: HTMLElement | null,
  ): void {
    if (this.editingNodeId !== null) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    let ghost: HTMLElement | null = null;
    let dropEl: HTMLElement | null = null;
    let dropPos: 'before' | 'after' | 'child' = 'child';

    const clearDrop = (): void => {
      dropEl?.classList.remove('mw-drop-before', 'mw-drop-after', 'mw-drop-child');
      dropEl = null;
    };
    const onMove = (moveEvent: MouseEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) < 6) return;
      if (!dragging) {
        dragging = true;
        this.suppressNodeClick = true;
        ghost = document.createElement('div');
        ghost.className = 'mw-drag-ghost';
        ghost.textContent = title;
        document.body.appendChild(ghost);
        document.body.classList.add('mw-node-dragging');
      }
      if (ghost) {
        ghost.style.left = `${moveEvent.clientX + 12}px`;
        ghost.style.top = `${moveEvent.clientY + 12}px`;
      }
      clearDrop();
      if (nodeId === '' || !viewport) return;
      // 按画布坐标反推落点，避免详情面板、提示气泡等覆盖层挡住鼠标命中
      const rect = viewport.getBoundingClientRect();
      const contentX = (moveEvent.clientX - rect.left - this.panX) / this.zoom;
      const contentY = (moveEvent.clientY - rect.top - this.panY) / this.zoom;
      const hit = boxes.find(
        box =>
          contentX >= box.x - 6 &&
          contentX <= box.x + box.w + 6 &&
          contentY >= box.y - box.h / 2 - 6 &&
          contentY <= box.y + box.h / 2 + 6,
      );
      if (hit && hit.node.id !== nodeId) {
        const target = stage.querySelector<HTMLElement>(`.mw-node[data-node-id="${hit.node.id}"]`);
        if (target) {
          const ratio = (contentY - (hit.y - hit.h / 2)) / Math.max(1, hit.h);
          dropPos = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'child';
          dropEl = target;
          target.classList.add(`mw-drop-${dropPos}`);
        }
      }
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.classList.remove('mw-node-dragging');
      ghost?.remove();
      // 先取落点再清理高亮，否则清空后判断落点会永远 false
      const targetId = dragging && dropEl?.dataset.nodeId ? dropEl.dataset.nodeId : null;
      const pos = dropPos;
      clearDrop();
      if (!targetId || targetId === nodeId || targetId.startsWith(`${nodeId}.`)) return;
      // 拖成子节点时先展开目标分支，让刚放进去的子节点立刻可见
      if (pos === 'child') this.revealNode(targetId);
      this.applyEdit(text => relocateNode(text, nodeId, targetId, pos), () => {
        this.focusMovedNode(targetId, pos, title);
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  private deleteSelected(): void {
    const root = this.tree;
    const node = root ? findNode(root, this.selectedId) : null;
    if (!node || node.level === 0) {
      new Notice('请先选中要删除的标题节点');
      return;
    }
    this.applyEdit(text => deleteNode(text, node.id));
  }

  /** 拖拽后选中并定位被移动的节点，让改动一眼可见 */
  private focusMovedNode(targetId: string, pos: 'before' | 'after' | 'child', title: string): void {
    const root = this.tree;
    if (!root) return;
    const target = findNode(root, targetId);
    if (!target) return;
    const effective: 'before' | 'after' | 'child' =
      pos === 'child' || target.level === 0 ? 'child' : pos;
    let moved: MindNode | null = null;
    if (effective === 'child') {
      moved = [...target.children].reverse().find(node => node.title === title) ?? null;
    } else {
      const walk = (node: MindNode): MindNode | null => {
        for (let i = 0; i < node.children.length; i++) {
          if (node.children[i].id === targetId) {
            return node.children[i + (pos === 'after' ? 1 : -1)] ?? null;
          }
          const found = walk(node.children[i]);
          if (found) return found;
        }
        return null;
      };
      moved = walk(root);
    }
    if (!moved) return;
    this.selectedId = moved.id;
    const el = this.contentEl.querySelector<HTMLElement>(`.mw-node[data-node-id="${moved.id}"]`);
    if (el) {
      el.addClass('selected');
      this.ensureNodeInView(el);
    }
    this.updateDetailsPanel();
    this.updateNodeActions();
  }

  private applyEdit(transform: (text: string) => string, afterRender?: () => void): void {
    const file = this.currentFile;
    if (!file) {
      new Notice('请先打开一篇 Markdown 笔记');
      return;
    }
    void (async () => {
      const before = await this.app.vault.read(file);
      const after = transform(before);
      if (after === before) {
        new Notice('没有可执行的改动');
        return;
      }
      await this.writeAndRender(file, after);
      afterRender?.();
    })();
  }

  /** 插件自己写回文件时只重绘一次，避免重复渲染打断行内编辑 */
  private async writeAndRender(file: TFile, after: string): Promise<void> {
    this.suppressModifyRender = true;
    try {
      await this.app.vault.modify(file, after);
      await this.render();
    } finally {
      this.suppressModifyRender = false;
    }
  }
}
