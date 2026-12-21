import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { spreadOverlappingRoutes } from "../dist/canvas/relation-spread.js";

const box = (x, y) => ({ x: x - 10, y, width: 20, height: 20 });

function routeOf(path, fromKey, toKey) {
    const first = path[0];
    const last = path[path.length - 1];
    return { path, from: box(first.x, first.y - 20), to: box(last.x, last.y), ends: { fromKey, toKey } };
}

const upThenDown = [
    { x: 0, y: 0 },
    { x: 0, y: 50 },
    { x: 200, y: 50 },
    { x: 200, y: 100 },
];

const shiftedUpThenDown = [
    { x: 50, y: 0 },
    { x: 50, y: 50 },
    { x: 250, y: 50 },
    { x: 250, y: 100 },
];

describe("spreadOverlappingRoutes", () => {
    it("puts overlapping middle segments side by side without crossing", () => {
        const routes = new Map([
            ["first", routeOf(upThenDown, "a", "b")],
            ["second", routeOf(shiftedUpThenDown, "c", "d")],
        ]);

        const spread = spreadOverlappingRoutes(routes, []);

        expect(spread.get("first")).toEqual([
            { x: 0, y: 0 },
            { x: 0, y: 53 },
            { x: 200, y: 53 },
            { x: 200, y: 100 },
        ]);
        expect(spread.get("second")).toEqual([
            { x: 50, y: 0 },
            { x: 50, y: 47 },
            { x: 250, y: 47 },
            { x: 250, y: 100 },
        ]);
    });

    it("keeps lines going to the same card together", () => {
        const routes = new Map([
            ["first", routeOf(upThenDown, "a", "same")],
            ["second", routeOf(shiftedUpThenDown, "c", "same")],
        ]);

        const spread = spreadOverlappingRoutes(routes, []);

        expect(spread.get("first")).toEqual(upThenDown);
        expect(spread.get("second")).toEqual(shiftedUpThenDown);
    });

    it("keeps lines leaving the same card together", () => {
        const routes = new Map([
            ["first", routeOf(upThenDown, "same", "b")],
            ["second", routeOf(shiftedUpThenDown, "same", "d")],
        ]);

        const spread = spreadOverlappingRoutes(routes, []);

        expect(spread.get("first")).toEqual(upThenDown);
        expect(spread.get("second")).toEqual(shiftedUpThenDown);
    });

    it("does not move a segment attached to a connection point", () => {
        const straight = [
            { x: 0, y: 50 },
            { x: 200, y: 50 },
        ];
        const sideways = {
            path: straight,
            from: { x: -20, y: 40, width: 20, height: 20 },
            to: { x: 200, y: 40, width: 20, height: 20 },
            ends: { fromKey: "a", toKey: "b" },
        };
        const routes = new Map([
            ["straight", sideways],
            ["second", routeOf(shiftedUpThenDown, "c", "d")],
        ]);

        const spread = spreadOverlappingRoutes(routes, []);

        expect(spread.get("straight")).toEqual(straight);
        expect(spread.get("second")?.[1]).toEqual({ x: 50, y: 44 });
        expect(spread.get("second")?.[2]).toEqual({ x: 250, y: 44 });
    });

    it("leaves lines in place when a selected card leaves no room", () => {
        const routes = new Map([
            ["first", routeOf(upThenDown, "a", "b")],
            ["second", routeOf(shiftedUpThenDown, "c", "d")],
        ]);
        const selected = [
            { x: -100, y: 41, width: 400, height: 6 },
            { x: -100, y: 53, width: 400, height: 6 },
        ];

        const spread = spreadOverlappingRoutes(routes, selected);

        expect(spread.get("first")).toEqual(upThenDown);
        expect(spread.get("second")).toEqual(shiftedUpThenDown);
    });
});
