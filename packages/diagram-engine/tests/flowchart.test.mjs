import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFlowchartEdge, findFlowchartEdge, parseFlowchart, renameFlowchartNode, setFlowchartEdgeLabel, setFlowchartEdgeType,
} from '../dist/flowchart.js';

const source = `flowchart LR
    A["Start"] --> B{"Ready?"}
    B -->|Yes| C("Done")
    B -- No --> D[("Queue")]
    D --> A`;

const pairs = text => parseFlowchart(text).edges.map(edge => `${edge.from}>${edge.to}:${edge.link.op}${edge.link.label === null ? '' : `|${edge.link.label}`}`);

test('edges are read with their arrow and annotation in every written form', () => {
  assert.deepEqual(pairs(source), ['A>B:-->', 'B>C:-->|Yes', 'B>D:-->|No', 'D>A:-->']);
  assert.deepEqual(pairs('graph TD\n  A --> B --> C; C -.-> D\n  E & F ==> G\n  H -. maybe .-> I\n  J == big ==> K\n  L --o M\n  N <--> O'),
    ['A>B:-->', 'B>C:-->', 'C>D:-.->', 'E>G:==>', 'F>G:==>', 'H>I:-.->|maybe', 'J>K:==>|big', 'L>M:--o', 'N>O:<-->']);
});

test('arrows inside labels, subgraph lines and the layout comment are not edges', () => {
  const text = 'flowchart LR\n    subgraph S["Group --> name"]\n      A["a --> b"]\n    end\n    classDef big fill:#f00\n    A --> B\n%% meldrift-layout: {"A":[1,2]}';
  assert.deepEqual(pairs(text), ['A>B:-->']);
  assert.deepEqual(parseFlowchart(text).nodes.map(node => node.id), ['A', 'A', 'B']);
});

test('swimlanes are read like flowcharts', () => {
  assert.deepEqual(pairs('swimlane-beta LR\n    subgraph Team\n      A["Start"]\n      B["End"]\n    end\n    A --> B'), ['A>B:-->']);
});

test('renaming changes the label inside the node shape', () => {
  assert.match(renameFlowchartNode(source, 'B', 'Go?'), /B\{"Go\?"\} *\n/);
  assert.match(renameFlowchartNode(source, 'D', 'Wait "here"'), /D\[\("Wait #quot;here#quot;"\)\]/);
  assert.equal(renameFlowchartNode('flowchart LR\n    A[Start] --> B', 'A', 'Begin'), 'flowchart LR\n    A["Begin"] --> B');
  assert.equal(renameFlowchartNode('flowchart LR\n    A>flag] --> B((round))', 'B', 'Ball'), 'flowchart LR\n    A>flag] --> B(("Ball"))');
});

test('a node written without a label gets one; the @{} form keeps its shape', () => {
  assert.equal(renameFlowchartNode('flowchart LR\n    A --> B', 'B', 'End'), 'flowchart LR\n    A --> B["End"]');
  assert.equal(renameFlowchartNode('flowchart LR\n    A@{ shape: rounded, label: "Old" }', 'A', 'New'), 'flowchart LR\n    A@{ shape: rounded, label: "New" }');
  assert.equal(renameFlowchartNode('flowchart LR\n    A@{ shape: rounded }', 'A', 'New'), 'flowchart LR\n    A@{ shape: rounded, label: "New" }');
});

test('annotations are set, replaced and cleared in the pipe form', () => {
  const plain = { from: 'A', to: 'B', occurrence: 0 };
  assert.match(setFlowchartEdgeLabel(source, plain, 'Go'), /A\["Start"\] -->\|Go\| B/);
  assert.match(setFlowchartEdgeLabel(source, { from: 'B', to: 'C', occurrence: 0 }, 'Sure'), /B -->\|Sure\| C/);
  assert.match(setFlowchartEdgeLabel(source, { from: 'B', to: 'D', occurrence: 0 }, 'Later'), /B -->\|Later\| D/);
  assert.match(setFlowchartEdgeLabel(source, { from: 'B', to: 'C', occurrence: 0 }, ''), /B --> C/);
  assert.match(setFlowchartEdgeLabel(source, plain, 'a|b'), /-->\|a#124;b\|/);
});

test('arrow types change and keep the annotation', () => {
  assert.match(setFlowchartEdgeType(source, { from: 'B', to: 'C', occurrence: 0 }, '-.->'), /B -\.->\|Yes\| C/);
  assert.match(setFlowchartEdgeType(source, { from: 'D', to: 'A', occurrence: 0 }, '==>'), /D ==> A/);
});

test('the second of two arrows between the same nodes is found by its occurrence', () => {
  const twice = 'flowchart LR\n    A --> B\n    A -.-> B';
  assert.equal(findFlowchartEdge(twice, { from: 'A', to: 'B', occurrence: 1 }).link.op, '-.->');
  assert.equal(findFlowchartEdge(twice, { from: 'A', to: 'B', occurrence: 2 }), null);
});

test('a new arrow goes after the last statement and before the layout comment', () => {
  assert.equal(addFlowchartEdge(`${source}\n%% meldrift-layout: {"A":[1,2]}`, 'C', 'D'), `${source}\n    C --> D\n%% meldrift-layout: {"A":[1,2]}`);
  assert.equal(addFlowchartEdge('flowchart TD', 'A', 'B'), 'flowchart TD\n    A --> B');
});

import { deleteFlowchartEdge, deleteFlowchartNode, hasFlowchartEdge, hasFlowchartEdgeBetween } from '../dist/flowchart.js';

test('two nodes are connected once, in either direction', () => {
  assert.equal(hasFlowchartEdgeBetween(source, 'A', 'B'), true);
  assert.equal(hasFlowchartEdgeBetween(source, 'B', 'A'), true);
  assert.equal(hasFlowchartEdgeBetween(source, 'A', 'C'), false);
  // In one direction only: an arrow back is a different arrow.
  assert.equal(hasFlowchartEdge(source, 'A', 'B'), true);
  assert.equal(hasFlowchartEdge(source, 'B', 'A'), false);
});

test('deleting an arrow keeps both nodes and their labels', () => {
  assert.equal(deleteFlowchartEdge(source, { from: 'A', to: 'B', occurrence: 0 }),
    'flowchart LR\n    A["Start"]\n    B{"Ready?"}\n    B -->|Yes| C("Done")\n    B -- No --> D[("Queue")]\n    D --> A');
  assert.equal(deleteFlowchartEdge('flowchart LR\n    A --> B --> C', { from: 'B', to: 'C', occurrence: 0 }), 'flowchart LR\n    A --> B\n    C');
  assert.equal(deleteFlowchartEdge('flowchart LR\n    A --> B; C --> D', { from: 'A', to: 'B', occurrence: 0 }), 'flowchart LR\n    A; B; C --> D');
});

test('deleting a node removes its arrows, lines and style but keeps the other nodes', () => {
  const text = `${source}\n    style B fill:#f9f\n    class B,C done\n    click B call\n%% meldrift-layout: {"B":[4,4]}`;
  assert.equal(deleteFlowchartNode(text, 'B'),
    'flowchart LR\n    A["Start"]\n    C("Done")\n    D[("Queue")]\n    D --> A\n    class C done\n%% meldrift-layout: {"B":[4,4]}');
  assert.equal(deleteFlowchartNode('flowchart LR\n    A["Only"]\n    B', 'A'), 'flowchart LR\n    B');
  assert.equal(deleteFlowchartNode('flowchart LR\n    A & B --> C', 'B'), 'flowchart LR\n    A --> C');
});
