import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultTableSource, createTableItemId, createTableModel, parseTableSource, TABLE_HEADER_ROW_ID,
  tableSourceToHTML, tableSourceToMarkdown,
} from '../dist/core.js';

// A table saved by the Meldrift table card.
const saved = () => ({
  columns: [{ id: 'name', name: 'Name', width: 160 }, { id: 'role', name: 'Role', width: 160 }],
  rows: [
    { id: 'row-1', cells: { name: 'Kyu', role: 'Admin' } },
    { id: 'row-2', cells: { name: 'Lee', role: 'User' } },
    { id: 'row-3', cells: { name: 'Park', role: 'Guest' } },
  ],
});

const names = source => source.rows.map(row => row.cells.name);

test('a saved Meldrift table parses unchanged and invalid tables are rejected', () => {
  assert.deepEqual(parseTableSource(saved()), saved());
  assert.deepEqual(parseTableSource(createDefaultTableSource()), createDefaultTableSource());
  assert.equal(parseTableSource({ columns: [], rows: [] }), null);
  assert.equal(parseTableSource({ columns: [{ id: 'name', name: 'Name' }], rows: [] }), null);
  assert.equal(parseTableSource({ columns: [{ id: 'name', name: 'Name' }], rows: [{ id: 'row-1', cells: { name: 1 } }] }), null);
  assert.equal(parseTableSource({ columns: [{ id: 'a', name: 'A', width: -1 }], rows: [{ id: 'r', cells: {} }] }), null);
  // Unknown fields are dropped; a saved row height is kept.
  assert.deepEqual(parseTableSource({ columns: [{ id: 'a', name: 'A', extra: 1 }], rows: [{ id: 'r', cells: { a: 'x' }, height: 60 }] }),
    { columns: [{ id: 'a', name: 'A' }], rows: [{ id: 'r', cells: { a: 'x' }, height: 60 }] });
});

test('ids are unique without crypto.randomUUID', () => {
  assert.equal(new Set(Array.from({ length: 50 }, createTableItemId)).size, 50);
});

test('Markdown and HTML output escape cell text', () => {
  assert.equal(tableSourceToMarkdown({ columns: [{ id: 'name', name: 'Name' }, { id: 'role', name: 'Role' }], rows: [{ id: 'r', cells: { name: 'Kyu', role: 'Admin' } }] }),
    '| Name | Role |\n| --- | --- |\n| Kyu | Admin |');
  assert.match(tableSourceToMarkdown({ columns: [{ id: 'a', name: 'A|B' }, { id: 'b', name: 'B' }], rows: [{ id: 'r', cells: { a: 'first\nsecond|third' } }] }),
    /\| first<br>second\\\|third \|  \|/);
  assert.match(tableSourceToMarkdown({ columns: [{ id: 'a', name: 'A' }], rows: [{ id: 'r', cells: { a: 'a\\|b' } }] }),
    /\| a\\\\\\\|b \|/);
  assert.equal(tableSourceToHTML({ columns: [{ id: 'a', name: '<A>' }], rows: [{ id: 'r', cells: { a: '<img src=x onerror=alert(1)>\n"q"' } }] }),
    '<table><thead><tr><th>&#60;A&#62;</th></tr></thead><tbody><tr><td>&#60;img src=x onerror=alert(1)&#62;<br>&#34;q&#34;</td></tr></tbody></table>');
});

test('a backslash before a pipe does not split the Markdown cell', () => {
  assert.equal(tableSourceToMarkdown({ columns: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], rows: [{ id: 'r', cells: { a: 'a\\|b', b: 'c\\\\|d' } }] }),
    '| A | B |\n| --- | --- |\n| a\\\\\\|b | c\\\\\\\\\\|d |');
});

test('cell edits make a new table and share unchanged rows', () => {
  const model = createTableModel(saved());
  const before = model.getSource();
  const events = [];
  model.subscribe(event => events.push(event));
  model.setCell('row-2', 'role', 'Owner');
  const after = model.getSource();
  assert.notEqual(after, before);
  assert.equal(after.rows[0], before.rows[0]);
  assert.equal(after.rows[1].cells.role, 'Owner');
  assert.equal(before.rows[1].cells.role, 'User');
  assert.deepEqual(events, [{ type: 'cells', cells: [{ rowId: 'row-2', columnId: 'role' }] }]);
  // Setting the same value or an unknown cell changes nothing.
  model.setCell('row-2', 'role', 'Owner');
  model.setCell('missing', 'role', 'x');
  assert.equal(events.length, 1);
});

test('rows and columns are added with empty cells and deleted with their cells', () => {
  const model = createTableModel(saved());
  const column = model.addColumn();
  const row = model.addRow();
  const source = model.getSource();
  assert.deepEqual(source.columns.at(-1), { id: column, name: 'Column 3', width: 160 });
  assert.deepEqual(source.rows.at(-1), { id: row, cells: { name: '', role: '', [column]: '' } });
  assert.equal(model.deleteColumn('name'), true);
  assert.deepEqual(model.getSource().rows[0].cells, { role: 'Admin', [column]: '' });
  assert.equal(model.deleteColumn('role'), true);
  // The last column and the last row stay.
  assert.equal(model.deleteColumn(column), false);
  assert.equal(model.deleteRows(model.getSource().rows.map(item => item.id)), false);
  assert.equal(model.getSource().rows.length, 4);
});

test('moving rows and columns keeps every cell with its row and column', () => {
  const model = createTableModel(saved());
  model.moveRow('row-3', 0);
  assert.deepEqual(names(model.getSource()), ['Park', 'Kyu', 'Lee']);
  model.moveRow('row-3', 2);
  assert.deepEqual(names(model.getSource()), ['Kyu', 'Lee', 'Park']);
  model.moveColumn('role', 0);
  const source = model.getSource();
  assert.deepEqual(source.columns.map(column => column.id), ['role', 'name']);
  assert.deepEqual(source.rows.map(row => [row.cells.role, row.cells.name]), [['Admin', 'Kyu'], ['User', 'Lee'], ['Guest', 'Park']]);
  // The moved table saves and loads the same.
  assert.deepEqual(parseTableSource(JSON.parse(JSON.stringify(source))), source);
});

test('sizes are kept within limits and saved', () => {
  const model = createTableModel(saved(), { maxColumnWidth: 400 });
  model.resizeColumns({ name: 20.4, role: 999 });
  assert.deepEqual(model.getSource().columns.map(column => column.width), [80, 400]);
  model.resizeRow('row-1', 10);
  model.resizeRow('row-2', 72.6);
  assert.deepEqual(model.getSource().rows.map(row => row.height), [37, 73, undefined]);
  assert.equal(model.rowHeight(model.getSource().rows[2]), 37);
  const restored = createTableModel(parseTableSource(JSON.parse(JSON.stringify(model.getSource()))));
  assert.deepEqual(restored.getSource().rows.map(row => row.height), [37, 73, undefined]);
  assert.deepEqual(restored.getSource().columns.map(column => column.width), [80, 400]);
});

test('the selection follows moved cells and stays near deleted ones', () => {
  const model = createTableModel(saved());
  model.select({ row: 2, column: 1 });
  model.moveRow('row-3', 0);
  assert.deepEqual(model.getSelection().focus, { rowId: 'row-3', columnId: 'role' });
  assert.deepEqual(model.getSelectedRange(), { top: 0, left: 1, bottom: 0, right: 1 });
  model.select({ row: 2, column: 1 });
  model.deleteRows(['row-2']);
  assert.deepEqual(model.getSelectedRange(), { top: 1, left: 1, bottom: 1, right: 1 });
  model.moveSelection(5, -5, true);
  assert.deepEqual(model.getSelectedRange(), { top: 1, left: 0, bottom: 1, right: 1 });
  // Select all includes the header row of column names, row -1.
  model.selectAll();
  assert.deepEqual(model.getSelectedRange(), { top: -1, left: 0, bottom: 1, right: 1 });
});

test('the header row of column names is part of selections, copying and pasting', () => {
  const model = createTableModel(saved());
  model.select({ row: 0, column: 0 });
  model.moveSelection(-1, 0);
  assert.deepEqual(model.getSelection().focus, { rowId: TABLE_HEADER_ROW_ID, columnId: 'name' });
  model.moveSelection(-1, 0);
  assert.deepEqual(model.getSelectedRange(), { top: -1, left: 0, bottom: -1, right: 0 });
  model.select({ row: -1, column: 0 }, { row: 1, column: 1 });
  assert.deepEqual(model.getValues(model.getSelectedRange()), [['Name', 'Role'], ['Kyu', 'Admin'], ['Lee', 'User']]);
  assert.equal(model.getCell(TABLE_HEADER_ROW_ID, 'role'), 'Role');
  model.setCell(TABLE_HEADER_ROW_ID, 'role', 'Job');
  assert.equal(model.getSource().columns[1].name, 'Job');
  model.clear({ top: -1, left: 0, bottom: -1, right: 0 });
  assert.equal(model.getSource().columns[0].name, '');
});

test('pasting at the header row names the columns and fills the rows below', () => {
  const model = createTableModel(saved());
  const range = model.paste({ row: -1, column: 1 }, [['역할', '메모'], ['관리자', '첫 줄'], ['사용자', ''], ['손님', '끝']]);
  const source = model.getSource();
  assert.deepEqual(range, { top: -1, left: 1, bottom: 2, right: 2 });
  assert.deepEqual(source.columns.map(column => column.name), ['Name', '역할', '메모']);
  assert.deepEqual(source.rows.map(row => [row.cells.name, row.cells.role, row.cells[source.columns[2].id]]),
    [['Kyu', '관리자', '첫 줄'], ['Lee', '사용자', ''], ['Park', '손님', '끝']]);
  assert.deepEqual(model.getSelectedRange(), range);
});

test('pasting values writes from a cell and adds the rows and columns they need', () => {
  const model = createTableModel(saved());
  const events = [];
  model.subscribe(event => events.push(event.type));
  const range = model.paste({ row: 2, column: 1 }, [['a', 'b', 'c'], ['d', '', 'f']]);
  assert.deepEqual(range, { top: 2, left: 1, bottom: 3, right: 3 });
  const source = model.getSource();
  assert.equal(source.columns.length, 4);
  assert.deepEqual(source.columns.slice(2).map(column => column.name), ['Column 3', 'Column 4']);
  assert.equal(source.rows.length, 4);
  assert.deepEqual(model.getValues(range), [['a', 'b', 'c'], ['d', '', 'f']]);
  assert.equal(source.rows[2].cells.name, 'Park');
  assert.deepEqual(model.getSelectedRange(), range);
  // One change for the whole paste.
  assert.deepEqual(events, ['structure', 'selection']);
});

test('one pasted value fills the selected range, and clearing empties it', () => {
  const model = createTableModel(saved());
  model.select({ row: 0, column: 0 }, { row: 1, column: 1 });
  model.paste({ row: 0, column: 0 }, [['x']]);
  assert.deepEqual(model.getValues({ top: 0, left: 0, bottom: 2, right: 1 }), [['x', 'x'], ['x', 'x'], ['Park', 'Guest']]);
  model.clear({ top: 0, left: 0, bottom: 0, right: 1 });
  assert.deepEqual(model.getValues({ top: 0, left: 0, bottom: 0, right: 1 }), [['', '']]);
});

test('checked rows are deleted together but never all rows', () => {
  const model = createTableModel(saved());
  model.setRowSelected('row-1', true);
  model.setRowSelected('row-3', true);
  assert.equal(model.deleteSelectedRows(), true);
  assert.deepEqual(names(model.getSource()), ['Lee']);
  assert.equal(model.getSelectedRows().size, 0);
  model.setAllRowsSelected(true);
  assert.equal(model.deleteSelectedRows(), false);
  assert.deepEqual(names(model.getSource()), ['Lee']);
});

test('models are independent', () => {
  const first = createTableModel(saved()), second = createTableModel(saved());
  first.setCell('row-1', 'name', 'Changed');
  first.select({ row: 1, column: 1 });
  assert.equal(second.getCell('row-1', 'name'), 'Kyu');
  assert.equal(second.getSelection(), null);
});
