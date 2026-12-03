import { compileInlineMarkdown, createEditor } from '@meldrift/markdown-engine';

/** The one editor a table types into. It waits unseen in the selected cell and shows while that cell is edited. */
export interface CellEditor {
  readonly element: HTMLElement;
  getValue(): string;
  /** Replace the text without reporting it as typed. */
  setValue(value: string): void;
  placeCaretAtEnd(): void;
  selectAll(): void;
  /** Break the line at the caret, reporting it as typed. */
  insertLineBreak(): void;
  /** Fit the editor to its text while editing, and reset it afterwards. */
  fit(editing: boolean): void;
  destroy(): void;
}

/** Cell text as plain text in a textarea. */
export function createTextCellEditor(doc: Document, onInput: () => void): CellEditor {
  const textarea = doc.createElement('textarea');
  textarea.rows = 1;
  textarea.addEventListener('input', onInput);
  return {
    element: textarea,
    getValue: () => textarea.value,
    setValue(value) {
      textarea.value = value;
    },
    placeCaretAtEnd() {
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    },
    selectAll() {
      textarea.select();
    },
    insertLineBreak() {
      textarea.setRangeText('\n', textarea.selectionStart, textarea.selectionEnd, 'end');
      onInput();
    },
    fit(editing) {
      textarea.style.height = editing ? '0' : '';
      if (editing) {
        textarea.style.height = `${textarea.scrollHeight}px`;
      }
    },
    destroy() {
      textarea.removeEventListener('input', onInput);
    },
  };
}

/** Cell text as inline Markdown, formatted as it is typed like a Meldrift memo. */
export function createMarkdownCellEditor(doc: Document, onInput: () => void): CellEditor {
  const element = doc.createElement('div');
  // Text set by the table is not typed text.
  let settingValue = true;
  const editor = createEditor(element, {
    inline: true,
    onChange: () => {
      if (!settingValue) {
        onInput();
      }
    },
  });
  settingValue = false;

  function select(range: Range) {
    const selection = doc.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  return {
    element,
    getValue: () => editor.getMarkdown(),
    setValue(value) {
      settingValue = true;
      editor.setMarkdown(value);
      settingValue = false;
    },
    placeCaretAtEnd() {
      const paragraph = element.lastElementChild ?? element;
      const range = doc.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      // An empty last line ends with the break that holds it open; the caret goes before it.
      if (paragraph.lastChild?.nodeName === 'BR') {
        range.setStartBefore(paragraph.lastChild);
        range.collapse(true);
      }
      select(range);
    },
    selectAll() {
      const range = doc.createRange();
      range.selectNodeContents(element);
      select(range);
    },
    insertLineBreak() {
      editor.insertLineBreak();
    },
    fit() {
      // The editor grows with its text.
    },
    destroy() {
      editor.destroy();
    },
  };
}

/** A cell value as HTML: its inline Markdown, with line breaks as in a GitHub-flavored Markdown table. */
export function renderMarkdownCell(value: string): string {
  return compileInlineMarkdown(value.replace(/\r?\n/g, '<br>'));
}
