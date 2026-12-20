import {
    effectDepsLabelOf,
    exportedKeysOf,
    type CodeExport,
    type CodeModel,
    type CodeObject,
    type CodeObjectKind,
    type ImporterLink,
} from "./code-objects.js";

export type CardPosition = {
    x: number;
    y: number;
};

export type CardRect = CardPosition & {
    width: number;
    height: number;
};

export type ViewportState = {
    zoom: number;
    scrollLeft: number;
    scrollTop: number;
};

export type CanvasLayout = {
    positions: Record<string, CardPosition>;
    viewport: ViewportState | null;
};

export type LayoutCardKind = CodeObjectKind | "export" | "importer";

export type CanvasRegionKind = "import" | "internal" | "export";

export type LayoutCard = {
    key: string;
    kind: LayoutCardKind;
    badge: string;
    label: string;
    rows: string[];
    exported: boolean;
    frameKey: string | null;
};

type CardSize = Pick<LayoutCard, "kind" | "badge" | "label" | "rows" | "exported">;

export const emptyCanvasLayout: CanvasLayout = {
    positions: {},
    viewport: null,
};

export const cardHeight = 32;
export const cardRowHeight = 18;
const framePadding = 20;
export const frameHeaderHeight = 30;
const regionPadding = 24;
export const regionHeaderHeight = 36;
export const canvasRegionKinds: CanvasRegionKind[] = ["import", "internal", "export"];

const canvasMargin = 80;
const cardGap = 16;
const columnGap = 160;
const regionGap = 120;
const regionStep = regionGap + regionPadding * 2;
const mainAreaWidth = 1600;
const frameContentWidth = 760;
const minCardWidth = 72;
const maxCardRows = 12;
const cardRowsPadding = 6;
const cardPaddingWidth = 26;
const cardIconWidth = 22;
const labelFontSize = 13;
const badgeFontSize = 10;
const rowFontSize = 12;
const badgeExtraWidth = 16;
const exportBadgeWidth = 52;
const importerBadge = "imported by";
const maxLabelWidth = 160;
const ellipsis = "…";
const fullWidthCharPattern = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{10000}-\u{10ffff}]/u;
const extraWideCharPattern = /[mwMW@%…]/;
const wideCharPattern = /[A-HK-Z&]/;
const narrowCharPattern = /[ijlftrI.,:;'"!|()[\]{} ]/;
const fullWidthCharEm = 1;
const extraWideCharEm = 0.95;
const wideCharEm = 0.72;
const narrowCharEm = 0.4;
const normalCharEm = 0.6;
const monospaceCharEm = 0.61;

function cardBadgeOf(object: CodeObject): string {
    if (object.kind === "import" && object.detail === "export") {
        return "re-export";
    }
    return object.detail;
}

function cardLabelOf(object: CodeObject): string {
    if (object.kind === "effect" && object.effectDeps) {
        return effectDepsLabelOf(object.effectDeps);
    }
    if (object.kind === "return") {
        return "";
    }
    if (object.kind === "state" && object.name === object.detail && object.aliases.length > 0) {
        return `{ ${object.aliases.join(", ")} }`;
    }
    return object.name;
}

function cardRowsOf(object: CodeObject): string[] {
    const items = object.returnItems ?? [];
    if (items.length <= maxCardRows) {
        return items;
    }
    return [...items.slice(0, maxCardRows - 1), `+${items.length - maxCardRows + 1} more`];
}

function hasCardIcon(kind: LayoutCardKind): boolean {
    return kind === "import" || kind === "importer";
}

export function regionOf(kind: LayoutCardKind): CanvasRegionKind {
    if (kind === "import") {
        return "import";
    }
    if (kind === "export" || kind === "importer") {
        return "export";
    }
    return "internal";
}

function isColumnKind(kind: LayoutCardKind): boolean {
    return kind === "import" || kind === "export" || kind === "importer";
}

function charEmOf(char: string): number {
    if (fullWidthCharPattern.test(char)) {
        return fullWidthCharEm;
    }
    if (extraWideCharPattern.test(char)) {
        return extraWideCharEm;
    }
    if (wideCharPattern.test(char)) {
        return wideCharEm;
    }
    if (narrowCharPattern.test(char)) {
        return narrowCharEm;
    }
    return normalCharEm;
}

function textWidthOf(text: string, fontSize: number): number {
    let em = 0;
    for (const char of text) {
        em += charEmOf(char);
    }
    return em * fontSize;
}

function monospaceWidthOf(text: string, fontSize: number): number {
    let em = 0;
    for (const char of text) {
        em += fullWidthCharPattern.test(char) ? fullWidthCharEm : monospaceCharEm;
    }
    return em * fontSize;
}

export function labelPartsOf(label: string): string[] {
    const parts: string[] = [];
    let start = 0;

    while (start < label.length) {
        const comma = label.indexOf(",", start);
        if (comma === -1) {
            parts.push(label.slice(start));
            break;
        }

        let end = comma + 1;
        while (end < label.length && label[end].trim() === "") {
            end += 1;
        }
        parts.push(label.slice(start, end));
        start = end;
    }

    return parts;
}

function closingBracketOf(label: string): string {
    let start = label.length - 1;
    const bracket = label[start];
    if (bracket !== ")" && bracket !== "]" && bracket !== "}") {
        return "";
    }

    while (start > 0 && label[start - 1].trim() === "") {
        start -= 1;
    }
    return label.slice(start);
}

export function shortenLabel(label: string): string {
    const parts = labelPartsOf(label);
    if (parts.length < 2 || textWidthOf(label, labelFontSize) <= maxLabelWidth) {
        return label;
    }

    const closing = closingBracketOf(label);
    let shortened = parts[0];

    for (const part of parts.slice(1)) {
        if (textWidthOf(`${shortened}${part}${ellipsis}${closing}`, labelFontSize) > maxLabelWidth) {
            break;
        }
        shortened += part;
    }

    return `${shortened}${ellipsis}${closing}`;
}

export function cardWidthOf(card: CardSize): number {
    let headerWidth = textWidthOf(shortenLabel(card.label), labelFontSize);

    if (card.badge) {
        headerWidth += textWidthOf(card.badge, badgeFontSize) + badgeExtraWidth;
    }
    if (card.exported) {
        headerWidth += exportBadgeWidth;
    }
    if (hasCardIcon(card.kind)) {
        headerWidth += cardIconWidth;
    }

    const rowsWidth = card.rows.reduce((width, row) => Math.max(width, monospaceWidthOf(row, rowFontSize)), 0);
    const width = Math.ceil(Math.max(headerWidth, rowsWidth) + cardPaddingWidth);
    return Math.max(minCardWidth, width);
}

export function cardHeightOf(card: Pick<LayoutCard, "rows">): number {
    if (card.rows.length === 0) {
        return cardHeight;
    }
    return cardHeight + card.rows.length * cardRowHeight + cardRowsPadding;
}

export function layoutCardsOf(model: CodeModel, importers: ImporterLink[]): LayoutCard[] {
    const exportedKeys = exportedKeysOf(model);
    const cards: LayoutCard[] = model.objects
        .filter((object) => object.kind !== "frame")
        .map((object) => ({
            key: object.key,
            kind: object.kind,
            badge: cardBadgeOf(object),
            label: cardLabelOf(object),
            rows: cardRowsOf(object),
            exported: object.kind !== "import" && exportedKeys.has(object.key),
            frameKey: object.frameKey,
        }));

    for (const item of model.exports) {
        cards.push({
            key: item.key,
            kind: "export",
            badge: item.detail,
            label: item.label,
            rows: [],
            exported: false,
            frameKey: null,
        });
    }

    for (const importer of importers) {
        cards.push({
            key: importer.key,
            kind: "importer",
            badge: importerBadge,
            label: importer.label,
            rows: [],
            exported: false,
            frameKey: null,
        });
    }

    return cards;
}

export function cardRectOf(card: LayoutCard, position: CardPosition): CardRect {
    return {
        x: position.x,
        y: position.y,
        width: cardWidthOf(card),
        height: cardHeightOf(card),
    };
}

export function boundsOf(rects: CardRect[]): CardRect | null {
    if (rects.length === 0) {
        return null;
    }

    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    for (const rect of rects) {
        left = Math.min(left, rect.x);
        top = Math.min(top, rect.y);
        right = Math.max(right, rect.x + rect.width);
        bottom = Math.max(bottom, rect.y + rect.height);
    }

    return {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    };
}

function frameRectFromContent(contentBounds: CardRect): CardRect {
    return {
        x: contentBounds.x - framePadding,
        y: contentBounds.y - framePadding - frameHeaderHeight,
        width: contentBounds.width + framePadding * 2,
        height: contentBounds.height + framePadding * 2 + frameHeaderHeight,
    };
}

export function frameRectsOf(cards: LayoutCard[], positions: Record<string, CardPosition>): Map<string, CardRect> {
    const childRects = new Map<string, CardRect[]>();

    for (const card of cards) {
        const position = positions[card.key];
        if (!card.frameKey || !position) {
            continue;
        }

        const rects = childRects.get(card.frameKey) ?? [];
        rects.push(cardRectOf(card, position));
        childRects.set(card.frameKey, rects);
    }

    const frameRects = new Map<string, CardRect>();
    for (const [frameKey, rects] of childRects) {
        const bounds = boundsOf(rects);
        if (bounds) {
            frameRects.set(frameKey, frameRectFromContent(bounds));
        }
    }

    return frameRects;
}

function regionRectFromContent(contentBounds: CardRect): CardRect {
    return {
        x: contentBounds.x - regionPadding,
        y: contentBounds.y - regionPadding - regionHeaderHeight,
        width: contentBounds.width + regionPadding * 2,
        height: contentBounds.height + regionPadding * 2 + regionHeaderHeight,
    };
}

export function regionRectsOf(
    cards: LayoutCard[],
    positions: Record<string, CardPosition>,
    frameRects: Map<string, CardRect>,
): Map<CanvasRegionKind, CardRect> {
    const contentRects = new Map<CanvasRegionKind, CardRect[]>();
    const addRect = (region: CanvasRegionKind, rect: CardRect) => {
        const rects = contentRects.get(region) ?? [];
        rects.push(rect);
        contentRects.set(region, rects);
    };

    for (const card of cards) {
        const position = positions[card.key];
        if (position) {
            addRect(regionOf(card.kind), cardRectOf(card, position));
        }
    }
    for (const rect of frameRects.values()) {
        addRect("internal", rect);
    }

    const regionRects = new Map<CanvasRegionKind, CardRect>();
    for (const region of canvasRegionKinds) {
        const bounds = boundsOf(contentRects.get(region) ?? []);
        if (bounds) {
            regionRects.set(region, regionRectFromContent(bounds));
        }
    }

    return regionRects;
}

function rectsOverlap(left: CardRect, right: CardRect, gap: number): boolean {
    return left.x < right.x + right.width + gap &&
        right.x < left.x + left.width + gap &&
        left.y < right.y + right.height + gap &&
        right.y < left.y + left.height + gap;
}

type RowPlacement = {
    positions: Record<string, CardPosition>;
    width: number;
    height: number;
};

function placeInRows(cards: LayoutCard[], left: number, top: number, maxWidth: number): RowPlacement {
    const positions: Record<string, CardPosition> = {};
    let x = left;
    let y = top;
    let width = 0;
    let rowHeight = 0;

    for (const card of cards) {
        const cardWidth = cardWidthOf(card);

        if (x > left && x + cardWidth > left + maxWidth) {
            x = left;
            y += rowHeight + cardGap;
            rowHeight = 0;
        }

        positions[card.key] = { x, y };
        width = Math.max(width, x + cardWidth - left);
        rowHeight = Math.max(rowHeight, cardHeightOf(card));
        x += cardWidth + cardGap;
    }

    return {
        positions,
        width,
        height: cards.length > 0 ? y + rowHeight - top : 0,
    };
}

function placeInColumn(cards: LayoutCard[], left: number, top: number, gap = cardGap / 2): RowPlacement {
    const positions: Record<string, CardPosition> = {};
    let width = 0;
    let y = top;

    for (const card of cards) {
        positions[card.key] = { x: left, y };
        width = Math.max(width, cardWidthOf(card));
        y += cardHeightOf(card) + gap;
    }

    return {
        positions,
        width,
        height: cards.length > 0 ? y - gap - top : 0,
    };
}

const frameRowOrder: CodeObjectKind[] = ["prop", "state", "function", "constant", "entity", "effect", "return"];

function placeFrameContent(children: LayoutCard[], left: number, top: number): RowPlacement {
    const positions: Record<string, CardPosition> = {};
    let y = top;
    let width = 0;

    for (const kind of frameRowOrder) {
        const rowCards = children.filter((child) => child.kind === kind);
        if (rowCards.length === 0) {
            continue;
        }

        const rows = placeInRows(rowCards, left, y, frameContentWidth);
        Object.assign(positions, rows.positions);
        width = Math.max(width, rows.width);
        y += rows.height + cardGap;
    }

    return {
        positions,
        width,
        height: Math.max(0, y - cardGap - top),
    };
}

type FlowBlock = {
    width: number;
    height: number;
    place: (left: number, top: number) => Record<string, CardPosition>;
};

function createInitialLayout(cards: LayoutCard[]): Record<string, CardPosition> {
    const positions: Record<string, CardPosition> = {};
    const imports = cards.filter((card) => card.kind === "import");
    const exports = cards.filter((card) => card.kind === "export");
    const importers = cards.filter((card) => card.kind === "importer");
    const moduleValues = cards.filter((card) => {
        return card.frameKey === null && (card.kind === "entity" || card.kind === "constant" || card.kind === "state");
    });
    const contentTop = canvasMargin + regionHeaderHeight + regionPadding;

    let mainLeft = canvasMargin + regionPadding;
    if (imports.length > 0) {
        const importColumn = placeInColumn(imports, mainLeft, contentTop);
        Object.assign(positions, importColumn.positions);
        mainLeft += importColumn.width + regionStep;
    }

    const valueRows = placeInRows(moduleValues, mainLeft, contentTop, mainAreaWidth);
    Object.assign(positions, valueRows.positions);

    const blocks: FlowBlock[] = [];
    const placedFrames = new Set<string>();

    for (const card of cards) {
        if (card.frameKey === null && card.kind === "function") {
            blocks.push({
                width: cardWidthOf(card),
                height: cardHeightOf(card),
                place: (left, top) => ({ [card.key]: { x: left, y: top } }),
            });
            continue;
        }

        if (card.frameKey === null || placedFrames.has(card.frameKey)) {
            continue;
        }

        const frameKey = card.frameKey;
        placedFrames.add(frameKey);

        const children = cards.filter((child) => child.frameKey === frameKey);
        const content = placeFrameContent(children, 0, 0);
        blocks.push({
            width: content.width + framePadding * 2,
            height: content.height + framePadding * 2 + frameHeaderHeight,
            place: (left, top) => placeFrameContent(children, left + framePadding, top + frameHeaderHeight + framePadding).positions,
        });
    }

    const flowTop = moduleValues.length > 0 ? contentTop + valueRows.height + columnGap / 2 : contentTop;
    let x = mainLeft;
    let y = flowTop;
    let rowHeight = 0;
    let mainRight = mainLeft + valueRows.width;

    for (const block of blocks) {
        if (x > mainLeft && x + block.width > mainLeft + mainAreaWidth) {
            x = mainLeft;
            y += rowHeight + columnGap / 2;
            rowHeight = 0;
        }

        Object.assign(positions, block.place(x, y));
        mainRight = Math.max(mainRight, x + block.width);
        rowHeight = Math.max(rowHeight, block.height);
        x += block.width + columnGap / 2;
    }

    const hasInternal = moduleValues.length > 0 || blocks.length > 0;
    const exportLeft = hasInternal ? mainRight + regionStep : mainLeft;
    const exportColumn = placeInColumn(exports, exportLeft, contentTop);
    Object.assign(positions, exportColumn.positions);

    const importerLeft = exports.length > 0 ? exportLeft + exportColumn.width + columnGap / 2 : exportLeft;
    Object.assign(positions, placeInColumn(importers, importerLeft, contentTop).positions);

    return positions;
}

type Obstacle = {
    rect: CardRect;
    frameKey: string | null;
};

function isFreeAt(card: LayoutCard, position: CardPosition, obstacles: Obstacle[]): boolean {
    const rect = cardRectOf(card, position);
    return obstacles.every((obstacle) => {
        if (obstacle.frameKey !== null && obstacle.frameKey === card.frameKey) {
            return true;
        }
        return !rectsOverlap(rect, obstacle.rect, cardGap);
    });
}

function findFreePosition(
    card: LayoutCard,
    anchor: CardRect | null,
    obstacles: Obstacle[],
    fallbackTop: number,
): CardPosition {
    const isFree = (x: number, y: number) => isFreeAt(card, { x, y }, obstacles);

    if (anchor) {
        const right = anchor.x + anchor.width + cardGap;
        if (isFree(right, anchor.y)) {
            return { x: right, y: anchor.y };
        }

        for (let row = 1; row <= 40; row += 1) {
            const y = anchor.y + row * (cardHeight + cardGap);
            for (let column = 0; column <= 6; column += 1) {
                const x = anchor.x + column * (minCardWidth + cardGap);
                if (isFree(x, y)) {
                    return { x, y };
                }
            }
        }
    }

    return {
        x: anchor?.x ?? canvasMargin,
        y: fallbackTop,
    };
}

function isBeforeInReadingOrder(position: CardPosition, other: CardPosition): boolean {
    if (position.y !== other.y) {
        return position.y < other.y;
    }
    return position.x < other.x;
}

export function topLeftKeyOf(positions: Record<string, CardPosition>): string | null {
    let foundKey: string | null = null;

    for (const [key, position] of Object.entries(positions)) {
        if (foundKey === null || isBeforeInReadingOrder(position, positions[foundKey])) {
            foundKey = key;
        }
    }

    return foundKey;
}

export function placeMissingCards(
    cards: LayoutCard[],
    positions: Record<string, CardPosition>,
): Record<string, CardPosition> {
    const missing = cards.filter((card) => !positions[card.key]);
    if (missing.length === 0) {
        return {};
    }

    const hasPlacedCard = cards.some((card) => positions[card.key]);
    if (!hasPlacedCard) {
        return createInitialLayout(cards);
    }

    const placed: Record<string, CardPosition> = { ...positions };
    const added: Record<string, CardPosition> = {};
    const cardByKey = new Map(cards.map((card) => [card.key, card]));

    const rectOf = (key: string): CardRect | null => {
        const card = cardByKey.get(key);
        const position = placed[key];
        if (!card || !position) {
            return null;
        }
        return cardRectOf(card, position);
    };

    const obstaclesOf = (): Obstacle[] => {
        const obstacles: Obstacle[] = [];
        for (const card of cards) {
            const rect = rectOf(card.key);
            if (rect) {
                obstacles.push({ rect, frameKey: null });
            }
        }
        for (const [frameKey, rect] of frameRectsOf(cards, placed)) {
            obstacles.push({ rect, frameKey });
        }
        return obstacles;
    };

    for (const card of missing) {
        const index = cards.indexOf(card);
        const placedRects = cards
            .map((other) => rectOf(other.key))
            .filter((rect): rect is CardRect => rect !== null);
        const allBounds = boundsOf(placedRects);
        const fallbackTop = allBounds ? allBounds.y + allBounds.height + columnGap / 2 : canvasMargin;

        let anchor: CardRect | null = null;

        if (isColumnKind(card.kind)) {
            const sameColumn = cards
                .filter((other) => other.kind === card.kind)
                .map((other) => rectOf(other.key))
                .filter((rect): rect is CardRect => rect !== null);
            const columnBounds = boundsOf(sameColumn);

            if (columnBounds) {
                anchor = {
                    x: columnBounds.x,
                    y: columnBounds.y + columnBounds.height - cardHeight,
                    width: 0,
                    height: cardHeight,
                };
            } else if (allBounds) {
                const x = card.kind === "import"
                    ? Math.max(canvasMargin, allBounds.x - regionStep - cardWidthOf(card))
                    : allBounds.x + allBounds.width + regionStep;
                anchor = { x, y: allBounds.y - cardHeight - cardGap, width: 0, height: cardHeight };
            }
        } else {
            for (let previous = index - 1; previous >= 0; previous -= 1) {
                const other = cards[previous];
                if (isColumnKind(other.kind)) {
                    continue;
                }
                if (card.frameKey !== null && other.frameKey !== card.frameKey) {
                    continue;
                }
                anchor = rectOf(other.key);
                if (anchor) {
                    break;
                }
            }
        }

        const position = findFreePosition(card, anchor, obstaclesOf(), fallbackTop);
        placed[card.key] = position;
        added[card.key] = position;
    }

    return added;
}

type ModelText = {
    text: string;
    model: CodeModel;
};

export type CarriedPositions = {
    positions: Record<string, CardPosition>;
    renamed: Record<string, string>;
};

function bodySignature(text: string, object: CodeObject): string {
    const body = text.slice(object.range.start, object.range.end);
    return body.split(object.name).join("\u0000").replace(/\s+/g, "");
}

function carryOverObjectPositions(
    previous: ModelText,
    next: ModelText,
    positions: Record<string, CardPosition>,
    carried: CarriedPositions,
) {
    const nextKeys = new Set(next.model.objects.map((object) => object.key));
    const removed = previous.model.objects.filter((object) => {
        return object.kind !== "frame" &&
            !nextKeys.has(object.key) &&
            !carried.renamed[object.key] &&
            positions[object.key];
    });

    if (removed.length === 0) {
        return;
    }

    const removedSignatures = new Map<string, CodeObject>();
    for (const object of removed) {
        removedSignatures.set(`${object.kind}:${bodySignature(previous.text, object)}`, object);
    }

    const usedKeys = new Set<string>();

    for (const object of next.model.objects) {
        if (object.kind === "frame" || positions[object.key] || carried.positions[object.key]) {
            continue;
        }

        const source = removedSignatures.get(`${object.kind}:${bodySignature(next.text, object)}`);
        if (source && !usedKeys.has(source.key)) {
            carried.positions[object.key] = positions[source.key];
            carried.renamed[source.key] = object.key;
            usedKeys.add(source.key);
        }
    }
}

function carryOverExportPositions(
    previous: ModelText,
    next: ModelText,
    positions: Record<string, CardPosition>,
    carried: CarriedPositions,
) {
    const nextKeys = new Set(next.model.exports.map((item) => item.key));
    const removed = previous.model.exports.filter((item) => !nextKeys.has(item.key) && positions[item.key]);
    const previousTargets = new Set(previous.model.exports.map((item) => item.targetKey));
    const nextObjectKeys = new Set(next.model.objects.map((object) => object.key));
    const usedKeys = new Set<string>();

    const isSameExport = (candidate: CodeExport, item: CodeExport, targetKey: string) => {
        if (!candidate.targetKey || usedKeys.has(candidate.key)) {
            return false;
        }

        const renamedTarget = carried.renamed[candidate.targetKey];
        if (renamedTarget) {
            return renamedTarget === targetKey;
        }
        if (candidate.targetKey === targetKey) {
            return true;
        }
        return candidate.detail === item.detail &&
            !nextObjectKeys.has(candidate.targetKey) &&
            !previousTargets.has(targetKey);
    };

    for (const item of next.model.exports) {
        const targetKey = item.targetKey;
        if (positions[item.key] || !targetKey) {
            continue;
        }

        const source = removed.find((candidate) => isSameExport(candidate, item, targetKey));

        if (source) {
            carried.positions[item.key] = positions[source.key];
            carried.renamed[source.key] = item.key;
            usedKeys.add(source.key);
        }
    }
}

export function carryOverPositions(
    previous: ModelText,
    next: ModelText,
    positions: Record<string, CardPosition>,
): CarriedPositions {
    const carried: CarriedPositions = {
        positions: {},
        renamed: {},
    };

    carryOverObjectPositions(previous, next, positions, carried);
    carryOverExportPositions(previous, next, positions, carried);
    return carried;
}
