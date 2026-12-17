/** A column; its id keys the cells of every row. */
export interface TableColumn {
  id: string;
  name: string;
  /** Saved width; columns without one use the minimum width. */
  width?: number;
}

export interface TableRow {
  id: string;
  cells: Record<string, string>;
  /** Saved height; rows without one use the minimum height. */
  height?: number;
}

/** The saved table: column and row order is array order. */
export interface TableSource {
  columns: TableColumn[];
  rows: TableRow[];
}

export const TABLE_COLUMN_MIN_WIDTH = 80;
export const TABLE_ROW_MIN_HEIGHT = 37;

/** A unique id that does not need crypto.randomUUID. */
export function createTableItemId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A new two by two table with empty cells. */
export function createDefaultTableSource(): TableSource {
  const columns = [1, 2].map(n => ({ id: `column-${n}`, name: `Column ${n}`, width: TABLE_COLUMN_MIN_WIDTH }));
  return {
    columns,
    rows: [1, 2].map(n => ({ id: `row-${n}`, cells: Object.fromEntries(columns.map(column => [column.id, ''])) })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSize(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value > 0);
}

/**
 * A clean copy of a saved table, or null when it is not one. A table needs at
 * least one column and one row, ids that are non-empty strings and string
 * cells; unknown fields are dropped.
 */
export function parseTableSource(value: unknown): TableSource | null {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null;
  if (!value.columns.length || !value.rows.length) return null;
  const columns: TableColumn[] = [];
  for (const column of value.columns) {
    if (!isRecord(column) || typeof column.id !== 'string' || !column.id || typeof column.name !== 'string' || !isSize(column.width)) return null;
    columns.push(column.width === undefined ? { id: column.id, name: column.name } : { id: column.id, name: column.name, width: column.width as number });
  }
  const rows: TableRow[] = [];
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id || !isRecord(row.cells) || !isSize(row.height)) return null;
    const cells: Record<string, string> = {};
    for (const [key, cell] of Object.entries(row.cells)) {
      if (typeof cell !== 'string') return null;
      cells[key] = cell;
    }
    rows.push(row.height === undefined ? { id: row.id, cells } : { id: row.id, cells, height: row.height as number });
  }
  return { columns, rows };
}

// GFM reads backslashes in pairs, so the backslashes right before a pipe are doubled to keep the cell whole.
const escapeMarkdownCell = (value: string) => value
  .replace(/\\+\|?|\|/g, run => run.endsWith('|') ? `${run.slice(0, -1).repeat(2)}\\|` : run)
  .replace(/\r?\n/g, '<br>');

/** A GitHub-flavored Markdown table. */
export function tableSourceToMarkdown(source: TableSource): string {
  const line = (cells: string[]) => `| ${cells.map(escapeMarkdownCell).join(' | ')} |`;
  return [
    line(source.columns.map(column => column.name)),
    `| ${source.columns.map(() => '---').join(' | ')} |`,
    ...source.rows.map(row => line(source.columns.map(column => row.cells[column.id] ?? ''))),
  ].join('\n');
}

export function escapeHTML(value: string): string {
  return value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
}

const htmlCell = (tag: string, value: string) => `<${tag}>${escapeHTML(value).replace(/\r?\n/g, '<br>')}</${tag}>`;

/** An HTML table with the column names as its header; cell text is escaped. */
export function tableSourceToHTML(source: TableSource): string {
  const head = `<thead><tr>${source.columns.map(column => htmlCell('th', column.name)).join('')}</tr></thead>`;
  const body = source.rows.map(row => `<tr>${source.columns.map(column => htmlCell('td', row.cells[column.id] ?? '')).join('')}</tr>`).join('');
  return `<table>${head}<tbody>${body}</tbody></table>`;
}
