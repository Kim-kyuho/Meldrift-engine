import { createTableModel, TABLE_HEADER_ROW_ID, type CellRef, type TableChange, type TableModel, type TableModelOptions, type TableSelection } from './core.js';
import { parseHTMLTable, parseTSV, toHTMLTable, toTSV } from './clipboard.js';
import { createDefaultTableSource, TABLE_COLUMN_MIN_WIDTH, TABLE_ROW_MIN_HEIGHT, type TableColumn, type TableSource } from './source.js';
import { createMarkdownCellEditor, createTextCellEditor, renderMarkdownCell } from './cell-editor.js';

/** Width of the column of row checkboxes. */
export const TABLE_SELECT_COLUMN_WIDTH = 40;

// How far a pointer moves before pressing a header becomes dragging it.
const DRAG_THRESHOLD = 4;

export interface TableLabels {
  addRow: string;
  addColumn: string;
  deleteRows: string;
  selectRow: string;
  selectAllRows: string;
  columnName: string;
  deleteColumn: (name: string) => string;
  moveRow: string;
  moveColumn: string;
  cellEditor: string;
  /** The name of an added column; `count` is the column count after adding it. */
  newColumn: (count: number) => string;
}

const defaultLabels: TableLabels = {
  addRow: 'Row',
  addColumn: 'Column',
  deleteRows: 'Delete selected rows',
  selectRow: 'Select row',
  selectAllRows: 'Select all rows',
  columnName: 'Column name',
  deleteColumn: name => `Delete ${name}`,
  moveRow: 'Move row',
  moveColumn: 'Move column',
  cellEditor: 'Cell editor',
  newColumn: count => `Column ${count}`,
};

export interface TableOptions extends Omit<TableModelOptions, 'columnName'> {
  source?: TableSource;
  /** Whether the table can be edited; a read-only table only shows values. */
  editable?: boolean;
  /** `fill` shares the container width by column width; `fixed` uses widths as pixels. */
  layout?: 'fill' | 'fixed';
  /** Show the Row and Column buttons above the table. */
  toolbar?: boolean;
  labels?: Partial<TableLabels>;
  /** Extra classes for the toolbar buttons. */
  buttonClassName?: string;
  /**
   * Cells and column names are inline Markdown, formatted as they are typed like a Meldrift memo:
   * bold, italic, underline, strikethrough, highlight, code, links and the like. Block syntax stays text.
   */
  markdown?: boolean;
  onChange?: (source: TableSource, change: TableChange) => void;
  onSelectionChange?: (selection: TableSelection | null) => void;
}

export interface Table {
  readonly element: HTMLElement;
  readonly model: TableModel;
  getSource(): TableSource;
  setSource(source: TableSource): void;
  isEditable(): boolean;
  setEditable(editable: boolean): void;
  /** Focus the selected cell, selecting the first one when nothing is selected. */
  focus(): void;
  destroy(): void;
}

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const PLUS = icon('<path d="M5 12h14M12 5v14"/>');
const TRASH = icon('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>');
const CROSS = icon('<path d="M18 6 6 18M6 6l12 12"/>');
const GRIP = '<svg viewBox="0 0 4 14" width="4" height="14" fill="currentColor" aria-hidden="true"><circle cx="2" cy="2" r="1.5"/><circle cx="2" cy="7" r="1.5"/><circle cx="2" cy="12" r="1.5"/></svg>';

interface ColumnView {
  th: HTMLTableCellElement;
  label: HTMLDivElement;
  name: HTMLSpanElement;
  remove: HTMLButtonElement;
}

interface RowView {
  tr: HTMLTableRowElement;
  checkbox: HTMLInputElement;
  cells: Map<string, HTMLTableCellElement>;
}

interface Editing extends CellRef {
  original: string;
}

const sameCell = (a: CellRef, b: CellRef) => a.rowId === b.rowId && a.columnId === b.columnId;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Put nodes in order after the first `offset` children, moving only the ones out of place. */
function placeChildren(parent: Element, nodes: Element[], offset: number) {
  nodes.forEach((node, index) => {
    const at = parent.children[offset + index] ?? null;
    if (at !== node) parent.insertBefore(node, at);
  });
}

export function createTable(container: HTMLElement, options: TableOptions = {}): Table {
  const doc = container.ownerDocument;
  const view = doc.defaultView!;
  const labels: TableLabels = { ...defaultLabels, ...options.labels };
  const layout = options.layout ?? 'fill';
  const minColumnWidth = options.minColumnWidth ?? TABLE_COLUMN_MIN_WIDTH;
  const maxColumnWidth = options.maxColumnWidth ?? Infinity;
  const minRowHeight = options.minRowHeight ?? TABLE_ROW_MIN_HEIGHT;
  let editable = options.editable ?? true;
  const model = createTableModel(options.source ?? createDefaultTableSource(), {
    minColumnWidth, maxColumnWidth, minRowHeight, columnName: labels.newColumn,
  });

  function create<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function createButton(svg: string, text: string, label?: string) {
    const button = create('button', `meldrift-table-button ${options.buttonClassName || ''}`.trim());
    button.type = 'button';
    button.innerHTML = svg;
    if (text) button.append(` ${text}`);
    if (label) button.setAttribute('aria-label', label);
    return button;
  }

  /** The handle that moves a row or column; the empty one keeps checkboxes in line. */
  function createGrip(title?: string) {
    const grip = create('span', title ? 'meldrift-table-grip' : 'meldrift-table-grip meldrift-table-grip-space');
    grip.setAttribute('aria-hidden', 'true');
    if (title) {
      grip.title = title;
      grip.innerHTML = GRIP;
    }
    return grip;
  }

  function createCheckbox(label: string) {
    const checkbox = create('input', 'meldrift-table-checkbox');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', label);
    return checkbox;
  }

  const root = create('div', 'meldrift-table');
  root.dataset.layout = layout;
  const toolbar = create('div', 'meldrift-table-toolbar');
  const actions = create('div', 'meldrift-table-actions');
  const addRowButton = createButton(PLUS, labels.addRow);
  const addColumnButton = createButton(PLUS, labels.addColumn);
  const deleteRowsButton = createButton(TRASH, '', labels.deleteRows);
  deleteRowsButton.classList.add('meldrift-table-button-danger');
  actions.append(addRowButton, addColumnButton, deleteRowsButton);
  toolbar.append(actions);
  const scroller = create('div', 'meldrift-table-scroll');
  const grid = create('table', 'meldrift-table-grid');
  const thead = create('thead');
  const headRow = create('tr');
  const corner = create('th', 'meldrift-table-corner');
  corner.style.width = `${TABLE_SELECT_COLUMN_WIDTH}px`;
  const selectAll = createCheckbox(labels.selectAllRows);
  const cornerTools = create('div', 'meldrift-table-row-tools');
  cornerTools.append(createGrip(), selectAll);
  corner.append(cornerTools);
  headRow.append(corner);
  thead.append(headRow);
  const tbody = create('tbody');
  grid.append(thead, tbody);
  const indicator = create('div', 'meldrift-table-drop');
  indicator.hidden = true;
  scroller.append(grid, indicator);
  if (options.toolbar !== false) root.append(toolbar);
  root.append(scroller);
  // One editor for the whole table. It waits unseen in the selected cell, so
  // typing, IME composition and the clipboard start there, and shows when editing.
  const markdown = options.markdown === true;
  const editor = markdown ? createMarkdownCellEditor(doc, onInput) : createTextCellEditor(doc, onInput);
  editor.element.classList.add('meldrift-table-editor');
  editor.element.setAttribute('aria-label', labels.cellEditor);
  container.append(root);

  const columns = new Map<string, ColumnView>();
  const rows = new Map<string, RowView>();
  let selectedCells = new Set<HTMLTableCellElement>();
  let activeCell: HTMLTableCellElement | null = null;
  let editing: Editing | null = null;
  let composing = false;
  // Moving the focused editor between cells blurs it; that is not leaving the table.
  let movingEditor = false;
  let pointerType = '';
  let endDrag: (() => void) | null = null;
  // What each cell text and column name shows, so only changed values are drawn again.
  const shownValues = new WeakMap<HTMLElement, string>();

  // A cell, or a column name in the header row.
  const CELL = 'td.meldrift-table-cell, th.meldrift-table-column';
  const cellElement = (cell: CellRef): HTMLTableCellElement | null => cell.rowId === TABLE_HEADER_ROW_ID
    ? columns.get(cell.columnId)?.th ?? null
    : rows.get(cell.rowId)?.cells.get(cell.columnId) ?? null;
  const cellOf = (cell: Element): CellRef => ({
    rowId: cell.tagName === 'TH' ? TABLE_HEADER_ROW_ID : (cell.parentElement as HTMLElement).dataset.rowId!,
    columnId: (cell as HTMLElement).dataset.columnId!,
  });
  const isHeader = (cell: CellRef) => cell.rowId === TABLE_HEADER_ROW_ID;
  /** The cell under a pointer target; header controls and handles are not the cell. */
  const cellAtTarget = (target: Element) => target.closest('input, button, .meldrift-table-grip, .meldrift-table-column-resize')
    ? null : target.closest<HTMLTableCellElement>(CELL);
  // Pointer distances are in screen pixels; the table may be scaled, as on a zoomed board.
  const scale = () => (root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1) || 1;

  function createColumnView(id: string): ColumnView {
    const th = create('th', 'meldrift-table-column');
    th.scope = 'col';
    th.dataset.columnId = id;
    const head = create('div', 'meldrift-table-column-head');
    const label = create('div', 'meldrift-table-column-label');
    // The name is a cell of the header row: selected, copied and edited like the other cells.
    const name = create('span', 'meldrift-table-column-name');
    label.append(name);
    const remove = create('button', 'meldrift-table-column-delete');
    remove.type = 'button';
    remove.innerHTML = CROSS;
    remove.addEventListener('click', () => model.deleteColumn(id));
    const resize = create('div', 'meldrift-table-column-resize');
    resize.setAttribute('aria-hidden', 'true');
    head.append(createGrip(labels.moveColumn), label);
    th.append(head, resize);
    return { th, label, name, remove };
  }

  function updateColumn(column: TableColumn, count: number) {
    const { label, name, remove } = columns.get(column.id)!;
    showValue(name, column.name);
    remove.setAttribute('aria-label', labels.deleteColumn(column.name));
    if (editable && count > 1) { if (remove.parentNode !== label) label.append(remove); }
    else remove.remove();
  }

  function createRowView(id: string): RowView {
    const tr = create('tr', 'meldrift-table-row');
    tr.dataset.rowId = id;
    const header = create('th', 'meldrift-table-row-header');
    header.scope = 'row';
    const checkbox = createCheckbox(labels.selectRow);
    checkbox.addEventListener('change', () => model.setRowSelected(id, checkbox.checked));
    const resize = create('div', 'meldrift-table-row-resize');
    resize.setAttribute('aria-hidden', 'true');
    const tools = create('div', 'meldrift-table-row-tools');
    tools.append(createGrip(labels.moveRow), checkbox);
    header.append(tools, resize);
    tr.append(header);
    return { tr, checkbox, cells: new Map() };
  }

  function createCell(columnId: string) {
    const td = create('td', 'meldrift-table-cell');
    td.dataset.columnId = columnId;
    td.append(create('div', 'meldrift-table-cell-text'));
    return td;
  }

  function showValue(element: HTMLElement, value: string) {
    if (shownValues.get(element) === value) {
      return;
    }
    shownValues.set(element, value);
    if (markdown) {
      element.innerHTML = renderMarkdownCell(value);
    } else {
      element.textContent = value;
    }
  }

  function showCell(td: HTMLTableCellElement, value: string) {
    showValue(td.firstElementChild as HTMLElement, value);
  }

  function applyColumnWidths(preview?: Record<string, number>) {
    const source = model.getSource();
    const widths = source.columns.map(column => preview?.[column.id] ?? model.columnWidth(column));
    const total = widths.reduce((sum, width) => sum + width, 0) || 1;
    // Chromium and WebKit lay out a table column with a calc() of a percentage
    // and pixels as auto, so filling the width uses pixels of the measured width.
    const available = layout === 'fill' ? scroller.clientWidth - TABLE_SELECT_COLUMN_WIDTH : 0;
    source.columns.forEach((column, index) => {
      const share = widths[index] / total;
      columns.get(column.id)!.th.style.width = layout === 'fixed' ? `${widths[index]}px`
        : available > 0 ? `${available * share}px`
        : `calc((100% - ${TABLE_SELECT_COLUMN_WIDTH}px) * ${share})`;
    });
    grid.style.width = layout === 'fill' ? '' : `${TABLE_SELECT_COLUMN_WIDTH + total}px`;
  }

  function applyRowHeight(rowId: string) {
    const row = model.getSource().rows.find(item => item.id === rowId);
    if (row) rows.get(rowId)!.tr.style.height = `${model.rowHeight(row)}px`;
  }

  function updateToolbar() {
    const selected = model.getSelectedRows().size;
    addRowButton.disabled = addColumnButton.disabled = !editable;
    deleteRowsButton.hidden = !selected;
    deleteRowsButton.disabled = !editable || model.getSource().rows.length - selected < 1;
  }

  function updateRowSelection() {
    const selected = model.getSelectedRows();
    const source = model.getSource();
    for (const row of source.rows) {
      const { tr, checkbox } = rows.get(row.id)!;
      checkbox.checked = selected.has(row.id);
      checkbox.disabled = !editable;
      tr.classList.toggle('is-checked', checkbox.checked);
    }
    selectAll.checked = selected.size > 0 && selected.size === source.rows.length;
    selectAll.indeterminate = selected.size > 0 && !selectAll.checked;
    selectAll.disabled = !editable;
    updateToolbar();
  }

  /** Keep focus in the editor while it moves to another cell. */
  function moveEditor(move: () => void) {
    const focused = editor.element.contains(doc.activeElement);
    movingEditor = true;
    try { move(); } finally { movingEditor = false; }
    if (focused && editor.element.isConnected) editor.element.focus({ preventScroll: true });
  }

  function render() {
    const source = model.getSource();
    moveEditor(() => {
      const columnIds = new Set(source.columns.map(column => column.id));
      for (const [id, column] of columns) {
        if (!columnIds.has(id)) { column.th.remove(); columns.delete(id); }
      }
      for (const column of source.columns) {
        if (!columns.has(column.id)) columns.set(column.id, createColumnView(column.id));
        updateColumn(column, source.columns.length);
      }
      placeChildren(headRow, source.columns.map(column => columns.get(column.id)!.th), 1);

      const rowIds = new Set(source.rows.map(row => row.id));
      for (const [id, row] of rows) {
        if (!rowIds.has(id)) { row.tr.remove(); rows.delete(id); }
      }
      for (const row of source.rows) {
        let rowView = rows.get(row.id);
        if (!rowView) rows.set(row.id, rowView = createRowView(row.id));
        for (const [id, td] of rowView.cells) {
          if (!columnIds.has(id)) { td.remove(); rowView.cells.delete(id); }
        }
        const cells = source.columns.map(column => {
          let td = rowView.cells.get(column.id);
          if (!td) rowView.cells.set(column.id, td = createCell(column.id));
          showCell(td, row.cells[column.id] ?? '');
          return td;
        });
        placeChildren(rowView.tr, cells, 1);
        rowView.tr.style.height = `${model.rowHeight(row)}px`;
      }
      placeChildren(tbody, source.rows.map(row => rows.get(row.id)!.tr), 0);
    });
    if (editing && !cellElement(editing)) editing = null;
    root.dataset.editable = String(editable);
    applyColumnWidths();
    updateRowSelection();
    renderSelection();
  }

  function renderSelection() {
    const range = editable ? model.getSelectedRange() : null;
    const selection = editable ? model.getSelection() : null;
    const next = new Set<HTMLTableCellElement>();
    if (range) {
      for (let row = range.top; row <= range.bottom; row++) {
        for (let column = range.left; column <= range.right; column++) {
          const cell = model.cellAt({ row, column });
          const td = cell && cellElement(cell);
          if (td) next.add(td);
        }
      }
    }
    for (const td of selectedCells) if (!next.has(td)) td.classList.remove('is-selected');
    for (const td of next) if (!selectedCells.has(td)) td.classList.add('is-selected');
    selectedCells = next;
    root.classList.toggle('has-range', next.size > 1);
    const focus = selection ? cellElement(selection.focus) : null;
    if (activeCell !== focus) {
      activeCell?.classList.remove('is-active');
      focus?.classList.add('is-active');
      activeCell = focus;
    }
    if (editing && (!selection || !sameCell(editing, selection.focus))) finishEditing(true);
    // Text left from preparing a copy is not typed text.
    if (!editing && editor.getValue()) editor.setValue('');
    moveEditor(() => {
      if (!focus) editor.element.remove();
      else if (editor.element.parentNode !== focus) focus.append(editor.element);
    });
  }

  function revealCell(td: HTMLTableCellElement) {
    const box = scroller.getBoundingClientRect(), rect = td.getBoundingClientRect(), ratio = scale();
    const top = box.top + thead.getBoundingClientRect().height;
    // The header row stays at the top.
    if (td.tagName === 'TH') { /* only scroll across */ }
    else if (rect.top < top) scroller.scrollTop -= (top - rect.top) / ratio;
    else if (rect.bottom > box.bottom) scroller.scrollTop += (rect.bottom - box.bottom) / ratio;
    if (rect.left < box.left) scroller.scrollLeft -= (box.left - rect.left) / ratio;
    else if (rect.right > box.right) scroller.scrollLeft += (rect.right - box.right) / ratio;
  }

  function fitEditor() {
    editor.fit(true);
  }

  /** Edit the selected cell: from its value, or from what was just typed over it. */
  function startEditing(replace: boolean) {
    const selection = model.getSelection();
    if (!editable || !selection || editing) return;
    const cell = selection.focus;
    model.select(cell);
    const td = cellElement(cell);
    if (!td) return;
    editing = { ...cell, original: model.getCell(cell.rowId, cell.columnId) };
    editor.element.setAttribute('aria-label', isHeader(cell) ? labels.columnName : labels.cellEditor);
    td.classList.add('is-editing');
    root.classList.add('is-editing');
    if (!editor.element.contains(doc.activeElement)) {
      editor.element.focus({ preventScroll: true });
    }
    if (!replace) {
      editor.setValue(editing.original);
      editor.placeCaretAtEnd();
    }
    fitEditor();
  }

  /** Stop editing, keeping the typed value or going back to the one before. */
  function finishEditing(keep: boolean) {
    if (!editing) return;
    const { original, ...cell } = editing;
    editing = null;
    cellElement(cell)?.classList.remove('is-editing');
    root.classList.remove('is-editing');
    editor.setValue('');
    editor.fit(false);
    if (!keep) model.setCell(cell.rowId, cell.columnId, original);
  }

  function moveFocus(rowsBy: number, columnsBy: number, extend = false) {
    model.moveSelection(rowsBy, columnsBy, extend);
    if (activeCell) revealCell(activeCell);
  }

  /** Tab to the next cell, wrapping to the next row; false at the table's end. */
  function tabFocus(back: boolean): boolean {
    const selection = model.getSelection();
    const at = selection && model.positionOf(selection.focus);
    if (!at) return false;
    const source = model.getSource();
    // The header row comes first, as row -1.
    const index = (at.row + 1) * source.columns.length + at.column + (back ? -1 : 1);
    if (index < 0 || index >= (source.rows.length + 1) * source.columns.length) return false;
    model.select({ row: Math.floor(index / source.columns.length) - 1, column: index % source.columns.length });
    if (activeCell) revealCell(activeCell);
    return true;
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!editor.element.contains(event.target as Node)) return;
    // IME keys, including Safari's Enter that confirms a conversion after
    // compositionend, have keyCode 229. Chrome follows a Korean composition
    // ended by Enter with a plain Enter, which finishes the cell.
    if (!editable || composing || event.isComposing || event.keyCode === 229) return;
    const command = event.metaKey || event.ctrlKey;
    if (editing) {
      // A column name is one line, so every Enter finishes it.
      if (event.key === 'Enter' && ((!event.shiftKey && !event.altKey) || isHeader(editing)) && !command) {
        event.preventDefault();
        finishEditing(true);
        moveFocus(1, 0);
      } else if (event.key === 'Enter' && event.altKey) {
        event.preventDefault();
        editor.insertLineBreak();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finishEditing(false);
      } else if (event.key === 'Tab') {
        finishEditing(true);
        if (tabFocus(event.shiftKey)) event.preventDefault();
      }
      return;
    }
    // Until a cell is edited, keys with a modifier belong to the table and the browser, not to the cell editor.
    if (command || event.altKey) {
      event.stopPropagation();
    }
    const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, '').toLowerCase();
    if (command && (key === 'c' || key === 'x')) {
      // Let the browser copy; the copy event writes the cells.
      const range = model.getSelectedRange();
      if (range) {
        editor.setValue(toTSV(model.getValues(range)));
        editor.selectAll();
      }
      return;
    }
    if (command && key === 'v') return;
    if (editor.getValue()) editor.setValue('');
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[event.key]) {
      event.preventDefault();
      // With Ctrl or Command an arrow goes to the edge of the table.
      const [down, across] = arrows[event.key].map(step => command ? step * Infinity : step);
      moveFocus(down || 0, across || 0, event.shiftKey);
    } else if (event.key === 'Tab') {
      if (tabFocus(event.shiftKey)) event.preventDefault();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const far = event.key === 'End' ? Infinity : -Infinity;
      moveFocus(command ? far : 0, far, event.shiftKey);
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      startEditing(false);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const range = model.getSelectedRange();
      if (range) model.clear(range);
    } else if (event.key === 'Escape') {
      const selection = model.getSelection();
      if (selection) model.select(selection.focus);
    } else if (command && key === 'a') {
      event.preventDefault();
      model.selectAll();
    }
  }

  function onInput() {
    if (!editable) return;
    if (!editing) startEditing(true);
    if (!editing) return;
    // A column name stays on one line, also when several lines are pasted into it.
    let value = editor.getValue();
    if (isHeader(editing) && /[\r\n]/.test(value)) {
      value = value.replace(/\r?\n|\r/g, ' ');
      editor.setValue(value);
      editor.placeCaretAtEnd();
    }
    model.setCell(editing.rowId, editing.columnId, value);
    fitEditor();
  }

  function onCompositionStart() {
    composing = true;
    if (!editing) startEditing(true);
  }

  function onCompositionEnd() {
    composing = false;
  }

  function onBlur() {
    if (!movingEditor) finishEditing(true);
  }

  function onCopy(event: ClipboardEvent) {
    if (editing) return;
    const range = model.getSelectedRange();
    if (!range) return;
    const values = model.getValues(range);
    if (event.clipboardData) {
      event.preventDefault();
      event.clipboardData.setData('text/plain', toTSV(values));
      event.clipboardData.setData('text/html', toHTMLTable(values));
    }
    if (event.type === 'cut' && editable) model.clear(range);
    view.setTimeout(() => { if (!editing) editor.setValue(''); });
  }

  function onPaste(event: ClipboardEvent) {
    if (!editor.element.contains(event.target as Node) || editing || !editable || !event.clipboardData) return;
    event.preventDefault();
    const html = event.clipboardData.getData('text/html');
    let values = html ? parseHTMLTable(html, new view.DOMParser()) : null;
    if (!values?.length) values = parseTSV(event.clipboardData.getData('text/plain'));
    const range = model.getSelectedRange();
    if (!values.length || !range) return;
    model.paste({ row: range.top, column: range.left }, values);
    if (activeCell) revealCell(activeCell);
  }

  function capturePointer(down: PointerEvent) {
    try { scroller.setPointerCapture(down.pointerId); } catch { /* not every pointer can be captured */ }
  }

  /**
   * Follow one pointer until it is released. A press that may still be a click
   * is captured later, so the click reaches what was pressed.
   */
  function trackPointer(down: PointerEvent, move: (event: PointerEvent) => void, up: (event: PointerEvent | null) => void, capture = true) {
    endDrag?.();
    if (capture) capturePointer(down);
    const onMove = (event: PointerEvent) => { if (event.pointerId === down.pointerId) move(event); };
    const finish = (event: PointerEvent | null) => {
      if (event && event.pointerId !== down.pointerId) return;
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', finish);
      doc.removeEventListener('pointercancel', cancel);
      endDrag = null;
      up(event);
    };
    const cancel = (event: PointerEvent) => { if (event.pointerId === down.pointerId) finish(null); };
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', finish);
    doc.addEventListener('pointercancel', cancel);
    endDrag = () => finish(null);
  }

  function autoScroll(event: PointerEvent) {
    const box = scroller.getBoundingClientRect(), edge = 24, header = thead.getBoundingClientRect().height;
    if (event.clientY < box.top + header + edge) scroller.scrollTop -= 8;
    else if (event.clientY > box.bottom - edge) scroller.scrollTop += 8;
    if (event.clientX < box.left + edge) scroller.scrollLeft -= 8;
    else if (event.clientX > box.right - edge) scroller.scrollLeft += 8;
  }

  function selectCellsByPointer(down: PointerEvent, td: HTMLTableCellElement) {
    down.preventDefault();
    const cell = cellOf(td);
    const selection = model.getSelection();
    const wasActive = !editing && !!selection && sameCell(selection.focus, cell) && sameCell(selection.anchor, cell);
    if (down.shiftKey && selection) model.select(selection.anchor, cell);
    else model.select(cell);
    editor.element.focus({ preventScroll: true });
    const anchor = model.getSelection()!.anchor;
    let moved = false;
    trackPointer(down, event => {
      const over = doc.elementFromPoint(event.clientX, event.clientY)?.closest(CELL);
      if (over && grid.contains(over)) {
        const target = cellOf(over);
        if (!sameCell(target, cell)) moved = true;
        model.select(anchor, target);
      }
      autoScroll(event);
    }, event => {
      // Clicking the selected cell again edits it.
      if (event && !moved && wasActive && !down.shiftKey) startEditing(false);
    });
  }

  function suppressClick() {
    const stop = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    doc.addEventListener('click', stop, { capture: true, once: true });
    view.setTimeout(() => doc.removeEventListener('click', stop, { capture: true }), 0);
  }

  function showIndicator(kind: 'row' | 'column', rects: DOMRect[], boundary: number) {
    const box = scroller.getBoundingClientRect(), ratio = scale();
    const last = rects[rects.length - 1];
    indicator.hidden = false;
    indicator.dataset.kind = kind;
    if (kind === 'row') {
      const y = boundary < rects.length ? rects[boundary].top : last.bottom;
      Object.assign(indicator.style, { top: `${(y - box.top) / ratio + scroller.scrollTop - 1}px`, left: '0px', width: `${grid.offsetWidth}px`, height: '' });
    } else {
      const x = boundary < rects.length ? rects[boundary].left : last.right;
      Object.assign(indicator.style, { left: `${(x - box.left) / ratio + scroller.scrollLeft - 1}px`, top: '0px', height: `${grid.offsetHeight}px`, width: '' });
    }
  }

  /** Drag a row or column by its header to another place. */
  function moveByPointer(down: PointerEvent, kind: 'row' | 'column', id: string) {
    if (!(down.target as Element).matches('input')) down.preventDefault();
    const source = model.getSource();
    const ids = kind === 'row' ? source.rows.map(row => row.id) : source.columns.map(column => column.id);
    const from = ids.indexOf(id);
    const headers = kind === 'row' ? ids.map(item => rows.get(item)!.tr) : ids.map(item => columns.get(item)!.th);
    const dragged = kind === 'row' ? [rows.get(id)!.tr] : [columns.get(id)!.th, ...source.rows.map(row => rows.get(row.id)!.cells.get(id)!)];
    let dragging = false, boundary = from;
    trackPointer(down, event => {
      if (!dragging) {
        if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_THRESHOLD) return;
        dragging = true;
        capturePointer(down);
        finishEditing(true);
        root.classList.add('is-moving');
        dragged.forEach(node => node.classList.add('is-dragging'));
      }
      autoScroll(event);
      const rects = headers.map(header => header.getBoundingClientRect());
      const at = kind === 'row' ? event.clientY : event.clientX;
      boundary = rects.findIndex(rect => at < (kind === 'row' ? rect.top + rect.height / 2 : rect.left + rect.width / 2));
      if (boundary < 0) boundary = rects.length;
      showIndicator(kind, rects, boundary);
    }, () => {
      indicator.hidden = true;
      root.classList.remove('is-moving');
      dragged.forEach(node => node.classList.remove('is-dragging'));
      if (!dragging) return;
      // A drag that started on a checkbox does not also check it.
      suppressClick();
      const to = boundary > from ? boundary - 1 : boundary;
      if (kind === 'row') model.moveRow(id, to);
      else model.moveColumn(id, to);
    }, false);
  }

  function resizeColumnByPointer(down: PointerEvent, th: HTMLElement) {
    down.preventDefault();
    finishEditing(true);
    const id = th.dataset.columnId!;
    const source = model.getSource();
    const index = source.columns.findIndex(column => column.id === id);
    const start = Object.fromEntries(source.columns.map(column => [column.id, model.columnWidth(column)]));
    const total = source.columns.reduce((sum, column) => sum + start[column.id], 0);
    const shown = source.columns.reduce((sum, column) => sum + columns.get(column.id)!.th.offsetWidth, 0) || total;
    // Filling the width, the border follows the pointer by taking width from the next column.
    const neighbor = layout === 'fill' ? source.columns[index + 1]?.id : undefined;
    const ratio = scale();
    let widths: Record<string, number> | null = null;
    th.classList.add('is-resizing');
    trackPointer(down, event => {
      const moved = (event.clientX - down.clientX) / ratio;
      const change = layout === 'fill' ? moved * total / shown : moved;
      if (neighbor) {
        const pair = start[id] + start[neighbor];
        // Rounded here so the two saved widths keep their sum.
        const width = Math.round(clamp(start[id] + change, minColumnWidth, Math.max(minColumnWidth, Math.min(maxColumnWidth, pair - minColumnWidth))));
        widths = { [id]: width, [neighbor]: pair - width };
      } else widths = { [id]: clamp(start[id] + change, minColumnWidth, maxColumnWidth) };
      applyColumnWidths(widths);
    }, () => {
      th.classList.remove('is-resizing');
      if (widths) model.resizeColumns(widths);
      applyColumnWidths();
    });
  }

  function resizeRowByPointer(down: PointerEvent, tr: HTMLTableRowElement) {
    down.preventDefault();
    finishEditing(true);
    const id = tr.dataset.rowId!;
    const start = tr.getBoundingClientRect().height / scale();
    const ratio = scale();
    let height: number | null = null;
    tr.classList.add('is-resizing');
    trackPointer(down, event => {
      height = Math.max(minRowHeight, start + (event.clientY - down.clientY) / ratio);
      tr.style.height = `${height}px`;
    }, () => {
      tr.classList.remove('is-resizing');
      if (height !== null) model.resizeRow(id, height);
      applyRowHeight(id);
    });
  }

  function onPointerDown(event: PointerEvent) {
    pointerType = event.pointerType;
    if (!editable || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const target = event.target as Element;
    const columnHeader = target.closest<HTMLElement>('th.meldrift-table-column');
    const rowHeader = target.closest('th.meldrift-table-row-header');
    if (target.closest('.meldrift-table-column-resize') && columnHeader) resizeColumnByPointer(event, columnHeader);
    else if (target.closest('.meldrift-table-row-resize') && rowHeader) resizeRowByPointer(event, rowHeader.parentElement as HTMLTableRowElement);
    else if (columnHeader && target.closest('.meldrift-table-grip')) moveByPointer(event, 'column', columnHeader.dataset.columnId!);
    else if (rowHeader) moveByPointer(event, 'row', (rowHeader.parentElement as HTMLElement).dataset.rowId!);
    else {
      const td = cellAtTarget(target);
      // Touch keeps scrolling; a tap selects on click.
      if (td && pointerType !== 'touch' && !(editing && editor.element.contains(target))) selectCellsByPointer(event, td);
    }
  }

  function onMouseDown(event: MouseEvent) {
    const target = event.target as Element;
    if (editable && cellAtTarget(target) && !(editing && editor.element.contains(target))) event.preventDefault();
  }

  function onClick(event: MouseEvent) {
    const target = event.target as Element;
    // A link shown in a cell is part of its value: clicking selects the cell and does not leave the page.
    if (target.closest('.meldrift-table-cell-text a, .meldrift-table-column-name a')) {
      event.preventDefault();
    }
    if (!editable || pointerType !== 'touch' || (editing && editor.element.contains(target))) return;
    const td = cellAtTarget(target);
    if (!td) return;
    const cell = cellOf(td);
    const selection = model.getSelection();
    const wasActive = !editing && !!selection && sameCell(selection.focus, cell) && sameCell(selection.anchor, cell);
    model.select(cell);
    editor.element.focus({ preventScroll: true });
    if (wasActive) startEditing(false);
  }

  function onDoubleClick(event: MouseEvent) {
    const target = event.target as Element;
    const td = cellAtTarget(target);
    if (!editable || !td || editor.element.contains(target)) return;
    model.select(cellOf(td));
    startEditing(false);
  }

  addRowButton.addEventListener('click', () => model.addRow());
  addColumnButton.addEventListener('click', () => model.addColumn());
  deleteRowsButton.addEventListener('click', () => model.deleteSelectedRows());
  selectAll.addEventListener('change', () => model.setAllRowsSelected(selectAll.checked));
  scroller.addEventListener('pointerdown', onPointerDown);
  scroller.addEventListener('mousedown', onMouseDown);
  scroller.addEventListener('click', onClick);
  scroller.addEventListener('dblclick', onDoubleClick);
  // The table hears keys and pastes before the cell editor, so the table's own keys never reach it.
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('paste', onPaste, true);
  editor.element.addEventListener('compositionstart', onCompositionStart);
  editor.element.addEventListener('compositionend', onCompositionEnd);
  editor.element.addEventListener('blur', onBlur);
  editor.element.addEventListener('copy', onCopy);
  editor.element.addEventListener('cut', onCopy);

  const unsubscribe = model.subscribe(event => {
    switch (event.type) {
      case 'selection':
        renderSelection();
        options.onSelectionChange?.(model.getSelection());
        return;
      case 'row-selection':
        updateRowSelection();
        return;
      case 'cells': {
        const source = model.getSource();
        for (const cell of event.cells) {
          if (isHeader(cell)) {
            const column = source.columns.find(item => item.id === cell.columnId);
            if (column) updateColumn(column, source.columns.length);
            continue;
          }
          const td = cellElement(cell);
          if (td) showCell(td, model.getCell(cell.rowId, cell.columnId));
        }
        break;
      }
      case 'column-name': {
        const source = model.getSource();
        const column = source.columns.find(item => item.id === event.columnId);
        if (column) updateColumn(column, source.columns.length);
        break;
      }
      case 'column-width':
        applyColumnWidths();
        break;
      case 'row-height':
        event.rowIds.forEach(applyRowHeight);
        break;
      case 'source':
        // A table set from outside is not a change made in the table.
        render();
        return;
      default:
        render();
    }
    options.onChange?.(model.getSource(), event);
  });

  const resizeObserver = layout === 'fill' && view.ResizeObserver ? new view.ResizeObserver(() => applyColumnWidths()) : null;
  resizeObserver?.observe(scroller);

  render();

  return {
    element: root,
    model,
    getSource: () => model.getSource(),
    setSource(source) {
      if (source === model.getSource()) return;
      finishEditing(true);
      model.setSource(source);
    },
    isEditable: () => editable,
    setEditable(next) {
      if (next === editable) return;
      finishEditing(true);
      editable = next;
      if (!next) {
        model.clearSelection();
        model.setAllRowsSelected(false);
      }
      render();
    },
    focus() {
      if (!editable) return;
      if (!model.getSelection()) model.select({ row: 0, column: 0 });
      editor.element.focus({ preventScroll: true });
    },
    destroy() {
      endDrag?.();
      resizeObserver?.disconnect();
      unsubscribe();
      editor.destroy();
      root.remove();
    },
  };
}
