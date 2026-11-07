import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor, codeLanguages } from '../dist/index.js';

function setup(content = '```js\nconst a = 1;\n```\n\n본문') {
  const window = new JSDOM('<div id="editor"></div>', { pretendToBeVisual: true }).window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, { content });
  return { window, element, editor };
}

function select(window, node, offset) {
  const range = window.document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function picker(window) {
  return window.document.querySelector('[data-meldrift-code-language]');
}

function key(window, input, name) {
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

function typeInto(window, input, value) {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function options(window) {
  return [...picker(window).querySelectorAll('[role="option"]')].map(item => item.textContent);
}

test('the language input appears only while the caret is in a code block', () => {
  const { window, element } = setup();
  select(window, element.querySelector('code').firstChild, 2);
  assert.equal(picker(window).hidden, false);
  assert.equal(picker(window).querySelector('input').value, 'js');
  select(window, element.querySelector('p').firstChild, 1);
  assert.equal(picker(window).hidden, true);
});

test('the picker is outside the document and its HTML', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 2);
  assert.equal(element.contains(picker(window)), false);
  assert.equal(editor.getHTML(), '<pre><code class="language-js">const a = 1;\n</code></pre>\n<p>본문</p>');
});

test('typing a language and Enter sets it and returns the caret to the code', () => {
  const { window, element, editor } = setup();
  const text = element.querySelector('code').firstChild;
  select(window, text, 5);
  const input = picker(window).querySelector('input');
  input.focus();
  assert.deepEqual(options(window), [...codeLanguages]);
  typeInto(window, input, 'pyth');
  assert.deepEqual(options(window), ['python']);
  key(window, input, 'Enter');
  assert.match(editor.getHTML(), /^<pre><code class="language-python">/);
  const selection = window.getSelection();
  assert.equal(selection.anchorNode, text);
  assert.equal(selection.anchorOffset, 5);
  assert.equal(input.value, 'python');
});

test('arrow keys choose a suggestion and any unknown name is accepted', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 1);
  const input = picker(window).querySelector('input');
  input.focus();
  typeInto(window, input, 'ty');
  const suggested = options(window);
  assert.equal(suggested[0], 'typescript');
  assert.ok(suggested.length > 1 && suggested.every(name => name.includes('ty')));
  key(window, input, 'ArrowDown');
  assert.equal(picker(window).querySelector('[aria-selected="true"]').textContent, suggested[1]);
  key(window, input, 'Enter');
  assert.match(editor.getHTML(), new RegExp(`class="language-${suggested[1]}"`));

  select(window, element.querySelector('code').firstChild, 1);
  input.focus();
  typeInto(window, input, 'my-dsl');
  key(window, input, 'Enter');
  assert.match(editor.getHTML(), /class="language-my-dsl"/);
});

test('an empty value removes the language and undo restores it', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 1);
  const input = picker(window).querySelector('input');
  input.focus();
  typeInto(window, input, '');
  key(window, input, 'Enter');
  assert.match(editor.getHTML(), /^<pre><code>const/);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.match(editor.getHTML(), /^<pre><code class="language-js">/);
});

test('Escape keeps the current language', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 1);
  const input = picker(window).querySelector('input');
  input.focus();
  typeInto(window, input, 'rust');
  key(window, input, 'Escape');
  assert.equal(input.value, 'js');
  assert.match(editor.getHTML(), /class="language-js"/);
});

test('clicking a suggestion selects it', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 1);
  const input = picker(window).querySelector('input');
  input.focus();
  typeInto(window, input, 'kot');
  const item = picker(window).querySelector('[role="option"]');
  const down = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  item.dispatchEvent(down);
  assert.ok(down.defaultPrevented);
  item.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.match(editor.getHTML(), /class="language-kotlin"/);
});

test('a code block without a code element gets one for its language', () => {
  const { window, element, editor } = setup('');
  element.innerHTML = '<pre>plain</pre>';
  select(window, element.querySelector('pre').firstChild, 2);
  const input = picker(window).querySelector('input');
  assert.equal(input.value, '');
  input.focus();
  typeInto(window, input, 'go');
  key(window, input, 'Enter');
  assert.equal(editor.getHTML(), '<pre><code class="language-go">plain</code></pre>');
  assert.equal(window.getSelection().anchorOffset, 2);
});

test('destroy removes the picker', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('code').firstChild, 1);
  assert.ok(picker(window));
  editor.destroy();
  assert.equal(picker(window), null);
});
