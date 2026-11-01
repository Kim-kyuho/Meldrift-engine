import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

test('Enter on the final empty code line remains in the same code block', () => {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, { content: '```\nhello\n```' });
  const text = element.querySelector('pre code').firstChild;
  const range = window.document.createRange();
  range.setStart(text, text.length);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(element.querySelector('pre code').textContent.replace(/\u200b/g, ''), 'hello\n\n');
  assert.doesNotMatch(editor.getHTML(), /\u200b|data-meldrift-escape-caret/);
  assert.equal(element.querySelector('pre + p'), null);
  assert.ok(element.querySelector('pre code').contains(selection.anchorNode));
});
