import type { Box } from './geometry.js';
import type { NodeOffsets } from './layout.js';

export interface FlowchartGroup {
  id: string;
  nodes: string[];
}

interface Cluster {
  element: SVGGElement;
  background: SVGGraphicsElement;
  label: SVGGElement | null;
  base: Box;
  box: Box;
  backgroundTransform: string;
  labelTransform: string;
  titlePadding: number;
  minimumWidth: number;
}

function coordinatesIn(element: SVGGraphicsElement, target: SVGGraphicsElement): DOMMatrix | null {
  const from = element.getScreenCTM(), to = target.getScreenCTM();
  return from && to ? to.inverse().multiply(from) : null;
}

function projectBox({ left, top, right, bottom }: Box, matrix: DOMMatrix): Box | null {
  const points = [new DOMPoint(left, top), new DOMPoint(right, top),
    new DOMPoint(left, bottom), new DOMPoint(right, bottom)].map(point => point.matrixTransform(matrix));
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  if (![...xs, ...ys].every(Number.isFinite)) return null;
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

function include(box: Box, bounds: Box) {
  box.left = Math.min(box.left, bounds.left);
  box.top = Math.min(box.top, bounds.top);
  box.right = Math.max(box.right, bounds.right);
  box.bottom = Math.max(box.bottom, bounds.bottom);
}

function boundsIn(element: SVGGraphicsElement, target: SVGGraphicsElement): Box | null {
  const matrix = coordinatesIn(element, target);
  if (!matrix) return null;
  const { x, y, width, height } = element.getBBox();
  return width || height ? projectBox({ left: x, top: y, right: x + width, bottom: y + height }, matrix) : null;
}

function translated(box: Box, x: number, y: number): Box {
  return { left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y };
}

function nodeBounds(id: string, node: SVGGElement, cluster: SVGGElement) {
  let origin: Box | null = null;
  let matrix: DOMMatrix | null = null;
  return (offsets: NodeOffsets): Box | null => {
    const [x, y] = offsets[id] ?? [0, 0];
    const parent = node.parentNode as SVGGraphicsElement | null;
    matrix ??= parent && coordinatesIn(parent, cluster);
    if (!matrix) return null;
    const dx = matrix.a * x + matrix.c * y, dy = matrix.b * x + matrix.d * y;
    if (!origin) {
      // The first measurement already includes the current drag offset.
      const measured = boundsIn(node, cluster);
      if (!measured) return null;
      origin = translated(measured, -dx, -dy);
    }
    return translated(origin, dx, dy);
  };
}

function resize(cluster: Cluster, box: Box) {
  const { base, background, label, backgroundTransform, labelTransform } = cluster;
  const { left, top, right, bottom } = box;
  if (left === cluster.box.left && top === cluster.box.top && right === cluster.box.right && bottom === cluster.box.bottom) return;
  cluster.box = box;
  const width = right - left, height = bottom - top;
  if (background.localName === 'rect' && !backgroundTransform) {
    background.setAttribute('x', String(left));
    background.setAttribute('y', String(top));
    background.setAttribute('width', String(width));
    background.setAttribute('height', String(height));
  } else {
    const sx = width / (base.right - base.left), sy = height / (base.bottom - base.top);
    const transform = `translate(${left}, ${top}) scale(${sx}, ${sy}) translate(${-base.left}, ${-base.top})`;
    background.setAttribute('transform', `${transform} ${backgroundTransform}`.trim());
  }
  const dx = (left + right - base.left - base.right) / 2;
  label?.setAttribute('transform', `translate(${dx}, ${top - base.top}) ${labelTransform}`.trim());
}

/** Mermaid can render the nodes and their enclosing groups in separate SVG layers. */
export function createSubgraphLayout(svg: SVGSVGElement, renderId: string, groups: readonly FlowchartGroup[],
  nodes: ReadonlyMap<string, { element: SVGGElement }>): (offsets: NodeOffsets, nodeId?: string) => void {
  const margin = 12;
  const prefix = `${renderId}-`;
  const clusters = new Map<string, Cluster>();
  for (const element of svg.querySelectorAll<SVGGElement>('g.cluster')) {
    const label = element.querySelector<SVGGElement>(':scope > .cluster-label');
    const background = element.querySelector<SVGGraphicsElement>(':scope > rect, :scope > g:not(.cluster-label)');
    const base = background && boundsIn(background, element);
    if (!background || !base || base.right <= base.left || base.bottom <= base.top) continue;
    const title = label && boundsIn(label, element);
    const center = (base.left + base.right) / 2;
    const titleRadius = title ? Math.max(center - title.left, title.right - center) : 0;
    const id = element.id.startsWith(prefix) ? element.id.slice(prefix.length) : element.id;
    clusters.set(id, {
      element, background, label, base, box: base,
      backgroundTransform: background.getAttribute('transform') ?? '', labelTransform: label?.getAttribute('transform') ?? '',
      titlePadding: title ? Math.max(margin, title.bottom - base.top + margin) : margin,
      minimumWidth: 2 * (titleRadius + margin),
    });
  }
  const byId = new Map(groups.map(group => [group.id, group]));
  const visited = new Set<string>();
  const ordered: FlowchartGroup[] = [];
  function visit(group: FlowchartGroup) {
    if (visited.has(group.id)) return;
    visited.add(group.id);
    for (const id of group.nodes) {
      const child = byId.get(id);
      if (child) visit(child);
    }
    ordered.push(group);
  }
  groups.forEach(visit);

  const parents = new Map<string, string[]>();
  const rank = new Map(ordered.map((group, index) => [group.id, index]));
  const updates = new Map<string, (offsets: NodeOffsets) => void>();
  for (const { id, nodes: members } of ordered) {
    const cluster = clusters.get(id);
    if (!cluster) continue;
    const membersBounds: ((offsets: NodeOffsets) => Box | null)[] = [];
    for (const member of members) {
      const enclosing = parents.get(member);
      if (enclosing) enclosing.push(id);
      else parents.set(member, [id]);
      const child = clusters.get(member);
      const node = nodes.get(member);
      if (child) {
        let matrix: DOMMatrix | null = null;
        membersBounds.push(() => {
          matrix ??= coordinatesIn(child.element, cluster.element);
          return matrix && projectBox(child.box, matrix);
        });
      } else membersBounds.push(node ? nodeBounds(member, node.element, cluster.element) : () => null);
    }
    updates.set(id, offsets => {
      const { base } = cluster;
      const moved = members.some(member => {
        const child = clusters.get(member);
        return child ? child.box !== child.base : offsets[member]?.some(value => value !== 0);
      });
      if (!moved) {
        resize(cluster, base);
        return;
      }
      let box: Box | null = null;
      let missing = false;
      for (const getBounds of membersBounds) {
        const bounds = getBounds(offsets);
        if (!bounds) {
          missing = true;
          continue;
        }
        if (!box) box = { ...bounds };
        else include(box, bounds);
      }
      if (!box) {
        resize(cluster, base);
        return;
      }
      box.left -= margin;
      box.right += margin;
      box.top -= cluster.titlePadding;
      box.bottom += margin;
      // Keep Mermaid's original bounds if some of the group cannot be measured.
      if (missing) include(box, base);
      const titleRoom = Math.max(0, (cluster.minimumWidth - (box.right - box.left)) / 2);
      box.left -= titleRoom;
      box.right += titleRoom;
      resize(cluster, box.left === base.left && box.top === base.top && box.right === base.right && box.bottom === base.bottom ? base : box);
    });
  }

  const affectedByNode = new Map<string, string[]>();
  return (offsets, nodeId) => {
    if (nodeId === undefined) {
      for (const update of updates.values()) update(offsets);
      return;
    }
    let affected = affectedByNode.get(nodeId);
    if (!affected) {
      const enclosing = new Set<string>();
      const pending = [nodeId];
      while (pending.length) {
        for (const parent of parents.get(pending.pop()!) ?? []) {
          if (enclosing.has(parent)) continue;
          enclosing.add(parent);
          pending.push(parent);
        }
      }
      affected = [...enclosing].sort((a, b) => rank.get(a)! - rank.get(b)!);
      affectedByNode.set(nodeId, affected);
    }
    for (const id of affected) updates.get(id)?.(offsets);
  };
}
