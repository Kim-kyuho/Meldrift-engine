/**
 * Node positions moved in the renderer, saved in the Mermaid source as a
 * comment line that Mermaid ignores:
 *
 *   %% meldrift-layout: {"A":[24,-8],"B":[0,40]}
 *
 * Each value is how far a node was moved from where Mermaid placed it.
 * When nodes were moved past the drawing, the widened view box is saved as
 * `"@view": [x, y, width, height]` so the drawing looks the same when drawn
 * again. Mermaid ids cannot contain `@`.
 */
export type NodeOffsets = Record<string, [number, number]>;

/** A view box: x, y, width and height, as in the SVG attribute. */
export type LayoutView = [number, number, number, number];

const VIEW_KEY = '@view';

export const LAYOUT_COMMENT = '%% meldrift-layout:';

function readLayoutLine(line: string): string | null {
  let start = 0;
  while (line[start] === ' ' || line[start] === '\t') start++;
  if (!line.startsWith('%%', start)) return null;
  start += 2;
  while (line[start] === ' ' || line[start] === '\t') start++;
  const prefix = 'meldrift-layout:';
  if (!line.startsWith(prefix, start)) return null;
  start += prefix.length;
  while (line[start] === ' ' || line[start] === '\t') start++;
  let end = line.length;
  while (line[end - 1] === ' ' || line[end - 1] === '\t') end--;
  return line.slice(start, end);
}

function parseLayout(json: string): { offsets: NodeOffsets; view?: LayoutView } {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return { offsets: {} };
    const offsets: NodeOffsets = {};
    let view: LayoutView | undefined;
    for (const [id, entry] of Object.entries(value)) {
      if (!Array.isArray(entry) || !entry.every(part => typeof part === 'number' && Number.isFinite(part))) continue;
      if (id === VIEW_KEY) {
        if (entry.length === 4 && entry[2] > 0 && entry[3] > 0) view = [entry[0], entry[1], entry[2], entry[3]];
      } else if (entry.length === 2) {
        offsets[id] = [entry[0], entry[1]];
      }
    }
    return view ? { offsets, view } : { offsets };
  } catch {
    return { offsets: {} };
  }
}

/** The diagram source without its layout comment, the node offsets the comment holds, and its view box if saved. */
export function readLayout(source: string): { body: string; offsets: NodeOffsets; view?: LayoutView } {
  const lines = source.split('\n');
  let offsets: NodeOffsets = {};
  let view: LayoutView | undefined;
  const kept = lines.filter(line => {
    const content = readLayoutLine(line.replace(/\r$/, ''));
    if (content === null) return true;
    const layout = parseLayout(content);
    offsets = { ...offsets, ...layout.offsets };
    view = layout.view ?? view;
    return false;
  });
  return view ? { body: kept.join('\n'), offsets, view } : { body: kept.join('\n'), offsets };
}

/**
 * The source with its layout comment replaced by these offsets and view box,
 * or removed when there are none. The view box is rounded outward so it still
 * holds everything it did.
 */
export function writeLayout(source: string, offsets: NodeOffsets, view?: LayoutView): string {
  const { body } = readLayout(source);
  const layout: Record<string, number[]> = Object.fromEntries(Object.entries(offsets)
    .map(([id, [x, y]]): [string, [number, number]] => [id, [Math.round(x), Math.round(y)]])
    .filter(([, [x, y]]) => x || y));
  if (view) {
    // To a tenth, so the drawing keeps its size when drawn again.
    const [x, y, width, height] = view;
    const tenth = (value: number) => Math.round(value * 10) / 10;
    const left = Math.floor(x * 10) / 10, top = Math.floor(y * 10) / 10;
    layout[VIEW_KEY] = [tenth(left), tenth(top), tenth(Math.ceil((x + width) * 10) / 10 - left), tenth(Math.ceil((y + height) * 10) / 10 - top)];
  }
  if (!Object.keys(layout).length) return body;
  const line = `${LAYOUT_COMMENT} ${JSON.stringify(layout)}`;
  return body.endsWith('\n') ? `${body}${line}` : `${body}\n${line}`;
}
