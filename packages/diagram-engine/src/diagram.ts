import { createDiagramEditor, type DiagramEditor, type DiagramEditorLabels } from './editor.js';
import { createDiagramRenderer, type DiagramRenderer } from './renderer.js';
import { createSplitView, type SplitDirection, type SplitView } from './split.js';

export interface DiagramOptions {
  source?: string;
  /** `horizontal`: editor on the left and drawing on the right; `vertical`: editor above. */
  direction?: SplitDirection;
  ratio?: number;
  toolbar?: boolean;
  palette?: boolean;
  draggable?: boolean;
  /** Edit Flowchart and Swimlanes on the drawing: rename, annotate, connect and change arrows. */
  editable?: boolean;
  labels?: Partial<DiagramEditorLabels>;
  /** The source changed: typed, chosen from the toolbar or palette, or edited or moved on the drawing. */
  onChange?: (source: string) => void;
}

export interface Diagram {
  readonly editor: DiagramEditor;
  readonly renderer: DiagramRenderer;
  readonly split: SplitView;
  getSource(): string;
  setSource(source: string): void;
  destroy(): void;
}

/** An editor and a drawing side by side, wired together. Each part can also be used on its own. */
export function createDiagram(container: HTMLElement, options: DiagramOptions = {}): Diagram {
  const split = createSplitView(container, { direction: options.direction, ratio: options.ratio });
  const source = options.source ?? '';
  const renderer = createDiagramRenderer(split.second, {
    source,
    palette: options.palette,
    draggable: options.draggable,
    editable: options.editable,
    onShapeSelect: item => editor.insertPaletteItem(item),
    // The renderer has already applied its own edits; the editor follows.
    onLayoutChange: next => {
      editor.setValue(next);
      options.onChange?.(next);
    },
    onSourceChange: next => {
      editor.setValue(next);
      options.onChange?.(next);
    },
  });
  const editor = createDiagramEditor(split.first, {
    value: source,
    toolbar: options.toolbar,
    labels: options.labels,
    onCursorChange: offset => renderer.setCursor(offset),
    onChange: next => {
      void renderer.setSource(next);
      options.onChange?.(next);
    },
  });
  return {
    editor,
    renderer,
    split,
    getSource: () => editor.getValue(),
    setSource(next) {
      editor.setValue(next);
      void renderer.setSource(next);
    },
    destroy() {
      editor.destroy();
      renderer.destroy();
      split.destroy();
    },
  };
}
