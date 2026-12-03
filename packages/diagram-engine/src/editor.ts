import { autocompletion, completionKeymap, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Annotation, EditorState } from '@codemirror/state';
import { drawSelection, EditorView, keymap, tooltips } from '@codemirror/view';
import {
  detectMermaidDiagramType, getMermaidCompletions, getMermaidTemplate, hasMermaidHandDrawnLook,
  mermaidDiagramDefinitions, toggleMermaidHandDrawnLook, type MermaidDiagramType,
} from './language.js';
import { canInsertPaletteItem, planPaletteInsert, type PaletteItem } from './palette.js';

export interface DiagramEditorLabels {
  source: string;
  diagramType: string;
  handDrawn: string;
}

export interface DiagramEditorOptions {
  value?: string;
  /** The source changed by typing or a toolbar or palette action, not by `setValue`. */
  onChange?: (value: string) => void;
  /** The caret moved, or the source changed under it; palette items depend on where it is. */
  onCursorChange?: (offset: number) => void;
  /** Show the diagram type choice and the hand drawn look button above the source. */
  toolbar?: boolean;
  labels?: Partial<DiagramEditorLabels>;
}

export interface DiagramEditor {
  readonly element: HTMLElement;
  readonly view: EditorView;
  getValue(): string;
  /** Replace the source without calling `onChange`. */
  setValue(value: string): void;
  /** Add a palette item after the caret's line and select its text. */
  insertPaletteItem(item: PaletteItem): void;
  focus(): void;
  destroy(): void;
}

const defaultLabels: DiagramEditorLabels = {
  source: 'Mermaid source',
  diagramType: 'Mermaid diagram type',
  handDrawn: 'Hand drawn look',
};

// Completion lists show five rows and scroll for the rest.
const completionRowHeight = 28;
const completionRowPadding = 4;
const completionVisibleRows = 5;

const completionType: Record<string, string> = {
  keyword: 'keyword',
  node: 'variable',
  relation: 'text',
  symbol: 'variable',
  snippet: 'text',
};

function mermaidCompletionSource(context: CompletionContext): CompletionResult | null {
  const result = getMermaidCompletions(context.state.doc.toString(), context.pos);
  if (!result || (result.from === context.pos && !context.explicit && result.options.length === 0)) return null;
  const options: Completion[] = result.options.map(option => ({
    label: option.label,
    detail: option.detail,
    type: completionType[option.kind],
    apply: (view, _completion, from, to) => {
      view.dispatch({ changes: { from, to, insert: option.apply }, selection: { anchor: from + (option.cursor ?? option.apply.length) } });
      if (option.kind === 'node' || option.kind === 'relation') queueMicrotask(() => startCompletion(view));
    },
  }));
  if (!result.options.some(option => option.kind === 'node')) {
    return { from: result.from, options, validFor: /^[\w@-]*$/ };
  }

  // Shape suggestions include the typed node ID, so filtering old options is not enough.
  const word = context.state.sliceDoc(result.from, context.pos);
  return {
    from: result.from,
    options,
    validFor: text => text === word,
    update: (_current, _from, _to, nextContext) => mermaidCompletionSource(nextContext),
  };
}

const monospace = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--meldrift-diagram-editor-background, #fafafa)', color: 'var(--meldrift-diagram-text, #171717)', fontSize: 'var(--meldrift-diagram-editor-font-size, 16px)' },
  '.cm-scroller': { overflow: 'auto', fontFamily: monospace },
  '.cm-content': { minHeight: '100%', padding: '8px 10px', caretColor: 'var(--meldrift-diagram-text, #171717)' },
  '.cm-line': { padding: '0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--meldrift-diagram-text, #171717)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: '#bae6fd' },
  '.cm-tooltip-autocomplete': { border: '0', borderRadius: '6px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.16)', overflow: 'hidden' },
  // Cut at whole rows so a sixth row is never half shown.
  '.cm-tooltip-autocomplete > ul': { maxHeight: `${completionRowHeight * completionVisibleRows}px`, overflowY: 'auto', fontFamily: monospace },
  // The list is in document.body and does not inherit the editor's font size, so fix the row height.
  '.cm-tooltip-autocomplete > ul > li': { padding: `${completionRowPadding}px 8px`, lineHeight: `${completionRowHeight - completionRowPadding * 2}px` },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#e0f2fe', color: '#171717' },
});

// Changes made by setValue are not reported as edits.
const silent = Annotation.define<boolean>();

const PEN_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg>';

export function createDiagramEditor(container: HTMLElement, options: DiagramEditorOptions = {}): DiagramEditor {
  const doc = container.ownerDocument;
  const labels = { ...defaultLabels, ...options.labels };
  const root = doc.createElement('div');
  root.className = 'meldrift-diagram-editor';

  const toolbar = doc.createElement('div');
  toolbar.className = 'meldrift-diagram-toolbar';
  const typeSelect = doc.createElement('select');
  typeSelect.className = 'meldrift-diagram-type';
  typeSelect.setAttribute('aria-label', labels.diagramType);
  for (const diagram of mermaidDiagramDefinitions) {
    const option = doc.createElement('option');
    option.value = diagram.id;
    option.textContent = diagram.label;
    typeSelect.append(option);
  }
  const handDrawn = doc.createElement('button');
  handDrawn.type = 'button';
  handDrawn.className = 'meldrift-diagram-hand-drawn';
  handDrawn.title = labels.handDrawn;
  handDrawn.setAttribute('aria-label', labels.handDrawn);
  handDrawn.innerHTML = PEN_ICON;
  toolbar.append(typeSelect, handDrawn);
  const host = doc.createElement('div');
  host.className = 'meldrift-diagram-code';
  if (options.toolbar !== false) root.append(toolbar);
  root.append(host);
  container.append(root);

  // The completion list goes in its own host on the body, out of the page's
  // layout, so it is not cut off by a card that hides overflow.
  const tooltipHost = doc.createElement('div');
  tooltipHost.className = 'meldrift-diagram-tooltips';
  doc.body.append(tooltipHost);

  const syncToolbar = (value: string) => {
    typeSelect.value = detectMermaidDiagramType(value);
    handDrawn.setAttribute('aria-pressed', String(hasMermaidHandDrawnLook(value)));
  };

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: options.value ?? '',
      extensions: [
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap, ...completionKeymap]),
        autocompletion({ override: [mermaidCompletionSource], activateOnTyping: true, closeOnBlur: true }),
        tooltips({ parent: tooltipHost }),
        editorTheme,
        EditorView.contentAttributes.of({ 'aria-label': labels.source, spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged || update.selectionSet) options.onCursorChange?.(update.state.selection.main.head);
          if (!update.docChanged) return;
          const value = update.state.doc.toString();
          syncToolbar(value);
          if (!update.transactions.some(transaction => transaction.annotation(silent))) options.onChange?.(value);
        }),
      ],
    }),
  });
  syncToolbar(view.state.doc.toString());

  const replaceAll = (value: string, quiet: boolean) => {
    if (view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: silent.of(quiet) });
  };

  // Choosing a type starts from its template, as in the Meldrift card.
  typeSelect.addEventListener('change', () => replaceAll(getMermaidTemplate(typeSelect.value as MermaidDiagramType), false));
  handDrawn.addEventListener('click', () => replaceAll(toggleMermaidHandDrawnLook(view.state.doc.toString()), false));

  return {
    element: root,
    view,
    getValue: () => view.state.doc.toString(),
    setValue: value => replaceAll(value, true),
    insertPaletteItem(item) {
      const value = view.state.doc.toString();
      const head = view.state.selection.main.head;
      if (!canInsertPaletteItem(value, item, undefined, head)) return;
      const { at, to, text, selection } = planPaletteInsert(value, head, item);
      view.dispatch({
        changes: { from: at, to, insert: text },
        selection: { anchor: selection[0], head: selection[1] },
        scrollIntoView: true,
        userEvent: 'input.palette',
      });
      view.focus();
    },
    focus: () => view.focus(),
    destroy() {
      view.destroy();
      tooltipHost.remove();
      root.remove();
    },
  };
}
