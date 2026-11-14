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
  assert.deepEqual([...mermaidDraggableTypes].sort(), ['class', 'er', 'flowchart', 'requirement', 'state', 'swimlanes']);
});
