// Reading and changing Flowchart and Swimlanes sources for edits made on the
// drawing: renaming a node, connecting two nodes, and changing an arrow's
// annotation or type. DOM free.

import type { MermaidDiagramType } from './language.js';

/** Diagrams whose nodes are connected, renamed and annotated on the drawing. */
export const mermaidConnectableTypes: ReadonlySet<MermaidDiagramType> = new Set<MermaidDiagramType>(['flowchart']);

/** A node written in the source, with where its label is when it has one. */
export interface FlowNodeRef {
  id: string;
  start: number;
  end: number;
  /** The label between the shape's brackets, quotes included. */
  label: { start: number; end: number } | null;
  /** Written with the `@{ ... }` shape syntax. */
  object: boolean;
}

/** An arrow token between nodes, such as `-->`, `-.->|text|` or `-- text -->`. */
export interface FlowLink {
  start: number;
  end: number;
  /** The arrow without its annotation, such as `-->` or `-.->`. */
  op: string;
  label: string | null;
}

export interface FlowEdge {
  from: string;
  to: string;
  link: FlowLink;
}

/** One statement: nodes joined by arrows, from a line or between semicolons. */
interface FlowStatement {
  start: number;
  end: number;
  /** The whole line, apart from its indent, is this statement. */
  line: boolean;
  indent: string;
  nodes: FlowNodeRef[];
  edges: FlowEdge[];
}

/** An edge by its ends and which of the edges between them it is. */
export interface FlowEdgeRef {
  from: string;
  to: string;
  occurrence: number;
}

// Shape brackets, longest first; a few shapes may close in two ways.
const SHAPES: Array<[string, string[]]> = [
  ['(((', [')))']], ['((', ['))']], ['([', ['])']], ['[[', [']]']], ['[(', [')]']],
  ['[/', ['/]', '\\]']], ['[\\', ['\\]', '/]']], ['{{', ['}}']], ['@{', ['}']],
  ['[', [']']], ['(', [')']], ['{', ['}']], ['>', [']']],
];

const SKIPPED = /^\s*(?:%%|subgraph\b|end\b|direction\b|classDef\b|class\b|style\b|linkStyle\b|click\b|accTitle\b|accDescr\b|title\b|---\s*$)/;
const DECLARATION = /^\s*(?:flowchart|graph|swimlane-beta)\b/;
const LINK = /^([<ox]?(?:-{2,}[>ox]?|={2,}[>ox]?|-\.+-[>ox]?|~~~))(?:\s*\|([^|\n]*)\|)?/;

const isIdChar = (character: string) => /[\wÀ-￿]/.test(character);

function readId(text: string, at: number): number {
  let end = at;
  while (end < text.length) {
    const character = text[end];
    // A hyphen belongs to the id unless it starts an arrow.
    if (isIdChar(character) || (character === '-' && end > at && !/[-.]/.test(text[end + 1] || ''))) end++;
    else break;
  }
  return end;
}

/** The end of a shape opened at `at`, and where its label is. */
function readShape(text: string, at: number): { end: number; label: { start: number; end: number }; object: boolean } | null {
  const shape = SHAPES.find(([open]) => text.startsWith(open, at));
  if (!shape) return null;
  const [open, closes] = shape;
  let index = at + open.length;
  while (text[index] === ' ') index++;
  if (text[index] === '"' && open !== '@{') {
    const quote = text.indexOf('"', index + 1);
    if (quote < 0) return null;
    let close = quote + 1;
    while (text[close] === ' ') close++;
    const closing = closes.find(item => text.startsWith(item, close));
    if (!closing) return null;
    return { end: close + closing.length, label: { start: index, end: quote + 1 }, object: false };
  }
  const found = closes.map(item => [text.indexOf(item, at + open.length), item.length]).filter(([position]) => position >= 0).sort((a, b) => a[0] - b[0])[0];
  if (!found) return null;
  return { end: found[0] + found[1], label: { start: at + open.length, end: found[0] }, object: open === '@{' };
}

type TextLinkMatch = { text: string; op: string; label: string };

function readTextLink(text: string): TextLinkMatch | null {
  let at = 0;
  if (text[at] === '<' || text[at] === 'o' || text[at] === 'x') at++;
  const prefix = text.slice(0, at);
  let start = '';
  if (text.startsWith('--', at) || text.startsWith('==', at)) start = text.slice(at, at + 2);
  else if (text.startsWith('-.', at)) start = '-.';
  else return null;
  at += start.length;
  if (text[at] !== ' ' && text[at] !== '\t') return null;
  while (text[at] === ' ' || text[at] === '\t') at++;
  const labelStart = at;
  for (; at < text.length; at++) {
    if (text[at] !== ' ' && text[at] !== '\t') continue;
    let arrowAt = at;
    while (text[arrowAt] === ' ' || text[arrowAt] === '\t') arrowAt++;
    let end = '';
    if (text[arrowAt] === '.') {
      let dot = arrowAt + 1;
      if (text[dot] !== '-') continue;
      while (text[dot] === '-') dot++;
      end = text.slice(arrowAt, dot);
      if (text[dot] === '>' || text[dot] === 'o' || text[dot] === 'x') end += text[dot];
    } else if (text[arrowAt] === '-' || text[arrowAt] === '=') {
      const char = text[arrowAt];
      let after = arrowAt;
      while (text[after] === char) after++;
      if (after - arrowAt < 2) continue;
      end = text.slice(arrowAt, after);
      if (text[after] === '>' || text[after] === 'o' || text[after] === 'x') end += text[after];
    }
    if (!end) continue;
    const label = text.slice(labelStart, at).trimEnd();
    if (label.includes('|') || label.includes('\n')) continue;
    return { text: text.slice(0, arrowAt + end.length), op: prefix + (end.startsWith('.') ? `-${end}` : end), label };
  }
  return null;
}

/** The nodes and edges written in a Flowchart or Swimlanes source, in order. */
export function parseFlowchart(source: string): { nodes: FlowNodeRef[]; edges: FlowEdge[] } {
  const { nodes, edges } = parseStatements(source);
  return { nodes, edges };
}

function parseStatements(source: string): { nodes: FlowNodeRef[]; edges: FlowEdge[]; statements: FlowStatement[] } {
  const nodes: FlowNodeRef[] = [];
  const edges: FlowEdge[] = [];
  const statements: FlowStatement[] = [];
  let offset = 0;
  let declared = false;
  for (const line of source.split('\n')) {
    const base = offset;
    offset += line.length + 1;
    if (!line.trim() || /^\s*%%/.test(line)) continue;
    if (!declared && DECLARATION.test(line)) { declared = true; continue; }
    if (SKIPPED.test(line)) continue;
    let index = 0;
    const skipSpaces = () => { while (index < line.length && /\s/.test(line[index])) index++; };
    const indent = /^[ \t]*/.exec(line)![0];
    // A statement: groups of nodes joined with & and linked by arrows.
    let previous: string[] = [];
    let pending: FlowLink | null = null;
    let statement: FlowStatement | null = null;
    const close = () => {
      if (statement?.nodes.length) {
        const last = statement.nodes[statement.nodes.length - 1].end;
        statement.end = Math.max(last, statement.edges.length ? statement.edges[statement.edges.length - 1].link.end : last);
        statements.push(statement);
      }
      statement = null;
    };
    while (index < line.length) {
      skipSpaces();
      if (line[index] === ';') { index++; previous = []; pending = null; close(); continue; }
      statement ??= { start: base + index, end: base + index, line: false, indent, nodes: [], edges: [] };
      const group: string[] = [];
      for (;;) {
        skipSpaces();
        const idEnd = readId(line, index);
        if (idEnd === index) break;
        const id = line.slice(index, idEnd);
        const shape = readShape(line, idEnd);
        let end = shape ? shape.end : idEnd;
        if (line.startsWith(':::', end)) end = readId(line, end + 3);
        const ref = { id, start: base + index, end: base + end, label: shape ? { start: base + shape.label.start, end: base + shape.label.end } : null, object: !!shape?.object };
        nodes.push(ref);
        statement.nodes.push(ref);
        group.push(id);
        index = end;
        skipSpaces();
        if (line[index] !== '&') break;
        index++;
      }
      if (!group.length) break;
      if (pending) {
        for (const from of previous) {
          for (const to of group) {
            edges.push({ from, to, link: pending });
            statement.edges.push({ from, to, link: pending });
          }
        }
      }
      previous = group;
      pending = null;
      skipSpaces();
      const rest = line.slice(index);
      const textLink = readTextLink(rest);
      const link = textLink ? null : LINK.exec(rest);
      if (textLink) {
        pending = { start: base + index, end: base + index + textLink.text.length, op: textLink.op, label: textLink.label };
        index += textLink.text.length;
      } else if (link) {
        pending = { start: base + index, end: base + index + link[0].length, op: link[1], label: link[2] ?? null };
        index += link[0].length;
      } else if (line[index] !== ';') break;
    }
    const lineStatements = statements.length;
    close();
    // A statement alone on its line is rewritten as whole lines.
    const own = statements.slice(lineStatements - (statements.length > lineStatements ? 0 : 0));
    const onLine = statements.filter(item => item.start >= base && item.end <= base + line.length);
    if (onLine.length === 1 && !line.slice(onLine[0].end - base).trim() && !line.slice(0, onLine[0].start - base).trim()) onLine[0].line = true;
    void own;
  }
  return { nodes, edges, statements };
}

/** Write a statement again without some of its edges and nodes, keeping every other node and its label. */
function rewriteStatement(source: string, statement: FlowStatement, keepEdge: (edge: FlowEdge) => boolean, keepNode: (id: string) => boolean, elsewhere: ReadonlySet<string>): string {
  const parts: string[] = [];
  const declared = new Set<string>();
  // Labels and shapes are kept where they were written.
  for (const node of statement.nodes) {
    if (!keepNode(node.id) || declared.has(node.id) || node.end - node.start === node.id.length) continue;
    declared.add(node.id);
    parts.push(source.slice(node.start, node.end));
  }
  const linked = new Set<string>();
  for (const edge of statement.edges) {
    if (!keepEdge(edge) || !keepNode(edge.from) || !keepNode(edge.to)) continue;
    parts.push(`${edge.from} ${source.slice(edge.link.start, edge.link.end).trim()} ${edge.to}`);
    linked.add(edge.from).add(edge.to);
  }
  // A node that would be left in no line stays as a plain node.
  for (const node of statement.nodes) {
    if (keepNode(node.id) && !declared.has(node.id) && !linked.has(node.id) && !elsewhere.has(node.id)) {
      declared.add(node.id);
      parts.push(node.id);
    }
  }
  return parts.join(statement.line ? `\n${statement.indent}` : '; ');
}

/** The ids written in statements other than these. */
function idsOutside(statements: FlowStatement[], changed: FlowStatement[]): Set<string> {
  return new Set(statements.filter(statement => !changed.includes(statement)).flatMap(statement => statement.nodes.map(node => node.id)));
}

/** Replace statements from the last to the first, removing lines left empty. */
function replaceStatements(source: string, changes: Array<{ statement: FlowStatement; text: string }>): string {
  let next = source;
  for (const { statement, text } of [...changes].sort((a, b) => b.statement.start - a.statement.start)) {
    let { start, end } = statement;
    if (!text && statement.line) {
      // Remove the whole line, with its line break.
      start = next.lastIndexOf('\n', start - 1) + 1;
      end = next.indexOf('\n', end);
      end = end < 0 ? next.length : end + 1;
      if (end === next.length && start > 0) start--;
      next = next.slice(0, start) + next.slice(end);
    } else next = next.slice(0, start) + text + next.slice(end);
  }
  return next;
}

/** Whether there is already an arrow from one node to another, in that direction. */
export function hasFlowchartEdge(source: string, from: string, to: string): boolean {
  return parseFlowchart(source).edges.some(edge => edge.from === from && edge.to === to);
}

/** Whether two nodes are already connected, in either direction. */
export function hasFlowchartEdgeBetween(source: string, a: string, b: string): boolean {
  return parseFlowchart(source).edges.some(edge => (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a));
}

/** Remove one arrow; the nodes it joined stay. */
export function deleteFlowchartEdge(source: string, ref: FlowEdgeRef): string {
  const { statements } = parseStatements(source);
  const target = findFlowchartEdge(source, ref);
  if (!target) return source;
  const statement = statements.find(item => item.edges.some(edge => edge.link.start === target.link.start && edge.from === target.from && edge.to === target.to));
  if (!statement) return source;
  const text = rewriteStatement(source, statement, edge => !(edge.link.start === target.link.start && edge.from === target.from && edge.to === target.to), () => true, idsOutside(statements, [statement]));
  return replaceStatements(source, [{ statement, text }]);
}

/** Remove a node, every arrow connected to it, and its style, class and click lines. */
export function deleteFlowchartNode(source: string, id: string): string {
  const { statements } = parseStatements(source);
  const touched = statements.filter(statement => statement.nodes.some(node => node.id === id));
  const elsewhere = idsOutside(statements, touched);
  const changes = touched.map(statement => ({ statement, text: rewriteStatement(source, statement, () => true, node => node !== id, elsewhere) }));
  let next = replaceStatements(source, changes);
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  next = next.split('\n').flatMap(line => {
    if (new RegExp(`^\\s*(?:style|click)\\s+${escaped}(?:\\s|$)`).test(line)) return [];
    const trimmed = line.trimStart();
    if (/^class\s/i.test(trimmed)) {
      const prefixLength = line.length - trimmed.length;
      const rest = trimmed.slice(trimmed.search(/\s/) + 1).trimStart();
      const separator = rest.search(/\s/);
      const idsText = separator === -1 ? rest : rest.slice(0, separator);
      const suffix = separator === -1 ? '' : rest.slice(separator);
      const ids = idsText.split(',').filter(item => item !== id);
      return ids.length ? [`${line.slice(0, prefixLength + 5)} ${ids.join(',')}${suffix}`] : [];
    }
    return [line];
  }).join('\n');
  return next;
}

/** The edge an edge reference points to. */
export function findFlowchartEdge(source: string, ref: FlowEdgeRef): FlowEdge | null {
  return parseFlowchart(source).edges.filter(edge => edge.from === ref.from && edge.to === ref.to)[ref.occurrence] ?? null;
}

const quoteLabel = (label: string) => `"${label.replace(/"/g, '#quot;')}"`;

/** Change what a node shows; a node written without a label gets a rectangle with it. */
export function renameFlowchartNode(source: string, id: string, label: string): string {
  const refs = parseFlowchart(source).nodes.filter(node => node.id === id);
  const labelled = refs.find(node => node.label);
  if (labelled?.label) {
    const { start, end } = labelled.label;
    if (labelled.object) {
      const inside = source.slice(start, end);
      const property = /label\s*:\s*("(?:[^"\\]|\\.)*"|[^,}]*)/.exec(inside);
      const next = property
        ? inside.slice(0, property.index) + `label: ${quoteLabel(label)}` + inside.slice(property.index + property[0].length)
        : `${inside.replace(/\s*$/, '')}, label: ${quoteLabel(label)} `;
      return source.slice(0, start) + next + source.slice(end);
    }
    return source.slice(0, start) + quoteLabel(label) + source.slice(end);
  }
  const first = refs[0];
  if (!first) return source;
  return source.slice(0, first.end) + `[${quoteLabel(label)}]` + source.slice(first.end);
}

function writeLink(op: string, label: string | null): string {
  const text = label?.replace(/\|/g, '#124;').replace(/"/g, '#quot;').trim();
  return text ? `${op}|${text}|` : op;
}

/** Set or clear an arrow's annotation. */
export function setFlowchartEdgeLabel(source: string, ref: FlowEdgeRef, label: string): string {
  const edge = findFlowchartEdge(source, ref);
  if (!edge) return source;
  return source.slice(0, edge.link.start) + writeLink(edge.link.op, label) + source.slice(edge.link.end);
}

/** Change an arrow's type, such as `-->` to `-.->`, keeping its annotation. */
export function setFlowchartEdgeType(source: string, ref: FlowEdgeRef, op: string): string {
  const edge = findFlowchartEdge(source, ref);
  if (!edge) return source;
  return source.slice(0, edge.link.start) + writeLink(op, edge.link.label) + source.slice(edge.link.end);
}

/** Add an arrow between two nodes on a new line after the last statement, before the layout comment. */
export function addFlowchartEdge(source: string, from: string, to: string, op = '-->'): string {
  const lines = source.split('\n');
  let last = lines.length - 1;
  while (last > 0 && (!lines[last].trim() || /^\s*%%\s*meldrift-layout:/.test(lines[last]))) last--;
  const declaration = lines.findIndex(line => DECLARATION.test(line));
  const body = lines.find((line, index) => index > declaration && line.trim() && !/^\s*%%/.test(line));
  const indent = body ? /^[ \t]*/.exec(body)![0] : '    ';
  lines.splice(last + 1, 0, `${indent}${from} ${op} ${to}`);
  return lines.join('\n');
}

/** The arrow types offered when an arrow is selected. */
export const flowchartArrowTypes = [
  { label: 'Arrow', op: '-->', icon: 'arrow' },
  { label: 'Open link', op: '---', icon: 'link' },
  { label: 'Dotted arrow', op: '-.->', icon: 'dotted-arrow' },
  { label: 'Dotted link', op: '-.-', icon: 'dotted-link' },
  { label: 'Thick arrow', op: '==>', icon: 'thick-arrow' },
  { label: 'Thick link', op: '===', icon: 'thick-link' },
  { label: 'Circle end', op: '--o', icon: 'circle-end' },
  { label: 'Cross end', op: '--x', icon: 'cross-end' },
] as const;
