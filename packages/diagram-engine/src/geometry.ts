export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };

/** The points Mermaid stores on an edge path in its `data-points` attribute (base64 JSON). */
export function decodePoints(value: string | null): Point[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(atob(value));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((point): point is Point =>
      typeof point === 'object' && point !== null && Number.isFinite(point.x) && Number.isFinite(point.y));
  } catch {
    return [];
  }
}

/**
 * Move the ends of an edge with its nodes. Each point between them moves by
 * a share of both shifts according to how far along the edge it is, so a
 * straight edge stays straight.
 */
export function shiftPoints(points: Point[], start: [number, number], end: [number, number]): Point[] {
  const along = [0];
  for (let index = 1; index < points.length; index++) {
    along.push(along[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  const total = along[along.length - 1];
  return points.map((point, index) => {
    const t = total > 0 ? along[index] / total : index / Math.max(1, points.length - 1);
    return { x: point.x + start[0] * (1 - t) + end[0] * t, y: point.y + start[1] * (1 - t) + end[1] * t };
  });
}

const format = (value: number) => Number(value.toFixed(2));

/** An SVG path of straight segments through points with rounded corners, like Mermaid's edges. */
export function roundedPath(points: Point[], radius = 5): string {
  if (!points.length) return '';
  const parts = [`M${format(points[0].x)},${format(points[0].y)}`];
  for (let index = 1; index < points.length - 1; index++) {
    const previous = points[index - 1], corner = points[index], next = points[index + 1];
    const before = Math.hypot(corner.x - previous.x, corner.y - previous.y);
    const after = Math.hypot(next.x - corner.x, next.y - corner.y);
    const cut = Math.min(radius, before / 2, after / 2);
    if (!cut) continue;
    const from = { x: corner.x + (previous.x - corner.x) * cut / before, y: corner.y + (previous.y - corner.y) * cut / before };
    const to = { x: corner.x + (next.x - corner.x) * cut / after, y: corner.y + (next.y - corner.y) * cut / after };
    parts.push(`L${format(from.x)},${format(from.y)}Q${format(corner.x)},${format(corner.y)},${format(to.x)},${format(to.y)}`);
  }
  const last = points[points.length - 1];
  if (points.length > 1) parts.push(`L${format(last.x)},${format(last.y)}`);
  return parts.join('');
}

/**
 * A right-angled route between two boxes, like an elbow connector: it leaves
 * the side of one box that faces the other and enters the facing side, with
 * the bend halfway between them. Boxes that overlap are gone around.
 */
export function elbowRoute(from: Box, to: Box, gap = 12): Point[] {
  const fx = (from.left + from.right) / 2, fy = (from.top + from.bottom) / 2;
  const tx = (to.left + to.right) / 2, ty = (to.top + to.bottom) / 2;
  const right = to.left - from.right, left = from.left - to.right;
  const below = to.top - from.bottom, above = from.top - to.bottom;
  const across = Math.max(right, left), down = Math.max(below, above);
  if (across >= gap && (across >= down || down < gap)) {
    const [x1, x2] = right >= left ? [from.right, to.left] : [from.left, to.right];
    if (Math.abs(fy - ty) < 0.5) return [{ x: x1, y: fy }, { x: x2, y: fy }];
    const middle = (x1 + x2) / 2;
    return [{ x: x1, y: fy }, { x: middle, y: fy }, { x: middle, y: ty }, { x: x2, y: ty }];
  }
  if (down >= gap) {
    const [y1, y2] = below >= above ? [from.bottom, to.top] : [from.top, to.bottom];
    if (Math.abs(fx - tx) < 0.5) return [{ x: fx, y: y1 }, { x: fx, y: y2 }];
    const middle = (y1 + y2) / 2;
    return [{ x: fx, y: y1 }, { x: fx, y: middle }, { x: tx, y: middle }, { x: tx, y: y2 }];
  }
  // Too close or overlapping: go around the right of both.
  const outside = Math.max(from.right, to.right) + gap * 2;
  return [{ x: from.right, y: fy }, { x: outside, y: fy }, { x: outside, y: ty }, { x: to.right, y: ty }];
}

/** The point halfway along a route, where its annotation goes. */
export function routeMiddle(points: Point[]): Point {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  let half = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (let index = 0; index < lengths.length; index++) {
    if (half <= lengths[index] && lengths[index] > 0) {
      const t = half / lengths[index];
      return { x: points[index].x + (points[index + 1].x - points[index].x) * t, y: points[index].y + (points[index + 1].y - points[index].y) * t };
    }
    half -= lengths[index];
  }
  return points[points.length - 1] ?? { x: 0, y: 0 };
}
