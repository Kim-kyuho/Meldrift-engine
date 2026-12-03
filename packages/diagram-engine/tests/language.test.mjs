import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectMermaidSymbols, detectMermaidDiagramType, findMermaidDiagramType, getMermaidCompletions,
  getMermaidTemplate, hasMermaidHandDrawnLook, mermaidDiagramDefinitions, mermaidDraggableTypes, toggleMermaidHandDrawnLook,
} from '../dist/language.js';

// The Meldrift card's tests for its Mermaid language module.

test('diagram ids and declarations are unique', () => {
  const ids = mermaidDiagramDefinitions.map(diagram => diagram.id);
  const declarations = mermaidDiagramDefinitions.flatMap(diagram => diagram.declarations.map(item => item.toLowerCase()));
  assert.equal(ids.length, 34);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(declarations).size, declarations.length);
});

test('every template is detected as its own type', () => {
  for (const diagram of mermaidDiagramDefinitions) {
    assert.equal(findMermaidDiagramType(diagram.template), diagram.id);
    assert.equal(detectMermaidDiagramType(diagram.template), diagram.id);
    assert.equal(getMermaidTemplate(diagram.id), diagram.template);
  }
});

test('an unknown or empty source falls back to a flowchart', () => {
  assert.equal(findMermaidDiagramType('unknown'), null);
  assert.equal(detectMermaidDiagramType(''), 'flowchart');
  // Comments, directives and frontmatter come before the declaration.
  assert.equal(detectMermaidDiagramType('---\ntitle: x\n---\n%% note\nsequenceDiagram'), 'sequence');
});

test('flowchart shapes are suggested after a node id', () => {
  const source = 'flowchart LR\n    A';
  const result = getMermaidCompletions(source, source.length);
  assert.equal(result.from, source.lastIndexOf('A'));
  for (const [apply, detail] of [['A["Text"]', 'Rectangle'], ['A("Text")', 'Rounded rectangle'], ['A{"Text"}', 'Diamond']]) {
    assert.ok(result.options.some(option => option.apply === apply && option.detail === detail));
  }
});

test('every flowchart relation is suggested after a completed node', () => {
  const source = 'flowchart LR\n    A["Start"]';
  assert.deepEqual(getMermaidCompletions(source, source.length).options.map(option => option.label), ['-->', '---', '-.->', '-.-', '==>', '===', '--o', '--x']);
});

test('objects already in the document are suggested again', () => {
  const source = 'flowchart LR\n    A["Start"] --> B["Finish"]\n    C["Next"] --> ';
  const symbols = collectMermaidSymbols(source);
  for (const symbol of [{ id: 'A', label: 'Start' }, { id: 'B', label: 'Finish' }, { id: 'C', label: 'Next' }]) assert.ok(symbols.some(item => item.id === symbol.id && item.label === symbol.label));
  const labels = getMermaidCompletions(source, source.length).options.filter(option => option.kind === 'symbol').map(option => option.label);
  assert.deepEqual(['A', 'B', 'C'].filter(id => labels.includes(id)), ['A', 'B', 'C']);
});

test('shapes are suggested for a new object typed after an arrow', () => {
  const source = 'flowchart LR\n    A["Start"] --> NewObject';
  const result = getMermaidCompletions(source, source.length);
  assert.equal(result.from, source.lastIndexOf('NewObject'));
  assert.ok(result.options.some(option => option.apply === 'NewObject["Text"]' && option.detail === 'Rectangle'));
  assert.ok(result.options.some(option => option.apply === 'NewObject{"Text"}' && option.detail === 'Diamond'));
});

test('선 자동완성은 다이어그램 종류에 관계없이 기존 공백을 중복 삽입하지 않는다', () => {
  const arrow = source => getMermaidCompletions(source, source.length).options.find(option => option.label === '-->').apply;
  assert.equal(arrow('flowchart LR\n  A '), '--> ');
  assert.equal(arrow('flowchart LR\n  A["Start"] '), '--> ');
  assert.equal(arrow('flowchart LR\n  A["Start"]'), ' --> ');
  assert.equal(arrow('swimlane-beta LR\n  A["Start"]'), ' --> ');
  assert.equal(arrow('swimlane-beta LR\n  A '), '--> ');
  for (const declaration of ['sequenceDiagram', 'classDiagram', 'stateDiagram-v2']) {
    assert.equal(`${declaration}\n  A ` + arrow(`${declaration}\n  A `), `${declaration}\n  A --> `);
  }
});

test('서브그래프 안의 선은 필요한 구분자만 남기고 다음 노드를 제안한다', () => {
  const start = 'flowchart LR\nsubgraph Outer\n  subgraph Inner\n    A["Start"]';
  const options = getMermaidCompletions(start, start.length).options;
  assert.deepEqual(options.map(option => option.apply), ['-->', '--- ', '-.->', '-.- ', '==>', '=== ', '--o', '--x']);
  for (const { apply } of options) {
    const pending = `${start}${apply}`;
    assert.equal(getMermaidCompletions(pending, pending.length).from, pending.length);
    const source = `${pending}NewNode`;
    const result = getMermaidCompletions(source, source.length);
    assert.equal(result.from, pending.length);
    assert.ok(result.options.some(option => option.apply === 'NewNode["Text"]'));
  }
  const chain = `${start}-->B---Target`;
  assert.equal(getMermaidCompletions(chain, chain.length).from, chain.indexOf('Target'));
  const outside = `${start}\n  end\nend\n  X["Outside"]`;
  assert.equal(getMermaidCompletions(outside, outside.length).options[0].apply, ' --> ');
});

test('스윔레인 에디터는 도형, 화살표, 기존 노드와 레인 삽입을 제안한다', () => {
  const header = 'swimlane-beta LR\n  subgraph Team\n    A["Start"]\n    B["Finish"]\n  end\n  ';
  const options = line => getMermaidCompletions(header + line, header.length + line.length).options;
  const fromSubgraph = options('sub').find(option => option.label === 'subgraph');
  assert.equal(fromSubgraph.apply, 'subgraph Lane1["Text"]\n    \n  end');
  assert.equal(options('Lan').find(option => option.label === 'Lane').apply, fromSubgraph.apply);
  assert.ok(options('Hello').some(option => option.apply === 'Hello["Text"]'));
  assert.ok(options('Hello').every(option => option.kind !== 'keyword'));
  assert.ok(options('cla').some(option => option.label === 'classDef' && option.kind === 'keyword'));
  assert.ok(options('A["Start"]').some(option => option.label === '-->' && option.kind === 'relation'));
  assert.ok(options('A --> ').some(option => option.label === 'B' && option.kind === 'symbol'));
  assert.ok(options('A --> NewNode').some(option => option.apply === 'NewNode["Text"]'));
});

test('스윔레인 빈 줄에서는 기본 도형과 레인을 제안하고 기존 ID를 피한다', () => {
  const source = 'swimlane-beta LR\n  subgraph Lane1\n    Node1["Start"]\n    \n  end\n  ';
  const top = getMermaidCompletions(source, source.length).options;
  assert.deepEqual(top.map(option => option.label), ['Rectangle', 'Rounded rectangle', 'Circle', 'Diamond', 'Lane']);
  assert.equal(top.find(option => option.label === 'Circle').apply, 'Node2(("Text"))');
  assert.match(top.find(option => option.label === 'Lane').apply, /^subgraph Lane2\[/);
  const inside = getMermaidCompletions(source, source.indexOf('\n  end')).options;
  assert.ok(inside.some(option => option.label === 'Diamond'));
  assert.ok(!inside.some(option => option.label === 'Lane'));
});

test('diagram keywords and sequence participants are suggested', () => {
  const keywords = getMermaidCompletions('sequenceDiagram\n    part', 26).options;
  assert.ok(keywords.some(option => option.label === 'participant' && option.kind === 'keyword'));
  assert.ok(keywords.some(option => option.label === 'actor' && option.kind === 'keyword'));
  const source = 'sequenceDiagram\n    participant A as User\n    participant B as System\n    A->>';
  const participants = getMermaidCompletions(source, source.length).options;
  assert.ok(participants.some(option => option.label === 'A' && option.detail === 'User'));
  assert.ok(participants.some(option => option.label === 'B' && option.detail === 'System'));
});

test('the hand drawn look is toggled after any frontmatter', () => {
  const source = 'flowchart LR\n    A --> B';
  const drawn = toggleMermaidHandDrawnLook(source);
  assert.equal(hasMermaidHandDrawnLook(drawn), true);
  assert.equal(toggleMermaidHandDrawnLook(drawn), source);
  const withFrontmatter = toggleMermaidHandDrawnLook('---\ntitle: T\n---\nflowchart LR');
  assert.equal(withFrontmatter, '---\ntitle: T\n---\n%%{init: {"look": "handDrawn"}}%%\nflowchart LR');
});

test('the requirement template is valid for Mermaid 12, and graph types can be dragged', () => {
  assert.match(getMermaidTemplate('requirement'), /text: "Requirement"/);
  assert.deepEqual([...mermaidDraggableTypes].sort(), ['class', 'er', 'flowchart', 'requirement', 'state']);
});
