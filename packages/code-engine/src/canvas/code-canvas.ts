import {
    boundsOf,
    canvasRegionKinds,
    cardHeight,
    cardHeightOf,
    cardRectOf,
    cardRowHeight,
    cardWidthOf,
    carryOverPositions,
    emptyCanvasLayout,
    frameHeaderHeight,
    frameRectsOf,
    layoutCardsOf,
    placeMissingCards,
    regionHeaderHeight,
    regionOf,
    regionRectsOf,
    shortenLabel,
    topLeftKeyOf,
    type CanvasLayout,
    type CanvasRegionKind,
    type CardPosition,
    type CardRect,
    type LayoutCard,
    type ViewportState,
} from "../model/canvas-layout.js";
import type { CodeModel, CodeRelation, CodeRelationKind, ImporterLink } from "../model/code-objects.js";
import { attachBoardViewport, isBoardPanning, maxBoardZoom, minBoardZoom } from "./board-viewport.js";
import {
    buildAllRelations,
    buildCanvasCards,
    buildCanvasFrames,
    focusKeysOf,
    relatedKeysOf,
    type CanvasCardData,
    type CanvasFrameData,
    type RelationDirection,
} from "./canvas-cards.js";
import { CardTooltip, tooltipOf } from "./card-tooltip.js";
import { isElement } from "./dom.js";
import { attachPointerDrag } from "./pointer-drag.js";
import { createSvgElement, relationStyles, RelationsLayer } from "./relations-layer.js";

export type CanvasDocument = {
    text: string;
    model: CodeModel;
    importers: ImporterLink[];
    indexing: boolean;
    dirtyKeys: string[];
};

export interface CodeCanvasOptions {
    /** A card was clicked, or the empty board (`null`). */
    onSelect?: (key: string | null) => void;
    /** A card was double-clicked, opened with Enter or its link button. `alternate` is the Alt key. */
    onOpen?: (key: string, alternate: boolean) => void;
    /** Card positions or the view changed. Save it and pass it to `load` next time. */
    onLayoutChange?: (layout: CanvasLayout) => void;
    /** Asked before Rearrange replaces every position. Defaults to `window.confirm`. */
    confirmRearrange?: () => boolean | Promise<boolean>;
}

export interface CodeCanvas {
    readonly element: HTMLElement;
    /** Show a file: cards go to the saved positions, and new cards to free places. */
    load(document: CanvasDocument, layout?: CanvasLayout | null): void;
    /** The same file changed: cards keep their places, renamed ones too. */
    update(document: CanvasDocument): void;
    getSelectedKey(): string | null;
    /** Select a card without calling `onSelect`, and scroll to it when it is out of view. */
    focus(key: string | null): void;
    getLayout(): CanvasLayout;
    /** Place every card in the default layout. */
    rearrange(): void;
    destroy(): void;
}

type DragState = {
    keys: string[];
    delta: CardPosition;
};

type CardView = {
    element: HTMLDivElement;
    signature: string;
    detach: () => void;
};

type FrameView = {
    element: HTMLDivElement;
    header: HTMLDivElement;
    signature: string;
    detach: () => void;
};

type RegionView = {
    element: HTMLDivElement;
    count: HTMLSpanElement;
    detach: () => void;
};

type RegionStyle = {
    title: string;
    description: string;
    color: string;
    border: string;
    background: string;
};

const defaultZoom = 0.9;
const zoomStep = 0.05;
const boardMargin = 600;
const minBoardWidth = 2400;
const minBoardHeight = 1600;
const viewportSaveDelay = 500;
const maxStalePositions = 300;
const cardActionSelector = ".meldrift-code-card-action";

const cardColors: Record<LayoutCard["kind"], string> = {
    frame: "#ffffff",
    function: "#ffffff",
    effect: "#ffedd5",
    state: "#e0f2fe",
    prop: "#ede9fe",
    constant: "#f1f5f9",
    entity: "#fffadc",
    import: "#ffffff",
    export: "#ecfdf5",
    importer: "#ffffff",
    return: "#fce7f3",
};

const regionStyles: Record<CanvasRegionKind, RegionStyle> = {
    import: {
        title: "Import",
        description: "Comes in from other modules",
        color: "#64748b",
        border: "rgba(100, 116, 139, 0.35)",
        background: "rgba(100, 116, 139, 0.05)",
    },
    internal: {
        title: "Internal",
        description: "Written in this file",
        color: "#0284c7",
        border: "rgba(14, 165, 233, 0.3)",
        background: "rgba(14, 165, 233, 0.03)",
    },
    export: {
        title: "Export",
        description: "Goes out, and the files that use it",
        color: "#059669",
        border: "rgba(16, 185, 129, 0.4)",
        background: "rgba(16, 185, 129, 0.05)",
    },
};

const legendItems: CodeRelationKind[] = ["call", "read", "write", "type", "trigger", "import", "export"];

const icons = {
    open: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>',
    relations: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7.5 6h9"/><path d="M6.3 8.2 10.7 15.8"/><path d="M17.7 8.2 13.3 15.8"/></svg>',
    rearrange: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    minus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
};

let canvasCount = 0;

const regionKeyOf = (region: CanvasRegionKind) => `region:${region}`;

function offsetPositions(
    positions: Record<string, CardPosition>,
    keys: string[],
    delta: CardPosition,
): Record<string, CardPosition> {
    const next = { ...positions };

    for (const key of keys) {
        const position = positions[key];
        if (position) {
            next[key] = { x: position.x + delta.x, y: position.y + delta.y };
        }
    }

    return next;
}

function isRectVisible(rect: CardRect, zoom: number, scroller: HTMLElement): boolean {
    return rect.x * zoom >= scroller.scrollLeft &&
        rect.y * zoom >= scroller.scrollTop &&
        (rect.x + rect.width) * zoom <= scroller.scrollLeft + scroller.clientWidth &&
        (rect.y + rect.height) * zoom <= scroller.scrollTop + scroller.clientHeight;
}

function isLinkCard(card: CanvasCardData): boolean {
    return card.kind === "import" || card.kind === "importer";
}

function canNavigate(card: CanvasCardData): boolean {
    return Boolean(card.importer) || (card.object?.importTarget?.paths.length ?? 0) > 0;
}

function cardSignatureOf(card: CanvasCardData): string {
    return JSON.stringify([card.kind, card.badge, card.label, card.rows, card.exported, canNavigate(card)]);
}

function placeRect(element: HTMLElement, rect: CardRect) {
    element.style.left = `${rect.x}px`;
    element.style.top = `${rect.y}px`;
    element.style.width = `${rect.width}px`;
    element.style.height = `${rect.height}px`;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
    doc: Document,
    name: K,
    className: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const element = doc.createElement(name);
    element.className = className;
    if (text !== undefined) {
        element.textContent = text;
    }
    return element;
}

function badgeOf(doc: Document, text: string, exported: boolean): HTMLSpanElement {
    const className = exported ? "meldrift-code-badge meldrift-code-badge-export" : "meldrift-code-badge";
    return createElement(doc, "span", className, text);
}

/** A board of cards for one code file: drag cards, frames and regions, select a card to see its relations. */
export function createCodeCanvas(container: HTMLElement, options: CodeCanvasOptions = {}): CodeCanvas {
    const doc = container.ownerDocument;
    const view = doc.defaultView ?? window;
    canvasCount += 1;
    const idPrefix = `meldrift-code-${canvasCount}`;

    const root = createElement(doc, "div", "meldrift-code-canvas");
    const scroller = createElement(doc, "div", "meldrift-code-board-scroll");
    const sizeLayer = createElement(doc, "div", "meldrift-code-board-size");
    const board = createElement(doc, "div", "meldrift-code-board");
    const regionLayer = createElement(doc, "div", "meldrift-code-layer");
    const relations = new RelationsLayer(doc, idPrefix);
    const frameLayer = createElement(doc, "div", "meldrift-code-layer");
    const cardLayer = createElement(doc, "div", "meldrift-code-layer");
    board.append(regionLayer, relations.element, frameLayer, cardLayer);
    sizeLayer.append(board);
    scroller.append(sizeLayer);

    const toolbar = createElement(doc, "div", "meldrift-code-toolbar");
    toolbar.dataset.boardControl = "true";
    const relationsButton = createElement(doc, "button", "meldrift-code-button");
    relationsButton.type = "button";
    relationsButton.title = "Show relations of every card";
    relationsButton.innerHTML = `${icons.relations}<span>All relations</span>`;
    const rearrangeButton = createElement(doc, "button", "meldrift-code-button");
    rearrangeButton.type = "button";
    rearrangeButton.title = "Place every card in the default layout";
    rearrangeButton.innerHTML = `${icons.rearrange}<span>Rearrange</span>`;
    const indexingStatus = createElement(doc, "span", "meldrift-code-indexing");
    indexingStatus.innerHTML = '<span class="meldrift-code-spinner" aria-hidden="true"></span><span>Indexing imports</span>';
    toolbar.append(relationsButton, rearrangeButton, indexingStatus);

    const legend = createElement(doc, "div", "meldrift-code-legend");
    legend.dataset.boardControl = "true";
    for (const kind of legendItems) {
        const style = relationStyles[kind];
        const item = createElement(doc, "span", "meldrift-code-legend-item");
        const sample = createSvgElement(doc, "svg", { width: "18", height: "6", "aria-hidden": "true" });
        const line = createSvgElement(doc, "line", {
            x1: "0",
            y1: "3",
            x2: "18",
            y2: "3",
            stroke: style.color,
            "stroke-width": String(style.width),
        });
        if (style.dash) {
            line.setAttribute("stroke-dasharray", style.dash);
        }
        sample.append(line);
        item.append(sample, doc.createTextNode(kind));
        legend.append(item);
    }

    const zoomControl = createElement(doc, "div", "meldrift-code-zoom");
    zoomControl.dataset.boardControl = "true";
    const zoomOutButton = createElement(doc, "button", "meldrift-code-zoom-button");
    zoomOutButton.type = "button";
    zoomOutButton.setAttribute("aria-label", "Zoom out");
    zoomOutButton.innerHTML = icons.minus;
    const zoomValue = createElement(doc, "span", "meldrift-code-zoom-value");
    const zoomInButton = createElement(doc, "button", "meldrift-code-zoom-button");
    zoomInButton.type = "button";
    zoomInButton.setAttribute("aria-label", "Zoom in");
    zoomInButton.innerHTML = icons.plus;
    zoomControl.append(zoomOutButton, zoomValue, zoomInButton);

    root.append(scroller, toolbar, legend, zoomControl);
    container.append(root);

    const tooltip = new CardTooltip(doc);
    const cardViews = new Map<string, CardView>();
    const frameViews = new Map<string, FrameView>();
    const regionViews = new Map<CanvasRegionKind, RegionView>();

    let current: CanvasDocument | null = null;
    let cards: CanvasCardData[] = [];
    let frames: CanvasFrameData[] = [];
    let allRelations: CodeRelation[] = [];
    let positions: Record<string, CardPosition> = {};
    let zoom = defaultZoom;
    let selectedKey: string | null = null;
    let showAllRelations = false;
    let drag: DragState | null = null;
    let suppressClick = false;
    let viewportTimer: number | null = null;
    let destroyed = false;

    const cardByKey = (key: string) => cards.find((card) => card.key === key) ?? null;

    const layoutCards = (): LayoutCard[] => (current ? layoutCardsOf(current.model, current.importers) : []);

    // 지금 없는 카드의 자리도 잠시 남겨 둔다. 코드를 고치는 중에 사라졌다 돌아오는 카드가 제자리로 온다.
    function savedPositions(): Record<string, CardPosition> {
        const currentKeys = new Set(cards.map((card) => card.key));
        const staleKeys = Object.keys(positions).filter((key) => !currentKeys.has(key));
        const keptKeys = new Set(staleKeys.slice(Math.max(0, staleKeys.length - maxStalePositions)));
        const saved: Record<string, CardPosition> = {};

        for (const [key, position] of Object.entries(positions)) {
            if (currentKeys.has(key) || keptKeys.has(key)) {
                saved[key] = { x: Math.round(position.x), y: Math.round(position.y) };
            }
        }
        return saved;
    }

    function viewportOf(): ViewportState {
        return { zoom, scrollLeft: scroller.scrollLeft, scrollTop: scroller.scrollTop };
    }

    function getLayout(): CanvasLayout {
        return { positions: savedPositions(), viewport: viewportOf() };
    }

    function emitLayout() {
        options.onLayoutChange?.(getLayout());
    }

    function saveViewport() {
        if (viewportTimer !== null) {
            view.clearTimeout(viewportTimer);
        }
        viewportTimer = view.setTimeout(() => {
            viewportTimer = null;
            emitLayout();
        }, viewportSaveDelay);
    }

    function arrangeCards(carried: Record<string, CardPosition>) {
        const base = { ...positions, ...carried };
        const added = placeMissingCards(layoutCards(), base);
        if (Object.keys(carried).length === 0 && Object.keys(added).length === 0) {
            return;
        }

        positions = { ...base, ...added };
        emitLayout();
    }

    function applyDocument(document: CanvasDocument) {
        current = document;
        cards = buildCanvasCards(document.model, document.importers);
        frames = buildCanvasFrames(document.model);
        allRelations = buildAllRelations(document.model, document.importers);
    }

    function select(key: string | null) {
        selectedKey = key;
        render();
        options.onSelect?.(key);
    }

    function scrollToCard(key: string) {
        const position = positions[key];
        const card = cardByKey(key);
        const rect = card && position ? cardRectOf(card, position) : frameRectsOf(cards, positions).get(key);
        if (!rect || isRectVisible(rect, zoom, scroller)) {
            return;
        }

        scroller.scrollTo({
            left: (rect.x + rect.width / 2) * zoom - scroller.clientWidth / 2,
            top: (rect.y + rect.height / 2) * zoom - scroller.clientHeight / 2,
            behavior: "smooth",
        });
    }

    function setZoom(next: number) {
        zoom = Math.min(maxBoardZoom, Math.max(minBoardZoom, Number(next.toFixed(2))));
        render();
        saveViewport();
    }

    function finishDrag(keys: string[], delta: CardPosition, container: CardRect | null) {
        drag = null;

        let deltaX = delta.x;
        let deltaY = delta.y;
        if (container) {
            deltaX = Math.max(deltaX, -container.x);
            deltaY = Math.max(deltaY, -container.y);
        }
        for (const key of keys) {
            const position = positions[key];
            if (position) {
                deltaX = Math.max(deltaX, -position.x);
                deltaY = Math.max(deltaY, -position.y);
            }
        }

        if (deltaX !== 0 || deltaY !== 0) {
            positions = offsetPositions(positions, keys, { x: deltaX, y: deltaY });
            emitLayout();
        }
        render();
    }

    function keysInFrame(frameKey: string): string[] {
        return cards.filter((card) => card.frameKey === frameKey).map((card) => card.key);
    }

    function keysInRegion(region: CanvasRegionKind): string[] {
        return cards.filter((card) => regionOf(card.kind) === region).map((card) => card.key);
    }

    // 끄는 동안 함께 움직이는 카드를 정하고, 놓으면 묶음의 바깥 상자가 보드 밖으로 나가지 않게 막는다.
    function attachGroupDrag(handle: HTMLElement, keysOf: () => string[], containerOf: () => CardRect | null): () => void {
        let keys: string[] = [];
        let container: CardRect | null = null;

        return attachPointerDrag(handle, {
            getZoom: () => zoom,
            onStart: () => {
                keys = keysOf();
                container = containerOf();
                suppressClick = false;
            },
            onMove: (delta) => {
                drag = { keys, delta };
                render();
            },
            onEnd: (delta, dragged) => {
                suppressClick = dragged;
                finishDrag(keys, delta, container);
            },
        });
    }

    function createCardView(key: string): CardView {
        const element = createElement(doc, "div", "meldrift-code-card");
        element.dataset.cardKey = key;
        element.tabIndex = 0;
        element.setAttribute("role", "button");

        const detachDrag = attachPointerDrag(element, {
            getZoom: () => zoom,
            onStart: () => {
                tooltip.hide();
                suppressClick = false;
            },
            onMove: (delta) => {
                drag = { keys: [key], delta };
                render();
            },
            onEnd: (delta, dragged) => {
                suppressClick = dragged;
                finishDrag([key], delta, null);
            },
        }, cardActionSelector);

        element.addEventListener("click", (event) => {
            if (suppressClick) {
                suppressClick = false;
                return;
            }
            const action = isElement(event.target) ? event.target.closest(cardActionSelector) : null;
            if (action) {
                event.stopPropagation();
                options.onOpen?.(key, event.altKey);
                return;
            }
            select(key);
        });
        element.addEventListener("dblclick", (event) => {
            if (!(isElement(event.target) && event.target.closest(cardActionSelector))) {
                options.onOpen?.(key, event.altKey);
            }
        });
        element.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                options.onOpen?.(key, event.altKey);
            }
        });
        element.addEventListener("mouseenter", () => {
            tooltip.show(element, () => {
                const card = cardByKey(key);
                return card ? tooltipOf(card) : "";
            });
        });
        element.addEventListener("mouseleave", () => tooltip.hide());
        element.addEventListener("mousedown", () => tooltip.hide());
        element.addEventListener("wheel", () => tooltip.hide(), { passive: true });

        return { element, signature: "", detach: detachDrag };
    }

    function fillCard(element: HTMLDivElement, card: CanvasCardData) {
        const header = createElement(doc, "div", "meldrift-code-card-header");
        header.style.height = `${cardHeight}px`;

        if (card.exported) {
            header.append(badgeOf(doc, "export", true));
        }
        if (card.badge) {
            header.append(badgeOf(doc, card.badge, card.kind === "export"));
        }
        if (card.label) {
            header.append(createElement(doc, "span", "meldrift-code-card-label", shortenLabel(card.label)));
        }
        if (isLinkCard(card)) {
            const action = createElement(doc, "button", "meldrift-code-card-action");
            action.type = "button";
            action.disabled = !canNavigate(card);
            action.setAttribute("aria-label", `Open ${card.label}`);
            action.innerHTML = icons.open;
            header.append(action);
        }

        const parts: HTMLElement[] = [header];
        if (card.rows.length > 0) {
            const rows = createElement(doc, "ul", "meldrift-code-card-rows");
            for (const row of card.rows) {
                const item = createElement(doc, "li", "", row);
                item.style.height = `${cardRowHeight}px`;
                item.style.lineHeight = `${cardRowHeight}px`;
                rows.append(item);
            }
            parts.push(rows);
        }
        element.replaceChildren(...parts);
    }

    function renderCards(focusKeys: Set<string>, relatedKeys: Map<string, RelationDirection>, livePositions: Record<string, CardPosition>) {
        const hasSelection = focusKeys.size > 0;
        const dirtyKeys = new Set(current?.dirtyKeys ?? []);
        const visibleKeys = new Set<string>();

        for (const card of cards) {
            const position = livePositions[card.key];
            if (!position) {
                continue;
            }
            visibleKeys.add(card.key);

            let cardView = cardViews.get(card.key);
            if (!cardView) {
                cardView = createCardView(card.key);
                cardViews.set(card.key, cardView);
                cardLayer.append(cardView.element);
            }

            const signature = cardSignatureOf(card);
            if (cardView.signature !== signature) {
                fillCard(cardView.element, card);
                cardView.signature = signature;
            }

            const element = cardView.element;
            const selected = card.key === selectedKey;
            const related = relatedKeys.get(card.key) ?? null;
            placeRect(element, { x: position.x, y: position.y, width: cardWidthOf(card), height: cardHeightOf(card) });
            element.style.backgroundColor = cardColors[card.kind];
            element.style.zIndex = selected ? "3" : "2";
            element.classList.toggle("is-link", isLinkCard(card));
            element.classList.toggle("is-selected", selected);
            element.classList.toggle("is-outgoing", !selected && related === "outgoing");
            element.classList.toggle("is-incoming", !selected && related === "incoming");
            element.classList.toggle("is-dimmed", hasSelection && !focusKeys.has(card.key) && !related);
            element.classList.toggle("is-dirty", dirtyKeys.has(card.key));
        }

        for (const [key, cardView] of cardViews) {
            if (!visibleKeys.has(key)) {
                cardView.detach();
                cardView.element.remove();
                cardViews.delete(key);
            }
        }
    }

    function createFrameView(frameKey: string): FrameView {
        const element = createElement(doc, "div", "meldrift-code-frame");
        const header = createElement(doc, "div", "meldrift-code-frame-header");
        header.dataset.frameHandle = "true";
        header.dataset.frameKey = frameKey;
        header.style.height = `${frameHeaderHeight}px`;
        element.append(header);

        const detachDrag = attachGroupDrag(
            header,
            () => keysInFrame(frameKey),
            () => frameRectsOf(cards, positions).get(frameKey) ?? null,
        );
        header.addEventListener("click", () => {
            if (suppressClick) {
                suppressClick = false;
                return;
            }
            select(frameKey);
        });

        return { element, header, signature: "", detach: detachDrag };
    }

    function renderFrames(focusKeys: Set<string>, relatedKeys: Map<string, RelationDirection>, frameRects: Map<string, CardRect>) {
        const hasSelection = focusKeys.size > 0;
        const selectedFrameKey = cards.find((card) => card.key === selectedKey)?.frameKey ?? null;
        const activeFrameKeys = new Set<string>();
        for (const card of cards) {
            if (card.frameKey && (focusKeys.has(card.key) || relatedKeys.has(card.key))) {
                activeFrameKeys.add(card.frameKey);
            }
        }

        const visibleKeys = new Set<string>();
        for (const frame of frames) {
            const rect = frameRects.get(frame.key);
            if (!rect) {
                continue;
            }
            visibleKeys.add(frame.key);

            let frameView = frameViews.get(frame.key);
            if (!frameView) {
                frameView = createFrameView(frame.key);
                frameViews.set(frame.key, frameView);
                frameLayer.append(frameView.element);
            }

            const signature = JSON.stringify([frame.name, frame.detail, frame.exported]);
            if (frameView.signature !== signature) {
                const parts: HTMLElement[] = [];
                if (frame.exported) {
                    parts.push(badgeOf(doc, "export", true));
                }
                parts.push(createElement(doc, "span", "meldrift-code-frame-detail", frame.detail));
                parts.push(createElement(doc, "span", "meldrift-code-frame-name", frame.name));
                frameView.header.replaceChildren(...parts);
                frameView.header.title = `${frame.exported ? "export " : ""}${frame.detail} ${frame.name}`;
                frameView.signature = signature;
            }

            placeRect(frameView.element, rect);
            frameView.element.classList.toggle("is-selected", frame.key === selectedKey);
            frameView.element.classList.toggle("is-focused", frame.key !== selectedKey && frame.key === selectedFrameKey);
            frameView.element.classList.toggle(
                "is-dimmed",
                hasSelection && !focusKeys.has(frame.key) && !activeFrameKeys.has(frame.key),
            );
        }

        for (const [key, frameView] of frameViews) {
            if (!visibleKeys.has(key)) {
                frameView.detach();
                frameView.element.remove();
                frameViews.delete(key);
            }
        }
    }

    function createRegionView(region: CanvasRegionKind): RegionView {
        const style = regionStyles[region];
        const element = createElement(doc, "div", "meldrift-code-region");
        element.dataset.region = region;
        element.style.borderColor = style.border;
        element.style.backgroundColor = style.background;

        const header = createElement(doc, "div", "meldrift-code-region-header");
        header.style.height = `${regionHeaderHeight}px`;
        const handle = createElement(doc, "div", "meldrift-code-region-handle");
        handle.dataset.regionHandle = "true";
        handle.title = style.description;
        handle.style.color = style.color;
        const count = createElement(doc, "span", "meldrift-code-region-count");
        handle.append(createElement(doc, "span", "", style.title), count);
        header.append(handle);
        element.append(header);

        const detachDrag = attachGroupDrag(
            handle,
            () => keysInRegion(region),
            () => {
                const restingFrames = frameRectsOf(cards, positions);
                return regionRectsOf(cards, positions, restingFrames).get(region) ?? null;
            },
        );

        return { element, count, detach: detachDrag };
    }

    function renderRegions(regionRects: Map<CanvasRegionKind, CardRect>) {
        for (const region of canvasRegionKinds) {
            const rect = regionRects.get(region);
            let regionView = regionViews.get(region);
            if (!rect) {
                if (regionView) {
                    regionView.detach();
                    regionView.element.remove();
                    regionViews.delete(region);
                }
                continue;
            }

            if (!regionView) {
                regionView = createRegionView(region);
                regionViews.set(region, regionView);
                regionLayer.append(regionView.element);
            }
            placeRect(regionView.element, rect);
            regionView.count.textContent = String(keysInRegion(region).length);
        }
    }

    function render() {
        if (destroyed) {
            return;
        }

        const livePositions = drag ? offsetPositions(positions, drag.keys, drag.delta) : positions;
        const cardRects = new Map<string, CardRect>();
        for (const card of cards) {
            const position = livePositions[card.key];
            if (position) {
                cardRects.set(card.key, cardRectOf(card, position));
            }
        }

        const frameRects = frameRectsOf(cards, livePositions);
        const relationRects = new Map(cardRects);
        for (const [key, rect] of frameRects) {
            relationRects.set(key, rect);
        }
        const regionRects = regionRectsOf(cards, livePositions, frameRects);

        const bounds = boundsOf([...relationRects.values(), ...regionRects.values()]);
        const boardWidth = Math.max(minBoardWidth, (bounds ? bounds.x + bounds.width : 0) + boardMargin);
        const boardHeight = Math.max(minBoardHeight, (bounds ? bounds.y + bounds.height : 0) + boardMargin);
        sizeLayer.style.width = `${boardWidth * zoom}px`;
        sizeLayer.style.height = `${boardHeight * zoom}px`;
        board.style.width = `${boardWidth}px`;
        board.style.height = `${boardHeight}px`;
        board.style.transform = `scale(${zoom})`;
        zoomValue.textContent = `${Math.round(zoom * 100)}%`;

        const focusKeys = current ? focusKeysOf(selectedKey, current.model) : new Set<string>();
        const relatedKeys = relatedKeysOf(allRelations, focusKeys);
        // 불이 들어온 카드(선택한 카드와 그 관계 카드)는 선이 지나가지 않는다.
        const litKeys = new Set([...focusKeys, ...relatedKeys.keys()]);
        const visibleRelations = showAllRelations
            ? allRelations
            : allRelations.filter((relation) => focusKeys.has(relation.from) || focusKeys.has(relation.to));

        renderRegions(regionRects);
        relations.render({
            relations: visibleRelations,
            rects: relationRects,
            cardRects,
            dragging: drag !== null,
            highlightKeys: focusKeys,
            blockingKeys: litKeys,
            width: boardWidth,
            height: boardHeight,
        });
        renderFrames(focusKeys, relatedKeys, frameRects);
        renderCards(focusKeys, relatedKeys, livePositions);

        relationsButton.classList.toggle("is-active", showAllRelations);
        relationsButton.setAttribute("aria-pressed", String(showAllRelations));
        indexingStatus.hidden = !current?.indexing;
    }

    async function requestRearrange() {
        const confirmed = options.confirmRearrange
            ? await options.confirmRearrange()
            : view.confirm("Rearrange all cards? Positions you set by hand are replaced.");
        if (confirmed && !destroyed) {
            rearrange();
        }
    }

    function rearrange() {
        positions = placeMissingCards(layoutCards(), {});
        emitLayout();
        render();

        const focusKey = selectedKey ?? topLeftKeyOf(positions);
        if (focusKey) {
            scrollToCard(focusKey);
        }
    }

    board.addEventListener("click", (event) => {
        if (event.target !== board || isBoardPanning(scroller)) {
            return;
        }
        select(null);
    });
    scroller.addEventListener("scroll", saveViewport);
    relationsButton.addEventListener("click", () => {
        showAllRelations = !showAllRelations;
        render();
    });
    rearrangeButton.addEventListener("click", () => {
        void requestRearrange();
    });
    zoomOutButton.addEventListener("click", () => setZoom(zoom - zoomStep));
    zoomInButton.addEventListener("click", () => setZoom(zoom + zoomStep));

    const detachViewport = attachBoardViewport({
        scroller,
        sizeLayer,
        board,
        getZoom: () => zoom,
        setZoom: (next) => setZoom(next),
    });

    render();

    return {
        element: root,
        load(document, layout = null) {
            const saved = layout ?? emptyCanvasLayout;
            drag = null;
            selectedKey = null;
            positions = { ...saved.positions };
            zoom = saved.viewport?.zoom ?? defaultZoom;
            applyDocument(document);
            arrangeCards({});
            render();
            scroller.scrollLeft = saved.viewport?.scrollLeft ?? 0;
            scroller.scrollTop = saved.viewport?.scrollTop ?? 0;
        },
        update(document) {
            if (!current) {
                this.load(document);
                return;
            }

            const carried = carryOverPositions(current, document, positions);
            applyDocument(document);
            arrangeCards(carried.positions);
            render();
        },
        getSelectedKey: () => selectedKey,
        focus(key) {
            selectedKey = key;
            render();
            if (key) {
                scrollToCard(key);
            }
        },
        getLayout,
        rearrange,
        destroy() {
            destroyed = true;
            if (viewportTimer !== null) {
                view.clearTimeout(viewportTimer);
            }
            tooltip.hide();
            detachViewport();
            for (const cardView of cardViews.values()) {
                cardView.detach();
            }
            for (const frameView of frameViews.values()) {
                frameView.detach();
            }
            for (const regionView of regionViews.values()) {
                regionView.detach();
            }
            root.remove();
        },
    };
}
