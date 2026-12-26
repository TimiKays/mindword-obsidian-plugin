/**
 * Markdown 正文 ⇄ 标题节点树 的双向转换。
 * 纯函数，不依赖 Obsidian API，方便单独测试。
 */

export interface ImageRef {
  /** 图片路径或链接，交给 Obsidian 解析 */
  raw: string;
  /** 显示名称（可选） */
  alt: string;
}

export interface MindNode {
  /** 同级序号路径，如 "0"、"0.1"；根节点为 "" */
  id: string;
  title: string;
  /** 0 表示虚拟根节点，1~6 对应 # ~ ###### */
  level: number;
  /** 标题所在行索引（含） */
  lineStart: number;
  /** 标题块结束行索引（不含），包含正文与子节点 */
  lineEnd: number;
  /** 该标题下、第一个子标题之前的直属正文，作为节点备注 */
  note: string;
  /** 备注中引用的图片 */
  images: ImageRef[];
  children: MindNode[];
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const FENCE_RE = /^\s*(```+|~~~+)/;
const WIKI_IMAGE_RE = /!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function joinLines(lines: string[], text: string): string {
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

function cleanTitle(title: string): string {
  return title.replace(/[\r\n]+/g, ' ').replace(/^\s*#+\s*/, '').trim() || '未命名节点';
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

/** 解析 Markdown 标题层级，跳过代码块内的 # 行，并提取每个节点的备注与图片 */
export function parseMarkdownToTree(text: string, rootTitle = '思维导图'): MindNode {
  const lines = splitLines(text);
  const root: MindNode = {
    id: '',
    title: rootTitle,
    level: 0,
    lineStart: 0,
    lineEnd: lines.length,
    note: '',
    images: [],
    children: [],
  };
  const stack: MindNode[] = [root];
  const openNodes: MindNode[] = [];
  const siblingCounts: number[] = [0];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = HEADING_RE.exec(line);
    if (!match) continue;

    const level = match[1].length;
    const title = match[2].trim();
    // 遇到同级或更高级标题时，闭合之前未结束的标题块
    while (openNodes.length > 0 && openNodes[openNodes.length - 1].level >= level) {
      openNodes.pop()!.lineEnd = i;
    }
    while (stack.length > 1 && stack[stack.length - 1].level >= level) {
      stack.pop();
      siblingCounts.pop();
    }
    const parent = stack[stack.length - 1];
    const index = siblingCounts[siblingCounts.length - 1] ?? 0;
    siblingCounts[siblingCounts.length - 1] = index + 1;
    siblingCounts.push(0);

    const node: MindNode = {
      id: parent.id ? `${parent.id}.${index}` : `${index}`,
      title,
      level,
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
  while (openNodes.length > 0) {
    openNodes.pop()!.lineEnd = lines.length;
  }

  // 每个节点的直属正文（到第一个子标题之前）作为备注
  const fillNotes = (node: MindNode): void => {
    const bodyStart = node.level === 0 ? 0 : node.lineStart + 1;
    const bodyEnd = node.children.length > 0 ? node.children[0].lineStart : node.lineEnd;
    const note = lines.slice(bodyStart, bodyEnd).join('\n').trim();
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

function headingLine(node: MindNode, title: string): string {
  return `${'#'.repeat(node.level)} ${cleanTitle(title)}`;
}

/** 重命名标题行，正文与子节点保持原样 */
export function renameNode(text: string, nodeId: string, newTitle: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;
  const lines = splitLines(text);
  lines[node.lineStart] = headingLine(node, newTitle);
  return joinLines(lines, text);
}

/** 在父节点标题块末尾插入一个子节点 */
export function insertChildNode(text: string, parentId: string, title: string): string {
  const root = parseMarkdownToTree(text);
  const parent = findNode(root, parentId);
  if (!parent) return text;

  const level = Math.min(parent.level + 1, 6);
  const lines = splitLines(text);
  let insertAt = parent.lineEnd;
  while (insertAt > parent.lineStart && lines[insertAt - 1].trim() === '') {
    insertAt--;
  }
  lines.splice(insertAt, 0, `${'#'.repeat(level)} ${cleanTitle(title)}`);
  return joinLines(lines, text);
}

/** 删除节点及其整个标题块（含正文和子节点） */
export function deleteNode(text: string, nodeId: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;
  const lines = splitLines(text);
  lines.splice(node.lineStart, node.lineEnd - node.lineStart);
  return joinLines(lines, text);
}

/** 同级上移或下移，交换两个相邻标题块 */
export function moveNode(text: string, nodeId: string, direction: 'up' | 'down'): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node || node.level === 0) return text;

  const parent = findNode(root, node.id.slice(0, node.id.lastIndexOf('.')));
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

/** 在当前节点之后插入同级标题 */
export function insertSiblingNode(text: string, nodeId: string, title: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node) return text;
  const lines = splitLines(text);
  const level = node.level === 0 ? 1 : Math.min(node.level, 6);
  let insertAt = node.level === 0 ? lines.length : node.lineEnd;
  while (insertAt > node.lineStart && lines[insertAt - 1].trim() === '') insertAt--;
  lines.splice(insertAt, 0, `${'#'.repeat(level)} ${cleanTitle(title)}`);
  return joinLines(lines, text);
}

/** 拖拽移动节点：把 sourceId 放到 targetId 之前、之后或成为其最后一个子节点，并自动调整标题层级 */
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
  const newLevel = effective === 'child' ? target.level + 1 : target.level;
  if (newLevel < 1 || newLevel > 6) return text;

  const lines = splitLines(text);
  const delta = newLevel - source.level;
  const block: string[] = [];
  let inFence = false;
  for (const line of lines.slice(source.lineStart, source.lineEnd)) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      block.push(line);
      continue;
    }
    const match = !inFence ? HEADING_RE.exec(line) : null;
    if (match) {
      const adjusted = Math.min(6, Math.max(1, match[1].length + delta));
      block.push(`${'#'.repeat(adjusted)} ${match[2]}`);
    } else {
      block.push(line);
    }
  }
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

/** 更新节点直属正文（备注），保留标题与所有子节点 */
export function updateNodeNote(text: string, nodeId: string, newNote: string): string {
  const root = parseMarkdownToTree(text);
  const node = findNode(root, nodeId);
  if (!node) return text;
  const lines = splitLines(text);
  const bodyStart = node.level === 0 ? 0 : node.lineStart + 1;
  const bodyEnd = node.children.length > 0 ? node.children[0].lineStart : node.lineEnd;
  const trimmed = newNote.trim();
  const replacement = trimmed ? ['', ...splitLines(trimmed), ''] : [];
  lines.splice(bodyStart, bodyEnd - bodyStart, ...replacement);
  return joinLines(lines, text);
}
