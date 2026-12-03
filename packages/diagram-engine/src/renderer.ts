import mermaid from 'mermaid';
import zenuml from '@mermaid-js/mermaid-zenuml';
import { detectMermaidDiagramType, mermaidDraggableTypes, type MermaidDiagramType } from './language.js';
import { readLayout, writeLayout, type LayoutView, type NodeOffsets } from './layout.js';
import { decodePoints, elbowRoute, roundedPath, routeMiddle, shiftPoints, type Box, type Point } from './geometry.js';
import { createSubgraphLayout, type FlowchartGroup } from './subgraph-layout.js';
import { canInsertPaletteItem, getMermaidPalette, paletteIcons, type PaletteItem } from './palette.js';
import {
  addFlowchartEdge, deleteFlowchartEdge, deleteFlowchartNode, findFlowchartEdge, flowchartArrowTypes, hasFlowchartEdge,
  mermaidConnectableTypes, renameFlowchartNode, setFlowchartEdgeLabel, setFlowchartEdgeType, type FlowEdgeRef,
} from './flowchart.js';

export interface DiagramRendererOptions {
  source?: string;
  /** Show the shapes of the diagram type below the drawing. */
  palette?: boolean;
  /** Let nodes of graph diagrams be moved; their positions are saved in the source. */
  draggable?: boolean;
  /**
   * Let Flowcharts be edited on the drawing: select a node or an
   * arrow, rename a node, annotate an arrow, change its type from the palette,
   * and connect nodes from the circles around a node.
   */
  editable?: boolean;
  /** A palette item was chosen. */
  onShapeSelect?: (item: PaletteItem) => void;
  /** Nodes were moved: the source with the new layout comment. */
  onLayoutChange?: (source: string) => void;
  /**
   * Widen the drawing when a node is moved out of the container, and ask for
   * room: how many CSS pixels the container needs on each side to keep the
   * drawing the same size. Without that room the drawing gets smaller instead.
   * The widened view box is saved with the layout. Without this option nodes
   * moved out of the container are cut off.
   */
  onExpand?: (grow: Box) => void;
  /** The drawing was edited (renamed, annotated, connected or an arrow changed); it is drawn again. */
  onSourceChange?: (source: string) => void;
  emptyText?: string;
}

export interface DiagramRenderer {
  readonly element: HTMLElement;
  /** Draw a source; changing only the layout comment moves the nodes without drawing again. */
  setSource(source: string): Promise<void>;
  getSource(): string;
  /** Where the editor's caret is, for palette items that depend on it. */
  setCursor(offset: number): void;
  /** The drawn SVG, or an empty string. */
  getSvg(): string;
  getError(): string;
  destroy(): void;
}

let ready: Promise<void> | null = null;
let renderCount = 0;
let renderQueue: Promise<unknown> = Promise.resolve();

async function readFlowchartGroups(body: string): Promise<readonly FlowchartGroup[]> {
  try {
    const { db } = await mermaid.mermaidAPI.getDiagramFromText(body);
    return (db as { getSubGraphs?: () => FlowchartGroup[] }).getSubGraphs?.() ?? [];
  } catch {
    return [];
  }
}

/** Mermaid is set up once, when the first diagram is drawn. */
function prepareMermaid(): Promise<void> {
  if (!ready) {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
    ready = mermaid.registerExternalDiagrams([zenuml]);
  }
  return ready;
}

// Only the root svg tag; removing the width and height of inner elements makes shapes and labels disappear.
const makeResponsive = (svg: string) =>
  svg.replace(/<svg\b[^>]*>/, root => root
    .replace(/\swidth="[^"]*"/, '')
    .replace(/\sheight="[^"]*"/, '')
    .replace('<svg', '<svg preserveAspectRatio="xMidYMid meet"'));

// ZenUML adds a global style that overrides the page's CSS variables.
function removeZenUmlGlobalStyles(doc: Document) {
  doc.querySelectorAll('style').forEach(style => {
    const css = style.textContent ?? '';
    if (css.includes('.zenuml .sequence-diagram') && css.includes('--tw-ring-shadow')) style.remove();
  });
}

function removeRenderArtifacts(doc: Document, id: string) {
  doc.getElementById(`d${id}`)?.remove();
  doc.getElementById(`i${id}`)?.remove();
  const element = doc.getElementById(id);
  if (element && !element.closest('.meldrift-diagram-svg')) element.remove();
}

interface DragNode {
  id: string;
  element: SVGGElement;
  base: string;
  background: SVGGElement | null;
  backgroundBase: string;
  edges: DragEdge[];
}

interface DragEdge {
  path: SVGPathElement;
  /** A wide invisible copy of the path that is easy to click. */
  hit: SVGPathElement | null;
  ref: FlowEdgeRef | null;
  points: Point[];
  original: string;
  /** Mermaid hides the end under an arrowhead with a dash pattern measured on the drawn length. */
  dash: number[] | null;
  dashStyle: string;
  from: DragNode | null;
  to: DragNode | null;
  label: SVGGElement | null;
  labelBase: string;
}

type Selection = { kind: 'node'; id: string } | { kind: 'edge'; ref: FlowEdgeRef } | null;

const SVG_NS = 'http://www.w3.org/2000/svg';
const sameRef = (a: FlowEdgeRef, b: FlowEdgeRef) => a.from === b.from && a.to === b.to && a.occurrence === b.occurrence;

export function createDiagramRenderer(container: HTMLElement, options: DiagramRendererOptions = {}): DiagramRenderer {
  const doc = container.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'meldrift-diagram-renderer';
  const canvas = doc.createElement('div');
  canvas.className = 'meldrift-diagram-canvas';
  const palette = doc.createElement('div');
  palette.className = 'meldrift-diagram-palette';
  palette.setAttribute('role', 'toolbar');
  canvas.tabIndex = 0;
  // Selection, connection circles and the name input float over the drawing.
  const overlay = doc.createElement('div');
  overlay.className = 'meldrift-diagram-overlay';
  const selectionBox = doc.createElement('div');
  selectionBox.className = 'meldrift-diagram-selection';
  const targetBox = doc.createElement('div');
  targetBox.className = 'meldrift-diagram-selection meldrift-diagram-target';
  const createHandles = (className: string) => (['top', 'right', 'bottom', 'left'] as const).map(side => {
    const handle = doc.createElement('div');
    handle.className = className;
    handle.dataset.side = side;
    return handle;
  });
  const handles = createHandles('meldrift-diagram-handle');
  // The circles of the node an arrow being drawn would connect to.
  const targetHandles = createHandles('meldrift-diagram-handle meldrift-diagram-target-handle');
  const preview = doc.createElementNS(SVG_NS, 'svg');
  preview.setAttribute('class', 'meldrift-diagram-preview');
  const previewLine = doc.createElementNS(SVG_NS, 'line');
  preview.append(previewLine);
  // Deletes the selection without a keyboard, as on a tablet.
  const deleteButton = doc.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'meldrift-diagram-delete';
  deleteButton.title = 'Delete';
  deleteButton.setAttribute('aria-label', 'Delete');
  deleteButton.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  overlay.append(selectionBox, targetBox, ...handles, ...targetHandles, preview, deleteButton);
  root.append(canvas, overlay);
  if (options.palette !== false) root.append(palette);
  container.append(root);

  let source = '';
  let renderedBody: string | null = null;
  let svg = '';
  let error = '';
  let offsets: NodeOffsets = Object.create(null);
  // Mermaid's own view box, the one saved with the layout when nodes were moved out, and the one drawn.
  let baseView: Box | null = null;
  let savedView: Box | null = null;
  let view: Box | null = null;
  let ticket = 0;
  let paletteKey = '';
  let type: MermaidDiagramType = 'flowchart';
  let nodes = new Map<string, DragNode>();
  let edges: DragEdge[] = [];
  let updateSubgraphs: ((offsets: NodeOffsets, nodeId?: string) => void) | null = null;
  let endDrag: (() => void) | null = null;
  let destroyed = false;
  let selection: Selection = null;
  let hovered: DragNode | null = null;
  let connecting: DragNode | null = null;
  let input: HTMLInputElement | null = null;
  let cursor: number | null = null;
  const editable = () => options.editable !== false && mermaidConnectableTypes.has(type) && !!svg;
  const dragEnabled = () => options.draggable !== false && mermaidDraggableTypes.has(type);

  function showMessage(className: string, text: string) {
    const message = doc.createElement(className === 'error' ? 'pre' : 'div');
    message.className = `meldrift-diagram-${className}`;
    message.textContent = text;
    canvas.replaceChildren(message);
  }

  function paletteButton(label: string, icon: string | undefined, title: string, onClick: () => void) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'meldrift-diagram-shape';
    button.title = title;
    if (icon && paletteIcons[icon]) {
      button.innerHTML = `<svg viewBox="0 0 24 16" width="24" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${paletteIcons[icon]}</svg>`;
    }
    button.append(doc.createTextNode(label));
    // Keep the editor's caret and the drawing's selection where they are.
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', onClick);
    return button;
  }

  /** The shapes of the diagram, or with an arrow selected, the arrow types to change it to. */
  function updatePalette() {
    if (options.palette === false) return;
    const edge = selection?.kind === 'edge' ? findFlowchartEdge(source, selection.ref) : null;
    const items = edge ? [] : getMermaidPalette(type);
    // An arrow is offered once the diagram has objects for it to connect.
    const enabled = items.map(item => canInsertPaletteItem(source, item, type, cursor ?? source.length));
    const key = edge ? `arrows:${edge.link.op}` : `shapes:${type}:${enabled.join()}`;
    if (key === paletteKey) return;
    paletteKey = key;
    palette.dataset.mode = edge ? 'arrows' : 'shapes';
    if (edge && selection?.kind === 'edge') {
      const ref = selection.ref;
      palette.replaceChildren(...flowchartArrowTypes.map(arrow => {
        const button = paletteButton(arrow.label, arrow.icon, arrow.op, () => edit(setFlowchartEdgeType(source, ref, arrow.op)));
        button.setAttribute('aria-pressed', String(arrow.op === edge.link.op));
        return button;
      }));
      return;
    }
    palette.replaceChildren(...items.map((item, index) => {
      const button = paletteButton(item.label, item.icon, item.snippet.replace(/\$\w+/g, 'id'), () => options.onShapeSelect?.(item));
      button.disabled = !enabled[index];
      return button;
    }));
  }

  /** The source id of a node element, from ids such as `render-3-flowchart-A-0`. */
  function nodeId(element: Element, renderId: string): string {
    return element.id.replace(`${renderId}-`, '').replace(/^(flowchart|state|classId|entity|requirement)-/, '').replace(/-\d+$/, '');
  }

  /** Find which nodes an edge connects, from where its ends are on screen. */
  function connectEdges(svgElement: SVGSVGElement, renderId: string) {
    nodes = new Map();
    const elements = Array.from(svgElement.querySelectorAll<SVGGElement>('g.node, g.rough-node'));
    const byId = new Map(elements.map(element => [element.id, element]));
    for (const element of elements) {
      // Hand-drawn ER entities have a separate background that follows the same node.
      if (element.id.endsWith('-background') && byId.has(element.id.slice(0, -'-background'.length))) continue;
      const id = nodeId(element, renderId);
      if (!id || nodes.has(id)) continue;
      const background = byId.get(`${element.id}-background`) ?? null;
      nodes.set(id, { id, element, base: element.getAttribute('transform') || '',
        background, backgroundBase: background?.getAttribute('transform') || '', edges: [] });
    }
    const boxes = [...nodes.values()].map(node => ({ node, box: node.element.getBoundingClientRect() }));
    const nodeAt = (path: SVGPathElement, point: Point): DragNode | null => {
      const matrix = path.getScreenCTM();
      if (!matrix) return null;
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      let best: DragNode | null = null, bestDistance = Infinity;
      for (const { node, box } of boxes) {
        const dx = Math.max(box.left - screen.x, 0, screen.x - box.right);
        const dy = Math.max(box.top - screen.y, 0, screen.y - box.bottom);
        const distance = Math.hypot(dx, dy);
        if (distance < bestDistance) { best = node; bestDistance = distance; }
      }
      return bestDistance <= 12 ? best : null;
    };
    const labels = new Map<string, SVGGElement>();
    svgElement.querySelectorAll<SVGGElement>('g.edgeLabel').forEach(label => {
      const id = label.querySelector('[data-id]')?.getAttribute('data-id');
      if (id) labels.set(id, label);
    });
    // Flowchart edge ids name their ends: L_<from>_<to>_<n>.
    const ends = (dataId: string): [DragNode, DragNode] | null => {
      for (const from of nodes.values()) {
        if (!dataId.startsWith(`L_${from.id}_`)) continue;
        const rest = dataId.slice(from.id.length + 3);
        for (const to of nodes.values()) if (rest.startsWith(`${to.id}_`) && /^\d+$/.test(rest.slice(to.id.length + 1))) return [from, to];
      }
      return null;
    };
    const connect = editable();
    const counts = new Map<string, number>();
    edges = Array.from(svgElement.querySelectorAll<SVGPathElement>('path[data-edge="true"]')).flatMap(path => {
      const points = decodePoints(path.getAttribute('data-points'));
      if (points.length < 2) return [];
      const dataId = path.getAttribute('data-id') || '';
      const label = labels.get(dataId) || null;
      const dash = path.style.strokeDasharray.split(/[\s,]+/).filter(Boolean).map(parseFloat);
      const named = ends(dataId);
      const from = named?.[0] ?? nodeAt(path, points[0]), to = named?.[1] ?? nodeAt(path, points[points.length - 1]);
      let ref: FlowEdgeRef | null = null;
      let hit: SVGPathElement | null = null;
      if (connect && from && to) {
        const key = `${from.id}\u0000${to.id}`;
        ref = { from: from.id, to: to.id, occurrence: counts.get(key) ?? 0 };
        counts.set(key, ref.occurrence + 1);
        hit = doc.createElementNS(SVG_NS, 'path');
        hit.setAttribute('class', 'meldrift-diagram-edge-hit');
        hit.setAttribute('d', path.getAttribute('d') || '');
        path.after(hit);
      }
      return [{
        path, hit, ref, points, original: path.getAttribute('d') || '',
        dash: dash.length === 4 && dash.every(Number.isFinite) ? dash : null,
        dashStyle: path.style.strokeDasharray,
        from, to,
        label, labelBase: label?.getAttribute('transform') || '',
      }];
    });
    for (const edge of edges) {
      edge.from?.edges.push(edge);
      if (edge.to !== edge.from) edge.to?.edges.push(edge);
    }
  }

  function applyOffsets(changed?: DragNode) {
    const shift = (node: DragNode | null): [number, number] => (node && offsets[node.id]) || [0, 0];
    for (const node of changed ? [changed] : nodes.values()) {
      const [x, y] = shift(node);
      const translate = x || y ? `translate(${x}, ${y}) ` : '';
      node.element.setAttribute('transform', `${translate}${node.base}`.trim());
      node.background?.setAttribute('transform', `${translate}${node.backgroundBase}`.trim());
    }
    updateSubgraphs?.(offsets, changed?.id);
    for (const edge of changed?.edges ?? edges) {
      const start = shift(edge.from), end = edge.from === edge.to ? start : shift(edge.to);
      const moved = start[0] || start[1] || end[0] || end[1];
      let middle: Point | null = null;
      if (!moved) edge.path.setAttribute('d', edge.original);
      else {
        // A moved node's arrows take a right-angled route between the nodes, like an elbow connector.
        const route = edge.from && edge.to && edge.from !== edge.to
          ? elbowRoute(localBox(edge.path, edge.from.element), localBox(edge.path, edge.to.element))
          : shiftPoints(edge.points, start, end);
        edge.path.setAttribute('d', roundedPath(route));
        middle = routeMiddle(route);
      }
      edge.hit?.setAttribute('d', edge.path.getAttribute('d') || '');
      if (edge.dash) {
        // Keep the hidden start and end; the drawn part takes the new length.
        const [lead, gap, , tail] = edge.dash;
        edge.path.style.strokeDasharray = moved ? `${lead} ${gap} ${Math.max(0, edge.path.getTotalLength() - lead - gap - tail)} ${tail}` : edge.dashStyle;
      }
      if (edge.label) {
        const at = middle && convert(edge.path, edge.label.parentNode as SVGGraphicsElement, middle);
        edge.label.setAttribute('transform', at ? `translate(${at.x}, ${at.y})` : edge.labelBase);
      }
    }
  }

  const viewMargin = 8;

  function drawnSvg() {
    return canvas.querySelector<SVGSVGElement>('.meldrift-diagram-svg > svg');
  }

  function setView(element: SVGSVGElement, next: Box) {
    view = next;
    element.setAttribute('viewBox', `${next.left} ${next.top} ${next.right - next.left} ${next.bottom - next.top}`);
  }

  /** A view box widened to hold every node where it was moved; less than half a unit is not worth it. */
  function viewWithNodes(element: SVGSVGElement, from: Box): Box {
    let content: DOMRect;
    try { content = element.getBBox(); } catch { return from; }
    // Not laid out, as in a detached container.
    if (!content.width && !content.height) return from;
    const left = content.x - viewMargin, top = content.y - viewMargin;
    const right = content.x + content.width + viewMargin, bottom = content.y + content.height + viewMargin;
    return {
      left: left < from.left - 0.5 ? left : from.left,
      top: top < from.top - 0.5 ? top : from.top,
      right: right > from.right + 0.5 ? right : from.right,
      bottom: bottom > from.bottom + 0.5 ? bottom : from.bottom,
    };
  }

  /** What the container shows of the drawing: the view box and the room around it, and its scale. */
  function shownView(holder: HTMLElement, from: Box) {
    const scale = Math.min(holder.clientWidth / (from.right - from.left), holder.clientHeight / (from.bottom - from.top));
    const halfWidth = holder.clientWidth / scale / 2, halfHeight = holder.clientHeight / scale / 2;
    const x = (from.left + from.right) / 2, y = (from.top + from.bottom) / 2;
    return { scale, box: { left: x - halfWidth, top: y - halfHeight, right: x + halfWidth, bottom: y + halfHeight } };
  }

  const toLayoutView = (box: Box): LayoutView => [box.left, box.top, box.right - box.left, box.bottom - box.top];
  const fromLayoutView = ([x, y, width, height]: LayoutView): Box => ({ left: x, top: y, right: x + width, bottom: y + height });

  /** The view box when drawn: Mermaid's, with the saved one when nodes were moved out. */
  function fitView() {
    const element = drawnSvg();
    view = baseView;
    if (!element || !baseView || !savedView) return;
    setView(element, {
      left: Math.min(baseView.left, savedView.left),
      top: Math.min(baseView.top, savedView.top),
      right: Math.max(baseView.right, savedView.right),
      bottom: Math.max(baseView.bottom, savedView.bottom),
    });
  }

  /**
   * When a node is past the view box, draw what the container shows and that
   * node, and ask for room for the part outside the container. What the
   * container shows has the container's shape, so drawing it changes nothing
   * on screen. It never narrows, so moving a node back does not resize the
   * drawing. Returns whether room was asked for.
   */
  function expandView() {
    const element = drawnSvg();
    const holder = element?.parentElement;
    if (!options.onExpand || !element || !holder || !view || !holder.clientWidth || !holder.clientHeight) return false;
    const held = viewWithNodes(element, view);
    if (held.left === view.left && held.top === view.top && held.right === view.right && held.bottom === view.bottom) return false;
    const { scale, box: shown } = shownView(holder, view);
    const next = viewWithNodes(element, shown);
    setView(element, next);
    savedView = next;
    const grow = {
      left: (shown.left - next.left) * scale,
      top: (shown.top - next.top) * scale,
      right: (next.right - shown.right) * scale,
      bottom: (next.bottom - shown.bottom) * scale,
    };
    if (!grow.left && !grow.top && !grow.right && !grow.bottom) return false;
    options.onExpand(grow);
    return true;
  }

  /** A point in one element's coordinates, in another's. */
  function convert(from: SVGGraphicsElement, to: SVGGraphicsElement, point: Point): Point | null {
    const source = from.getScreenCTM(), target = to.getScreenCTM?.();
    if (!source || !target) return null;
    const screen = new DOMPoint(point.x, point.y).matrixTransform(source).matrixTransform(target.inverse());
    return { x: screen.x, y: screen.y };
  }

  /** A node's box in the coordinates of an edge path. */
  function localBox(path: SVGPathElement, element: Element): Box {
    const box = element.getBoundingClientRect();
    const inverse = path.getScreenCTM()!.inverse();
    const a = new DOMPoint(box.left, box.top).matrixTransform(inverse), b = new DOMPoint(box.right, box.bottom).matrixTransform(inverse);
    return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
  }

  /**
   * A screen point in the overlay's CSS pixels. When a parent is scaled with a
   * CSS transform, such as a zoomed board, screen pixels are not CSS pixels.
   */
  function toOverlay(x: number, y: number): Point {
    const outer = root.getBoundingClientRect();
    const scaleX = root.offsetWidth ? outer.width / root.offsetWidth : 1;
    const scaleY = root.offsetHeight ? outer.height / root.offsetHeight : 1;
    return { x: (x - outer.left) / scaleX, y: (y - outer.top) / scaleY };
  }

  /** An element's box relative to the renderer, where the overlay draws. */
  function boxOf(element: Element) {
    const box = element.getBoundingClientRect();
    const start = toOverlay(box.left, box.top), end = toOverlay(box.right, box.bottom);
    return { left: start.x, top: start.y, width: end.x - start.x, height: end.y - start.y };
  }

  function place(element: HTMLElement, box: { left: number; top: number; width: number; height: number } | null, pad = 0) {
    element.hidden = !box;
    if (box) Object.assign(element.style, { left: `${box.left - pad}px`, top: `${box.top - pad}px`, width: `${box.width + pad * 2}px`, height: `${box.height + pad * 2}px` });
  }

  /** Show the selection, and the circles of the node under the pointer or selected. */
  function refreshOverlay() {
    const node = selection?.kind === 'node' ? nodes.get(selection.id) ?? null : null;
    place(selectionBox, node && editable() ? boxOf(node.element) : null, 4);
    const owner = connecting ?? hovered ?? node;
    placeHandles(handles, owner && editable() && !input ? boxOf(owner.element) : null);
    let corner: Point | null = null;
    if (editable() && !input && !connecting && selection?.kind === 'node' && node) {
      const box = boxOf(node.element);
      corner = { x: box.left + box.width + 6, y: box.top - 6 };
    } else if (editable() && !input && !connecting && selection?.kind === 'edge') {
      const current = selection;
      const edge = edges.find(item => item.ref && sameRef(item.ref, current.ref));
      const matrix = edge?.path.getScreenCTM();
      if (edge && matrix) {
        const middle = edge.path.getPointAtLength(edge.path.getTotalLength() / 2).matrixTransform(matrix);
        const at = toOverlay(middle.x, middle.y);
        corner = { x: at.x + 14, y: at.y - 14 };
      }
    }
    deleteButton.hidden = !corner;
    if (corner) Object.assign(deleteButton.style, { left: `${corner.x}px`, top: `${corner.y}px` });
    for (const edge of edges) {
      const selected = selection?.kind === 'edge' && !!edge.ref && sameRef(edge.ref, selection.ref);
      edge.path.classList.toggle('is-selected', selected);
    }
  }

  function placeHandles(list: HTMLElement[], box: { left: number; top: number; width: number; height: number } | null) {
    const points = box ? { top: [box.left + box.width / 2, box.top], right: [box.left + box.width, box.top + box.height / 2], bottom: [box.left + box.width / 2, box.top + box.height], left: [box.left, box.top + box.height / 2] } : null;
    for (const handle of list) {
      handle.hidden = !points;
      if (points) {
        const [x, y] = points[handle.dataset.side as keyof typeof points];
        Object.assign(handle.style, { left: `${x}px`, top: `${y}px` });
      }
    }
  }

  function select(next: Selection) {
    selection = next;
    if (next?.kind === 'node') hovered = null;
    updatePalette();
    refreshOverlay();
  }

  /** Apply an edit made on the drawing, tell the host, and draw it. */
  function edit(next: string) {
    if (next === source) return;
    options.onSourceChange?.(next);
    void update(next);
  }

  /** Delete the selected node with its arrows, or the selected arrow. */
  function deleteSelection() {
    const current = selection;
    if (!current || !editable()) return;
    select(null);
    if (current.kind === 'edge') {
      edit(deleteFlowchartEdge(source, current.ref));
      return;
    }
    const { [current.id]: _removed, ...rest } = offsets;
    edit(writeLayout(deleteFlowchartNode(source, current.id), rest, savedView ? toLayoutView(savedView) : undefined));
  }

  function nodeOf(target: EventTarget | null): DragNode | null {
    const element = (target as Element | null)?.closest?.('g.node, g.rough-node');
    return element ? [...nodes.values()].find(item => item.element === element || item.background === element) ?? null : null;
  }

  function edgeOf(target: EventTarget | null): DragEdge | null {
    const element = target as Element | null;
    const label = element?.closest?.('g.edgeLabel');
    return edges.find(edge => edge.ref && (edge.hit === element || edge.path === element || (label && edge.label === label))) ?? null;
  }

  /** Type a node's name or an arrow's annotation where it is drawn. */
  function startEditing() {
    if (!selection || !editable() || input) return;
    let box: { left: number; top: number; width: number; height: number };
    let value = '';
    const current = selection;
    if (current.kind === 'node') {
      const node = nodes.get(current.id);
      if (!node) return;
      box = boxOf(node.element);
      value = (node.element.querySelector('.nodeLabel, .label')?.textContent ?? node.element.textContent ?? '').trim();
    } else {
      const edge = edges.find(item => item.ref && sameRef(item.ref, current.ref));
      if (!edge) return;
      value = findFlowchartEdge(source, current.ref)?.link.label ?? '';
      const labelBox = edge.label && edge.label.getBoundingClientRect().width > 1 ? boxOf(edge.label) : null;
      if (labelBox) box = labelBox;
      else {
        const length = edge.path.getTotalLength();
        const middle = edge.path.getPointAtLength(length / 2).matrixTransform(edge.path.getScreenCTM()!);
        const at = toOverlay(middle.x, middle.y);
        box = { left: at.x, top: at.y, width: 0, height: 0 };
      }
    }
    const field = doc.createElement('input');
    field.className = 'meldrift-diagram-input';
    field.value = value;
    field.setAttribute('aria-label', current.kind === 'node' ? 'Node name' : 'Arrow annotation');
    const width = Math.max(120, box.width + 16);
    Object.assign(field.style, { left: `${box.left + box.width / 2 - width / 2}px`, top: `${box.top + box.height / 2 - 15}px`, width: `${width}px` });
    input = field;
    overlay.append(field);
    refreshOverlay();
    field.focus();
    field.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      input = null;
      field.remove();
      canvas.focus({ preventScroll: true });
      refreshOverlay();
      if (!keep || field.value === value) return;
      edit(current.kind === 'node' ? renameFlowchartNode(source, current.id, field.value) : setFlowchartEdgeLabel(source, current.ref, field.value));
    };
    field.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    field.addEventListener('blur', () => finish(true));
  }

  /** Follow one pointer until it is released. */
  function trackPointer(down: PointerEvent, move: (event: PointerEvent) => void, up: (event: PointerEvent | null) => void) {
    endDrag?.();
    const onMove = (event: PointerEvent) => { if (event.pointerId === down.pointerId) move(event); };
    const finish = (event: PointerEvent | null) => {
      if (event && event.pointerId !== down.pointerId) return;
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', finish);
      doc.removeEventListener('pointercancel', cancel);
      endDrag = null;
      up(event);
    };
    const cancel = (event: PointerEvent) => { if (event.pointerId === down.pointerId) finish(null); };
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', finish);
    doc.addEventListener('pointercancel', cancel);
    endDrag = () => finish(null);
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if (!dragEnabled() && !editable()) return;
    const node = nodeOf(event.target);
    if (!node) {
      const edge = editable() ? edgeOf(event.target) : null;
      select(edge?.ref ? { kind: 'edge', ref: edge.ref } : null);
      return;
    }
    const parent = node.element.parentNode as SVGGraphicsElement | null;
    const draggable = dragEnabled() && !!parent?.getScreenCTM?.();
    if (!draggable && !editable()) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    // Read each time: the drawing can be widened, and its scale change, during the drag.
    const toLocal = (e: PointerEvent) => new DOMPoint(e.clientX, e.clientY).matrixTransform(parent!.getScreenCTM()!.inverse());
    const start = draggable ? toLocal(event) : null;
    const [x0, y0] = offsets[node.id] || [0, 0];
    const win = doc.defaultView;
    let moved = false;
    let pending: PointerEvent | null = null;
    let frame: number | null = null;
    const updatePosition = () => {
      frame = null;
      const next = pending;
      pending = null;
      if (!next || !start || destroyed || nodes.get(node.id) !== node) return;
      // Widening the drawing can change its scale when the host makes no room, so place the node again.
      for (let pass = 0; pass < 4; pass++) {
        const point = toLocal(next);
        offsets[node.id] = [x0 + point.x - start.x, y0 + point.y - start.y];
        applyOffsets(node);
        if (!expandView()) break;
      }
      refreshOverlay();
    };
    trackPointer(event, e => {
      if (!draggable || !start) return;
      if (!moved && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 3) return;
      // Captured only once it is a drag, so a click or double-click still reaches the node.
      if (!moved) {
        try { canvas.setPointerCapture(event.pointerId); } catch { /* not every pointer can be captured */ }
        moved = true;
        node.element.classList.add('is-dragging');
      }
      pending = e;
      if (!win) updatePosition();
      else if (frame === null) frame = win.requestAnimationFrame(updatePosition);
    }, () => {
      if (frame !== null) win?.cancelAnimationFrame(frame);
      updatePosition();
      node.element.classList.remove('is-dragging');
      if (destroyed || nodes.get(node.id) !== node) return;
      // A click selects the node; a drag moves it.
      if (!moved) {
        if (editable()) select({ kind: 'node', id: node.id });
        return;
      }
      source = writeLayout(source, offsets, savedView ? toLayoutView(savedView) : undefined);
      options.onLayoutChange?.(source);
    });
  }

  /** Drag from a node's circle to another node to connect them with an arrow. */
  function onHandleDown(event: PointerEvent) {
    const from = connecting ?? hovered ?? (selection?.kind === 'node' ? nodes.get(selection.id) ?? null : null);
    if (!from || !editable()) return;
    event.preventDefault();
    event.stopPropagation();
    connecting = from;
    root.classList.add('is-connecting');
    const handle = event.currentTarget as HTMLElement;
    const x1 = parseFloat(handle.style.left), y1 = parseFloat(handle.style.top);
    previewLine.setAttribute('x1', String(x1));
    previewLine.setAttribute('y1', String(y1));
    previewLine.setAttribute('x2', String(x1));
    previewLine.setAttribute('y2', String(y1));
    preview.style.display = 'block';
    let target: DragNode | null = null;
    let blocked = false;
    trackPointer(event, e => {
      const pointer = toOverlay(e.clientX, e.clientY);
      previewLine.setAttribute('x2', String(pointer.x));
      previewLine.setAttribute('y2', String(pointer.y));
      // The node under the pointer, or whose circles it is on.
      target = null;
      let area = Infinity;
      for (const node of nodes.values()) {
        if (node === from) continue;
        const box = node.element.getBoundingClientRect();
        const near = 10;
        if (e.clientX < box.left - near || e.clientX > box.right + near || e.clientY < box.top - near || e.clientY > box.bottom + near) continue;
        if (box.width * box.height < area) { target = node; area = box.width * box.height; }
      }
      // An arrow is not drawn twice in the same direction; the way back is a new arrow.
      blocked = !!target && hasFlowchartEdge(source, from.id, target.id);
      const box = target ? boxOf(target.element) : null;
      place(targetBox, box, 4);
      targetBox.classList.toggle('is-blocked', blocked);
      placeHandles(targetHandles, blocked ? null : box);
    }, e => {
      preview.style.display = 'none';
      place(targetBox, null);
      placeHandles(targetHandles, null);
      root.classList.remove('is-connecting');
      connecting = null;
      refreshOverlay();
      if (e && target && !blocked) edit(addFlowchartEdge(source, from.id, target.id));
    });
  }

  function onHover(event: PointerEvent) {
    if (connecting || endDrag) return;
    const target = event.target as Element;
    if (target.closest?.('.meldrift-diagram-handle')) return;
    const node = editable() ? nodeOf(target) : null;
    if (node === hovered) return;
    hovered = node;
    refreshOverlay();
  }

  function onDoubleClick(event: MouseEvent) {
    if (!editable()) return;
    const at = doc.elementFromPoint(event.clientX, event.clientY) ?? event.target;
    const node = nodeOf(at);
    const edge = node ? null : edgeOf(at);
    if (node) select({ kind: 'node', id: node.id });
    else if (edge?.ref) select({ kind: 'edge', ref: edge.ref });
    else return;
    startEditing();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.target !== canvas || !selection) return;
    if (event.key === 'Enter') { event.preventDefault(); startEditing(); }
    else if (event.key === 'Escape') { event.preventDefault(); select(null); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); }
  }

  async function draw(body: string) {
    const current = ++ticket;
    const diagramType = type = detectMermaidDiagramType(body);
    if (!body.trim()) {
      selection = hovered = null;
      updatePalette();
      refreshOverlay();
      renderedBody = body;
      svg = error = '';
      nodes = new Map();
      edges = [];
      updateSubgraphs = null;
      root.removeAttribute('data-draggable');
      showMessage('empty', options.emptyText ?? 'Mermaid source is empty.');
      return;
    }
    const id = `meldrift-diagram-${renderCount++}`;
    try {
      await prepareMermaid();
      // Mermaid's parser and renderer share configuration. Keep the group lookup in the same queue.
      const pending = renderQueue.then(async () => {
        if (current !== ticket || destroyed) return null;
        const result = await mermaid.render(id, body);
        if (current !== ticket || destroyed) return null;
        const markup = makeResponsive(result.svg);
        const holder = doc.createElement('div');
        holder.className = 'meldrift-diagram-svg';
        holder.innerHTML = markup;
        const groups = diagramType === 'flowchart' && holder.querySelector('svg g.cluster')
          ? await readFlowchartGroups(body) : [];
        return { markup, holder, groups };
      });
      renderQueue = pending.catch(() => {});
      const result = await pending;
      if (!result || current !== ticket || destroyed) return;
      const { holder, markup, groups } = result;
      svg = markup;
      error = '';
      renderedBody = body;
      canvas.replaceChildren(holder);
      const element = holder.querySelector('svg');
      nodes = new Map();
      edges = [];
      updateSubgraphs = null;
      root.toggleAttribute('data-draggable', !!element && dragEnabled());
      const viewBox = element?.viewBox.baseVal;
      baseView = viewBox && viewBox.width ? { left: viewBox.x, top: viewBox.y, right: viewBox.x + viewBox.width, bottom: viewBox.y + viewBox.height } : null;
      fitView();
      // Read-only views and Swimlanes still display positions saved before editing was disabled.
      if (element && (mermaidDraggableTypes.has(type) || type === 'swimlanes')) {
        connectEdges(element, id);
        if (groups.length) updateSubgraphs = createSubgraphLayout(element, id, groups, nodes);
        applyOffsets();
        // A new layout by Mermaid can put a moved node out of the container.
        expandView();
      }
      // Keep the selection when what was selected is still there.
      hovered = null;
      if (selection?.kind === 'node' && !nodes.has(selection.id)) selection = null;
      if (selection?.kind === 'edge' && !edges.some(edge => edge.ref && sameRef(edge.ref, (selection as { ref: FlowEdgeRef }).ref))) selection = null;
      if (!editable()) selection = null;
      updatePalette();
      refreshOverlay();
    } catch (failure) {
      if (current !== ticket || destroyed) return;
      svg = '';
      error = failure instanceof Error ? failure.message : 'Mermaid syntax error.';
      renderedBody = null;
      nodes = new Map();
      edges = [];
      updateSubgraphs = null;
      root.removeAttribute('data-draggable');
      selection = hovered = null;
      updatePalette();
      refreshOverlay();
      showMessage('error', error);
    } finally {
      removeZenUmlGlobalStyles(doc);
      removeRenderArtifacts(doc, id);
    }
  }

  const onViewChange = () => refreshOverlay();
  const resizeObserver = doc.defaultView?.ResizeObserver ? new doc.defaultView.ResizeObserver(onViewChange) : null;
  resizeObserver?.observe(root);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('scroll', onViewChange);
  root.addEventListener('pointermove', onHover);
  root.addEventListener('pointerleave', () => { if (!connecting) { hovered = null; refreshOverlay(); } });
  handles.forEach(handle => handle.addEventListener('pointerdown', onHandleDown));
  deleteButton.addEventListener('pointerdown', event => event.preventDefault());
  deleteButton.addEventListener('click', () => deleteSelection());
  preview.style.display = 'none';
  place(selectionBox, null);
  place(targetBox, null);
  placeHandles(targetHandles, null);

  async function update(next: string) {
    source = next;
    const layout = readLayout(next);
    offsets = Object.assign(Object.create(null), layout.offsets);
    savedView = layout.view ? fromLayoutView(layout.view) : null;
    if (layout.body === renderedBody && svg) {
      applyOffsets();
      fitView();
      expandView();
      refreshOverlay();
      return;
    }
    await draw(layout.body);
  }

  const renderer: DiagramRenderer = {
    element: root,
    setSource(next) {
      // A source set from outside starts without a selection.
      if (next !== source && selection) {
        selection = null;
        updatePalette();
        refreshOverlay();
      }
      return update(next);
    },
    getSource: () => source,
    setCursor(offset) {
      cursor = offset;
      updatePalette();
    },
    getSvg: () => svg,
    getError: () => error,
    destroy() {
      destroyed = true;
      endDrag?.();
      resizeObserver?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      root.remove();
    },
  };
  void renderer.setSource(options.source ?? '');
  return renderer;
}

