import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup() {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element);
  element.innerHTML = '<p></p>';
  select(window, element.querySelector('p'), 0);
  return { window, element, editor };
}

function select(window, node, start, end = start) {
  const range = window.document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function input(window, element, inputType, data = null) {
  const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, data });
  element.dispatchEvent(before);
  if (before.defaultPrevented) return;
  const range = window.getSelection().getRangeAt(0);
  range.deleteContents();
  if (inputType === 'insertText') {
    if (range.startContainer.nodeType === 3) {
      const text = range.startContainer;
      const offset = range.startOffset;
      text.insertData(offset, data);
      select(window, text, offset + data.length);
    } else {
      const text = window.document.createTextNode(data);
      range.insertNode(text);
      select(window, text, data.length);
    }
  } else throw new Error(`unhandled native test input: ${inputType}`);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType, data }));
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function type(window, element, text) {
  for (const char of text) input(window, element, 'insertText', char);
}

function delimiters(element) {
  return [...element.querySelectorAll('[data-meldrift-delimiter]')].map(node => node.textContent);
}

test('typing ==text== applies highlight and leaves real editable delimiters visible', () => {
  const { window, element, editor } = setup();
  type(window, element, '==ㅁ==');
  assert.equal(element.querySelector('mark')?.textContent, 'ㅁ');
  assert.deepEqual(delimiters(element), ['==', '==']);
  assert.equal(editor.getHTML(), '<p><mark>ㅁ</mark></p>');
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.parentElement.dataset.meldriftDelimiter, 'close');
  assert.equal(selection.anchorOffset, 2);
});

test('typing after the closing delimiter hides markers and continues unformatted', () => {
  const { window, element, editor } = setup();
  type(window, element, '==ㅁ==');
  type(window, element, '다음');
  assert.equal(element.textContent, 'ㅁ다음');
  assert.deepEqual(delimiters(element), []);
  assert.equal(editor.getHTML(), '<p><mark>ㅁ</mark>다음</p>');
  const marked = element.querySelector('mark').firstChild;
  select(window, marked, 0);
  assert.deepEqual(delimiters(element), ['==', '==']);
  select(window, marked, marked.length);
  assert.deepEqual(delimiters(element), ['==', '==']);
  const outside = [...element.querySelector('p').childNodes].find(node => node.nodeType === 3 && node.textContent.includes('다'));
  select(window, outside, 1);
  assert.deepEqual(delimiters(element), []);
});

for (const [side, offset, expected] of [['open', 2, '=ㅁ=='], ['close', 2, '==ㅁ=']]) {
  test(`deleting one character from the ${side} delimiter removes only that character and formatting`, () => {
    const { window, element, editor } = setup();
    type(window, element, '==ㅁ==');
    const marker = element.querySelector(`[data-meldrift-delimiter="${side}"]`).firstChild;
    select(window, marker, offset);
    input(window, element, 'deleteContentBackward');
    assert.equal(element.querySelector('mark'), null);
    assert.equal(element.textContent, expected);
    assert.equal(editor.getHTML(), `<p>${expected}</p>`);
  });
}

test('a selected delimiter character can be deleted and undo restores the formatting', () => {
  const { window, element, editor } = setup();
  type(window, element, '==ㅁ==');
  const close = element.querySelector('[data-meldrift-delimiter="close"]').firstChild;
  select(window, close, 0, 1);
  input(window, element, 'deleteContentBackward');
  assert.equal(editor.getHTML(), '<p>==ㅁ=</p>');
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(editor.getHTML(), '<p><mark>ㅁ</mark></p>');
});

for (const [source, selector, expected] of [
  ['**굵게**', 'strong', '**'], ['__굵게__', 'strong', '__'],
  ['*기울임*', 'em', '*'], ['~~취소~~', 'del', '~~'], ['==강조==', 'mark', '=='],
]) {
  test(`${source} retains the actual typed delimiters when revisiting the text`, () => {
    const { window, element, editor } = setup();
    type(window, element, source);
    assert.deepEqual(delimiters(element), [expected, expected]);
    type(window, element, 'x');
    assert.deepEqual(delimiters(element), []);
    select(window, element.querySelector(selector).firstChild, 0);
    assert.deepEqual(delimiters(element), [expected, expected]);
    assert.doesNotMatch(editor.getHTML(), /data-meldrift|\u200b/);
  });
}

test('quotes and code blocks do not reveal inline delimiter markers', () => {
  const { window, element } = setup();
  element.innerHTML = '<blockquote><p><strong>인용</strong></p></blockquote><pre><code>코드</code></pre>';
  select(window, element.querySelector('strong').firstChild, 1);
  assert.deepEqual(delimiters(element), []);
  select(window, element.querySelector('code').firstChild, 1);
  assert.deepEqual(delimiters(element), []);
});

function key(window, element, name) {
  const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  return event;
}

function caret(window) {
  const selection = window.getSelection();
  return [selection.anchorNode, selection.anchorOffset];
}

test('a space typed after a closing delimiter at the line end stays outside and visible', () => {
  const { window, element, editor } = setup();
  type(window, element, '앞 **굵게**');
  type(window, element, ' 뒤');
  assert.equal(editor.getHTML(), '<p>앞 <strong>굵게</strong> 뒤</p>');
  assert.deepEqual(delimiters(element), []);
});

test('a space alone after a closing delimiter is kept as a visible space', () => {
  const { window, element } = setup();
  type(window, element, '**굵게** ');
  const [node, offset] = caret(window);
  assert.equal(node.parentElement.closest('strong'), null);
  assert.equal(node.data.slice(0, offset), '\u00a0');
});

test('the inner edge of an opening delimiter types inside the format', () => {
  const { window, element, editor } = setup();
  type(window, element, '==안녕==');
  select(window, element.querySelector('[data-meldrift-delimiter="open"]').firstChild, 2);
  const [node, offset] = caret(window);
  assert.equal(node.parentElement.tagName, 'MARK');
  assert.equal(offset, 0);
  type(window, element, '아');
  assert.equal(editor.getHTML(), '<p><mark>아안녕</mark></p>');
  assert.deepEqual(delimiters(element), ['==', '==']);
});

test('typing at either inner edge before the caret is normalized still edits the content', () => {
  const { window, element, editor } = setup();
  type(window, element, '==안녕==');
  for (const [side, offset, text, expected] of [['close', 0, '!', '안녕!'], ['open', 2, '¿', '¿안녕!']]) {
    const marker = element.querySelector(`[data-meldrift-delimiter="${side}"]`).firstChild;
    const range = window.document.createRange();
    range.setStart(marker, offset);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    input(window, element, 'insertText', text);
    assert.equal(element.querySelector('mark').textContent, expected);
  }
  assert.equal(editor.getHTML(), '<p><mark>¿안녕!</mark></p>');
});

test('the outer edge of an opening delimiter types before the format', () => {
  const { window, element, editor } = setup();
  type(window, element, '==안녕==');
  select(window, element.querySelector('[data-meldrift-delimiter="open"]').firstChild, 0);
  type(window, element, '앞');
  assert.equal(editor.getHTML(), '<p>앞<mark>안녕</mark></p>');
});

test('Backspace next to a visible delimiter edits that delimiter', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p><mark>ㅁ</mark>뒤</p>';
  select(window, element.querySelector('mark').firstChild, 1);
  const after = element.querySelector('p').lastChild;
  select(window, after, 0);
  assert.deepEqual(delimiters(element), ['==', '==']);
  const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' });
  element.dispatchEvent(before);
  assert.ok(before.defaultPrevented);
  assert.equal(editor.getHTML(), '<p>==ㅁ=뒤</p>');
});

test('Backspace at the start of formatted text deletes from the opening delimiter', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>앞<strong>굵게</strong></p>';
  select(window, element.querySelector('strong').firstChild, 0);
  const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' });
  element.dispatchEvent(before);
  assert.ok(before.defaultPrevented);
  assert.equal(editor.getHTML(), '<p>앞*굵게**</p>');
});

test('an arrow back toward a format that the caret left reveals it at the outer edge', () => {
  const { window, element } = setup();
  type(window, element, '==안녕==');
  assert.ok(key(window, element, 'ArrowRight').defaultPrevented);
  assert.deepEqual(delimiters(element), []);
  assert.ok(key(window, element, 'ArrowLeft').defaultPrevented);
  assert.deepEqual(delimiters(element), ['==', '==']);
  const [node, offset] = caret(window);
  assert.equal(node.parentElement.dataset.meldriftDelimiter, 'close');
  assert.equal(offset, 2);
});

test('leaving a format at the line start keeps its syntax hidden', () => {
  const { window, element } = setup();
  type(window, element, '==안녕==');
  select(window, element.querySelector('[data-meldrift-delimiter="open"]').firstChild, 0);
  assert.ok(key(window, element, 'ArrowLeft').defaultPrevented);
  assert.deepEqual(delimiters(element), []);
  assert.equal(key(window, element, 'ArrowLeft').defaultPrevented, false);
  assert.deepEqual(delimiters(element), []);
  assert.ok(key(window, element, 'ArrowRight').defaultPrevented);
  const [node, offset] = caret(window);
  assert.equal(node.parentElement.dataset.meldriftDelimiter, 'open');
  assert.equal(offset, 0);
});

test('IME composition at the inner edge of a delimiter keeps the format', () => {
  const { window, element } = setup();
  type(window, element, '==안녕==');
  const close = element.querySelector('[data-meldrift-delimiter="close"]').firstChild;
  const range = window.document.createRange();
  range.setStart(close, 0);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const [node, offset] = caret(window);
  assert.equal(node.parentElement.tagName, 'MARK');
  assert.equal(offset, 2);
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }));
  assert.ok(element.querySelector('mark'));
});

test('callouts do not reveal inline delimiter markers', () => {
  const { window, element } = setup();
  element.innerHTML = '<aside class="callout callout-note"><p class="callout-title">Note</p><p><mark>참고</mark></p></aside>';
  select(window, element.querySelector('mark').firstChild, 1);
  assert.deepEqual(delimiters(element), []);
});

test('text typed after a format in a quote continues outside it without markers', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<blockquote><p></p></blockquote>';
  select(window, element.querySelector('blockquote p'), 0);
  type(window, element, '==a== 끝');
  assert.deepEqual(delimiters(element), []);
  assert.equal(editor.getHTML(), '<blockquote><p><mark>a</mark> 끝</p></blockquote>');
});

test('a paragraph made by Enter after a format starts plain, so block shortcuts work', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>새 <mark>형광펜</mark><span data-meldrift-escape-caret="syntax">\u200b</span></p><p data-meldrift-soft-break="line"><span data-meldrift-escape-caret="syntax"><br></span></p>';
  select(window, element.querySelectorAll('p')[1].firstChild, 0);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));
  assert.equal(element.innerHTML, '<p>새 <mark>형광펜</mark></p><p><br></p>');
  type(window, element, '> ');
  assert.ok(element.querySelector('blockquote'));
  assert.doesNotMatch(editor.getHTML(), /<span/);
});

test('a div that a browser makes for a new paragraph becomes a paragraph', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<h1>제목</h1><div>본문</div>';
  select(window, element.querySelector('div').firstChild, 1);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));
  assert.equal(editor.getHTML(), '<h1>제목</h1><p>본문</p>');
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.textContent, '본문');
  assert.equal(selection.anchorOffset, 1);
});

function emulateBrowserEdit(window, element, inputType, mutate, options = {}) {
  const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, ...options });
  element.dispatchEvent(before);
  assert.equal(before.defaultPrevented, false);
  mutate();
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType, ...options }));
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

test('a style span added by the browser when joining blocks is removed', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<h1>제목</h1><p>본문</p>';
  select(window, element.querySelector('p').firstChild, 0);
  emulateBrowserEdit(window, element, 'deleteContentBackward', () => {
    // Chrome keeps the paragraph's look by wrapping the moved text.
    const span = window.document.createElement('span');
    span.setAttribute('style', 'font-size: 16px; caret-color: accentcolor;');
    span.append(element.querySelector('p').firstChild);
    element.querySelector('h1').append(span);
    element.querySelector('p').remove();
    select(window, element.querySelector('h1').firstChild, 2);
  });
  assert.equal(editor.getHTML(), '<h1>제목본문</h1>');
  assert.deepEqual(delimiters(element), []);
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.textContent, '제목');
  assert.equal(selection.anchorOffset, 2);
});

test('a style span added during composition is removed when it ends', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>앞</p>';
  select(window, element.querySelector('p').firstChild, 1);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const span = window.document.createElement('span');
  span.setAttribute('style', 'font-size: 16px;');
  span.textContent = '한';
  const composed = span.firstChild;
  element.querySelector('p').append(span);
  select(window, composed, 1);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: '한' }));
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '한' }));
  assert.equal(editor.getHTML(), '<p>앞한</p>');
  assert.equal(window.getSelection().anchorNode, composed);
  assert.equal(window.getSelection().anchorOffset, 1);
});

test('styled spans written by the user stay when editing elsewhere', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p><span style="color: red">빨강</span> 글</p>';
  const text = element.querySelector('p').lastChild;
  select(window, text, text.length);
  emulateBrowserEdit(window, element, 'insertText', () => {
    text.appendData('자');
    select(window, text, text.length);
  }, { data: '자' });
  assert.equal(editor.getHTML(), '<p><span style="color: red">빨강</span> 글자</p>');
  type(window, element, ' <span style="color: blue">파랑</span>');
  assert.match(editor.getHTML(), /<span style="color: blue">파랑<\/span>/);
});

test('Backspace that joins blocks removes the displayed delimiters before the browser moves them', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>앞</p><p><strong>굵게</strong></p>';
  select(window, element.querySelector('strong').firstChild, 0);
  assert.deepEqual(delimiters(element), ['**', '**']);
  const event = new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(delimiters(element), []);
  assert.equal(editor.getHTML(), '<p>앞</p><p><strong>굵게</strong></p>');
});

test('a style the browser adds to a moved format is removed', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>앞</p><p><strong>굵</strong></p>';
  select(window, element.querySelectorAll('p')[1], 0);
  emulateBrowserEdit(window, element, 'deleteContentBackward', () => {
    const strong = element.querySelector('strong');
    strong.setAttribute('style', 'caret-color: accentcolor;');
    element.querySelector('p').append(strong);
    element.querySelectorAll('p')[1].remove();
    select(window, element.querySelector('p').firstChild, 1);
  });
  assert.equal(editor.getHTML(), '<p>앞<strong>굵</strong></p>');
});

test('Enter that commits Hangul without compositionend does not disable shortcuts', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<h1>제</h1>';
  const text = element.querySelector('h1').firstChild;
  select(window, text, 1);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  text.appendData('목');
  select(window, text, 2);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: '목' }));
  // The browser reports Enter as ordinary input, but no compositionend.
  emulateBrowserEdit(window, element, 'insertParagraph', () => {
    const div = window.document.createElement('div');
    div.append(window.document.createElement('br'));
    element.append(div);
    select(window, div, 0);
  });
  assert.equal(editor.getHTML(), '<h1>제목</h1><p><br></p>');
  type(window, element, '## ');
  assert.equal(element.querySelector('h2')?.textContent, '');
  type(window, element, '나');
  // jsdom keeps the empty-line br that a browser removes after typing.
  assert.equal(editor.getHTML().replace(/<br>(?=<\/)/g, ''), '<h1>제목</h1><h2>나</h2>');
});

test('a heading marker at the start of a heading changes its level', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<h1>제목</h1>';
  const text = element.querySelector('h1').firstChild;
  text.insertData(0, '###');
  select(window, text, 3);
  type(window, element, ' ');
  assert.equal(editor.getHTML(), '<h3>제목</h3>');
});

test('a div paragraph becomes a paragraph on ordinary typing', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<h1>제목</h1><div><br></div>';
  select(window, element.querySelector('div'), 0);
  type(window, element, '가');
  assert.equal(editor.getHTML().replace(/<br>(?=<\/)/g, ''), '<h1>제목</h1><p>가</p>');
});

test('composing in an empty heading starts after a guard that keeps the heading', () => {
  const { window, element, editor } = setup();
  type(window, element, '## ');
  const heading = element.querySelector('h2');
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const [node, offset] = caret(window);
  assert.equal(node.data, '\u200b');
  assert.equal(offset, 1);
  assert.equal(heading.querySelector('br'), null);
  assert.equal(editor.getHTML(), '<h2></h2>');
  node.appendData('한');
  select(window, node, 2);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: '한' }));
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '한' }));
  assert.equal(editor.getHTML(), '<h2>한</h2>');
  assert.equal(element.innerHTML, '<h2>한</h2>');
  assert.deepEqual(caret(window), [node, 1]);
});

test('a cancelled composition in an empty heading leaves an empty heading line', () => {
  const { window, element, editor } = setup();
  type(window, element, '# ');
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '' }));
  assert.equal(editor.getHTML(), '<h1><br></h1>');
});

test('a bold tag the browser adds to keep a heading look is removed', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p>앞</p><h2>한</h2>';
  select(window, element.querySelector('h2').firstChild, 1);
  emulateBrowserEdit(window, element, 'deleteContentBackward', () => {
    // WebKit drops the emptied heading and keeps its look with <b>.
    const bold = window.document.createElement('b');
    bold.textContent = '한';
    element.querySelector('h2').replaceWith(bold);
    select(window, bold.firstChild, 1);
  });
  assert.equal(editor.getHTML(), '<p>앞</p>한');
  assert.deepEqual(delimiters(element), []);
});

test('a styled span that the browser copies when splitting it stays', () => {
  const { window, element, editor } = setup();
  element.innerHTML = '<p><span style="color: red">빨강</span></p>';
  const text = element.querySelector('span').firstChild;
  select(window, text, 1);
  emulateBrowserEdit(window, element, 'insertParagraph', () => {
    text.deleteData(1, 1);
    const paragraph = window.document.createElement('p');
    paragraph.innerHTML = '<span style="color: red">강</span>';
    element.append(paragraph);
    select(window, paragraph.querySelector('span').firstChild, 0);
  });
  assert.equal(editor.getHTML(), '<p><span style="color: red">빨</span></p><p><span style="color: red">강</span></p>');
});
