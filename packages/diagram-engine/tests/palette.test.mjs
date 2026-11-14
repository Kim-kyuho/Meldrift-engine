import test from 'node:test';
import assert from 'node:assert/strict';
import { canInsertPaletteItem, getMermaidPalette, paletteIcons, planPaletteInsert } from '../dist/palette.js';
import { mermaidDiagramDefinitions } from '../dist/language.js';

const insert = (source, cursor, item, type) => {
  const plan = planPaletteInsert(source, cursor, item, type);
  return { ...plan, result: source.slice(0, plan.at) + plan.text + source.slice(plan.to) };
};
const item = (type, label) => getMermaidPalette(type).find(entry => entry.label === label);

test('every diagram type has palette items, and their icons exist', () => {
  for (const diagram of mermaidDiagramDefinitions) {
    const items = getMermaidPalette(diagram.id);
    assert.ok(items.length > 0, diagram.id);
    for (const entry of items) if (entry.icon) assert.ok(paletteIcons[entry.icon], `${diagram.id} ${entry.label}`);
  }
  assert.equal(getMermaidPalette('flowchart').filter(entry => entry.label !== 'Subgraph').length, 14);
});

test('a shape goes on a new line after the caret line, with a new id and its text selected', () => {
  const source = 'flowchart LR\n    A["Start"] --> B["End"]\n    B --> C';
  const cursor = source.indexOf('B["End"]');
  const { result, selection, text, at } = insert(source, cursor, item('flowchart', 'Diamond'));
  assert.equal(result, 'flowchart LR\n    A["Start"] --> B["End"]\n    N1{"Text"}\n    B --> C');
  assert.equal(result.slice(selection[0], selection[1]), 'Text');
  assert.equal(at + text.length, result.indexOf('\n    B --> C'));
  // The next shape gets the next free id.
  const again = insert(result, result.indexOf('N1'), item('flowchart', 'Circle')).result;
  assert.match(again, /N1\{"Text"\}\n {4}N2\(\("Text"\)\)/);
});

test('the shape goes where the caret is: on an empty line, or right after the declaration', () => {
  const source = 'flowchart LR\n    A --> B\n\n    B --> C\n%% meldrift-layout: {"A":[1,2]}';
  // An empty line between statements is filled, indented like the line above.
  const empty = insert(source, source.indexOf('\n\n') + 1, item('flowchart', 'Rectangle'));
  assert.equal(empty.result, 'flowchart LR\n    A --> B\n    N1["Text"]\n    B --> C\n%% meldrift-layout: {"A":[1,2]}');
  assert.equal(empty.result.slice(...empty.selection), 'Text');
  // An empty line that already has spaces keeps them.
  assert.equal(insert('flowchart LR\n      \n    A', 14, item('flowchart', 'Circle')).result, 'flowchart LR\n      N1(("Text"))\n    A');
  // On the declaration line, the next line.
  assert.equal(insert(source, 3, item('flowchart', 'Rectangle')).result, 'flowchart LR\n    N1["Text"]\n    A --> B\n\n    B --> C\n%% meldrift-layout: {"A":[1,2]}');
  // On the layout comment, above it.
  assert.equal(insert(source, source.length, item('flowchart', 'Rectangle')).result, 'flowchart LR\n    A --> B\n\n    B --> C\n    N1["Text"]\n%% meldrift-layout: {"A":[1,2]}');
});

test('a palette button adds only its own element; arrows connect objects already there', () => {
  for (const diagram of mermaidDiagramDefinitions) {
    for (const entry of getMermaidPalette(diagram.id)) {
      // Flowchart arrows are drawn from the node circles instead.
      if (['flowchart', 'swimlanes'].includes(diagram.id)) assert.doesNotMatch(entry.snippet, /\$FROM|\$TO/, `${diagram.id} ${entry.label}`);
      assert.doesNotMatch(entry.label, /^(?:Merge main|Checkout main|Evolve)$/, `${diagram.id} ${entry.label}`);
      if (/note/i.test(entry.label)) assert.doesNotMatch(entry.snippet, /\b(?:for|of|over)\b/, `${diagram.id} ${entry.label}`);
    }
  }
  const state = 'stateDiagram-v2\n    [*] --> State1';
  assert.equal(insert(state, state.length, item('state', 'Start')).result, 'stateDiagram-v2\n    [*] --> State1\n    [*]');
  assert.equal(insert(state, state.length, item('state', 'Composite state')).result, 'stateDiagram-v2\n    [*] --> State1\n    state State2 {\n    }');
  assert.equal(insert('sequenceDiagram\n    participant A as User', 40, item('sequence', 'Loop')).result, 'sequenceDiagram\n    participant A as User\n    loop Text\n    end');
  assert.equal(insert('flowchart LR\n    A --> B', 24, item('flowchart', 'Subgraph')).result, 'flowchart LR\n    A --> B\n    subgraph N1["Text"]\n    end');
});

test('an arrow joins the first two objects and is unavailable until there are two', () => {
  const sequence = 'sequenceDiagram\n    participant A as User\n    participant B as System';
  assert.match(insert(sequence, sequence.length, item('sequence', 'Message')).result, /\n {4}A->>B: Text$/);
  assert.match(insert(sequence, sequence.length, item('sequence', 'Reply')).result, /\n {4}B-->>A: Text$/);
  assert.match(insert('classDiagram\n    class ClassA\n    class ClassB', 40, item('class', 'Inheritance')).result, /\n {4}ClassA <\|-- ClassB$/);
  assert.match(insert('C4Context\n    Person(user, "User")\n    System(system, "System")', 60, item('c4', 'Relationship')).result, /\n {4}Rel\(user, system, "Text"\)$/);
  const single = 'sequenceDiagram\n    participant A as User';
  assert.equal(canInsertPaletteItem(single, item('sequence', 'Message')), false);
  assert.equal(canInsertPaletteItem(single, item('sequence', 'Participant')), true);
  assert.equal(canInsertPaletteItem(sequence, item('sequence', 'Message')), true);
  // Objects that only appear on the right of a relation count too.
  assert.match(insert('erDiagram\n    CUSTOMER ||--o{ ORDER : places', 40, item('er', 'One to one')).result, /\n {4}CUSTOMER \|\|--\|\| ORDER : Text$/);
  assert.equal(canInsertPaletteItem('architecture-beta\n    group api(cloud)[API]\n    service a(server)[A] in api\n    service b(disk)[B] in api', item('architecture', 'Edge')), true);
});

test('State has no transition button; its end follows the last state once there is a start', () => {
  assert.equal(item('state', 'Transition'), undefined);
  const start = item('state', 'Start'), end = item('state', 'End');
  // No start yet: a start can be added, an end cannot.
  assert.equal(canInsertPaletteItem('stateDiagram-v2\n    State1', start), true);
  assert.equal(canInsertPaletteItem('stateDiagram-v2\n    State1', end), false);
  // A start but no end: both can be added; the end follows the last state.
  const started = 'stateDiagram-v2\n    [*] --> State1\n    State1 --> State2\n    state "Ready" as State3';
  assert.equal(canInsertPaletteItem(started, start), true);
  assert.equal(canInsertPaletteItem(started, end), true);
  assert.equal(insert(started, started.length, end).result, `${started}\n    State3 --> [*]`);
  // A lone start counts, but an end needs a state to come from.
  assert.equal(canInsertPaletteItem('stateDiagram-v2\n    [*]', end), false);
  assert.equal(canInsertPaletteItem('stateDiagram-v2\n    [*]\n    Idle', end), true);
  // Both a start and an end: neither can be added.
  const finished = `${started}\n    State3 --> [*]`;
  assert.equal(canInsertPaletteItem(finished, start), false);
  assert.equal(canInsertPaletteItem(finished, end), false);
});

test('each composite state has its own start and end, decided where the caret is', () => {
  const start = item('state', 'Start'), end = item('state', 'End');
  const source = 'stateDiagram-v2\n    [*] --> State1\n    State1 --> [*]\n    state State2 {\n        Inner\n    }';
  const at = text => source.indexOf(text) + text.length;
  // The diagram already has both: nothing more at the top level, also after the block.
  assert.equal(canInsertPaletteItem(source, start, 'state', at('State1 --> [*]')), false);
  assert.equal(canInsertPaletteItem(source, end, 'state', source.length), false);
  // Inside the composite state: a start first, then an end from its last state.
  assert.equal(canInsertPaletteItem(source, start, 'state', at('Inner')), true);
  assert.equal(canInsertPaletteItem(source, end, 'state', at('Inner')), false);
  const started = insert(source, at('Inner'), start, 'state').result;
  assert.equal(started, 'stateDiagram-v2\n    [*] --> State1\n    State1 --> [*]\n    state State2 {\n        Inner\n        [*]\n    }');
  const inside = started.indexOf('        [*]') + 11;
  assert.equal(canInsertPaletteItem(started, end, 'state', inside), true);
  const ended = insert(started, inside, end, 'state').result;
  assert.match(ended, /\n {8}\[\*\]\n {8}Inner --> \[\*\]\n {4}\}$/);
  assert.equal(canInsertPaletteItem(ended, start, 'state', inside), false);
  assert.equal(canInsertPaletteItem(ended, end, 'state', inside), false);
  // On the block's opening line the item goes inside it, one level deeper.
  const opening = 'stateDiagram-v2\n    state Box {\n    }';
  assert.equal(insert(opening, opening.indexOf('{') + 1, start, 'state').result, 'stateDiagram-v2\n    state Box {\n        [*]\n    }');
});

test('indent follows the diagram: child items go one level deeper', () => {
  const mindmap = 'mindmap\n  root((Mindmap))\n    Topic';
  assert.equal(insert(mindmap, mindmap.length, item('mindmap', 'Square')).result, `${mindmap}\n      node1[Text]`);
  const kanban = 'kanban\n    todo[Todo]\n      task1[Task]';
  assert.equal(insert(kanban, kanban.length, item('kanban', 'Column')).result, `${kanban}\n    item1[Text]`);
});

test('items that count continue the numbering', () => {
  const end = (source, type, label) => insert(source, source.length, item(type, label)).result;
  assert.match(end('packet-beta\n    0-7: "Header"\n    8-15: "Payload"', 'packet', 'Field'), /\n {4}16-23: "Text"$/);
  assert.match(end('eventmodeling\n    tf 01 ui Interface\n    tf 02 cmd Command', 'eventmodeling', 'Event'), /\n {4}tf 03 evt Text$/);
  assert.match(end('radar-beta\n    axis a["A"], b["B"], c["C"]', 'radar', 'Curve'), /curve curve1\["Text"\]\{5, 5, 5\}$/);
});

test('an empty source starts with the declaration', () => {
  const { result, selection } = insert('', 0, item('flowchart', 'Rectangle'), 'flowchart');
  assert.equal(result, 'flowchart LR\n    N1["Text"]');
  assert.equal(result.slice(...selection), 'Text');
});
