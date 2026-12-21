import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { CodeDocument, CodeProject, createCodeCanvas } from '../dist/index.js';

const source = `import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);

  const increase = () => {
    setCount(count + 1);
  };

  return null;
}

function helper() {
  return 1;
}
`;

async function snapshotOf(text) {
  const project = new CodeProject([{ path: '/app/Counter.tsx', text }]);
  const document = await CodeDocument.open(project, '/app/Counter.tsx');
  const snapshot = document.snapshot();
  document.dispose();
  project.dispose();
  return snapshot;
}

function setup(options = {}) {
  const { window } = new JSDOM('<div id="canvas"></div>');
  // jsdom does not scroll or capture pointers.
  window.HTMLElement.prototype.scrollTo = () => {};
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  const selections = [];
  const opened = [];
  const layouts = [];
  const canvas = createCodeCanvas(window.document.querySelector('#canvas'), {
    onSelect: key => selections.push(key),
    onOpen: (key, alternate) => opened.push([key, alternate]),
    onLayoutChange: layout => layouts.push(layout),
    ...options,
  });
  const cardOf = key => [...window.document.querySelectorAll('.meldrift-code-card')].find(card => card.dataset.cardKey === key);
  return { window, canvas, selections, opened, layouts, cardOf };
}

test('cards, frames and regions are drawn for a file', async () => {
  const { window, canvas, layouts } = setup();
  canvas.load(await snapshotOf(source));

  const keys = [...window.document.querySelectorAll('.meldrift-code-card')].map(card => card.dataset.cardKey);
  assert.deepEqual(keys, ['import:react', 'Counter.count', 'Counter.increase', 'helper', 'export:Counter']);
  assert.equal(window.document.querySelectorAll('.meldrift-code-frame').length, 1);
  assert.deepEqual(
    [...window.document.querySelectorAll('.meldrift-code-region-handle')].map(handle => handle.textContent),
    ['Import1', 'Internal3', 'Export1'],
  );
  assert.deepEqual(Object.keys(layouts.at(-1).positions).sort(), [...keys].sort());
});

test('a click selects a card and shows its relations; the empty board clears it', async () => {
  const { window, canvas, selections, cardOf } = setup();
  canvas.load(await snapshotOf(source));

  cardOf('Counter.increase').click();
  assert.deepEqual(selections, ['Counter.increase']);
  assert.equal(cardOf('Counter.increase').classList.contains('is-selected'), true);
  assert.equal(cardOf('Counter.count').classList.contains('is-outgoing'), true);
  assert.equal(cardOf('helper').classList.contains('is-dimmed'), true);
  assert.ok(window.document.querySelectorAll('.meldrift-code-relations polyline').length > 0);

  window.document.querySelector('.meldrift-code-board').click();
  assert.deepEqual(selections, ['Counter.increase', null]);
  assert.equal(canvas.getSelectedKey(), null);
});

test('Enter opens a card, and focus selects without reporting it', async () => {
  const { window, canvas, selections, opened, cardOf } = setup();
  canvas.load(await snapshotOf(source));

  cardOf('import:react').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
  assert.deepEqual(opened, [['import:react', true]]);

  canvas.focus('helper');
  assert.equal(canvas.getSelectedKey(), 'helper');
  assert.deepEqual(selections, []);
});

test('text selection is blocked only while a card is held', async () => {
  const { window, canvas, cardOf } = setup();
  canvas.load(await snapshotOf(source));
  const selectionBlocked = () => {
    const event = new window.Event('selectstart', { bubbles: true, cancelable: true });
    window.document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const press = () => cardOf('helper').dispatchEvent(new window.PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, bubbles: true }));

  assert.equal(selectionBlocked(), false);
  press();
  assert.equal(selectionBlocked(), true);
  cardOf('helper').dispatchEvent(new window.PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true }));
  assert.equal(selectionBlocked(), false);

  press();
  canvas.destroy();
  assert.equal(selectionBlocked(), false);
});

test('text selection is blocked while the board is pressed, even when released outside the canvas', async () => {
  const { window, canvas } = setup();
  canvas.load(await snapshotOf(source));
  const selectionBlocked = () => {
    const event = new window.Event('selectstart', { bubbles: true, cancelable: true });
    window.document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };

  window.document.querySelector('.meldrift-code-board').dispatchEvent(new window.PointerEvent('pointerdown', { pointerId: 2, pointerType: 'mouse', button: 0, bubbles: true }));
  assert.equal(selectionBlocked(), true);
  window.document.body.dispatchEvent(new window.PointerEvent('pointerup', { pointerId: 2, pointerType: 'mouse', bubbles: true }));
  assert.equal(selectionBlocked(), false);
});

test('saved positions are kept, and a renamed function keeps its place', async () => {
  const { canvas } = setup();
  const viewport = { zoom: 1.2, scrollLeft: 0, scrollTop: 0 };
  canvas.load(await snapshotOf(source), { positions: { helper: { x: 900, y: 700 } }, viewport });
  assert.deepEqual(canvas.getLayout().positions.helper, { x: 900, y: 700 });
  assert.equal(canvas.getLayout().viewport.zoom, 1.2);

  canvas.update(await snapshotOf(source.replace('function helper()', 'function readOne()')));
  assert.deepEqual(canvas.getLayout().positions.readOne, { x: 900, y: 700 });
});

test('Rearrange asks first and then places every card again', async () => {
  let asked = 0;
  const confirmRearrange = () => {
    asked += 1;
    return true;
  };
  const { window, canvas } = setup({ confirmRearrange });
  canvas.load(await snapshotOf(source), { positions: { helper: { x: 900, y: 700 } }, viewport: null });

  const button = [...window.document.querySelectorAll('.meldrift-code-button')].find(item => item.textContent === 'Rearrange');
  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(asked, 1);
  assert.notDeepEqual(canvas.getLayout().positions.helper, { x: 900, y: 700 });
});
