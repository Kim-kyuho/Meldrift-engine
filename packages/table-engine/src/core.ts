import { createTableItemId, TABLE_COLUMN_MIN_WIDTH, TABLE_ROW_MIN_HEIGHT, type TableColumn, type TableRow, type TableSource } from './source.js';

export * from './source.js';
export * from './clipboard.js';

/**
 * The row id of the header row in cell references: its cells are the column
 * names, and its row index is -1, so selections, copying and pasting include it.
 */
export const TABLE_HEADER_ROW_ID = '';

/** A cell by the ids of its row and column, which stay the same when rows and columns move. */
export interface CellRef {
  rowId: string;
  columnId: string;
}

/** A cell by its current row and column index; row -1 is the header row. */
export interface CellPosition {
  row: number;
  column: number;
}

/** Inclusive row and column indexes of a rectangle of cells. */
export interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The selected cells: the rectangle between anchor and focus. Editing happens in the focus cell. */
export interface TableSelection {
  anchor: CellRef;
  focus: CellRef;
}

export interface CellUpdate extends CellRef {
  value: string;
}

/** What changed in the saved table. */
export type TableChange =
  | { type: 'source' }
  | { type: 'structure' }
  | { type: 'cells'; cells: CellRef[] }
  | { type: 'column-name'; columnId: string }
  | { type: 'column-width'; columnIds: string[] }
  | { type: 'row-height'; rowIds: string[] };

/** A change of the saved table, or of the selection, which is not saved. */
export type TableEvent = TableChange | { type: 'selection' } | { type: 'row-selection' };

export interface TableModelOptions {
  minColumnWidth?: number;
  maxColumnWidth?: number;
  minRowHeight?: number;
  /** The name of an added column; `count` is the column count after adding it. */
  columnName?: (count: number) => string;
}

export interface TableModel {
  /** The current table. Every change makes a new object, so it can be compared by identity. */
  getSource(): TableSource;
  /** Replace the table, keeping the selection where its rows and columns remain. */
  setSource(source: TableSource): void;
  getCell(rowId: string, columnId: string): string;
  setCell(rowId: string, columnId: string, value: string): void;
  /** Change many cells as one change. */
  setCells(updates: CellUpdate[]): void;
  renameColumn(columnId: string, name: string): void;
  /** Add an empty row at an index (the end by default) and return its id. */
  addRow(index?: number): string;
  /** Add an empty column at an index (the end by default) and return its id. */
  addColumn(index?: number): string;
  /** Delete rows unless that would delete every row. */
  deleteRows(rowIds: Iterable<string>): boolean;
  /** Delete a column and its cells unless it is the last column. */
  deleteColumn(columnId: string): boolean;
  /** Move a row so it ends up at `index`. */
  moveRow(rowId: string, index: number): void;
  /** Move a column so it ends up at `index`. */
  moveColumn(columnId: string, index: number): void;
  resizeColumns(widths: Record<string, number>): void;
  resizeRow(rowId: string, height: number): void;
  columnWidth(column: TableColumn): number;
  rowHeight(row: TableRow): number;

  positionOf(cell: CellRef): CellPosition | null;
  cellAt(position: CellPosition): CellRef | null;
  /** The values of a rectangle of cells, row by row. */
  getValues(range: CellRange): string[][];
  /**
   * Write rows of values from a cell, adding the rows and columns they need. One
   * value fills the whole selection when it is pasted at its corner. Returns the
   * written range.
   */
  paste(at: CellPosition, values: string[][]): CellRange;
  /** Empty the cells of a range. */
  clear(range: CellRange): void;

  getSelection(): TableSelection | null;
  getSelectedRange(): CellRange | null;
  select(anchor: CellPosition | CellRef, focus?: CellPosition | CellRef): void;
  /** Move the focus by rows and columns; `extend` keeps the anchor. */
  moveSelection(rows: number, columns: number, extend?: boolean): void;
  selectAll(): void;
  clearSelection(): void;

  /** Rows checked for deletion. */
  getSelectedRows(): ReadonlySet<string>;
  setRowSelected(rowId: string, selected: boolean): void;
  setAllRowsSelected(selected: boolean): void;
  /** Delete the checked rows unless that would delete every row. */
  deleteSelectedRows(): boolean;

  subscribe(listener: (event: TableEvent) => void): () => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function createTableModel(initial: TableSource, options: TableModelOptions = {}): TableModel {
  const minColumnWidth = options.minColumnWidth ?? TABLE_COLUMN_MIN_WIDTH;
  const maxColumnWidth = options.maxColumnWidth ?? Infinity;
  const minRowHeight = options.minRowHeight ?? TABLE_ROW_MIN_HEIGHT;
  const columnName = options.columnName ?? ((count: number) => `Column ${count}`);
  const listeners = new Set<(event: TableEvent) => void>();
  let source = initial;
  let selection: TableSelection | null = null;
  // Where the selection was, for when its row or column is deleted.
  let selectionPositions: [CellPosition, CellPosition] | null = null;
  let selectedRows = new Set<string>();

  const emit = (event: TableEvent) => listeners.forEach(listener => listener(event));

  const columnWidth = (column: TableColumn) => column.width ?? minColumnWidth;
  const rowHeight = (row: TableRow) => row.height ?? minRowHeight;

  function positionOf(cell: CellRef): CellPosition | null {
    const row = cell.rowId === TABLE_HEADER_ROW_ID ? -1 : source.rows.findIndex(item => item.id === cell.rowId);
    const column = source.columns.findIndex(item => item.id === cell.columnId);
    return (row < 0 && cell.rowId !== TABLE_HEADER_ROW_ID) || column < 0 ? null : { row, column };
  }

  function cellAt(position: CellPosition): CellRef | null {
    const column = source.columns[position.column];
    if (position.row === -1) return column ? { rowId: TABLE_HEADER_ROW_ID, columnId: column.id } : null;
    const row = source.rows[position.row];
    return row && column ? { rowId: row.id, columnId: column.id } : null;
  }

  const clampPosition = (position: CellPosition): CellPosition => ({
    row: clamp(position.row, -1, source.rows.length - 1),
    column: clamp(position.column, 0, source.columns.length - 1),
  });

  const toRef = (cell: CellPosition | CellRef): CellRef | null =>
    'rowId' in cell ? (positionOf(cell) ? cell : null) : cellAt(clampPosition(cell));

  function setSelection(next: TableSelection | null) {
    selection = next;
    selectionPositions = next ? [positionOf(next.anchor)!, positionOf(next.focus)!] : null;
    emit({ type: 'selection' });
  }

  /** After rows or columns change, keep the selection on the same cells, or near deleted ones. */
  function settleSelection() {
    if (selection && selectionPositions) {
      const anchor = positionOf(selection.anchor) ? selection.anchor : cellAt(clampPosition(selectionPositions[0]))!;
      const focus = positionOf(selection.focus) ? selection.focus : cellAt(clampPosition(selectionPositions[1]))!;
      selection = { anchor, focus };
      selectionPositions = [positionOf(anchor)!, positionOf(focus)!];
    }
    const rowIds = new Set(source.rows.map(row => row.id));
    const kept = [...selectedRows].filter(id => rowIds.has(id));
    if (kept.length !== selectedRows.size) {
      selectedRows = new Set(kept);
      emit({ type: 'row-selection' });
    }
  }

  function commit(next: TableSource, change: TableChange) {
    source = next;
    if (change.type === 'structure' || change.type === 'source') settleSelection();
    emit(change);
  }

  function setCells(updates: CellUpdate[]) {
    const byRow = new Map<string, CellUpdate[]>();
    const names = new Map<string, string>();
    const columnIds = new Set(source.columns.map(column => column.id));
    for (const update of updates) {
      if (!columnIds.has(update.columnId)) continue;
      if (update.rowId === TABLE_HEADER_ROW_ID) {
        if (source.columns.find(column => column.id === update.columnId)!.name !== update.value) names.set(update.columnId, update.value);
        continue;
      }
      const row = source.rows.find(item => item.id === update.rowId);
      if (!row || (row.cells[update.columnId] ?? '') === update.value) continue;
      byRow.set(update.rowId, [...(byRow.get(update.rowId) || []), update]);
    }
    if (!byRow.size && !names.size) return;
    const changed: CellRef[] = [...names.keys()].map(columnId => ({ rowId: TABLE_HEADER_ROW_ID, columnId }));
    const columns = names.size ? source.columns.map(column => names.has(column.id) ? { ...column, name: names.get(column.id)! } : column) : source.columns;
    const rows = source.rows.map(row => {
      const rowUpdates = byRow.get(row.id);
      if (!rowUpdates) return row;
      const cells = { ...row.cells };
      for (const { columnId, value } of rowUpdates) {
        cells[columnId] = value;
        changed.push({ rowId: row.id, columnId });
      }
      return { ...row, cells };
    });
    commit({ columns, rows }, { type: 'cells', cells: changed });
  }

  function newColumns(count: number): TableColumn[] {
    const width = source.columns[0]?.width ?? minColumnWidth;
    return Array.from({ length: count }, (_, index) => ({ id: createTableItemId(), name: columnName(source.columns.length + index + 1), width }));
  }

  const emptyCells = (columns: TableColumn[]) => Object.fromEntries(columns.map(column => [column.id, '']));

  /** Add columns at the end and rows at the bottom. */
  function grow(source: TableSource, columns: TableColumn[], rowCount: number): TableSource {
    const allColumns = [...source.columns, ...columns];
    const rows = columns.length ? source.rows.map(row => ({ ...row, cells: { ...row.cells, ...emptyCells(columns) } })) : source.rows.slice();
    for (let index = 0; index < rowCount; index++) rows.push({ id: createTableItemId(), cells: emptyCells(allColumns) });
    return { columns: allColumns, rows };
  }

  function range(a: CellPosition, b: CellPosition): CellRange {
    return { top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column) };
  }

  function getSelectedRange(): CellRange | null {
    if (!selection) return null;
    const anchor = positionOf(selection.anchor), focus = positionOf(selection.focus);
    return anchor && focus ? range(anchor, focus) : null;
  }

  function getValues({ top, left, bottom, right }: CellRange): string[][] {
    const values: string[][] = [];
    for (let row = top; row <= bottom; row++) {
      const cells = source.rows[row]?.cells || {};
      const line: string[] = [];
      for (let column = left; column <= right; column++) {
        line.push(row === -1 ? source.columns[column]?.name ?? '' : cells[source.columns[column]?.id] ?? '');
      }
      values.push(line);
    }
    return values;
  }

  const model: TableModel = {
    getSource: () => source,
    setSource(next) {
      commit(next, { type: 'source' });
    },
    getCell: (rowId, columnId) => rowId === TABLE_HEADER_ROW_ID
      ? source.columns.find(column => column.id === columnId)?.name ?? ''
      : source.rows.find(row => row.id === rowId)?.cells[columnId] ?? '',
    setCell: (rowId, columnId, value) => setCells([{ rowId, columnId, value }]),
    setCells,
    renameColumn(columnId, name) {
      if (!source.columns.some(column => column.id === columnId && column.name !== name)) return;
      commit({ ...source, columns: source.columns.map(column => column.id === columnId ? { ...column, name } : column) }, { type: 'column-name', columnId });
    },
    addRow(index = source.rows.length) {
      const row = { id: createTableItemId(), cells: emptyCells(source.columns) };
      const rows = source.rows.slice();
      rows.splice(clamp(index, 0, rows.length), 0, row);
      commit({ ...source, rows }, { type: 'structure' });
      return row.id;
    },
    addColumn(index = source.columns.length) {
      const [column] = newColumns(1);
      const columns = source.columns.slice();
      columns.splice(clamp(index, 0, columns.length), 0, column);
      const rows = source.rows.map(row => ({ ...row, cells: { ...row.cells, [column.id]: '' } }));
      commit({ columns, rows }, { type: 'structure' });
      return column.id;
    },
    deleteRows(rowIds) {
      const ids = new Set(rowIds);
      const rows = source.rows.filter(row => !ids.has(row.id));
      if (!rows.length) return false;
      if (rows.length === source.rows.length) return true;
      commit({ ...source, rows }, { type: 'structure' });
      return true;
    },
    deleteColumn(columnId) {
      if (source.columns.length === 1 || !source.columns.some(column => column.id === columnId)) return false;
      commit({
        columns: source.columns.filter(column => column.id !== columnId),
        rows: source.rows.map(row => {
          const cells = { ...row.cells };
          delete cells[columnId];
          return { ...row, cells };
        }),
      }, { type: 'structure' });
      return true;
    },
    moveRow(rowId, index) {
      const from = source.rows.findIndex(row => row.id === rowId);
      const to = clamp(index, 0, source.rows.length - 1);
      if (from < 0 || from === to) return;
      commit({ ...source, rows: moveItem(source.rows, from, to) }, { type: 'structure' });
    },
    moveColumn(columnId, index) {
      const from = source.columns.findIndex(column => column.id === columnId);
      const to = clamp(index, 0, source.columns.length - 1);
      if (from < 0 || from === to) return;
      commit({ ...source, columns: moveItem(source.columns, from, to) }, { type: 'structure' });
    },
    resizeColumns(widths) {
      const columnIds: string[] = [];
      const columns = source.columns.map(column => {
        if (!(column.id in widths)) return column;
        const width = Math.round(clamp(widths[column.id], minColumnWidth, maxColumnWidth));
        if (width === column.width) return column;
        columnIds.push(column.id);
        return { ...column, width };
      });
      if (columnIds.length) commit({ ...source, columns }, { type: 'column-width', columnIds });
    },
    resizeRow(rowId, height) {
      const value = Math.round(Math.max(minRowHeight, height));
      if (!source.rows.some(row => row.id === rowId && row.height !== value)) return;
      commit({ ...source, rows: source.rows.map(row => row.id === rowId ? { ...row, height: value } : row) }, { type: 'row-height', rowIds: [rowId] });
    },
    columnWidth,
    rowHeight,

    positionOf,
    cellAt,
    getValues,
    paste(at, values) {
      const selected = getSelectedRange();
      const single = values.length === 1 && values[0].length === 1;
      // Excel fills a selected range with a single copied value.
      if (single && selected && selected.top === at.row && selected.left === at.column) {
        values = getValues(selected).map(line => line.map(() => values[0][0]));
      }
      const height = values.length, width = Math.max(0, ...values.map(line => line.length));
      if (!height || !width) return { top: at.row, left: at.column, bottom: at.row, right: at.column };
      const extraColumns = Math.max(0, at.column + width - source.columns.length);
      const extraRows = Math.max(0, at.row + height - source.rows.length);
      let next = source;
      if (extraColumns || extraRows) next = grow(source, newColumns(extraColumns), extraRows);
      const rows = next.rows.map((row, rowIndex) => {
        const line = values[rowIndex - at.row];
        if (!line) return row;
        const cells = { ...row.cells };
        line.forEach((value, offset) => { cells[next.columns[at.column + offset].id] = value; });
        return { ...row, cells };
      });
      // Pasted at the header row, the first line names the columns.
      const header = at.row === -1 ? values[0] : null;
      const columns = header ? next.columns.map((column, index) => index >= at.column && index - at.column < header.length ? { ...column, name: header[index - at.column] } : column) : next.columns;
      const pasted = { top: at.row, left: at.column, bottom: at.row + height - 1, right: at.column + width - 1 };
      if (extraColumns || extraRows) commit({ columns, rows }, { type: 'structure' });
      else {
        const cells: CellRef[] = [];
        for (let row = pasted.top; row <= pasted.bottom; row++) {
          for (let column = pasted.left; column <= pasted.right; column++) cells.push(cellAt({ row, column })!);
        }
        commit({ columns, rows }, { type: 'cells', cells });
      }
      setSelection({ anchor: cellAt({ row: pasted.top, column: pasted.left })!, focus: cellAt({ row: pasted.bottom, column: pasted.right })! });
      return pasted;
    },
    clear(range) {
      const updates: CellUpdate[] = [];
      for (let row = range.top; row <= range.bottom; row++) {
        for (let column = range.left; column <= range.right; column++) {
          const cell = cellAt({ row, column });
          if (cell) updates.push({ ...cell, value: '' });
        }
      }
      setCells(updates);
    },

    getSelection: () => selection,
    getSelectedRange,
    select(anchor, focus = anchor) {
      const anchorRef = toRef(anchor), focusRef = toRef(focus);
      if (!anchorRef || !focusRef) return;
      if (selection && selection.anchor.rowId === anchorRef.rowId && selection.anchor.columnId === anchorRef.columnId
        && selection.focus.rowId === focusRef.rowId && selection.focus.columnId === focusRef.columnId) return;
      setSelection({ anchor: anchorRef, focus: focusRef });
    },
    moveSelection(rows, columns, extend = false) {
      if (!selection) return;
      const focus = positionOf(selection.focus)!;
      const next = cellAt(clampPosition({ row: focus.row + rows, column: focus.column + columns }))!;
      model.select(extend ? selection.anchor : next, next);
    },
    selectAll() {
      setSelection({ anchor: cellAt({ row: -1, column: 0 })!, focus: cellAt({ row: source.rows.length - 1, column: source.columns.length - 1 })! });
    },
    clearSelection() {
      if (selection) setSelection(null);
    },

    getSelectedRows: () => selectedRows,
    setRowSelected(rowId, selected) {
      if (selectedRows.has(rowId) === selected || !source.rows.some(row => row.id === rowId)) return;
      selectedRows = new Set(selectedRows);
      if (selected) selectedRows.add(rowId);
      else selectedRows.delete(rowId);
      emit({ type: 'row-selection' });
    },
    setAllRowsSelected(selected) {
      selectedRows = new Set(selected ? source.rows.map(row => row.id) : []);
      emit({ type: 'row-selection' });
    },
    deleteSelectedRows() {
      if (!selectedRows.size || !model.deleteRows(selectedRows)) return false;
      if (selectedRows.size) {
        selectedRows = new Set();
        emit({ type: 'row-selection' });
      }
      return true;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return model;
}
