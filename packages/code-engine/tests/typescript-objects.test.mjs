import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { extractTypeScriptObjects } from "../dist/languages/typescript/typescript-objects.js";

const componentSource = `"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import type { Board } from "./board";

const minZoom = 0.25;

let openCount = 0;

export const boardSchema = z.object({
    title: z.string(),
});

export type BoardProps = {
    board: Board;
};

/** Board title helper */
function titleOf(board: Board) {
    return board.title;
}

export default function BoardView({ board, onClose }: BoardProps) {
    const [open, setOpen] = useState(false);
    const { zoom } = useZoom(minZoom);
    const label = titleOf(board);

    const handleToggle = () => {
        setOpen(!open);
    };

    useEffect(() => {
        openCount += 1;
    }, [open, board.title]);

    useEffect(() => {
        onClose();
    }, []);

    return <div onClick={handleToggle}>{label}{zoom}</div>;
}
`;

const classSource = `export class Store {
    static readonly limit = 10;
    count = 0;

    constructor() {}

    add(value: number): void;
    add(value: string): void;
    add(value: number | string) {
        this.count += Number(value);
    }

    handler = () => this.add(1);

    get value() {
        return this.count;
    }
}
`;

const keysOf = (source, fileName = "board.tsx") =>
    extractTypeScriptObjects(source, fileName).map((object) => `${object.kind}:${object.key}`);

describe("extractTypeScriptObjects", () => {
    it("turns a React component into a frame with props, state, functions and effects", () => {
        expect(keysOf(componentSource)).toEqual([
            "import:import:react",
            "import:import:zod",
            "import:import:./board",
            "constant:minZoom",
            "state:openCount",
            "entity:boardSchema",
            "entity:BoardProps",
            "function:titleOf",
            "frame:BoardView",
            "prop:BoardView.props.board",
            "prop:BoardView.props.onClose",
            "state:BoardView.open",
            "state:BoardView.useZoom",
            "function:BoardView.handleToggle",
            "effect:BoardView.useEffect[open,board]",
            "effect:BoardView.useEffect[]",
            "return:BoardView.return",
        ]);
    });

    it("lists the components, calls and keys a frame returns", () => {
        const source = `import { Panel } from "./Panel";
import { formatTitle } from "./format";

export function BoardView({ items }: { items: string[] }) {
    const [open, setOpen] = useState(false);

    if (!open) {
        return null;
    }
    if (items.length === 0) {
        return <Empty />;
    }

    return (
        <div className="board">
            <Panel title={formatTitle(open)} onClose={() => setOpen(false)}>
                {items.map((item) => <Row key={item} label={item} />)}
            </Panel>
        </div>
    );
}

export function useBoard() {
    const [zoom, setZoom] = useState(1);
    const reset = () => setZoom(1);
    return { zoom, reset };
}
`;
        const returns = extractTypeScriptObjects(source, "board.tsx")
            .filter((object) => object.kind === "return")
            .map((object) => [object.key, object.returnItems]);

        expect(returns).toEqual([
            ["BoardView.return", ["<Empty>"]],
            ["BoardView.return#2", ["<div>", "<Panel>", "formatTitle()", "<Row>"]],
            ["useBoard.return", ["zoom", "reset"]],
        ]);
    });

    it("keeps hook bindings, effect deps and import names", () => {
        const objects = extractTypeScriptObjects(componentSource, "board.tsx");
        const byKey = new Map(objects.map((object) => [object.key, object]));

        expect(byKey.get("BoardView.open")?.aliases).toEqual(["setOpen"]);
        expect(byKey.get("BoardView.open")?.detail).toBe("useState");
        expect(byKey.get("BoardView.useZoom")?.aliases).toEqual(["zoom"]);
        expect(byKey.get("BoardView.useEffect[open,board]")?.effectDeps).toEqual({ type: "list", names: ["open", "board"] });
        expect(byKey.get("BoardView.useEffect[]")?.effectDeps).toEqual({ type: "mount" });
        expect(byKey.get("BoardView")?.detail).toBe("component");
        expect(byKey.get("import:react")?.importTarget).toEqual({
            specifier: "react",
            names: ["useEffect", "useState"],
            paths: [],
            external: true,
        });
        expect(byKey.get("import:./board")?.importTarget?.external).toBe(false);
    });

    it("includes the leading doc comment in a block range", () => {
        const objects = extractTypeScriptObjects(componentSource, "board.tsx");
        const titleOf = objects.find((object) => object.key === "titleOf");

        expect(componentSource.slice(titleOf.range.start, titleOf.range.end)).toMatch(/^\/\*\* Board title helper \*\/\nfunction titleOf/);
    });

    it("turns a class into a frame and merges overload signatures", () => {
        const objects = extractTypeScriptObjects(classSource, "store.ts");
        const add = objects.find((object) => object.key === "Store.add");

        expect(objects.map((object) => `${object.kind}:${object.key}:${object.detail}`)).toEqual([
            "frame:Store:class",
            "constant:Store.limit:static",
            "state:Store.count:field",
            "function:Store.constructor:constructor",
            "function:Store.add:method",
            "function:Store.handler:property",
            "function:Store.value:getter",
        ]);
        expect(classSource.slice(add.range.start, add.range.end)).toMatch(/^add\(value: number\): void;[\s\S]*Number\(value\);\n    }$/);
    });

    it("keeps small functions without inner cards as plain function cards", () => {
        const source = "export const double = (value: number) => value * 2;\nexport function noop() {\n    return;\n}\n";

        expect(keysOf(source, "math.ts")).toEqual(["function:double", "function:noop"]);
    });
});
