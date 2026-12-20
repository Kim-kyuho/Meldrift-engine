import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { getRelationPath } from "../dist/canvas/relation-path.js";
import {
    addDrawnRoute,
    createDrawnRoutes,
    routeGuidesOf,
    routeRelation,
} from "../dist/canvas/relation-route.js";

function lengthInside(path, rect) {
    let total = 0;
    for (let index = 0; index < path.length - 1; index += 1) {
        const start = path[index];
        const end = path[index + 1];
        if (start.x === end.x) {
            if (start.x > rect.x && start.x < rect.x + rect.width) {
                const top = Math.max(Math.min(start.y, end.y), rect.y);
                const bottom = Math.min(Math.max(start.y, end.y), rect.y + rect.height);
                total += Math.max(0, bottom - top);
            }
        } else if (start.y > rect.y && start.y < rect.y + rect.height) {
            const leftX = Math.max(Math.min(start.x, end.x), rect.x);
            const rightX = Math.min(Math.max(start.x, end.x), rect.x + rect.width);
            total += Math.max(0, rightX - leftX);
        }
    }
    return total;
}

const from = { x: 0, y: 0, width: 100, height: 32 };

const ends = { fromKey: "from", toKey: "to" };

const passing = (...cards) => ({ blocking: [], passable: cards });

// 묶음 안내를 받아 짧은 관계부터 차례로 찾는다.
function routeAll(routes) {
    const guides = routeGuidesOf(routes);
    const drawn = createDrawnRoutes();
    const cards = passing(...routes.flatMap((route) => [route.from, route.to]));
    const paths = new Map();
    for (const route of routes) {
        const path = routeRelation(route.from, route.to, route.ends, cards, drawn, guides.get(route.key));
        addDrawnRoute(drawn, path, route.ends);
        paths.set(route.key, path);
    }
    return paths;
}

function guideRouteOf(fromKey, fromRect, toKey, toRect) {
    return { key: `${fromKey}->${toKey}`, ends: { fromKey, toKey }, from: fromRect, to: toRect };
}

describe("routeRelation", () => {
    it("joins facing side midpoints with a straight line", () => {
        const to = { x: 300, y: 0, width: 100, height: 32 };

        expect(routeRelation(from, to, ends, passing(from, to), createDrawnRoutes())).toEqual([
            { x: 100, y: 16 },
            { x: 300, y: 16 },
        ]);
    });

    it("connects corners when that is shorter", () => {
        const to = { x: 200, y: 200, width: 100, height: 32 };

        const path = routeRelation(from, to, ends, passing(from, to), createDrawnRoutes());

        expect(path).toHaveLength(3);
        expect(path[0]).toEqual({ x: 100, y: 32 });
        expect(path[2]).toEqual({ x: 200, y: 200 });
    });

    it("crosses an unselected card when going around is long", () => {
        const to = { x: 400, y: 0, width: 100, height: 32 };
        const tall = { x: 150, y: -400, width: 200, height: 832 };

        expect(routeRelation(from, to, ends, passing(from, to, tall), createDrawnRoutes())).toEqual([
            { x: 100, y: 16 },
            { x: 400, y: 16 },
        ]);
    });

    it("goes around a selected card", () => {
        const to = { x: 400, y: 0, width: 100, height: 32 };
        const selected = { x: 200, y: -40, width: 80, height: 112 };

        const path = routeRelation(from, to, ends, { blocking: [selected], passable: [from, to] }, createDrawnRoutes());

        expect(lengthInside(path, selected)).toBe(0);
        expect(lengthInside(path, from)).toBe(0);
        expect(lengthInside(path, to)).toBe(0);
    });

    it("searches every card when nearby selected cards close the way", () => {
        const to = { x: 0, y: 400, width: 100, height: 32 };
        const wall = { x: -1000, y: 200, width: 1600, height: 32 };

        const path = routeRelation(from, to, ends, { blocking: [wall], passable: [from, to] }, createDrawnRoutes());

        expect(lengthInside(path, wall)).toBe(0);
        expect(path.at(-1)?.y).toBeGreaterThanOrEqual(400);
    });

    it("leaves a frame that holds the other endpoint", () => {
        const frame = { x: 0, y: 0, width: 400, height: 300 };
        const inner = { x: 100, y: 100, width: 100, height: 32 };

        const path = routeRelation(frame, inner, { fromKey: "frame", toKey: "inner" }, passing(inner), createDrawnRoutes());

        expect(lengthInside(path, inner)).toBe(0);
    });

    it("falls back to the side rule when every connection point is covered", () => {
        const to = { x: 300, y: 0, width: 100, height: 32 };
        const cover = { x: -50, y: -50, width: 200, height: 132 };

        const path = routeRelation(from, to, ends, { blocking: [cover], passable: [to] }, createDrawnRoutes());

        expect(path).toEqual(getRelationPath(from, to));
    });

    it("avoids a line from and to other cards", () => {
        const to = { x: 300, y: 0, width: 100, height: 32 };
        const otherEnds = { fromKey: "another", toKey: "other" };
        const drawn = createDrawnRoutes();
        const first = routeRelation(from, to, otherEnds, passing(from, to), drawn);
        addDrawnRoute(drawn, first, otherEnds);

        const second = routeRelation(from, to, ends, passing(from, to), drawn);

        expect(second[0]).not.toEqual(first[0]);
        expect(second.at(-1)).not.toEqual(first.at(-1));
        expect(second.every((point) => point.y !== 16)).toBe(true);
    });

    for (const [direction, firstEnds] of [
        ["going to", { fromKey: "another", toKey: "to" }],
        ["leaving", { fromKey: "from", toKey: "other" }],
    ]) {
        it(`lets lines ${direction} the same card run together`, () => {
            const to = { x: 300, y: 0, width: 100, height: 32 };
            const drawn = createDrawnRoutes();
            const first = routeRelation(from, to, firstEnds, passing(from, to), drawn);
            addDrawnRoute(drawn, first, firstEnds);

            expect(routeRelation(from, to, ends, passing(from, to), drawn)).toEqual(first);
        });
    }
});

describe("routeGuidesOf", () => {
    const single = { x: 600, y: 180, width: 100, height: 32 };
    const lefts = [0, 120, 240, 360].map((y) => ({ x: 0, y, width: 100, height: 32 }));

    it("merges lines from four cards on the left and splits them halfway", () => {
        const routes = lefts.map((left, index) => guideRouteOf(`left${index}`, left, "single", single));

        const paths = routeAll(routes);

        lefts.forEach((left, index) => {
            const y = left.y + 16;
            expect(paths.get(`left${index}->single`)).toEqual([
                { x: 100, y },
                { x: 350, y },
                { x: 350, y: 196 },
                { x: 600, y: 196 },
            ]);
        });
    });

    it("merges lines going out to four cards on the left and splits them halfway", () => {
        const routes = lefts.map((left, index) => guideRouteOf("single", single, `left${index}`, left));

        const paths = routeAll(routes);

        lefts.forEach((left, index) => {
            const y = left.y + 16;
            expect(paths.get(`single->left${index}`)).toEqual([
                { x: 600, y: 196 },
                { x: 350, y: 196 },
                { x: 350, y },
                { x: 100, y },
            ]);
        });
    });

    it("merges cards above into one trunk from the top side", () => {
        const below = { x: 200, y: 300, width: 120, height: 32 };
        const tops = [0, 200, 400].map((x) => ({ x, y: 0, width: 120, height: 32 }));
        const routes = tops.map((top, index) => guideRouteOf("below", below, `top${index}`, top));

        const paths = routeAll(routes);

        expect(paths.get("below->top0")).toEqual([
            { x: 260, y: 300 },
            { x: 260, y: 166 },
            { x: 60, y: 166 },
            { x: 60, y: 32 },
        ]);
        expect(paths.get("below->top1")).toEqual([
            { x: 260, y: 300 },
            { x: 260, y: 32 },
        ]);
        expect(paths.get("below->top2")).toEqual([
            { x: 260, y: 300 },
            { x: 260, y: 166 },
            { x: 460, y: 166 },
            { x: 460, y: 32 },
        ]);
    });

    it("merges only the larger group when lines come in and go out on the same side", () => {
        const routes = [
            guideRouteOf("left0", lefts[0], "single", single),
            guideRouteOf("left1", lefts[1], "single", single),
            guideRouteOf("single", single, "left2", lefts[2]),
        ];

        const guides = routeGuidesOf(routes);

        expect(guides.get("left0->single")?.to).not.toBeNull();
        expect(guides.get("left1->single")?.to).not.toBeNull();
        expect(guides.get("single->left2")?.from).toBeNull();
        expect(guides.get("single->left2")?.to).toBeNull();
    });

    it("splits a near card and far cards at their own middles", () => {
        const near = { x: 460, y: 120, width: 100, height: 32 };
        const fars = [lefts[2], lefts[3]];
        const routes = [
            guideRouteOf("near", near, "single", single),
            guideRouteOf("far0", fars[0], "single", single),
            guideRouteOf("far1", fars[1], "single", single),
        ];

        const paths = routeAll(routes);

        expect(paths.get("near->single")).toEqual([
            { x: 560, y: 136 },
            { x: 580, y: 136 },
            { x: 580, y: 196 },
            { x: 600, y: 196 },
        ]);
        expect(paths.get("far0->single")?.[1]).toEqual({ x: 350, y: 256 });
        expect(paths.get("far1->single")?.[1]).toEqual({ x: 350, y: 376 });
    });

    it("bends a lone line halfway between its cards", () => {
        const to = { x: 600, y: 300, width: 100, height: 32 };

        const paths = routeAll([guideRouteOf("from", from, "to", to)]);

        expect(paths.get("from->to")).toEqual([
            { x: 100, y: 32 },
            { x: 350, y: 32 },
            { x: 350, y: 300 },
            { x: 600, y: 300 },
        ]);
    });
});
