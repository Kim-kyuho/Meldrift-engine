import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
// CodeMirror는 전역 document와 window를 본다.
for (const name of ['window', 'document', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle']) {
  globalThis[name] ??= window[name];
}
window.HTMLElement.prototype.scrollTo = () => {};
window.Range.prototype.getClientRects = () => [];
window.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });

const { CodeProject, createCodeWorkspace, createSplitView } = await import('../dist/index.js');

function container() {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  return element;
}

test('a split view hides one pane at a time and shows both again', () => {
  const split = createSplitView(container());
  const divider = split.element.querySelector('.meldrift-code-divider');

  split.setHiddenPane('second');
  assert.equal(split.getHiddenPane(), 'second');
  assert.deepEqual([split.first.hidden, divider.hidden, split.second.hidden], [false, true, true]);
  assert.equal(split.element.dataset.hiddenPane, 'second');

  split.setHiddenPane('first');
  assert.deepEqual([split.first.hidden, divider.hidden, split.second.hidden], [true, true, false]);

  split.setHiddenPane(null);
  assert.deepEqual([split.first.hidden, divider.hidden, split.second.hidden], [false, false, false]);
  assert.equal(split.element.dataset.hiddenPane, undefined);
  split.destroy();
});

test('the workspace puts the canvas first and the source editor second', () => {
  const workspace = createCodeWorkspace(container(), { project: new CodeProject(), hiddenPane: 'source' });
  assert.ok(workspace.split.first.querySelector('.meldrift-code-canvas'));
  assert.ok(workspace.split.second.querySelector('.meldrift-code-source'));
  assert.equal(workspace.split.getRatio(), 0.6);

  assert.equal(workspace.getHiddenPane(), 'source');
  assert.equal(workspace.split.second.hidden, true);

  workspace.setHiddenPane('canvas');
  assert.equal(workspace.getHiddenPane(), 'canvas');
  assert.deepEqual([workspace.split.first.hidden, workspace.split.second.hidden], [true, false]);

  workspace.setHiddenPane(null);
  assert.equal(workspace.getHiddenPane(), null);
  workspace.destroy();
});
