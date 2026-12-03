import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createTable } from '../dist/index.js';

const source = () => ({
  columns: [{ id: 'name', name: 'Name', width: 160 }, { id: 'role', name: 'Role', width: 160 }],
  rows: [
    { id: 'row-1', cells: { name: 'Kyu', role: 'Admin' } },
    { id: 'row-2', cells: { name: 'Lee', role: 'User' } },
  ],
});

function setup(options = {}) {
  const window = new JSDOM('<div id="table"></div>', { pretendToBeVisual: true }).window;
  const container = window.document.querySelector('#table');
  const changes = [];
  const table = createTable(container, { source: source(), onChange: next => changes.push(next), ...options });
  return { window, container, table, changes, root: table.element };
}

const cell = (root, row, column) => root.querySelectorAll('tbody tr')[row].querySelectorAll('td')[column];
const editor = root => root.querySelector('.meldrift-table-editor');
const button = (root, name) => [...root.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent.trim()) === name);
const last = changes => changes[changes.length - 1];

function key(window, target, key, init = {}) {
  const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function click(window, target, init = {}) {
  target.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', pointerId: 1, ...init }));
  window.document.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', pointerId: 1, ...init }));
}

function type(window, text) {
  const input = window.document.activeElement;
  input.value += text;
  input.dispatchEvent(new window.InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
}

function clipboardEvent(window, target, type, data = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  const written = {};
  Object.defineProperty(event, 'clipboardData', { value: { getData: format => data[format] || '', setData: (format, value) => { written[format] = value; } } });
  target.dispatchEvent(event);
  return written;
}

test('the Meldrift table card layout: toolbar, header names and cells', () => {
  const { root } = setup();
  assert.ok(root.querySelector('.meldrift-table-toolbar'));
  assert.deepEqual([...root.querySelectorAll('span.meldrift-table-column-name')].map(span => span.textContent), ['Name', 'Role']);
  // Column names are header cells, not text boxes.
  assert.equal(root.querySelector('thead input[type="text"]'), null);
  assert.deepEqual([...root.querySelectorAll('tbody td')].map(td => td.textContent), ['Kyu', 'Admin', 'Lee', 'User']);
  assert.equal(root.querySelectorAll('input[aria-label="Select row"]').length, 2);
  assert.ok(root.querySelector('input[aria-label="Select all rows"]'));
  // Columns share the width by their saved widths.
  const widths = [...root.querySelectorAll('thead th.meldrift-table-column')].map(th => th.style.width);
  assert.equal(new Set(widths).size, 1);
  assert.match(widths[0], /^calc\(.*0\.5.*\(100% - 40px\).*\)$|^calc\(\(100% - 40px\) \* 0\.5\)$/);
  // Rows and columns have a move handle before the checkbox and the name.
  assert.equal(root.querySelectorAll('tbody .meldrift-table-row-tools > .meldrift-table-grip[title="Move row"] + input[type="checkbox"]').length, 2);
  assert.equal(root.querySelectorAll('thead .meldrift-table-column-head > .meldrift-table-grip[title="Move column"] + .meldrift-table-column-label').length, 2);
  assert.equal(root.querySelector('tbody tr').style.height, '37px');
});

test('column names change as they are typed into the header cell', () => {
  const { window, root, changes } = setup();
  const name = root.querySelector('thead th.meldrift-table-column span.meldrift-table-column-name');
  click(window, name);
  assert.ok(name.closest('th').classList.contains('is-active'));
  type(window, 'Member');
  assert.equal(editor(root).getAttribute('aria-label'), 'Column name');
  assert.equal(last(changes).columns[0].name, 'Member');
  key(window, editor(root), 'Enter');
  assert.equal(name.textContent, 'Member');
  assert.equal(button(root, 'Delete Member').getAttribute('aria-label'), 'Delete Member');
});

test('Row and Column buttons add initialized rows and columns', () => {
  const { window, root, changes } = setup();
  button(root, 'Column').click();
  button(root, 'Row').click();
  const next = last(changes);
  const added = next.columns.at(-1);
  assert.deepEqual({ name: added.name, width: added.width }, { name: 'Column 3', width: 160 });
  assert.deepEqual(next.rows.at(-1).cells, { name: '', role: '', [added.id]: '' });
  assert.equal(root.querySelectorAll('tbody tr').length, 3);
  assert.equal(root.querySelectorAll('tbody tr')[2].querySelectorAll('td').length, 3);
  assert.ok(window);
});

test('selected rows are deleted but the last row stays', () => {
  const { window, root, changes } = setup();
  assert.equal(button(root, 'Delete selected rows').hidden, true);
  const checkbox = root.querySelector('input[aria-label="Select row"]');
  checkbox.checked = true;
  checkbox.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(button(root, 'Delete selected rows').hidden, false);
  assert.ok(root.querySelector('tbody tr').classList.contains('is-checked'));
  button(root, 'Delete selected rows').click();
  assert.equal(last(changes).rows.length, 1);
  const only = root.querySelector('input[aria-label="Select row"]');
  only.checked = true;
  only.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(button(root, 'Delete selected rows').disabled, true);
});

test('a column is deleted with its cells but the last column stays', () => {
  const { root, changes } = setup();
  button(root, 'Delete Name').click();
  assert.deepEqual(last(changes).columns.map(column => column.id), ['role']);
  assert.deepEqual(last(changes).rows[0].cells, { role: 'Admin' });
  assert.equal(button(root, 'Delete Role'), undefined);
});

test('a read-only table shows values without editing controls', () => {
  const { root } = setup({ editable: false });
  assert.equal(root.dataset.editable, 'false');
  assert.deepEqual([...root.querySelectorAll('span.meldrift-table-column-name')].map(span => span.textContent), ['Name', 'Role']);
  assert.equal(button(root, 'Delete Name'), undefined);
  assert.equal(button(root, 'Row').disabled, true);
  assert.equal(button(root, 'Column').disabled, true);
  root.querySelectorAll('input[type="checkbox"]').forEach(checkbox => assert.equal(checkbox.disabled, true));
  assert.equal(editor(root), null);
});

test('switching to read-only and back keeps the data and clears selections', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  table.model.setRowSelected('row-1', true);
  table.setEditable(false);
  assert.equal(table.model.getSelection(), null);
  assert.equal(table.model.getSelectedRows().size, 0);
  assert.equal(root.querySelector('.is-active'), null);
  table.setEditable(true);
  assert.ok(button(root, 'Delete Name'));
});

test('clicking a cell selects it and typing replaces its value', () => {
  const { window, root, changes } = setup();
  click(window, cell(root, 0, 0));
  assert.ok(cell(root, 0, 0).classList.contains('is-active'));
  assert.equal(window.document.activeElement, editor(root));
  type(window, 'K');
  assert.ok(cell(root, 0, 0).classList.contains('is-editing'));
  type(window, 'im');
  assert.equal(last(changes).rows[0].cells.name, 'Kim');
  // Enter finishes and moves down.
  key(window, editor(root), 'Enter');
  assert.equal(cell(root, 0, 0).textContent, 'Kim');
  assert.ok(cell(root, 1, 0).classList.contains('is-active'));
  assert.equal(root.querySelector('.is-editing'), null);
});

test('Enter edits from the value, Escape cancels and Shift+Enter is a line break', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 1));
  key(window, editor(root), 'Enter');
  assert.equal(editor(root).value, 'Admin');
  type(window, '!');
  assert.equal(table.getSource().rows[0].cells.role, 'Admin!');
  key(window, editor(root), 'Escape');
  assert.equal(table.getSource().rows[0].cells.role, 'Admin');
  assert.equal(cell(root, 0, 1).textContent, 'Admin');
  key(window, editor(root), 'F2');
  const shiftEnter = key(window, editor(root), 'Enter', { shiftKey: true });
  assert.equal(shiftEnter.defaultPrevented, false);
  key(window, editor(root), 'Enter', { altKey: true });
  assert.equal(table.getSource().rows[0].cells.role, 'Admin\n');
});

test('clicking the selected cell again or double-clicking edits it', () => {
  const { window, root } = setup();
  click(window, cell(root, 1, 1));
  assert.equal(root.querySelector('.is-editing'), null);
  click(window, cell(root, 1, 1));
  assert.ok(cell(root, 1, 1).classList.contains('is-editing'));
  assert.equal(editor(root).value, 'User');
  key(window, editor(root), 'Escape');
  cell(root, 0, 0).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  assert.ok(cell(root, 0, 0).classList.contains('is-editing'));
});

test('arrows, Tab and Shift move and extend the selection', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'ArrowRight');
  assert.ok(cell(root, 0, 1).classList.contains('is-active'));
  key(window, editor(root), 'Tab');
  assert.ok(cell(root, 1, 0).classList.contains('is-active'));
  key(window, editor(root), 'Tab', { shiftKey: true });
  assert.ok(cell(root, 0, 1).classList.contains('is-active'));
  key(window, editor(root), 'ArrowLeft', { shiftKey: true });
  key(window, editor(root), 'ArrowDown', { shiftKey: true });
  assert.deepEqual(table.model.getSelectedRange(), { top: 0, left: 0, bottom: 1, right: 1 });
  assert.equal(root.querySelectorAll('.is-selected').length, 4);
  assert.ok(root.classList.contains('has-range'));
  // Tab at the last cell leaves the table.
  click(window, cell(root, 1, 1));
  assert.equal(key(window, editor(root), 'Tab').defaultPrevented, false);
  click(window, cell(root, 0, 0), { shiftKey: true });
  assert.deepEqual(table.model.getSelectedRange(), { top: 0, left: 0, bottom: 1, right: 1 });
});

test('Tab while editing finishes the edit and moves on', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  type(window, 'A');
  key(window, editor(root), 'Tab');
  assert.equal(table.getSource().rows[0].cells.name, 'A');
  assert.ok(cell(root, 0, 1).classList.contains('is-active'));
  assert.equal(root.querySelector('.is-editing'), null);
});

test('Delete clears the selected cells as one change', () => {
  const { window, root, changes } = setup();
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'ArrowDown', { shiftKey: true });
  const before = changes.length;
  key(window, editor(root), 'Delete');
  assert.equal(changes.length, before + 1);
  assert.deepEqual(last(changes).rows.map(row => row.cells.name), ['', '']);
  assert.equal(last(changes).rows[0].cells.role, 'Admin');
});

test('IME composition is not finished or cancelled by its Enter and Escape', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  const input = editor(root);
  input.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  assert.ok(cell(root, 0, 0).classList.contains('is-editing'));
  input.value = '한';
  input.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true }));
  assert.equal(key(window, input, 'Enter', { isComposing: true, keyCode: 229 }).defaultPrevented, false);
  assert.equal(key(window, input, 'Escape', { isComposing: true, keyCode: 229 }).defaultPrevented, false);
  input.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '한' }));
  // Safari sends the Enter that confirms a Japanese conversion after compositionend.
  assert.equal(key(window, input, 'Enter', { keyCode: 229 }).defaultPrevented, false);
  assert.ok(cell(root, 0, 0).classList.contains('is-editing'));
  assert.equal(table.getSource().rows[0].cells.name, '한');
  // Chrome follows a Korean composition ended by Enter with a plain Enter.
  assert.equal(key(window, input, 'Enter', { keyCode: 13 }).defaultPrevented, true);
  assert.equal(root.querySelector('.is-editing'), null);
});

test('copying cells writes tab separated text and an HTML table', () => {
  const { window, root } = setup({ source: { ...source(), rows: [{ id: 'r', cells: { name: 'a\tb', role: 'line\nbreak' } }] } });
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'ArrowRight', { shiftKey: true });
  key(window, editor(root), 'c', { metaKey: true });
  const written = clipboardEvent(window, editor(root), 'copy');
  assert.equal(written['text/plain'], '"a\tb"\t"line\nbreak"');
  assert.match(written['text/html'], /^<table><tbody><tr><td>a\tb<\/td><td>line<br[^>]*>break<\/td><\/tr><\/tbody><\/table>$/);
});

test('cutting cells copies and clears them', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 1, 0));
  const written = clipboardEvent(window, editor(root), 'cut');
  assert.equal(written['text/plain'], 'Lee');
  assert.equal(table.getSource().rows[1].cells.name, '');
});

test('pasting spreadsheet cells fills from the selected cell and grows the table', () => {
  const { window, root, changes } = setup();
  click(window, cell(root, 1, 1));
  const before = changes.length;
  clipboardEvent(window, editor(root), 'paste', { 'text/plain': 'x\ty\r\n"multi\nline"\t\r\n' });
  assert.equal(changes.length, before + 1);
  const next = last(changes);
  assert.equal(next.columns.length, 3);
  assert.equal(next.rows.length, 3);
  assert.deepEqual(next.rows.map(row => next.columns.map(column => row.cells[column.id])),
    [['Kyu', 'Admin', ''], ['Lee', 'x', 'y'], ['', 'multi\nline', '']]);
  assert.equal(root.querySelectorAll('.is-selected').length, 4);
  assert.equal(cell(root, 2, 1).textContent, 'multi\nline');
});

test('a pasted HTML table is used before the plain text', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  clipboardEvent(window, editor(root), 'paste', { 'text/html': '<table><tr><td>첫<br>줄</td><td>B</td></tr></table>', 'text/plain': 'ignored' });
  assert.deepEqual(table.getSource().rows[0].cells, { name: '첫\n줄', role: 'B' });
});

test('pasting while editing a cell inserts text and pasting is ignored when read-only', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'Enter');
  const event = new window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'a\tb' } });
  editor(root).dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  table.setEditable(false);
  assert.equal(table.getSource().rows[0].cells.name, 'Kyu');
});

test('cell text is shown as text, never as HTML', () => {
  const { root } = setup({ source: { columns: [{ id: 'a', name: '<b>x</b>' }], rows: [{ id: 'r', cells: { a: '<img src=x onerror="alert(1)">' } }] } });
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelector('b'), null);
  assert.equal(cell(root, 0, 0).textContent, '<img src=x onerror="alert(1)">');
});

// Types into a Markdown cell editor as a browser does: beforeinput, the text, then input.
function typeInto(window, element, text) {
  const selection = window.getSelection();
  if (!selection.rangeCount || !element.contains(selection.anchorNode)) {
    const paragraph = element.querySelector('p') || element;
    const range = window.document.createRange();
    range.selectNodeContents(paragraph);
    range.collapse(false);
    if (paragraph.lastChild?.nodeName === 'BR') range.setStartBefore(paragraph.lastChild);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  for (const character of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: character });
    element.dispatchEvent(before);
    if (before.defaultPrevented) continue;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = range.startContainer;
    if (node.nodeType === 3) {
      node.insertData(range.startOffset, character);
      selection.collapse(node, range.startOffset + 1);
    } else {
      const textNode = window.document.createTextNode(character);
      range.insertNode(textNode);
      selection.collapse(textNode, 1);
    }
    element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
  }
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

const markdownSource = () => ({
  columns: [{ id: 'name', name: '**Name**', width: 160 }, { id: 'role', name: 'Role', width: 160 }],
  rows: [
    { id: 'row-1', cells: { name: '**Kyu**', role: 'line 1\n`code` [link](https://example.com)' } },
    { id: 'row-2', cells: { name: 'Lee', role: 'User' } },
  ],
});

test('markdown cells and column names show their inline Markdown, with line breaks', () => {
  const { root, table } = setup({ markdown: true, source: markdownSource() });
  const text = (row, column) => cell(root, row, column).querySelector('.meldrift-table-cell-text');
  assert.equal(root.querySelector('span.meldrift-table-column-name').innerHTML, '<strong>Name</strong>');
  assert.equal(text(0, 0).innerHTML, '<strong>Kyu</strong>');
  assert.equal(text(0, 1).innerHTML, 'line 1<br><code>code</code> <a href="https://example.com">link</a>');
  const next = markdownSource();
  next.rows[1].cells.name = '==Park==';
  table.setSource(next);
  assert.equal(text(1, 0).innerHTML, '<mark>Park</mark>');
});

test('a markdown cell formats inline Markdown as it is typed and saves the Markdown', () => {
  const { window, root, changes } = setup({ markdown: true });
  click(window, cell(root, 1, 1));
  const input = editor(root);
  assert.equal(window.document.activeElement, input);
  assert.equal(input.getAttribute('contenteditable'), 'true');
  typeInto(window, input, '**굵게** *기울임* ~~취소~~ ==형광== `코드` <u>밑줄</u>');
  assert.ok(cell(root, 1, 1).classList.contains('is-editing'));
  assert.equal(input.querySelector('strong').textContent, '굵게');
  assert.equal(input.querySelector('em').textContent, '기울임');
  assert.equal(input.querySelector('del').textContent, '취소');
  assert.equal(input.querySelector('mark').textContent, '형광');
  assert.equal(input.querySelector('code').textContent, '코드');
  assert.equal(input.querySelector('u').textContent, '밑줄');
  assert.equal(last(changes).rows[1].cells.role, '**굵게** *기울임* ~~취소~~ ==형광== `코드` <u>밑줄</u>');
  key(window, input, 'Enter');
  assert.equal(root.querySelector('.is-editing'), null);
  assert.equal(cell(root, 1, 1).querySelector('strong').textContent, '굵게');
});

test('editing a markdown cell starts from its Markdown, and block syntax stays text', () => {
  const { window, root, changes } = setup({ markdown: true, source: markdownSource() });
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'Enter');
  assert.equal(editor(root).querySelector('strong').textContent, 'Kyu');
  typeInto(window, editor(root), '!');
  assert.equal(last(changes).rows[0].cells.name, '**Kyu**!');
  key(window, editor(root), 'Escape');
  assert.equal(cell(root, 0, 0).querySelector('.meldrift-table-cell-text').innerHTML, '<strong>Kyu</strong>');

  click(window, cell(root, 1, 0));
  typeInto(window, editor(root), '# 제목 - 목록');
  assert.equal(editor(root).querySelector('h1, ul'), null);
  key(window, editor(root), 'Enter');
  assert.equal(last(changes).rows[1].cells.name, '# 제목 - 목록');
});

test('a markdown cell breaks lines with Shift+Enter and Alt+Enter', () => {
  const { window, root, changes } = setup({ markdown: true });
  click(window, cell(root, 0, 0));
  typeInto(window, editor(root), '하나');
  const lineBreak = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertLineBreak' });
  editor(root).dispatchEvent(lineBreak);
  typeInto(window, editor(root), '둘');
  key(window, editor(root), 'Enter', { altKey: true });
  typeInto(window, editor(root), '셋');
  assert.equal(last(changes).rows[0].cells.name, '하나\n둘\n셋');
});

test('before a markdown cell is edited, its keys with a modifier are the table\'s, and copying still works', () => {
  const { window, root, changes } = setup({ markdown: true });
  click(window, cell(root, 0, 0));
  key(window, editor(root), 'b', { ctrlKey: true, code: 'KeyB' });
  assert.equal(root.querySelector('.is-editing'), null);
  assert.equal(changes.length, 0);
  key(window, editor(root), 'c', { ctrlKey: true, code: 'KeyC' });
  const written = clipboardEvent(window, editor(root), 'copy');
  assert.equal(written['text/plain'], 'Kyu');
});

test('a link shown in a cell selects the cell and does not leave the page, also when read-only', () => {
  const linked = () => ({ columns: [{ id: 'name', name: 'Name' }], rows: [{ id: 'row-1', cells: { name: '[Kyu](https://example.com)' } }] });
  for (const editable of [true, false]) {
    const { window, root } = setup({ markdown: true, editable, source: linked() });
    const link = cell(root, 0, 0).querySelector('a');
    if (editable) {
      click(window, link);
      assert.ok(cell(root, 0, 0).classList.contains('is-active'));
    }
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  }
});

test('setting the table from outside updates the cells in place without onChange', () => {
  const { root, table, changes } = setup();
  const firstRow = root.querySelector('tbody tr');
  const next = source();
  next.rows.reverse();
  next.rows[1].cells.name = 'Changed';
  next.rows[0].height = 80;
  table.setSource(next);
  assert.equal(changes.length, 0);
  assert.equal(root.querySelectorAll('tbody tr')[1], firstRow);
  assert.equal(cell(root, 1, 0).textContent, 'Changed');
  assert.equal(root.querySelector('tbody tr').style.height, '80px');
});

test('moved rows and columns reuse their elements', () => {
  const { root, table } = setup();
  const td = cell(root, 0, 0);
  table.model.moveColumn('name', 1);
  table.model.moveRow('row-1', 1);
  assert.equal(cell(root, 1, 1), td);
  assert.deepEqual([...root.querySelectorAll('span.meldrift-table-column-name')].map(span => span.textContent), ['Role', 'Name']);
});

test('saved widths and heights are shown, and the fixed layout uses pixels', () => {
  const { root } = setup({ layout: 'fixed', source: { ...source(), rows: [{ id: 'r', cells: {}, height: 64 }] } });
  assert.deepEqual([...root.querySelectorAll('thead th.meldrift-table-column')].map(th => th.style.width), ['160px', '160px']);
  assert.equal(root.querySelector('table').style.width, '360px');
  assert.equal(root.querySelector('tbody tr').style.height, '64px');
});

test('tables on one page keep their own state', () => {
  const window = new JSDOM('<div id="a"></div><div id="b"></div>').window;
  const first = createTable(window.document.querySelector('#a'), { source: source() });
  const second = createTable(window.document.querySelector('#b'), { source: source() });
  click(window, cell(first.element, 0, 0));
  type(window, 'X');
  assert.equal(first.getSource().rows[0].cells.name, 'X');
  assert.equal(second.getSource().rows[0].cells.name, 'Kyu');
  assert.equal(second.element.querySelector('.is-active'), null);
});

test('destroy removes the table and its listeners', () => {
  const { window, container, table, changes } = setup();
  const document = window.document;
  const added = new Map();
  const add = document.addEventListener, remove = document.removeEventListener;
  document.addEventListener = function (type, listener, options) { added.set(listener, type); return add.call(this, type, listener, options); };
  document.removeEventListener = function (type, listener, options) { added.delete(listener); return remove.call(this, type, listener, options); };
  // Destroying in the middle of a drag also stops following the pointer.
  cell(table.element, 0, 0).dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', pointerId: 1 }));
  assert.ok(added.size > 0);
  const root = table.element;
  table.destroy();
  assert.equal(added.size, 0);
  assert.equal(container.children.length, 0);
  table.model.setCell('row-1', 'name', 'after');
  assert.equal(changes.length, 0);
  assert.equal(cell(root, 0, 0).textContent, 'Kyu');
});

const header = (root, column) => root.querySelectorAll('thead th.meldrift-table-column')[column];

test('the header row is selected with the cells and copied with them', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 1, 1));
  click(window, header(root, 0), { shiftKey: true });
  assert.deepEqual(table.model.getSelectedRange(), { top: -1, left: 0, bottom: 1, right: 1 });
  assert.ok(header(root, 0).classList.contains('is-selected'));
  assert.ok(header(root, 1).classList.contains('is-selected'));
  const written = clipboardEvent(window, editor(root), 'copy');
  assert.equal(written['text/plain'], 'Name\tRole\nKyu\tAdmin\nLee\tUser');
  // Ctrl+A selects the header row too.
  key(window, editor(root), 'a', { ctrlKey: true });
  assert.deepEqual(table.model.getSelectedRange(), { top: -1, left: 0, bottom: 1, right: 1 });
});

test('pasting at a column name names the columns and fills the rows', () => {
  const { window, root, table } = setup();
  click(window, header(root, 0));
  assert.ok(header(root, 0).classList.contains('is-active'));
  clipboardEvent(window, editor(root), 'paste', { 'text/plain': '이름\t역할\t메모\n김\t관리자\t첫째\n' });
  const source = table.getSource();
  assert.deepEqual(source.columns.map(column => column.name), ['이름', '역할', '메모']);
  assert.deepEqual([...root.querySelectorAll('span.meldrift-table-column-name')].map(span => span.textContent), ['이름', '역할', '메모']);
  assert.deepEqual(Object.values(source.rows[0].cells), ['김', '관리자', '첫째']);
  assert.equal(source.rows[1].cells.name, 'Lee');
});

test('a selected column name is edited like a cell, on one line', () => {
  const { window, root, table } = setup();
  click(window, cell(root, 0, 1));
  key(window, editor(root), 'ArrowUp');
  assert.ok(header(root, 1).classList.contains('is-active'));
  type(window, '직책');
  assert.ok(header(root, 1).classList.contains('is-editing'));
  assert.equal(table.getSource().columns[1].name, '직책');
  editor(root).value = '두\n줄';
  editor(root).dispatchEvent(new window.InputEvent('input', { bubbles: true }));
  assert.equal(table.getSource().columns[1].name, '두 줄');
  key(window, editor(root), 'Enter', { shiftKey: true });
  assert.equal(root.querySelector('.is-editing'), null);
  assert.ok(cell(root, 0, 1).classList.contains('is-active'));
  assert.equal(root.querySelectorAll('span.meldrift-table-column-name')[1].textContent, '두 줄');
  // Delete clears a selected column name.
  key(window, editor(root), 'ArrowUp');
  key(window, editor(root), 'Delete');
  assert.equal(table.getSource().columns[1].name, '');
});

test('clicking a column name selects it like a cell, and Shift+click or double-click work too', () => {
  const { window, root, table } = setup();
  const name = column => root.querySelectorAll('span.meldrift-table-column-name')[column];
  click(window, name(1));
  assert.deepEqual(table.model.getSelection().focus, { rowId: '', columnId: 'role' });
  click(window, cell(root, 1, 0), { shiftKey: true });
  assert.deepEqual(table.model.getSelectedRange(), { top: -1, left: 0, bottom: 1, right: 1 });
  name(0).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  assert.ok(header(root, 0).classList.contains('is-editing'));
  assert.equal(editor(root).value, 'Name');
  // Copying and pasting happen in the same place for column names and cells.
  key(window, editor(root), 'Escape');
  const written = clipboardEvent(window, editor(root), 'copy');
  assert.equal(written['text/plain'], 'Name');
});

test('Tab goes from the last column name to the first cell', () => {
  const { window, root } = setup();
  click(window, header(root, 1));
  key(window, editor(root), 'Tab');
  assert.ok(cell(root, 0, 0).classList.contains('is-active'));
  key(window, editor(root), 'Tab', { shiftKey: true });
  assert.ok(header(root, 1).classList.contains('is-active'));
});
