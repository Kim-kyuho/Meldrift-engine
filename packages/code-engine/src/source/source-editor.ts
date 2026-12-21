import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import {
    bracketMatching,
    defaultHighlightStyle,
    indentOnInput,
    StreamLanguage,
    syntaxHighlighting,
    type LanguageSupport,
} from "@codemirror/language";
import { csharp } from "@codemirror/legacy-modes/mode/clike";
import { Annotation, Compartment, EditorState, StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import {
    Decoration,
    drawSelection,
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    keymap,
    lineNumbers,
    type DecorationSet,
} from "@codemirror/view";
import { extname } from "../languages/posix-path.js";
import type { TextRange } from "../model/code-objects.js";

export interface SourceEditorOptions {
    value?: string;
    /** Picks the syntax colors from the extension. */
    fileName?: string;
    /** The text changed by typing, not by `setValue`. */
    onChange?: (value: string) => void;
    /** The caret was moved by the user and stayed there for a moment. */
    onCursorChange?: (offset: number) => void;
}

export interface SourceEditor {
    readonly element: HTMLElement;
    readonly view: EditorView;
    getValue(): string;
    /** Replace the text without calling `onChange`. */
    setValue(value: string, fileName?: string): void;
    /** Shade the lines of a range, or clear the shade with `null`. */
    setHighlight(range: TextRange | null): void;
    /** Put the caret at `cursorOffset` and scroll the range into view when it is out of view. */
    reveal(range: TextRange, cursorOffset: number, focus: boolean): void;
    cursorOffset(): number;
    focus(): void;
    destroy(): void;
}

const cursorMoveDelay = 200;
const monospace = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

const editorTheme = EditorView.theme({
    "&": {
        height: "100%",
        backgroundColor: "var(--meldrift-code-editor-background, #ffffff)",
        color: "var(--meldrift-code-text, #171717)",
        fontSize: "var(--meldrift-code-editor-font-size, 13px)",
    },
    ".cm-scroller": { overflow: "auto", fontFamily: monospace, lineHeight: "1.55" },
    ".cm-gutters": { backgroundColor: "transparent", borderRight: "0", color: "#a3a3a3" },
    "&.cm-focused": { outline: "none" },
    ".cm-activeLine": { backgroundColor: "rgba(0, 0, 0, 0.03)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#404040" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "#bae6fd" },
    ".meldrift-code-range-line": { backgroundColor: "var(--meldrift-code-range-background, rgba(14, 165, 233, 0.1))" },
});

// setValue와 reveal이 바꾼 내용·커서는 사용자 입력으로 알리지 않는다.
const silent = Annotation.define<boolean>();
const setHighlightEffect = StateEffect.define<TextRange | null>();

const rangeLine = Decoration.line({ class: "meldrift-code-range-line" });

function rangeDecorationsOf(state: EditorState, range: TextRange | null): DecorationSet {
    if (!range) {
        return Decoration.none;
    }

    const doc = state.doc;
    const start = Math.min(range.start, doc.length);
    const end = Math.min(range.end, doc.length);
    const lines: Range<Decoration>[] = [];
    for (let line = doc.lineAt(start).number; line <= doc.lineAt(end).number; line += 1) {
        lines.push(rangeLine.range(doc.line(line).from));
    }
    return Decoration.set(lines);
}

// 선택한 카드의 코드 줄을 칠한다. 내용이 바뀌면 칠한 줄도 함께 옮긴다.
const highlightField = StateField.define<{ range: TextRange | null; decorations: DecorationSet }>({
    create: () => ({ range: null, decorations: Decoration.none }),
    update(value, transaction) {
        let range = value.range;
        for (const effect of transaction.effects) {
            if (effect.is(setHighlightEffect)) {
                range = effect.value;
            }
        }
        if (range && transaction.docChanged) {
            range = {
                start: transaction.changes.mapPos(range.start, 1),
                end: transaction.changes.mapPos(range.end, -1),
            };
        }
        if (range === value.range && !transaction.docChanged) {
            return value;
        }
        return { range, decorations: rangeDecorationsOf(transaction.state, range) };
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

function languageOf(fileName: string | undefined): LanguageSupport | StreamLanguage<unknown> | null {
    const extension = extname(fileName ?? "").toLowerCase();

    switch (extension) {
        case ".ts":
        case ".mts":
        case ".cts":
            return javascript({ typescript: true });
        case ".tsx":
            return javascript({ typescript: true, jsx: true });
        case ".js":
        case ".mjs":
        case ".cjs":
        case ".jsx":
            return javascript({ jsx: true });
        case ".java":
            return java();
        case ".py":
            return python();
        case ".cs":
            return StreamLanguage.define(csharp);
        default:
            return null;
    }
}

/** A code editor that follows the canvas: it shades the selected card's lines and reports where the caret stays. */
export function createSourceEditor(container: HTMLElement, options: SourceEditorOptions = {}): SourceEditor {
    const doc = container.ownerDocument;
    const root = doc.createElement("div");
    root.className = "meldrift-code-source";
    container.append(root);

    const language = new Compartment();
    let cursorTimer: ReturnType<typeof setTimeout> | null = null;

    const languageExtension = (fileName: string | undefined): Extension => languageOf(fileName) ?? [];

    const clearCursorTimer = () => {
        if (cursorTimer) {
            clearTimeout(cursorTimer);
            cursorTimer = null;
        }
    };

    const view = new EditorView({
        parent: root,
        state: EditorState.create({
            doc: options.value ?? "",
            extensions: [
                lineNumbers(),
                highlightActiveLineGutter(),
                highlightActiveLine(),
                history(),
                drawSelection(),
                indentOnInput(),
                bracketMatching(),
                syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
                keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
                language.of(languageExtension(options.fileName)),
                highlightField,
                editorTheme,
                EditorView.updateListener.of((update) => {
                    const isSilent = update.transactions.some((transaction) => transaction.annotation(silent));
                    if (isSilent) {
                        return;
                    }
                    if (update.docChanged) {
                        options.onChange?.(update.state.doc.toString());
                    }
                    if (update.selectionSet || update.docChanged) {
                        const offset = update.state.selection.main.head;
                        clearCursorTimer();
                        cursorTimer = setTimeout(() => {
                            cursorTimer = null;
                            options.onCursorChange?.(offset);
                        }, cursorMoveDelay);
                    }
                }),
            ],
        }),
    });

    function isRangeVisible(range: TextRange): boolean {
        const scroller = view.scrollDOM;
        const length = view.state.doc.length;
        const top = view.lineBlockAt(Math.min(range.start, length)).top;
        const bottom = view.lineBlockAt(Math.min(range.end, length)).bottom;
        return top >= scroller.scrollTop && bottom <= scroller.scrollTop + scroller.clientHeight;
    }

    return {
        element: root,
        view,
        getValue: () => view.state.doc.toString(),
        setValue(value, fileName) {
            clearCursorTimer();
            const effects = fileName === undefined ? [] : [language.reconfigure(languageExtension(fileName))];
            view.dispatch({
                changes: value === view.state.doc.toString() ? undefined : { from: 0, to: view.state.doc.length, insert: value },
                effects,
                annotations: silent.of(true),
            });
        },
        setHighlight(range) {
            view.dispatch({ effects: setHighlightEffect.of(range), annotations: silent.of(true) });
        },
        reveal(range, cursorOffset, focus) {
            clearCursorTimer();
            const offset = Math.min(cursorOffset, view.state.doc.length);
            const effects = isRangeVisible(range)
                ? []
                : [EditorView.scrollIntoView(Math.min(range.start, view.state.doc.length), { y: "start" })];
            view.dispatch({ selection: { anchor: offset }, effects, annotations: silent.of(true) });
            if (focus) {
                view.focus();
            }
        },
        cursorOffset: () => view.state.selection.main.head,
        focus: () => view.focus(),
        destroy() {
            clearCursorTimer();
            view.destroy();
            root.remove();
        },
    };
}
