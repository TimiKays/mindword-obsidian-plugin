/**
 * Markdown 正文 ⇄ 思维导图节点树 的双向转换。
 * 标题（# ~ ######）与无序/有序列表项（- * + / 1.）都可作为节点，
 * 普通段落作为节点备注；节点图标直接存在标题/列表行开头，保证写回后仍是标准 Markdown。
 * 纯函数，不依赖 Obsidian API，方便单独测试。
 */

import { ALL_ICONS } from './icons';

export interface ImageRef {
  /** 图片路径或链接，交给 Obsidian 解析 */
  raw: string;
  /** 显示名称（可选） */
  alt: string;
}

export interface MindNode {
  /** 同级序号路径，如 "0"、"0.1"；根节点为 "" */
  id: string;
  /** 去掉图标后的节点文字 */
  title: string;
  /** 结构层级：根为 0，标题 1~6，列表 = 父节点 level + 1（用于收起与树比较） */
  level: number;
  /** 标题节点或列表节点 */
  kind: 'heading' | 'list';
  /** 列表缩进空格数；标题节点为 0 */
  indent: number;
  /** 是否有序列表 */
  ordered: boolean;
  /** 原始列表符号，如 '-'、'*'、'+'、'1.' */
  marker: string;
  /** 行首图标表情，空串表示无图标 */
  icon: string;
  /** 所在行索引（含） */
  lineStart: number;
  /** 所在块结束行索引（不含），包含正文与子节点 */
  lineEnd: number;
  /** 该节点下、第一个子节点之前的直属正文，作为节点备注 */
  note: string;
  /** 备注中引用的图片 */
  images: ImageRef[];
  children: MindNode[];
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const LIST_RE = /^(\s*)([-*+]|\d+\.)\s+(.+?)\s*$/;
const FENCE_RE = /^\s*(```+|~~~+)/;
const WIKI_IMAGE_RE = /!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;
const SORTED_ICONS = ALL_ICONS.map(item => item.emoji).sort((a, b) => b.length - a.length);

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function joinLines(lines: string[], text: string): string {
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

function cleanTitle(title: string): string {
  return title.replace(/[\r\n]+/g, ' ').replace(/^\s*#+\s*/, '').trim() || '未命名节点';
}

/** 从行文字中分离行首图标与正文 */
function splitIcon(raw: string): { icon: string; title: string } {
  for (const icon of SORTED_ICONS) {
    if (raw.startsWith(`${icon} `)) return { icon, title: raw.slice(icon.length + 1).trim() };
    if (raw.startsWith(`${icon}\u00a0`)) return { icon, title: raw.slice(icon.length + 1).trim() };
  }
  return { icon: '', title: raw.trim() };
}

function formatTitle(icon: string, title: string): string {
  return `${icon ? `${icon} ` : ''}${cleanTitle(title)}`;
}

function nodeLine(node: MindNode, title: string, icon = node.icon): string {
  if (node.kind === 'list') {
    const marker = node.ordered ? (/\d+\./.test(node.marker) ? node.marker : '1.') : node.marker || '-';
    return `${' '.repeat(node.indent)}${marker} ${formatTitle(icon, title)}`;
  }
  return `${'#'.repeat(Math.min(6, Math.max(1, node.level)))} ${formatTitle(icon, title)}`;
}

/** 提取备注中的图片引用，同时支持 Obsidian 内链与标准 Markdown 图片 */
export function extractImageRefs(note: string): ImageRef[] {
  const images: ImageRef[] = [];
  const seen = new Set<string>();
  const add = (raw: string, alt: string) => {
    const clean = raw.trim().replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '').split('#')[0].trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    images.push({ raw: clean, alt: alt.trim() });
  };

  let match: RegExpExecArray | null;
  WIKI_IMAGE_RE.lastIndex = 0;
  while ((match = WIKI_IMAGE_RE.exec(note)) !== null) {
    add(match[1], match[2] || match[1].split('/').pop() || '图片');
  }
  MD_IMAGE_RE.lastIndex = 0;
  while ((match = MD_IMAGE_RE.exec(note)) !== null) {
    add(match[2], match[1] || match[2].split('/').pop() || '图片');
  }
  return images;
}

/** 解析 Markdown 标题与列表，跳过代码块内的标记行，并提取每个节点的备注与图片 */
export function parseMarkdownToTree(text: string, rootTitle = '思维导图'): MindNode {
  const lines = splitLines(text);
  const root: MindNode = {
    id: '',
    title: rootTitle,
    level: 0,
    kind: 'heading',
    indent: 0,
    ordered: false,
    marker: '',
    icon: '',
    lineStart: 0,
    lineEnd: lines.length,
    note: '',
    images: [],
    children: [],
  };
  const stack: MindNode[] = [root];
  const openNodes: MindNode[] = [root];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE_RE.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
      } else if (fence[1][0] === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const headingMatch = HEADING_RE.exec(line);
    const listMatch = headingMatch ? null : LIST_RE.exec(line);
    if (!headingMatch && !listMatch) continue;

    let kind: 'heading' | 'list';
    let level: number;
    let indent = 0;
    if (headingMatch) {
      kind = 'heading';
      level = headingMatch[1].length;
      while (stack.length > 1 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
    } else {
      kind = 'list';
      indent = listMatch![1].replace(/\t/g, '  ').length;
      while (
        stack.length > 1 &&
        stack[stack.length - 1].kind === 'list' &&
        stack[stack.length - 1].indent >= indent
      ) {
        stack.pop();
      }
      level = stack[stack.length - 1].level + 1;
    }

    while (openNodes.length > 1 && openNodes[openNodes.length - 1].level >= level) {
      openNodes.pop()!.lineEnd = i;
    }

    const parent = stack[stack.length - 1];
    const rawTitle = headingMatch ? headingMatch[2] : listMatch![3];
    const { icon, title } = splitIcon(rawTitle.trim());
    const marker = headingMatch ? '' : listMatch![2];
    const node: MindNode = {
      id: parent.id ? `${parent.id}.${parent.children.length}` : `${parent.children.length}`,
      title,
      level,
      kind,
      indent,
      ordered: kind === 'list' && /^\d+\./.test(marker),
      marker,
      icon,
      lineStart: i,
      lineEnd: lines.length,
      note: '',
      images: [],
      children: [],
    };
    parent.children.push(node);
    stack.push(node);
    openNodes.push(node);
  }
  while (openNodes.length > 1) {
    openNodes.pop()!.lineEnd = lines.length;
  }

  // 每个节点的直属正文（到第一个子节点之前）作为备注
  const fillNotes = (node: MindNode): void => {
    const bodyStart = node.level === 0 ? 0 : node.lineStart + 1;
    const bodyEnd = node.children.length > 0 ? node.children[0].lineStart : node.lineEnd;
    let bodyLines = lines.slice(bodyStart, bodyEnd);
    if (node.kind === 'list') {
      const strip = ' '.repeat(node.indent + 2);
      bodyLines = bodyLines.map(line =>
        line.startsWith(strip) ? line.slice(strip.length) : line.trim() === '' ? '' : line,
      );
    }
    const note = bodyLines.join('\n').trim();
    node.note = note;
    node.images = extractImageRefs(note);
    for (const child of node.children) fillNotes(child);
  };
  fillNotes(root);

  return root;
}

export interface FoldState {
  /** 一键收起到的层级，Infinity 表示全部展开 */
  maxDepth: number;
  /** 用户单独收起的节点（覆盖 maxDepth） */
  collapsed: ReadonlySet<string>;
  /** 用户单独展开的节点（覆盖 maxDepth） */
  expanded: ReadonlySet<string>;
}

/** 判断某个节点的子节点当前是否可见；节点自身始终可见 */
export function areChildrenVisible(node: MindNode, depth: number, state: FoldState): boolean {
  if (state.collapsed.has(node.id)) return false;
  if (state.expanded.has(node.id)) return true;
  return depth < state.maxDepth;
}

/** 按折叠状态裁剪出可见节点树，节点自身始终保留 */
export function filterVisibleTree(root: MindNode, state: FoldState): MindNode {
  const clone = (node: MindNode, depth: number): MindNode => ({
    ...node,
    children: areChildrenVisible(node, depth, state)
      ? node.children.map(child => clone(child, depth + 1))
      : [],
  });
  return clone(root, 0);
}

export function findNode(root: MindNode, id: string): MindNode | null {
  if (id === '') return root;
  const walk = (node: MindNode): MindNode | null => {
    for (const child of node.children) {
      if (child.id === id) return child;
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  return walk(root);
}

/** 查找某个节点的父节点；根节点或找不到时返回 null */
export function findParent(root: MindNode, id: string): MindNode | null {
  const walk = (node: MindNode): MindNode | null => {
    for (const child of node.children) {
      if (child.id === id) return node;
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  return walk(root);
}

/** 重命名节点行，正文与子节点保持原样，图标与列表符号原样保留 */
export function renameNode(text: string, nodeId: string, newTitle: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;
  const lines = splitLines(text);
  lines[node.lineStart] = nodeLine(node, newTitle);
  return joinLines(lines, text);
}

/** 设置或清除节点图标（icon 为空串表示清除） */
export function setNodeIcon(text: string, nodeId: string, icon: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;
  const lines = splitLines(text);
  lines[node.lineStart] = nodeLine(node, node.title, icon);
  return joinLines(lines, text);
}

/** 在父节点末尾插入一个子节点；标题节点生成下一级标题，列表节点生成缩进子列表 */
export function insertChildNode(text: string, parentId: string, title: string): string {
  const root = parseMarkdownToTree(text);
  const parent = findNode(root, parentId);
  if (!parent) return text;

  const lines = splitLines(text);
  let insertAt = parent.lineEnd;
  while (insertAt > parent.lineStart && lines[insertAt - 1].trim() === '') {
    insertAt--;
  }
  const newLine =
    parent.kind === 'list'
      ? `${' '.repeat(parent.indent + 2)}${parent.ordered ? '1.' : parent.marker || '-'} ${cleanTitle(title)}`
      : `${'#'.repeat(Math.min(parent.level + 1, 6))} ${cleanTitle(title)}`;
  lines.splice(insertAt, 0, newLine);
  return joinLines(lines, text);
}

/** 删除节点及其整个块（含正文和子节点） */
export function deleteNode(text: string, nodeId: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;
  const lines = splitLines(text);
  lines.splice(node.lineStart, node.lineEnd - node.lineStart);
  return joinLines(lines, text);
}

/** 同级上移或下移，交换两个相邻节点块 */
export function moveNode(text: string, nodeId: string, direction: 'up' | 'down'): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;

  const parent = findParent(root, node.id);
  if (!parent) return text;
  const index = parent.children.findIndex(child => child.id === node.id);
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= parent.children.length) return text;

  const first = direction === 'up' ? parent.children[targetIndex] : node;
  const second = direction === 'up' ? node : parent.children[targetIndex];
  const lines = splitLines(text);
  const blockFirst = lines.slice(first.lineStart, first.lineEnd);
  const blockSecond = lines.slice(second.lineStart, second.lineEnd);
  lines.splice(first.lineStart, second.lineEnd - first.lineStart, ...blockSecond, ...blockFirst);
  return joinLines(lines, text);
}

/** 在当前节点之后插入同级行 */
export function insertSiblingNode(text: string, nodeId: string, title: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node) return text;
  const lines = splitLines(text);
  let insertAt = node.level === 0 ? lines.length : node.lineEnd;
  while (insertAt > node.lineStart && lines[insertAt - 1].trim() === '') insertAt--;
  let newLine: string;
  if (node.kind === 'list') {
    const marker = node.ordered
      ? `${(Number.parseInt(node.marker, 10) || 1) + 1}.`
      : node.marker || '-';
    newLine = `${' '.repeat(node.indent)}${marker} ${cleanTitle(title)}`;
  } else {
    const level = node.level === 0 ? 1 : Math.min(node.level, 6);
    newLine = `${'#'.repeat(level)} ${cleanTitle(title)}`;
  }
  lines.splice(insertAt, 0, newLine);
  return joinLines(lines, text);
}

interface TargetForm {
  kind: 'heading' | 'list';
  level: number;
  indent: number;
  marker: string;
}

/** 按目标父节点决定被拖动节点应变成标题还是列表、以及层级/缩进 */
function formForParent(parent: MindNode): TargetForm {
  if (parent.id === '') return { kind: 'heading', level: 1, indent: 0, marker: '' };
  if (parent.kind === 'list') {
    return {
      kind: 'list',
      level: parent.level + 1,
      indent: parent.indent + 2,
      marker: parent.ordered ? '1.' : parent.marker || '-',
    };
  }
  if (parent.level < 6) {
    return { kind: 'heading', level: parent.level + 1, indent: 0, marker: '' };
  }
  return { kind: 'list', level: parent.level + 1, indent: 0, marker: '-' };
}

/** 把整个节点块改用目标形式书写，同时尽量保留正文、代码块与图标 */
function convertBlock(
  block: string[],
  source: MindNode,
  form: TargetForm,
): string[] {
  let inFence = false;
  return block.map(line => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const heading = HEADING_RE.exec(line);
    if (heading) {
      if (form.kind === 'heading') {
        const delta = form.level - source.level;
        const level = Math.min(6, Math.max(1, heading[1].length + delta));
        return `${'#'.repeat(level)} ${heading[2]}`;
      }
      const relative = Math.max(0, heading[1].length - source.level);
      const indent = form.indent + relative * 2;
      const marker = relative === 0 ? form.marker : '-';
      return `${' '.repeat(indent)}${marker} ${heading[2]}`;
    }
    const list = LIST_RE.exec(line);
    if (list) {
      const indent = list[1].replace(/\t/g, '  ').length;
      if (form.kind === 'list') {
        const nextIndent = Math.max(0, indent + form.indent - source.indent);
        return `${' '.repeat(nextIndent)}${list[2]} ${list[3]}`;
      }
      const relative = Math.max(0, Math.floor((indent - source.indent) / 2));
      const level = Math.min(6, Math.max(1, form.level + relative));
      return `${'#'.repeat(level)} ${list[3]}`;
    }
    return line;
  });
}

/** 拖拽移动节点：放到目标之前、之后或成为其子节点，并自动转换标题/列表形式 */
export function relocateNode(
  text: string,
  sourceId: string,
  targetId: string,
  position: 'before' | 'after' | 'child',
): string {
  if (!sourceId || sourceId === targetId || targetId.startsWith(`${sourceId}.`)) return text;
  const root = parseMarkdownToTree(text);
  const source = findNode(root, sourceId);
  const target = findNode(root, targetId);
  if (!source || !target || source.level === 0) return text;

  const effective: 'before' | 'after' | 'child' =
    target.level === 0 || position === 'child' ? 'child' : position;
  const parent =
    effective === 'child'
      ? target
      : findParent(root, targetId) ?? root;
  const form = formForParent(parent);

  const lines = splitLines(text);
  const block = convertBlock(lines.slice(source.lineStart, source.lineEnd), source, form);
  while (block.length > 0 && block[block.length - 1].trim() === '') block.pop();

  const removedLength = source.lineEnd - source.lineStart;
  lines.splice(source.lineStart, removedLength);
  const adjust = (index: number): number =>
    index <= source.lineStart ? index : Math.max(source.lineStart, index - removedLength);

  let insertAt: number;
  if (effective === 'before') {
    insertAt = adjust(target.lineStart);
  } else {
    let end = target.lineEnd;
    while (end > target.lineStart && lines[adjust(end) - 1]?.trim() === '') end--;
    insertAt = adjust(end);
  }
  if (insertAt > 0 && lines[insertAt - 1].trim() !== '') block.unshift('');
  lines.splice(insertAt, 0, ...block);
  return joinLines(lines, text);
}

/** 批量拖拽移动多个节点：保持原顺序一起放到目标前/后或成为其子节点，并统一转换标题/列表形式 */
export function relocateNodes(
  text: string,
  sourceIds: string[],
  targetId: string,
  position: 'before' | 'after' | 'child',
): string {
  const unique = [...new Set(sourceIds)];
  if (unique.length === 0) return text;
  if (unique.length === 1) return relocateNode(text, unique[0], targetId, position);

  const root = parseMarkdownToTree(text);
  const found = unique
    .map(id => findNode(root, id))
    .filter((node): node is MindNode => Boolean(node && node.level > 0))
    .sort((a, b) => a.lineStart - b.lineStart);
  // 若同时选了父与子，只移动最外层的父节点，避免重复搬运
  const top = found.filter(
    node => !found.some(other => other.id !== node.id && node.id.startsWith(`${other.id}.`)),
  );
  if (top.length === 0) return text;
  // 不能把节点拖进自己或自己的子孙里
  if (top.some(node => targetId === node.id || targetId.startsWith(`${node.id}.`))) return text;
  const target = findNode(root, targetId);
  if (!target) return text;

  const effective: 'before' | 'after' | 'child' =
    target.level === 0 || position === 'child' ? 'child' : position;
  const parent = effective === 'child' ? target : findParent(root, targetId) ?? root;
  const form = formForParent(parent);

  const lines = splitLines(text);
  const blocks = top.map(node => {
    const block = convertBlock(lines.slice(node.lineStart, node.lineEnd), node, form);
    while (block.length > 0 && block[block.length - 1].trim() === '') block.pop();
    return block;
  });
  const merged: string[] = [];
  for (const block of blocks) merged.push(...block);

  // 从后往前移除所有源块，避免行号偏移
  for (const node of [...top].reverse()) {
    lines.splice(node.lineStart, node.lineEnd - node.lineStart);
  }
  const adjust = (index: number): number => {
    let result = index;
    for (const node of top) {
      if (node.lineEnd <= index) result -= node.lineEnd - node.lineStart;
      else if (node.lineStart < index) result -= index - node.lineStart;
    }
    return result;
  };

  let insertAt: number;
  if (effective === 'before') {
    insertAt = adjust(target.lineStart);
  } else {
    let end = target.lineEnd;
    while (end > target.lineStart && lines[adjust(end) - 1]?.trim() === '') end--;
    insertAt = adjust(end);
  }
  if (insertAt > 0 && lines[insertAt - 1].trim() !== '') merged.unshift('');
  lines.splice(insertAt, 0, ...merged);
  return joinLines(lines, text);
}

/** 把复制的 Markdown 节点块粘贴到目标父节点末尾，自动转换标题层级或列表缩进 */
export function pasteNodeBlock(text: string, parentId: string, blockText: string): string {
  const root = parseMarkdownToTree(text);
  const parent = findNode(root, parentId);
  const copied = parseMarkdownToTree(blockText);
  const source = copied.children[0];
  if (!parent || !source) return text;

  const lines = splitLines(text);
  const blockLines = splitLines(blockText.trimEnd());
  const converted = convertBlock(blockLines, source, formForParent(parent));
  let insertAt = parent.lineEnd;
  while (insertAt > parent.lineStart && lines[insertAt - 1].trim() === '') insertAt--;
  if (insertAt > 0 && lines[insertAt - 1].trim() !== '') converted.unshift('');
  lines.splice(insertAt, 0, ...converted);
  return joinLines(lines, text);
}

/** 更新节点直属正文（备注），保留标题/列表行与所有子节点 */
export function updateNodeNote(text: string, nodeId: string, newNote: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node) return text;
  const lines = splitLines(text);
  const bodyStart = node.level === 0 ? 0 : node.lineStart + 1;
  const bodyEnd = node.children.length > 0 ? node.children[0].lineStart : node.lineEnd;
  const trimmed = newNote.trim();
  const indent = node.kind === 'list' ? ' '.repeat(node.indent + 2) : '';
  const replacement = trimmed
    ? ['', ...splitLines(trimmed).map(line => (line ? indent + line : '')), '']
    : [];
  lines.splice(bodyStart, bodyEnd - bodyStart, ...replacement);
  return joinLines(lines, text);
}
