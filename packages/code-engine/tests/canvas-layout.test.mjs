import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { extractTypeScriptExports } from "../dist/languages/typescript/typescript-exports.js";
import { extractTypeScriptObjects } from "../dist/languages/typescript/typescript-objects.js";
import {
    cardRectOf,
    cardWidthOf,
    carryOverPositions,
    frameRectsOf,
    labelPartsOf,
    layoutCardsOf,
    placeMissingCards,
    regionRectsOf,
    shortenLabel,
    topLeftKeyOf,
} from "../dist/model/canvas-layout.js";

const fileName = "board.tsx";

const modelOf = (text) => {
    const objects = extractTypeScriptObjects(text, fileName);
    return {
        objects,
        exports: extractTypeScriptExports(text, fileName, objects),
        relations: [],
    };
};

const importer = {
    key: "importer:src/App.tsx",
    path: "/src/App.tsx",
    label: "App.tsx",
    names: ["BoardView"],
    targets: ["export:BoardView"],
};

const overlaps = (left, right) => {
    return left.x < right.x + right.width &&
        right.x < left.x + left.width &&
        left.y < right.y + right.height &&
        right.y < left.y + left.height;
};

const source = `import { useState } from "react";

const limit = 3;

export function BoardView() {
    const [count, setCount] = useState(0);

    const handleSave = () => {
        setCount(count + limit);
    };

    return null;
}

function helper() {
    return limit;
}
`;

describe("cardWidthOf", () => {
    const card = { kind: "function", badge: "method", label: "handleToggleSelectionMode", rows: [], exported: false };

    it("fits the whole label without a width cap", () => {
        const longLabel = `${card.label}AndKeepEveryNameVisibleOnTheCanvas`;
        expect(cardWidthOf({ ...card, label: longLabel })).toBeGreaterThan(360);
        expect(cardWidthOf({ ...card, label: longLabel })).toBeGreaterThan(cardWidthOf(card));
    });

    it("gives wide characters more room", () => {
        expect(cardWidthOf({ ...card, label: "mmmmmmmmmm" })).toBeGreaterThan(cardWidthOf({ ...card, label: "iiiiiiiiii" }));
        expect(cardWidthOf({ ...card, label: "선택한카드목록" })).toBeGreaterThan(cardWidthOf({ ...card, label: "selectc" }));
    });
});

describe("labelPartsOf", () => {
    it("쉼표와 바로 뒤 공백을 앞 조각에 보존한다", () => {
        expect(labelPartsOf("items,\tcount,\u00a0limit,\n")).toEqual(["items,\t", "count,\u00a0", "limit,\n"]);
    });

    it("연속 쉼표와 단일 라벨을 빈 조각 없이 유지한다", () => {
        expect(labelPartsOf("first,, last")).toEqual(["first,", ", ", "last"]);
        expect(labelPartsOf("  BoardView  ")).toEqual(["  BoardView  "]);
        expect(labelPartsOf("")).toEqual([]);
    });
});

describe("shortenLabel", () => {
    const names = ["boardList", "createBoardOpen", "setCreateBoardOpen", "editBoardOpen", "setEditBoardOpen", "boardListMessage"];

    it("cuts a long list at a separator and keeps the closing bracket", () => {
        const label = `{ ${names.join(", ")} }`;
        const shortened = shortenLabel(label);

        expect(shortened.endsWith(", … }")).toBe(true);
        expect(label.startsWith(shortened.slice(0, -"… }".length))).toBe(true);
        expect(cardWidthOf({ kind: "state", badge: "useBoardList", label, rows: [], exported: false })).toBeLessThan(420);

        const parameters = `carryReduce0(long[]${",long".repeat(24)})`;
        expect(shortenLabel(parameters).startsWith("carryReduce0(long[],")).toBe(true);
        expect(shortenLabel(parameters).endsWith(",…)")).toBe(true);
        expect(shortenLabel(names.join(", ")).endsWith(", …")).toBe(true);
    });

    it("keeps short lists and single names whole", () => {
        expect(shortenLabel("menuOpen, zoom")).toBe("menuOpen, zoom");

        const longName = "handleToggleSelectionModeAndKeepEveryNameVisibleOnTheCanvas";
        expect(shortenLabel(longName)).toBe(longName);
    });

    it("라벨 끝의 닫는 괄호와 앞 공백만 보존한다", () => {
        const label = names.join(", ");
        for (const bracket of [")", "]", "}"]) {
            expect(shortenLabel(`${label}\t${bracket}`).endsWith(`, …\t${bracket}`)).toBe(true);
            expect(shortenLabel(`${label}${bracket} `).endsWith(", …")).toBe(true);
        }
    });
});

describe("placeMissingCards", () => {
    it("places every card without overlap on the first layout", () => {
        const cards = layoutCardsOf(modelOf(source), []);
        const positions = placeMissingCards(cards, {});
        const rects = cards.map((card) => cardRectOf(card, positions[card.key]));

        expect(Object.keys(positions).sort()).toEqual(cards.map((card) => card.key).sort());
        for (let index = 0; index < rects.length; index += 1) {
            for (let other = index + 1; other < rects.length; other += 1) {
                expect(overlaps(rects[index], rects[other])).toBe(false);
            }
        }
    });

    it("puts import, internal and export cards in separate regions from left to right", () => {
        const cards = layoutCardsOf(modelOf(source), [importer]);
        const positions = placeMissingCards(cards, {});
        const regions = regionRectsOf(cards, positions, frameRectsOf(cards, positions));
        const importRegion = regions.get("import") ;
        const internalRegion = regions.get("internal") ;
        const exportRegion = regions.get("export") ;

        expect(importRegion.x + importRegion.width).toBeLessThan(internalRegion.x);
        expect(internalRegion.x + internalRegion.width).toBeLessThan(exportRegion.x);
        expect(positions["export:BoardView"].x).toBeLessThan(positions[importer.key].x);
        expect(Math.min(importRegion.y, internalRegion.y, exportRegion.y)).toBeGreaterThanOrEqual(0);
    });

    it("keeps placed cards and adds only the new card", () => {
        const before = layoutCardsOf(modelOf(source), []);
        const positions = placeMissingCards(before, {});
        const nextSource = source.replace("function helper()", "function format() {\n    return 1;\n}\n\nfunction helper()");
        const after = layoutCardsOf(modelOf(nextSource), []);

        const added = placeMissingCards(after, positions);

        expect(Object.keys(added)).toEqual(["format"]);
        const addedRect = cardRectOf(after.find((card) => card.key === "format") , added.format);
        for (const card of before) {
            expect(overlaps(addedRect, cardRectOf(card, positions[card.key]))).toBe(false);
        }
    });
});

describe("topLeftKeyOf", () => {
    it("finds the first card in reading order", () => {
        expect(topLeftKeyOf({ b: { x: 300, y: 100 }, a: { x: 100, y: 100 }, c: { x: 0, y: 200 } })).toBe("a");
        expect(topLeftKeyOf({})).toBeNull();
    });

    it("finds an import card after a fresh layout", () => {
        const cards = layoutCardsOf(modelOf(source), [importer]);
        const key = topLeftKeyOf(placeMissingCards(cards, {}));
        expect(cards.find((card) => card.key === key)?.kind).toBe("import");
    });
});

describe("carryOverPositions", () => {
    const positions = {
        helper: { x: 400, y: 300 },
        "BoardView.handleSave": { x: 120, y: 200 },
    };

    it("moves a renamed card's position to its new key", () => {
        const nextSource = source.replace("function helper()", "function readLimit()");
        const carried = carryOverPositions(
            { text: source, model: modelOf(source) },
            { text: nextSource, model: modelOf(nextSource) },
            positions,
        );

        expect(carried.positions.readLimit).toEqual({ x: 400, y: 300 });
        expect(carried.renamed).toEqual({ helper: "readLimit" });
    });

    it("moves an export card's position when the exported card is renamed", () => {
        const nextSource = source.replace("export function BoardView()", "export function BoardPage()");
        const carried = carryOverPositions(
            { text: source, model: modelOf(source) },
            { text: nextSource, model: modelOf(nextSource) },
            { ...positions, "export:BoardView": { x: 900, y: 140 } },
        );

        expect(carried.positions["export:BoardPage"]).toEqual({ x: 900, y: 140 });
        expect(carried.renamed["export:BoardView"]).toBe("export:BoardPage");
    });
});
