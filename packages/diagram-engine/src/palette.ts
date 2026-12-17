import { collectMermaidSymbols, declarationLine, detectMermaidDiagramType, flowchartShapes, getMermaidDiagramDefinition, type MermaidDiagramType } from './language.js';
import { readLayout } from './layout.js';

/**
 * A shape or syntax element offered below the renderer. Its snippet is added
 * at the caret and adds only that element. `$ID` is a new id that the source
 * does not use yet, and the first `Text` is selected to type over. An arrow's
 * `$FROM` and `$TO` are two objects already in the diagram; without them the
 * arrow cannot be added (see `canInsertPaletteItem`).
 */
export interface PaletteItem {
  label: string;
  snippet: string;
  /** A drawn icon for the item; see `paletteIcons`. */
  icon?: string;
  /** Indent like the caret's line (default), one level deeper, or like the first line of the diagram. */
  indent?: 'same' | 'child' | 'top';
  /** A State start or end, offered by whether the diagram has them yet. */
  terminal?: 'start' | 'end';
}

const shapeIcons: Record<string, string> = {
  'Rectangle': 'rectangle', 'Rounded rectangle': 'rounded', 'Stadium': 'stadium', 'Subroutine': 'subroutine',
  'Cylinder': 'cylinder', 'Circle': 'circle', 'Double circle': 'double-circle', 'Asymmetric': 'asymmetric',
  'Diamond': 'diamond', 'Hexagon': 'hexagon', 'Parallelogram': 'parallelogram', 'Parallelogram alt': 'parallelogram-alt',
  'Trapezoid': 'trapezoid', 'Trapezoid alt': 'trapezoid-alt',
};

const flowchartNodes: PaletteItem[] = flowchartShapes.map(shape => ({ label: shape.label, snippet: `$ID${shape.suffix}`, icon: shapeIcons[shape.label] }));

const palettes: Record<MermaidDiagramType, readonly PaletteItem[]> = {
  flowchart: [
    // Arrows are drawn from a node's circles, and changed from the palette when one is selected.
    ...flowchartNodes,
    { label: 'Subgraph', snippet: 'subgraph $ID["Text"]\nend', icon: 'group' },
  ],
  swimlanes: [
    ...flowchartNodes.filter(item => ['Rectangle', 'Rounded rectangle', 'Diamond', 'Circle'].includes(item.label)),
    { label: 'Lane', snippet: 'subgraph $ID["Text"]\nend', icon: 'group' },
  ],
  sequence: [
    { label: 'Participant', snippet: 'participant $ID as Text', icon: 'rectangle' },
    { label: 'Actor', snippet: 'actor $ID as Text', icon: 'actor' },
    { label: 'Message', snippet: '$FROM->>$TO: Text', icon: 'arrow' },
    { label: 'Reply', snippet: '$TO-->>$FROM: Text', icon: 'dotted-arrow' },
    { label: 'Loop', snippet: 'loop Text\nend', icon: 'group' },
    { label: 'Alternative', snippet: 'alt Text\nelse Text\nend', icon: 'group' },
  ],
  class: [
    { label: 'Class', snippet: 'class $ID', icon: 'rectangle' },
    { label: 'Class with members', snippet: 'class $ID {\n    +String Text\n    +run()\n}', icon: 'class' },
    { label: 'Inheritance', snippet: '$FROM <|-- $TO', icon: 'arrow' },
    { label: 'Composition', snippet: '$FROM *-- $TO', icon: 'link' },
    { label: 'Aggregation', snippet: '$FROM o-- $TO', icon: 'link' },
    { label: 'Association', snippet: '$FROM --> $TO', icon: 'arrow' },
    { label: 'Dependency', snippet: '$FROM ..> $TO', icon: 'dotted-arrow' },
    { label: 'Realization', snippet: '$FROM ..|> $TO', icon: 'dotted-arrow' },
    { label: 'Note', snippet: 'note "Text"', icon: 'note' },
  ],
  state: [
    { label: 'State', snippet: 'state "Text" as $ID', icon: 'rounded' },
    { label: 'Start', snippet: '[*]', icon: 'start', terminal: 'start' },
    // An end is reached from a state: the last one in the source.
    { label: 'End', snippet: '$LAST --> [*]', icon: 'end', terminal: 'end' },
    { label: 'Choice', snippet: 'state $ID <<choice>>', icon: 'diamond' },
    { label: 'Fork', snippet: 'state $ID <<fork>>', icon: 'bar' },
    { label: 'Composite state', snippet: 'state $ID {\n}', icon: 'group' },
  ],
  er: [
    { label: 'Entity', snippet: '$ID {\n    string Text\n}', icon: 'class' },
    { label: 'One to many', snippet: '$FROM ||--o{ $TO : Text', icon: 'link' },
    { label: 'One to one', snippet: '$FROM ||--|| $TO : Text', icon: 'link' },
    { label: 'Many to many', snippet: '$FROM }o--o{ $TO : Text', icon: 'link' },
    { label: 'Zero or one', snippet: '$FROM |o--o| $TO : Text', icon: 'link' },
  ],
  journey: [
    { label: 'Section', snippet: 'section Text', icon: 'group' },
    { label: 'Task', snippet: 'Text: 5: User', icon: 'rectangle', indent: 'child' },
  ],
  gantt: [
    { label: 'Section', snippet: 'section Text', icon: 'group' },
    { label: 'Task', snippet: 'Text: 2026-01-02, 2d', icon: 'bar' },
    { label: 'Done task', snippet: 'Text: done, 2026-01-01, 1d', icon: 'bar' },
    { label: 'Active task', snippet: 'Text: active, 2026-01-03, 2d', icon: 'bar' },
    { label: 'Milestone', snippet: 'Text: milestone, 2026-01-05, 0d', icon: 'diamond' },
  ],
  pie: [
    { label: 'Slice', snippet: '"Text" : 50', icon: 'pie' },
  ],
  quadrant: [
    { label: 'Point', snippet: 'Text: [0.30, 0.70]', icon: 'circle' },
    { label: 'Quadrant label', snippet: 'quadrant-1 Text', icon: 'rectangle' },
  ],
  requirement: [
    { label: 'Requirement', snippet: 'requirement $ID {\n    id: 2\n    text: "Text"\n    risk: medium\n    verifymethod: test\n}', icon: 'class' },
    { label: 'Functional requirement', snippet: 'functionalRequirement $ID {\n    id: 3\n    text: "Text"\n    risk: low\n    verifymethod: inspection\n}', icon: 'class' },
    { label: 'Element', snippet: 'element $ID {\n    type: "Text"\n}', icon: 'rectangle' },
    { label: 'Satisfies', snippet: '$FROM - satisfies -> $TO', icon: 'arrow' },
    { label: 'Traces', snippet: '$FROM - traces -> $TO', icon: 'dotted-arrow' },
    { label: 'Contains', snippet: '$FROM - contains -> $TO', icon: 'link' },
  ],
  git: [
    { label: 'Commit', snippet: 'commit', icon: 'circle' },
    { label: 'Commit with message', snippet: 'commit id: "Text"', icon: 'circle' },
    { label: 'Branch', snippet: 'branch $ID', icon: 'branch' },
    { label: 'Tag', snippet: 'commit tag: "Text"', icon: 'note' },
  ],
  c4: [
    { label: 'Person', snippet: 'Person($ID, "Text")', icon: 'actor' },
    { label: 'System', snippet: 'System($ID, "Text")', icon: 'rectangle' },
    { label: 'External system', snippet: 'System_Ext($ID, "Text")', icon: 'rectangle' },
    { label: 'Database', snippet: 'SystemDb($ID, "Text")', icon: 'cylinder' },
    { label: 'Relationship', snippet: 'Rel($FROM, $TO, "Text")', icon: 'arrow' },
  ],
  mindmap: [
    { label: 'Topic', snippet: 'Text', icon: 'text', indent: 'child' },
    { label: 'Square', snippet: '$ID[Text]', icon: 'rectangle', indent: 'child' },
    { label: 'Rounded', snippet: '$ID(Text)', icon: 'rounded', indent: 'child' },
    { label: 'Circle', snippet: '$ID((Text))', icon: 'circle', indent: 'child' },
    { label: 'Bang', snippet: '$ID))Text((', icon: 'bang', indent: 'child' },
    { label: 'Cloud', snippet: '$ID)Text(', icon: 'cloud', indent: 'child' },
    { label: 'Hexagon', snippet: '$ID{{Text}}', icon: 'hexagon', indent: 'child' },
  ],
  timeline: [
    { label: 'Period', snippet: '2027 : Text', icon: 'bar' },
    { label: 'Section', snippet: 'section Text', icon: 'group' },
  ],
  zenuml: [
    { label: 'Actor', snippet: '@Actor $ID', icon: 'actor' },
    { label: 'Participant', snippet: '$ID', icon: 'rectangle' },
    { label: 'Message', snippet: '$FROM -> $TO: Text', icon: 'arrow' },
    { label: 'Method call', snippet: '$FROM -> $TO.Text()', icon: 'arrow' },
    { label: 'Condition', snippet: 'if(Text) {\n}', icon: 'group' },
    { label: 'Loop', snippet: 'while(Text) {\n}', icon: 'group' },
  ],
  sankey: [
    { label: 'Flow', snippet: 'Text,Target,5', icon: 'link' },
  ],
  xychart: [
    { label: 'Line', snippet: 'line [3, 6, 9]', icon: 'line' },
    { label: 'Bar', snippet: 'bar [4, 2, 7]', icon: 'bar' },
  ],
  block: [
    { label: 'Block', snippet: '$ID["Text"]', icon: 'rectangle' },
    { label: 'Rounded block', snippet: '$ID("Text")', icon: 'rounded' },
    { label: 'Circle', snippet: '$ID(("Text"))', icon: 'circle' },
    { label: 'Space', snippet: 'space', icon: 'space' },
    { label: 'Arrow', snippet: '$FROM --> $TO', icon: 'arrow' },
  ],
  packet: [
    { label: 'Field', snippet: '$BITS: "Text"', icon: 'rectangle' },
  ],
  kanban: [
    { label: 'Column', snippet: '$ID[Text]', icon: 'group', indent: 'top' },
    { label: 'Task', snippet: '$ID[Text]', icon: 'rectangle', indent: 'child' },
  ],
  architecture: [
    { label: 'Group', snippet: 'group $ID(cloud)[Text]', icon: 'group' },
    { label: 'Server', snippet: 'service $ID(server)[Text]', icon: 'rectangle' },
    { label: 'Database', snippet: 'service $ID(database)[Text]', icon: 'cylinder' },
    { label: 'Disk', snippet: 'service $ID(disk)[Text]', icon: 'cylinder' },
    { label: 'Internet', snippet: 'service $ID(internet)[Text]', icon: 'cloud' },
    { label: 'Junction', snippet: 'junction $ID', icon: 'circle' },
    { label: 'Edge', snippet: '$FROM:R --> L:$TO', icon: 'arrow' },
  ],
  radar: [
    { label: 'Curve', snippet: 'curve $ID["Text"]{$RADAR}', icon: 'pie' },
  ],
  eventmodeling: [
    { label: 'Interface', snippet: 'tf $FRAME ui Text', icon: 'rectangle' },
    { label: 'Command', snippet: 'tf $FRAME cmd Text', icon: 'rectangle' },
    { label: 'Event', snippet: 'tf $FRAME evt Text', icon: 'rectangle' },
    { label: 'Read model', snippet: 'tf $FRAME rmo Text', icon: 'rectangle' },
    { label: 'Processor', snippet: 'tf $FRAME pcr Text', icon: 'rectangle' },
  ],
  treemap: [
    { label: 'Section', snippet: '"Text"', icon: 'group', indent: 'top' },
    { label: 'Item', snippet: '"Text": 5', icon: 'rectangle', indent: 'child' },
  ],
  venn: [
    { label: 'Set', snippet: 'set $ID["Text"]', icon: 'circle' },
    { label: 'Union', snippet: 'union $FROM,$TO["Text"]', icon: 'double-circle' },
  ],
  ishikawa: [
    { label: 'Cause', snippet: 'Text', icon: 'text', indent: 'top' },
    { label: 'Detail', snippet: 'Text', icon: 'text', indent: 'child' },
  ],
  wardley: [
    { label: 'Component', snippet: 'component $ID [0.50, 0.50]', icon: 'circle' },
    { label: 'Anchor', snippet: 'anchor $ID [0.95, 0.50]', icon: 'actor' },
    { label: 'Link', snippet: '$FROM -> $TO', icon: 'arrow' },
  ],
  cynefin: [
    { label: 'Complex', snippet: 'complex\n  "Text"', icon: 'rectangle', indent: 'top' },
    { label: 'Complicated', snippet: 'complicated\n  "Text"', icon: 'rectangle', indent: 'top' },
    { label: 'Chaotic', snippet: 'chaotic\n  "Text"', icon: 'rectangle', indent: 'top' },
    { label: 'Item', snippet: '"Text"', icon: 'text', indent: 'child' },
  ],
  treeView: [
    { label: 'Item', snippet: '└── Text', icon: 'text', indent: 'child' },
    { label: 'Branch', snippet: '├── Text', icon: 'branch', indent: 'child' },
  ],
  railroad: [
    { label: 'Terminal', snippet: '$ID = terminal("Text");', icon: 'rounded' },
    { label: 'Sequence', snippet: '$ID = sequence(terminal("Text"), nonterminal("other"));', icon: 'arrow' },
    { label: 'Choice', snippet: '$ID = choice(terminal("Text"), terminal("b"));', icon: 'branch' },
    { label: 'Optional', snippet: '$ID = optional(terminal("Text"));', icon: 'dotted-arrow' },
    { label: 'One or more', snippet: '$ID = oneOrMore(terminal("Text"));', icon: 'loop' },
    { label: 'Zero or more', snippet: '$ID = zeroOrMore(terminal("Text"));', icon: 'loop' },
  ],
  railroadEbnf: [
    { label: 'Rule', snippet: '$ID = "Text" ;', icon: 'rounded' },
    { label: 'Sequence', snippet: '$ID = "Text" , other ;', icon: 'arrow' },
    { label: 'Choice', snippet: '$ID = "Text" | "b" ;', icon: 'branch' },
    { label: 'Optional', snippet: '$ID = [ "Text" ] ;', icon: 'dotted-arrow' },
    { label: 'Repetition', snippet: '$ID = { "Text" } ;', icon: 'loop' },
  ],
  railroadAbnf: [
    { label: 'Rule', snippet: '$ID = "Text" ;', icon: 'rounded' },
    { label: 'Concatenation', snippet: '$ID = "Text" other ;', icon: 'arrow' },
    { label: 'Alternative', snippet: '$ID = "Text" / "b" ;', icon: 'branch' },
    { label: 'Optional', snippet: '$ID = [ "Text" ] ;', icon: 'dotted-arrow' },
    { label: 'Repetition', snippet: '$ID = *"Text" ;', icon: 'loop' },
  ],
  railroadPeg: [
    { label: 'Rule', snippet: '$ID <- "Text" ;', icon: 'rounded' },
    { label: 'Sequence', snippet: '$ID <- "Text" other ;', icon: 'arrow' },
    { label: 'Ordered choice', snippet: '$ID <- "Text" / "b" ;', icon: 'branch' },
    { label: 'Optional', snippet: '$ID <- "Text"? ;', icon: 'dotted-arrow' },
    { label: 'Zero or more', snippet: '$ID <- "Text"* ;', icon: 'loop' },
    { label: 'One or more', snippet: '$ID <- "Text"+ ;', icon: 'loop' },
  ],
};

const idPrefixes: Partial<Record<MermaidDiagramType, string>> = {
  flowchart: 'N', swimlanes: 'N', sequence: 'P', class: 'Class', state: 'State', er: 'ENTITY', requirement: 'req',
  git: 'branch', c4: 'item', mindmap: 'node', zenuml: 'P', block: 'B', kanban: 'item', architecture: 'node',
  radar: 'curve', venn: 'S', wardley: 'Item', railroad: 'rule', railroadEbnf: 'rule', railroadAbnf: 'rule', railroadPeg: 'rule',
};

// Objects the language module does not collect, but that arrows here connect.
const extraSymbols: Partial<Record<MermaidDiagramType, RegExp>> = {
  c4: /^\s*\w+\(\s*([\w-]+)\s*,/gm,
  block: /^\s*([A-Za-z_][\w-]*)\s*[[(]/gm,
  zenuml: /^\s*(?:@\w+\s+)?([A-Za-z_]\w*)\s*(?:->|$)/gm,
  wardley: /^\s*(?:component|anchor)\s+([\w-]+)\s*\[/gm,
  // The object on the right of a relation or transition.
  er: /^\s*[A-Za-z_][\w-]*\s+[|}o{][|}o{.-]*\s+([A-Za-z_][\w-]*)/gm,
  state: /-->\s*([A-Za-z_][\w-]*)/gm,
};

/** The objects of a diagram that an arrow can connect, in order. */
function symbolsOf(body: string, type: MermaidDiagramType): string[] {
  if (type === 'architecture') return [...body.matchAll(/^\s*service\s+([\w-]+)/gm)].map(match => match[1]);
  const ids = collectMermaidSymbols(body, type).map(symbol => symbol.id);
  const extra = extraSymbols[type];
  if (extra) for (const match of body.matchAll(extra)) if (!ids.includes(match[1])) ids.push(match[1]);
  return ids;
}

const endpointsOf = (item: PaletteItem) => item.snippet.includes('$TO') ? 2 : item.snippet.includes('$FROM') ? 1 : 0;

/** The line an item goes on or after, for a caret: see `planPaletteInsert`. */
function insertionTarget(source: string, cursor: number) {
  const starts = [0];
  for (let index = 0; index < source.length; index++) if (source[index] === '\n') starts.push(index + 1);
  const lineAt = (index: number) => source.slice(starts[index], index + 1 < starts.length ? starts[index + 1] - 1 : source.length);
  const isLayout = (index: number) => /^\s*%%\s*meldrift-layout:/.test(lineAt(index));
  const declaration = declarationLine(source);
  const declarationIndex = starts.findIndex((_, index) => lineAt(index).trim() === declaration && !!declaration);
  let target = 0;
  for (let index = 0; index < starts.length; index++) if (starts[index] <= cursor) target = index;
  // Above the declaration (frontmatter, directives) means right after it; the layout comment stays last.
  if (target < declarationIndex) target = declarationIndex;
  while (target > declarationIndex && isLayout(target)) target--;
  const empty = target > declarationIndex && !lineAt(target).trim();
  return { starts, lineAt, isLayout, declarationIndex, target, empty };
}

/**
 * The lines of the State block an item would go in: the diagram itself, or
 * the composite state around the caret, without the blocks inside it.
 */
function stateScope(source: string, cursor: number): string {
  const { starts, lineAt, isLayout, declarationIndex, target, empty } = insertionTarget(source, cursor);
  const keys: string[] = [];
  let stack: number[] = [];
  let scope = '';
  for (let index = declarationIndex + 1; index < starts.length; index++) {
    if (empty && index === target) scope = stack.join();
    const text = lineAt(index);
    // A composite state's own line belongs to the block around it.
    keys[index] = stack.join();
    if (/\{\s*$/.test(text)) stack = [...stack, index];
    else if (/^\s*\}\s*$/.test(text)) { keys[index] = '}'; stack = stack.slice(0, -1); }
    if (!empty && index === target) scope = stack.join();
  }
  return keys.map((key, index) => key === scope && !isLayout(index) ? lineAt(index) : null).filter(line => line !== null).join('\n');
}

const STATE_WORDS = new Set(['state', 'note', 'end', 'direction', 'classDef', 'class', 'style', 'as']);

/** The state written last in a State diagram, for an end to follow. */
function lastState(body: string): string | null {
  const lines = body.split('\n');
  const declaration = lines.findIndex(line => /^\s*stateDiagram/.test(line));
  const text = lines.slice(declaration + 1).join('\n');
  let last: string | null = null;
  const pattern = /^\s*state\s+(?:"[^"\n]*"\s+as\s+)?([A-Za-z_][\w-]*)|([A-Za-z_][\w-]*)\s*-->|-->\s*([A-Za-z_][\w-]*)|^\s*([A-Za-z_][\w-]*)\s*(?::|$)/gm;
  for (const match of text.matchAll(pattern)) {
    const id = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (id && !STATE_WORDS.has(id)) last = id;
  }
  return last;
}

/** Whether a State diagram has a start, and an end. */
function terminalsOf(body: string): { start: boolean; end: boolean } {
  return { start: /\[\*\]\s*-->|^\s*\[\*\]\s*$/m.test(body), end: /-->\s*\[\*\]/.test(body) };
}

/**
 * Whether an item can be added at the caret: an arrow needs its objects, and
 * a State end needs a start. The diagram and each composite state have one
 * start and one end of their own.
 */
export function canInsertPaletteItem(source: string, item: PaletteItem, type: MermaidDiagramType = detectMermaidDiagramType(source), cursor = source.length): boolean {
  const { body } = readLayout(source);
  if (item.terminal) {
    const scope = stateScope(source, cursor);
    const { start, end } = terminalsOf(scope);
    // With both a start and an end there is nothing more to add here.
    if (start && end) return false;
    return item.terminal === 'start' || (start && !!lastState(scope));
  }
  const needed = endpointsOf(item);
  return !needed || symbolsOf(body, type).length >= needed;
}

/** The shapes and syntax elements offered for a diagram type. */
export function getMermaidPalette(type: MermaidDiagramType): readonly PaletteItem[] {
  return palettes[type] ?? [];
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where and what to insert for a palette item, at the caret: on the caret's
 * line when it is empty, otherwise on a new line after it. Text from `at` to
 * `to` (an empty line's spaces) is replaced.
 */
export function planPaletteInsert(source: string, cursor: number, item: PaletteItem, type: MermaidDiagramType = detectMermaidDiagramType(source)): { at: number; to: number; text: string; selection: [number, number] } {
  const used: string[] = [];
  const taken = (id: string) => used.includes(id) || new RegExp(`(^|[^\\w-])${escapeRegExp(id)}($|[^\\w-])`).test(source);
  const newId = (prefix: string) => {
    let n = 1;
    while (taken(`${prefix}${n}`)) n++;
    used.push(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
  const prefix = idPrefixes[type] ?? 'item';
  const { body } = readLayout(source);
  let snippet = item.snippet;
  if (snippet.includes('$ID')) snippet = snippet.replace(/\$ID/g, newId(prefix));
  // An arrow connects objects already there; it never creates any.
  const symbols = endpointsOf(item) ? symbolsOf(body, type) : [];
  if (snippet.includes('$FROM')) snippet = snippet.replace(/\$FROM/g, symbols[0] ?? newId(prefix));
  if (snippet.includes('$TO')) snippet = snippet.replace(/\$TO/g, symbols[1] ?? newId(prefix));
  if (snippet.includes('$LAST')) snippet = snippet.replace(/\$LAST/g, lastState(stateScope(source, cursor)) ?? newId(prefix));
  if (snippet.includes('$BITS')) {
    const end = Math.max(-1, ...[...body.matchAll(/^\s*(?:\d+-)?(\d+)\s*:/gm)].map(match => Number(match[1])));
    snippet = snippet.replace('$BITS', `${end + 1}-${end + 8}`);
  }
  if (snippet.includes('$FRAME')) {
    const frame = Math.max(0, ...[...body.matchAll(/^\s*(?:tf|timeframe)\s+(\d+)/gm)].map(match => Number(match[1]))) + 1;
    snippet = snippet.replace('$FRAME', String(frame).padStart(2, '0'));
  }
  if (snippet.includes('$RADAR')) {
    const axes = body.split('\n').reduce((count, line) => {
      const text = line.trim();
      if (!text.startsWith('axis')) return count;
      const remainder = text.slice(4).trim();
      return count + (remainder ? remainder.split(',').length : 0);
    }, 0);
    snippet = snippet.replace('$RADAR', Array(Math.max(1, axes)).fill('5').join(', '));
  }
  const lines = snippet.split('\n');

  if (!source.trim()) {
    const definition = getMermaidDiagramDefinition(type);
    const head = `${definition.declarations[0]}${type === 'flowchart' || type === 'swimlanes' ? ' LR' : ''}`;
    const text = `${head}\n${lines.map(line => `    ${line}`).join('\n')}`;
    return { at: 0, to: source.length, text, selection: selectText(text, 0) };
  }

  const { starts, lineAt, isLayout, declarationIndex, target, empty } = insertionTarget(source, cursor);
  const indentOf = (index: number) => /^[ \t]*/.exec(lineAt(index))![0];
  const firstBody = starts.findIndex((_, index) => index > declarationIndex && !!lineAt(index).trim() && !isLayout(index));
  const top = firstBody > 0 ? indentOf(firstBody) : '    ';
  // The line the new one follows: the caret's, or for an empty line the one above it with text.
  let reference = target;
  if (empty) while (reference > declarationIndex && !lineAt(reference).trim()) reference--;
  let indent = reference === declarationIndex ? '    ' : indentOf(reference);
  // Right after a block's opening line, one level deeper.
  if (reference !== declarationIndex && /\{\s*$/.test(lineAt(reference))) indent = `${indentOf(reference)}    `;
  if (empty && lineAt(target)) indent = lineAt(target);
  if (item.indent === 'child') indent = reference === declarationIndex ? top : `${indentOf(reference)}  `;
  else if (item.indent === 'top') indent = top;
  const added = lines.map(line => `${indent}${line}`).join('\n');
  if (empty) {
    const at = starts[target];
    return { at, to: at + lineAt(target).length, text: added, selection: selectText(added, at) };
  }
  const at = starts[target] + lineAt(target).length;
  const text = `\n${added}`;
  return { at, to: at, text, selection: selectText(text, at) };
}

function selectText(text: string, at: number): [number, number] {
  const index = text.indexOf('Text');
  return index < 0 ? [at + text.length, at + text.length] : [at + index, at + index + 4];
}

/** Small SVG drawings for palette icons, in a 24 by 16 box. */
export const paletteIcons: Record<string, string> = {
  'rectangle': '<rect x="3" y="3" width="18" height="10"/>',
  'rounded': '<rect x="3" y="3" width="18" height="10" rx="3"/>',
  'stadium': '<rect x="3" y="3" width="18" height="10" rx="5"/>',
  'subroutine': '<rect x="3" y="3" width="18" height="10"/><path d="M6 3v10M18 3v10"/>',
  'cylinder': '<path d="M5 4.5v7c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-7"/><ellipse cx="12" cy="4.5" rx="7" ry="2"/>',
  'circle': '<circle cx="12" cy="8" r="5.5"/>',
  'double-circle': '<circle cx="12" cy="8" r="6"/><circle cx="12" cy="8" r="4"/>',
  'asymmetric': '<path d="M3 3h18v10H3l4-5z"/>',
  'diamond': '<path d="M12 2l7 6-7 6-7-6z"/>',
  'hexagon': '<path d="M7 3h10l4 5-4 5H7L3 8z"/>',
  'parallelogram': '<path d="M7 3h15l-5 10H2z"/>',
  'parallelogram-alt': '<path d="M2 3h15l5 10H7z"/>',
  'trapezoid': '<path d="M7 3h10l4 10H3z"/>',
  'trapezoid-alt': '<path d="M3 3h18l-4 10H7z"/>',
  'arrow': '<path d="M3 8h16M15 4l4 4-4 4"/>',
  'dotted-arrow': '<path d="M3 8h16" stroke-dasharray="2 2"/><path d="M15 4l4 4-4 4"/>',
  'thick-arrow': '<path d="M3 8h15M14 4l4 4-4 4" stroke-width="2.6"/>',
  'link': '<path d="M3 8h18"/>',
  'dotted-link': '<path d="M3 8h18" stroke-dasharray="2 2"/>',
  'thick-link': '<path d="M3 8h18" stroke-width="2.6"/>',
  'circle-end': '<path d="M3 8h13"/><circle cx="18.5" cy="8" r="2.5"/>',
  'cross-end': '<path d="M3 8h13M16 5l5 6M21 5l-5 6"/>',
  'group': '<rect x="2" y="2" width="20" height="12" rx="1" stroke-dasharray="3 2"/>',
  'actor': '<circle cx="12" cy="4" r="2"/><path d="M12 6v4M8 8h8M12 10l-3 4M12 10l3 4"/>',
  'note': '<path d="M5 2h10l4 4v8H5z"/><path d="M15 2v4h4"/>',
  'class': '<rect x="4" y="2" width="16" height="12"/><path d="M4 6h16M4 10h16"/>',
  'start': '<circle cx="12" cy="8" r="4" fill="currentColor"/>',
  'end': '<circle cx="12" cy="8" r="5.5"/><circle cx="12" cy="8" r="3" fill="currentColor"/>',
  'bar': '<rect x="3" y="6" width="18" height="4" rx="1" fill="currentColor"/>',
  'pie': '<circle cx="12" cy="8" r="6"/><path d="M12 8V2M12 8l5 3"/>',
  'branch': '<path d="M4 12h6c3 0 4-8 8-8h2M10 12h10"/>',
  'merge': '<path d="M4 4h6c3 0 4 8 8 8h2M4 12h16"/>',
  'text': '<path d="M5 4h14M12 4v9"/>',
  'bang': '<path d="M12 1l2 4 4-2-1 4 4 1-4 2 2 4-4-1-1 4-2-4-2 4-1-4-4 1 2-4-4-2 4-1-1-4 4 2z"/>',
  'cloud': '<path d="M7 13a4 4 0 0 1 0-8 5 5 0 0 1 9 0 4 4 0 0 1 1 8z"/>',
  'line': '<path d="M3 13l5-5 4 3 9-8"/>',
  'space': '<path d="M3 10v3h18v-3"/>',
  'loop': '<path d="M5 10a5 4 0 1 0 2-6M7 1v3H4"/>',
};
