import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(html) {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  createEditor(element);
  element.innerHTML = html;
  return { window, element };
}

function select(window, node, offset) {
  const range = window.document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function key(window, element, name, options = {}) {
  const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options });
  element.dispatchEvent(event);
  return event;
}

function type(window, text) {
  const range = window.getSelection().getRangeAt(0);
  const node = window.document.createTextNode(text);
  range.insertNode(node);
  select(window, node, text.length);
  node.parentElement.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

for (const [label, html, selector] of [
  ['quote', '<blockquote><p>첫째</p></blockquote>', 'blockquote p'],
  ['code', '<pre><code>첫째</code></pre>', 'pre code'],
]) {
  test(`Enter adds multiple lines within one ${label} block`, () => {
    const { window, element } = setup(html);
    const block = element.querySelector(selector);
    select(window, block.firstChild, block.firstChild.length);
    assert.ok(key(window, element, 'Enter').defaultPrevented);
    type(window, '둘째');
    assert.ok(key(window, element, 'Enter').defaultPrevented);
    type(window, '셋째');
    assert.equal(element.children.length, 1);
    assert.equal(element.querySelectorAll(label === 'quote' ? 'blockquote' : 'pre').length, 1);
    assert.equal(block.textContent.replace(/\n/g, ''), '첫째둘째셋째');
    if (label === 'quote') assert.equal(block.querySelectorAll('br').length >= 2, true);
    else assert.equal(block.textContent, '첫째\n둘째\n셋째');
  });

  for (const exitKey of ['Escape', 'ArrowDown']) {
    test(`${exitKey} leaves the entire ${label} intact and writes below it`, () => {
      const { window, element } = setup(html + '<p>원래 다음 문단</p>');
      const original = element.firstElementChild;
      const text = element.querySelector(selector).firstChild;
      select(window, text, 1);
      assert.ok(key(window, element, exitKey).defaultPrevented);
      type(window, '일반');
      assert.equal(element.children.length, 3);
      assert.equal(element.firstElementChild, original);
      assert.equal(original.textContent, '첫째');
      assert.equal(element.children[1].tagName, 'P');
      assert.equal(element.children[1].textContent, '일반');
      assert.equal(element.children[2].textContent, '원래 다음 문단');
    });
  }

  test(`Shift+Enter adds a line inside the same ${label} block`, () => {
    const { window, element } = setup(html);
    const block = element.querySelector(selector);
    select(window, block.firstChild, block.firstChild.length);
    assert.ok(key(window, element, 'Enter', { shiftKey: true }).defaultPrevented);
    type(window, '둘째');
    assert.equal(element.children.length, 1);
    assert.equal(block.textContent.replace(/\n/g, ''), '첫째둘째');
  });
}

test('Enter in the middle of a formatted quote preserves both sides and their formatting', () => {
  const { window, element } = setup('<blockquote><p><strong>abcd</strong>뒤</p></blockquote>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.ok(key(window, element, 'Enter').defaultPrevented);
  type(window, 'X');
  assert.equal(element.querySelectorAll('blockquote').length, 1);
  assert.equal(element.querySelector('strong').textContent, 'abXcd');
  assert.equal(element.querySelector('p').textContent, 'abXcd뒤');
  assert.equal(element.querySelectorAll('br').length, 1);
});

test('beforeinput Enter and Shift+Enter both stay in the quote', () => {
  const { window, element } = setup('<blockquote><p>첫째</p></blockquote>');
  const text = element.querySelector('p').firstChild;
  select(window, text, text.length);
  const enter = new window.InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true });
  element.dispatchEvent(enter);
  assert.ok(enter.defaultPrevented);
  type(window, '둘째');
  const shift = new window.InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
  element.dispatchEvent(shift);
  assert.ok(shift.defaultPrevented);
  type(window, '셋째');
  assert.equal(element.querySelectorAll('blockquote').length, 1);
  assert.equal(element.querySelector('blockquote').textContent, '첫째둘째셋째');
  assert.equal(element.children.length, 1);
});

for (const [label, html, selector] of [
  ['quote', '<blockquote><p>first<br>second</p></blockquote>', 'p'],
  ['code', '<pre><code>first\nsecond</code></pre>', 'code'],
]) {
  test(`ArrowDown on an earlier ${label} line remains available for navigation`, () => {
    const { window, element } = setup(html);
    select(window, element.querySelector(selector).firstChild, 1);
    assert.equal(key(window, element, 'ArrowDown').defaultPrevented, false);
    assert.equal(element.children.length, 1);
    assert.equal(key(window, element, 'ArrowDown', { shiftKey: true }).defaultPrevented, false);
  });
}

test('Escape from an empty quote does not leave an empty block behind', () => {
  const { window, element } = setup('<blockquote><p><br></p></blockquote>');
  select(window, element.querySelector('p'), 0);
  assert.ok(key(window, element, 'Escape').defaultPrevented);
  assert.equal(element.querySelector('blockquote'), null);
  assert.equal(element.querySelectorAll('p').length, 1);
  assert.ok(element.querySelector('p').contains(window.getSelection().anchorNode));
});

test('undo restores the original quote after exiting', () => {
  const { window, element } = setup('<blockquote><p>인용</p></blockquote>');
  const original = element.innerHTML;
  select(window, element.querySelector('p').firstChild, 1);
  key(window, element, 'Escape');
  key(window, element, 'z', { ctrlKey: true });
  assert.equal(element.innerHTML, original);
});

test('consecutive code line breaks keep the caret on the new line', () => {
  const { window, element } = setup('<pre><code>first</code></pre>');
  const code = element.querySelector('code');
  select(window, code.firstChild, code.firstChild.length);
  key(window, element, 'Enter');
  key(window, element, 'Enter');
  type(window, 'third');
  assert.equal(code.textContent, 'first\n\nthird');
  assert.equal(element.querySelectorAll('[data-meldrift-escape-caret]').length, 0);
});

function composeJapanese(window, element, node, text) {
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  node.appendData(text);
  select(window, node, node.length);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: text }));
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: text }));
}

for (const [label, html, selector, confirmed] of [
  ['quote', '<blockquote><p>引用</p></blockquote>', 'blockquote p', '<blockquote><p>引用漢字</p></blockquote>'],
  ['code', '<pre><code>code</code></pre>', 'pre code', '<pre><code>code漢字</code></pre>'],
]) {
  for (const [order, options] of [['with keyCode 229', { keyCode: 229 }], ['right after compositionend', {}]]) {
    test(`the Enter that confirms a Japanese conversion in a ${label} is not a new line (${order})`, () => {
      const { window, element } = setup(html);
      const text = element.querySelector(selector).firstChild;
      select(window, text, text.length);
      composeJapanese(window, element, text, '漢字');
      // Safari reports the confirming Enter after compositionend.
      const confirm = key(window, element, 'Enter', options);
      assert.equal(confirm.defaultPrevented, false);
      assert.equal(element.querySelectorAll(`${selector} br`).length, 0);
      assert.equal(element.querySelector(selector).textContent.includes('\n'), false);
      assert.equal(element.innerHTML, confirmed);
    });
  }

  test(`a later Enter after a Japanese conversion adds a line in a ${label}`, async () => {
    const { window, element } = setup(html);
    const text = element.querySelector(selector).firstChild;
    select(window, text, text.length);
    composeJapanese(window, element, text, '漢字');
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.ok(key(window, element, 'Enter').defaultPrevented);
    const block = element.querySelector(selector);
    assert.ok(block.querySelector('br') || block.textContent.includes('\n'));
  });
}
