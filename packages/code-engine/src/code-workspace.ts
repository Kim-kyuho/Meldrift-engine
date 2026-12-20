import { createCodeCanvas, type CodeCanvas } from "./canvas/code-canvas.js";
import { findFileLanguage } from "./languages/language-adapter.js";
import { normalizePath } from "./languages/posix-path.js";
import type { CanvasLayout } from "./model/canvas-layout.js";
import { innermostObjectAt, isImporterKey, sourceObjectOf } from "./model/code-objects.js";
import { CodeDocument, type CodeSnapshot, type FocusRequest } from "./project/code-document.js";
import type { CodeProject } from "./project/code-project.js";
import { createSourceEditor, type SourceEditor } from "./source/source-editor.js";
import { createSplitView, type SplitDirection, type SplitView } from "./split.js";

export type CodeWorkspacePane = "canvas" | "source";

export interface CodeWorkspaceOptions {
    project: CodeProject;
    /** `horizontal`: canvas on the left and source on the right; `vertical`: canvas above. */
    direction?: SplitDirection;
    /** The canvas's share of the space, from 0 to 1. Defaults to 0.6. */
    ratio?: number;
    /** A pane to hide at first. One pane always stays visible. */
    hiddenPane?: CodeWorkspacePane | null;
    /** The saved layout of a file, from `onLayoutChange`. */
    layoutOf?: (path: string) => CanvasLayout | null;
    onLayoutChange?: (path: string, layout: CanvasLayout) => void;
    /** An import or importer card asks for another file. Without it the workspace opens the file itself. */
    onOpenFile?: (path: string, focus: FocusRequest) => void;
    /** An import resolves to several files. Without it the first one is used. */
    pickPath?: (paths: string[]) => Promise<string | null>;
    confirmRearrange?: () => boolean | Promise<boolean>;
    /** A short notice, such as an import that could not be resolved. */
    onMessage?: (message: string) => void;
}

export interface CodeWorkspace {
    readonly split: SplitView;
    readonly editor: SourceEditor;
    readonly canvas: CodeCanvas;
    /** Show a project file, and select the card the focus asks for. */
    open(path: string, focus?: FocusRequest | null): Promise<void>;
    getPath(): string | null;
    getDocument(): CodeDocument | null;
    getHiddenPane(): CodeWorkspacePane | null;
    /** Hide the canvas or the source editor, or show both with `null`. */
    setHiddenPane(pane: CodeWorkspacePane | null): void;
    destroy(): void;
}

const changeDelay = 150;
const defaultCanvasRatio = 0.6;
const splitPaneOf = { canvas: "first", source: "second" } as const;

/** A source editor and a code canvas side by side, wired like the VS Code extension: each follows the other. */
export function createCodeWorkspace(container: HTMLElement, options: CodeWorkspaceOptions): CodeWorkspace {
    const doc = container.ownerDocument;
    const project = options.project;
    const split = createSplitView(container, { direction: options.direction, ratio: options.ratio ?? defaultCanvasRatio });

    const canvasPane = doc.createElement("div");
    canvasPane.className = "meldrift-code-canvas-pane";
    const notice = doc.createElement("div");
    notice.className = "meldrift-code-notice";
    split.first.append(canvasPane, notice);

    let document: CodeDocument | null = null;
    let stopDocument: (() => void) | null = null;
    let selectedKey: string | null = null;
    let editTimer: ReturnType<typeof setTimeout> | null = null;
    let openSequence = 0;

    const editor = createSourceEditor(split.second, {
        onChange: () => scheduleEdit(),
        onCursorChange: (offset) => handleCursorMove(offset),
    });

    const canvas = createCodeCanvas(canvasPane, {
        onSelect: (key) => selectObject(key, false),
        onOpen: (key) => {
            void handleOpen(key);
        },
        onLayoutChange: (layout) => {
            if (document) {
                options.onLayoutChange?.(document.path, layout);
            }
        },
        confirmRearrange: options.confirmRearrange,
    });

    const message = (text: string) => {
        if (options.onMessage) {
            options.onMessage(text);
        } else {
            console.info(`[Meldrift Code] ${text}`);
        }
    };

    function showNotice(text: string | null) {
        notice.textContent = text ?? "";
        notice.hidden = text === null;
        canvasPane.hidden = text !== null;
    }

    function clearEditTimer() {
        if (editTimer) {
            clearTimeout(editTimer);
            editTimer = null;
        }
    }

    function flushEdit() {
        clearEditTimer();
        if (document) {
            project.writeFile(document.path, editor.getValue());
        }
    }

    function scheduleEdit() {
        clearEditTimer();
        editTimer = setTimeout(flushEdit, changeDelay);
    }

    function selectObject(key: string | null, focusEditor: boolean) {
        selectedKey = key;
        const object = document && key ? sourceObjectOf(document.snapshot().model, key) : null;
        editor.setHighlight(object?.range ?? null);
        if (object) {
            editor.reveal(object.range, object.nameRange.start, focusEditor);
        }
    }

    function focusObject(key: string | null) {
        canvas.focus(key);
        selectObject(key, false);
    }

    function handleCursorMove(offset: number) {
        if (!document) {
            return;
        }

        const model = document.snapshot().model;
        const object = innermostObjectAt(model.objects, offset);
        const selectedObject = selectedKey ? sourceObjectOf(model, selectedKey) : null;
        if (!object || object.key === selectedObject?.key) {
            return;
        }

        selectedKey = object.key;
        editor.setHighlight(object.range);
        canvas.focus(object.key);
    }

    // 고친 뒤에도 선택한 카드가 있으면 그 줄을 다시 칠하고, 없으면 커서가 있는 카드를 고른다.
    function refreshSelection(snapshot: CodeSnapshot) {
        if (!selectedKey) {
            return;
        }

        const object = sourceObjectOf(snapshot.model, selectedKey);
        const keyExists = object !== null || snapshot.importers.some((importer) => importer.key === selectedKey);
        if (keyExists) {
            editor.setHighlight(object?.range ?? null);
            return;
        }

        const cursorObject = innermostObjectAt(snapshot.model.objects, editor.cursorOffset());
        selectedKey = cursorObject?.key ?? null;
        editor.setHighlight(cursorObject?.range ?? null);
        canvas.focus(selectedKey);
    }

    function handleSnapshot(snapshot: CodeSnapshot) {
        if (editTimer === null && snapshot.text !== editor.getValue()) {
            editor.setValue(snapshot.text);
        }
        canvas.update(snapshot);
        refreshSelection(snapshot);
    }

    async function openLink(key: string) {
        const link = document?.linkTarget(key) ?? null;
        if (!link) {
            message("This import could not be resolved.");
            return;
        }

        const path = link.paths.length > 1 && options.pickPath ? await options.pickPath(link.paths) : link.paths[0];
        if (!path) {
            return;
        }
        if (link.external) {
            message("This import comes from an external package.");
            return;
        }
        if (!findFileLanguage(path)) {
            message("This file is not a supported code file.");
            return;
        }

        if (options.onOpenFile) {
            options.onOpenFile(path, link.focus);
        } else {
            await open(path, link.focus);
        }
    }

    async function handleOpen(key: string) {
        if (!document) {
            return;
        }

        const model = document.snapshot().model;
        const codeExport = model.exports.find((item) => item.key === key);
        const targetKey = codeExport ? codeExport.targetKey : key;
        if (!targetKey) {
            return;
        }

        const object = model.objects.find((candidate) => candidate.key === targetKey);
        if (isImporterKey(targetKey) || object?.kind === "import") {
            await openLink(targetKey);
            return;
        }

        canvas.focus(targetKey);
        selectObject(targetKey, true);
    }

    async function open(filePath: string, focus: FocusRequest | null = null) {
        const path = normalizePath(filePath);
        if (document?.path === path) {
            const key = focus ? document.resolveFocusKey(focus) : null;
            if (key) {
                focusObject(key);
            }
            return;
        }

        flushEdit();
        openSequence += 1;
        const sequence = openSequence;
        stopDocument?.();
        stopDocument = null;
        document?.dispose();
        document = null;
        selectedKey = null;

        editor.setValue(project.readFile(path) ?? "", path);
        editor.setHighlight(null);
        showNotice("Loading…");

        const next = await CodeDocument.open(project, path);
        if (sequence !== openSequence) {
            next.dispose();
            return;
        }

        document = next;
        if (!next.languageSupported) {
            showNotice("This language is not supported yet. Edit it in the source editor.");
            return;
        }

        showNotice(null);
        canvas.load(next.snapshot(), options.layoutOf?.(path) ?? null);
        stopDocument = next.onDidChange(handleSnapshot);

        const key = focus ? next.resolveFocusKey(focus) : null;
        if (key) {
            focusObject(key);
        }
    }

    function setHiddenPane(pane: CodeWorkspacePane | null) {
        split.setHiddenPane(pane ? splitPaneOf[pane] : null);
    }

    showNotice("Open a code file.");
    setHiddenPane(options.hiddenPane ?? null);

    return {
        split,
        editor,
        canvas,
        open,
        getPath: () => document?.path ?? null,
        getDocument: () => document,
        getHiddenPane() {
            const pane = split.getHiddenPane();
            if (!pane) {
                return null;
            }
            return pane === splitPaneOf.canvas ? "canvas" : "source";
        },
        setHiddenPane,
        destroy() {
            flushEdit();
            openSequence += 1;
            stopDocument?.();
            document?.dispose();
            document = null;
            canvas.destroy();
            editor.destroy();
            split.destroy();
        },
    };
}
