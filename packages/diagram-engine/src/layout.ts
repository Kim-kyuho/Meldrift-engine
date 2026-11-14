/**
 * Node positions moved in the renderer, saved in the Mermaid source as a
 * comment line that Mermaid ignores:
 *
 *   %% meldrift-layout: {"A":[24,-8],"B":[0,40]}
 *
 * Each value is how far a node was moved from where Mermaid placed it.
 */
export type NodeOffsets = Record<string, [number, number]>;

export const LAYOUT_COMMENT = '%% meldrift-layout:';

const layoutLine = /^[ \t]*%%[ \t]*meldrift-layout:[ \t]*(.*?)[ \t]*$/;

function parseOffsets(json: string): NodeOffsets {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const offsets: NodeOffsets = {};
    for (const [id, offset] of Object.entries(value)) {
      if (Array.isArray(offset) && offset.length === 2 && offset.every(part => typeof part === 'number' && Number.isFinite(part))) {
        offsets[id] = [offset[0], offset[1]];
      }
    }
    return offsets;
  } catch {
    return {};
  }
}

/** The diagram source without its layout comment, and the node offsets the comment holds. */
export function readLayout(source: string): { body: string; offsets: NodeOffsets } {
  const lines = source.split('\n');
  let offsets: NodeOffsets = {};
  const kept = lines.filter(line => {
    const match = layoutLine.exec(line.replace(/\r$/, ''));
    if (!match) return true;
    offsets = { ...offsets, ...parseOffsets(match[1]) };
    return false;
  });
  return { body: kept.join('\n'), offsets };
}

/** The source with its layout comment replaced by these offsets, or removed when there are none. */
export function writeLayout(source: string, offsets: NodeOffsets): string {
  const { body } = readLayout(source);
  const entries = Object.entries(offsets)
    .map(([id, [x, y]]): [string, [number, number]] => [id, [Math.round(x), Math.round(y)]])
    .filter(([, [x, y]]) => x || y);
  if (!entries.length) return body;
  const line = `${LAYOUT_COMMENT} ${JSON.stringify(Object.fromEntries(entries))}`;
  return body.endsWith('\n') ? `${body}${line}` : `${body}\n${line}`;
}
