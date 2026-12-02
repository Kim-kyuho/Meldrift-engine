import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(options = {}) {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, options);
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

function delimiters(element) {
  return [...element.querySelectorAll('[data-meldrift-delimiter]')].map(node => node.textContent);
}

// What Tiptap's StarterKit and Highlight extension save.
const tiptap = '<h1>제목</h1><p>본문 <strong>굵게</strong> <em>기울임</em> <s>취소</s> <code>코드</code> ' +
  '<mark data-color="#fbca93" style="background-color: #fbca93; color: inherit">형광</mark> ' +
  '<a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com">링크</a><br>둘째 줄</p>' +
  '<ul><li><p>항목</p></li><li><p>둘째</p><ul><li><p>중첩</p></li></ul></li></ul>' +
  '<ol start="3"><li><p>셋</p></li></ol><blockquote><p>인용</p></blockquote>' +
  '<pre><code class="language-js">const a = 1;</code></pre><hr><p></p>';

test('HTML saved by Tiptap loads as editable content', () => {
  const { editor } = setup({ html: tiptap });
  assert.equal(editor.getHTML(),
    '<h1>제목</h1><p>본문 <strong>굵게</strong> <em>기울임</em> <del>취소</del> <code>코드</code> ' +
    '<mark>형광</mark> <a href="https://example.com">링크</a><br>둘째 줄</p>' +
    '<ul><li>항목</li><li>둘째<ul><li>중첩</li></ul></li></ul>' +
    '<ol start="3"><li>셋</li></ol><blockquote><p>인용</p></blockquote>' +
    '<pre><code class="language-js">const a = 1;</code></pre><hr><p><br></p>');
});

for (const [selector, expected] of [
  ['strong', ['**', '**']], ['em', ['*', '*']], ['del', ['~~', '~~']], ['code', ['`', '`']],
  ['mark', ['==', '==']], ['a', ['[', '](https://example.com)']],
]) {
  test(`loaded HTML shows Markdown syntax for ${selector} at the caret`, () => {
    const { window, element, editor } = setup();
    editor.setHTML(tiptap);
    select(window, element.querySelector(`p ${selector}`).firstChild, 1);
    assert.deepEqual(delimiters(element), expected);
  });
}

test('HTML saved by the editor loads back unchanged', () => {
  const { editor } = setup({
    content: '# 제목\n\n본문 **굵게** ==형광== H~2~O <u>밑줄</u> <span style="color: red">빨강</span>\n\n' +
      '- [x] 완료\n- [ ] 할 일\n\n> [!TIP]\n> 팁\n\n[toc]\n\n```py\nprint(1)\n```\n\n각주[^1]\n\n[^1]: 설명',
  });
  const original = editor.getHTML();
  const saved = setup({ html: original }).editor.getHTML();
  assert.equal(setup({ html: saved }).editor.getHTML(), saved);
  // Apart from formatting whitespace and the footnote's paragraph, nothing changes.
  const canonical = html => html.replace(/>\n+</g, '><').replace(/<li id="fn-1"><p>(.*?)<\/p>/, '<li id="fn-1">$1')
    .replace(/<a class="footnote-backref" (href="[^"]*")/, '<a $1 class="footnote-backref"');
  assert.equal(canonical(saved), canonical(original));
});

test('unsafe or unknown HTML keeps only safe text', () => {
  const { editor } = setup({
    html: '<p onclick="steal()">가<script>alert(1)</script><img src="x" onerror="alert(1)">' +
      '<a href="javascript:alert(1)">나</a><iframe src="https://a"></iframe><span style="position: fixed">다</span>' +
      '<label>라</label><input type="text" value="마"></p><style>p { color: red }</style><table><tr><td>바</td></tr></table>',
  });
  assert.equal(editor.getHTML(), '<p>가나다라</p><p>바</p>');
});

test('loose text, divs and legacy tags become paragraphs and editor formats', () => {
  const { editor } = setup({ html: '첫 줄 <b>굵게</b>\n<div>둘째 <i>기울임</i> <strike>취소</strike></div><div><p>셋째</p></div>' });
  assert.equal(editor.getHTML(), '<p>첫 줄 <strong>굵게</strong>\n</p><p>둘째 <em>기울임</em> <del>취소</del></p><p>셋째</p>');
});

test('separate paragraphs in a list item become lines in that item', () => {
  const { editor } = setup({ html: '<ul><li><p>첫째</p><p>둘째</p></li></ul>' });
  assert.equal(editor.getHTML(), '<ul><li>첫째<br>둘째</li></ul>');
});

test('loaded checkboxes can be toggled and a code block keeps its text only', () => {
  const { element, editor } = setup({
    html: '<ul><li><input type="checkbox" disabled checked> 완료</li></ul><pre><code class="language-ts hljs"><span class="hljs-keyword">let</span> a<br>= 1</code></pre>',
  });
  const box = element.querySelector('input');
  assert.equal(box.disabled, false);
  assert.equal(box.checked, true);
  assert.equal(editor.getHTML(), '<ul><li><input type="checkbox" checked=""> 완료</li></ul><pre><code class="language-ts">let a\n= 1</code></pre>');
});

test('empty HTML gives one editable paragraph and clears undo history', () => {
  const { element, editor } = setup({ content: '이전' });
  editor.setHTML('');
  assert.equal(element.innerHTML, '<p><br></p>');
  element.dispatchEvent(new element.ownerDocument.defaultView.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(element.innerHTML, '<p><br></p>');
});

test('saved HTML has plain line breaks instead of Shift+Enter editing markup', () => {
  const { window, element, editor } = setup({ content: '첫 줄' });
  select(window, element.querySelector('p').firstChild, 3);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
  assert.ok(element.querySelector('[data-meldrift-soft-gap]'));
  const saved = editor.getHTML();
  assert.doesNotMatch(saved, /data-meldrift|contenteditable/);
  assert.equal(saved, '<p>첫 줄<br><br></p>');
  // HTML saved by an earlier version still loads as plain line breaks.
  editor.setHTML('<p data-meldrift-soft-break="line">가<br data-meldrift-soft-line=""><span data-meldrift-soft-gap="" contenteditable="false" aria-hidden="true"></span><span data-meldrift-soft-caret=""></span>나</p>');
  assert.equal(editor.getHTML(), '<p>가<br>나</p>');
});

test('the highlight color can come from the stylesheet instead of the saved HTML', () => {
  const { editor } = setup({ html: '<p><mark data-color="#fbca93" style="background-color: #fbca93">형광</mark></p>' });
  assert.equal(editor.getHTML(), '<p><mark>형광</mark></p>');
});

function paste(window, element, data) {
  const event = new window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: type => data[type] || '' } });
  element.dispatchEvent(event);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  return event;
}

test('pasting a copied HTML source inserts its formatting', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('p'), 0);
  paste(window, element, { 'text/plain': '<h2>제목</h2><p>본문 <strong>굵게</strong></p><ul><li>항목</li></ul>' });
  assert.equal(editor.getHTML(), '<h2>제목</h2><p>본문 <strong>굵게</strong></p><ul><li>항목</li></ul>');
  select(window, element.querySelector('strong').firstChild, 1);
  assert.deepEqual(delimiters(element), ['**', '**']);
});

test('pasted inline formatting goes in at the caret', () => {
  const { window, element, editor } = setup({ content: '앞뒤' });
  select(window, element.querySelector('p').firstChild, 1);
  paste(window, element, { 'text/html': '<meta charset="utf-8"><span>가 <b>굵게</b> <mark>형광</mark></span>', 'text/plain': '가 굵게 형광' });
  assert.equal(editor.getHTML(), '<p>앞가 <strong>굵게</strong> <mark>형광</mark>뒤</p>');
});

test('pasted blocks split the paragraph at the caret', () => {
  const { window, element, editor } = setup({ content: '앞뒤' });
  select(window, element.querySelector('p').firstChild, 1);
  paste(window, element, { 'text/plain': '<h3>제목</h3><blockquote><p>인용</p></blockquote>' });
  assert.equal(editor.getHTML(), '<p>앞</p><h3>제목</h3><blockquote><p>인용</p></blockquote><p>뒤</p>');
});

test('HTML pasted into a code block stays text', () => {
  const { window, element, editor } = setup({ content: '```\n\n```' });
  select(window, element.querySelector('code'), 0);
  paste(window, element, { 'text/plain': '<p><strong>굵게</strong></p>', 'text/html': '<p><strong>굵게</strong></p>' });
  assert.equal(element.querySelector('pre strong'), null);
  assert.match(element.querySelector('code').textContent, /<p><strong>굵게<\/strong><\/p>/);
  assert.match(editor.getHTML(), /^<pre><code>&lt;p&gt;/);
});

test('lines pasted into a code block stay in that one code block', () => {
  const { window, element, editor } = setup({ content: '```\nab\n```\n\n뒤' });
  select(window, element.querySelector('code').firstChild, 1);
  paste(window, element, { 'text/plain': '첫 줄\r\n둘째 줄\n\n넷째 줄' });
  assert.equal(element.querySelectorAll('pre').length, 1);
  assert.equal(editor.getHTML(), '<pre><code>a첫 줄\n둘째 줄\n\n넷째 줄b\n</code></pre>\n<p>뒤</p>');
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.data.slice(0, selection.anchorOffset).endsWith('넷째 줄'), true);
});

test('a paste into a new code block replaces its placeholder and leaves the caret on a final new line', () => {
  const { window, element, editor } = setup();
  // A code block started with ``` and Enter holds only a placeholder line break.
  element.innerHTML = '<pre><code><br></code></pre>';
  select(window, element.querySelector('code'), 0);
  paste(window, element, { 'text/plain': '하나\n둘\n' });
  assert.equal(element.querySelectorAll('pre').length, 1);
  assert.ok(element.querySelector('code [data-meldrift-escape-caret]').contains(window.getSelection().anchorNode));
  assert.equal(editor.getHTML(), '<pre><code>하나\n둘\n</code></pre>');
});

test('colored code copied from another editor stays plain text', () => {
  const { window, element, editor } = setup();
  select(window, element.querySelector('p'), 0);
  paste(window, element, {
    'text/html': '<div><span style="color: #569cd6;">const</span> a = 1;</div>',
    'text/plain': 'const a = 1;',
  });
  assert.equal(editor.getHTML().replace(/<br>(?=<\/)/g, ''), '<p>const a = 1;</p>');
});
