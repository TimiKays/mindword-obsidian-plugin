import { MindNode } from './markdown-tree';

/** 节点卡片尺寸与间距，与 styles.css 中的规则保持一致 */
export const MIN_NODE_WIDTH = 96;
export const MAX_NODE_WIDTH = 196;
export const NODE_BASE_HEIGHT = 26;
export const NODE_LINE_HEIGHT = 16;
export const LEVEL_GAP = 30;
export const ROW_GAP = 8;
export const PADDING = 20;

export interface LayoutBox {
  node: MindNode;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: number;
}

export interface LayoutEdge {
  from: LayoutBox;
  to: LayoutBox;
}

export interface LayoutResult {
  boxes: LayoutBox[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

/** 估算节点卡片尺寸，与 CSS 中的固定高度/换行规则保持一致 */
export function measureNode(node: MindNode): { w: number; h: number; lines: number } {
  const text = node.title || '未命名节点';
  let units = 0;
  for (const ch of text) {
    units += /[\u2e80-\uffff]/.test(ch) ? 2 : 1;
  }
  const maxUnits = Math.max(1, Math.floor((MAX_NODE_WIDTH - 18) / 7));
  const lines = Math.min(3, Math.max(1, Math.ceil(units / maxUnits)));
  const w = Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, Math.ceil(units / lines) * 7 + 18));
  const badges = (node.note ? 1 : 0) + (node.images.length > 0 ? 1 : 0);
  const h = NODE_BASE_HEIGHT + (lines - 1) * NODE_LINE_HEIGHT + (badges > 0 ? 13 : 0);
  return { w, h, lines };
}

/**
 * 紧凑树布局：每个子节点紧贴自己父节点右侧固定距离，
 * 连线长度恒定，不受同层其他节点文字长短影响（与线上 MindWord 一致）。
 */
export function computeLayout(root: MindNode): LayoutResult {
  const boxes: LayoutBox[] = [];
  const edges: LayoutEdge[] = [];

  const layout = (
    node: MindNode,
    depth: number,
    top: number,
    x: number,
  ): { box: LayoutBox; height: number } => {
    const size = measureNode(node);
    let height: number;
    let y: number;
    const childBoxes: LayoutBox[] = [];

    if (node.children.length > 0) {
      const childX = x + size.w + LEVEL_GAP;
      let childTop = top;
      for (const child of node.children) {
        const result = layout(child, depth + 1, childTop, childX);
        childTop += result.height + ROW_GAP;
        childBoxes.push(result.box);
      }
      height = childTop - top - ROW_GAP;
      y = top + height / 2;
    } else {
      height = size.h;
      y = top + height / 2;
    }

    const box: LayoutBox = { node, x, y, w: size.w, h: size.h, lines: size.lines };
    boxes.push(box);
    for (const childBox of childBoxes) edges.push({ from: box, to: childBox });
    return { box, height };
  };

  const result = layout(root, 0, PADDING, PADDING);
  return {
    boxes,
    edges,
    width: Math.max(...boxes.map(b => b.x + b.w)) + PADDING * 2,
    height: Math.max(result.height + PADDING * 2, 120),
  };
}

export interface ViewTransform {
  zoom: number;
  panX: number;
  panY: number;
}

/** 把导图居中显示在视口内；图比视口大时从左上角留白开始 */
export function centerViewTransform(
  viewWidth: number,
  viewHeight: number,
  layoutWidth: number,
  layoutHeight: number,
  zoom: number,
): ViewTransform {
  const w = layoutWidth * zoom;
  const h = layoutHeight * zoom;
  return {
    zoom,
    panX: w >= viewWidth ? 30 : Math.round((viewWidth - w) / 2),
    panY: h >= viewHeight ? 30 : Math.round((viewHeight - h) / 2),
  };
}

/** 以视口内坐标 (vx, vy) 为锚点缩放，保证鼠标下的内容点不动 */
export function zoomAtTransform(
  view: ViewTransform,
  nextZoom: number,
  vx: number,
  vy: number,
  minZoom: number,
  maxZoom: number,
): ViewTransform {
  const zoom = Math.min(maxZoom, Math.max(minZoom, nextZoom));
  const contentX = (vx - view.panX) / view.zoom;
  const contentY = (vy - view.panY) / view.zoom;
  return { zoom, panX: vx - contentX * zoom, panY: vy - contentY * zoom };
}
