import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { extractTypeScriptObjects } from "../dist/languages/typescript/typescript-objects.js";
import { resolveTypeScriptRelations } from "../dist/languages/typescript/typescript-relations.js";

const relationsOf = (source, fileName = "board.tsx") => {
    const objects = extractTypeScriptObjects(source, fileName);
    return resolveTypeScriptRelations(source, fileName, objects).map((relation) => {
        return `${relation.from} -${relation.kind}-> ${relation.to}`;
    });
};

describe("resolveTypeScriptRelations", () => {
    it("connects React handlers, state, props, effects and imports by code structure", () => {
        const source = `import { useEffect, useState } from "react";
import { save } from "./api";

type Board = { title: string };

const limit = 3;

export function BoardView({ board, onClose }: { board: Board; onClose: () => void }) {
    const [count, setCount] = useState(0);
    const timerRef = useRef<number | null>(null);

    const handleSave = (next: Board) => {
        setCount(count + 1);
        timerRef.current = limit;
        save(next);
    };

    useEffect(() => {
        handleSave(board);
        onClose();
    }, [board, count, setCount]);

    return <button onClick={handleSave} />;
}
`;
        const relations = relationsOf(source);

        expect(relations).toEqual(expect.arrayContaining([
            "BoardView.handleSave -type-> Board",
            "BoardView.handleSave -write-> BoardView.count",
            "BoardView.handleSave -read-> BoardView.count",
            "BoardView.handleSave -write-> BoardView.timerRef",
            "BoardView.handleSave -read-> limit",
            "BoardView.handleSave -import-> import:./api",
            "BoardView.useEffect[board,count,setCount] -call-> BoardView.handleSave",
            "BoardView.useEffect[board,count,setCount] -read-> BoardView.props.onClose",
            "BoardView.props.board -trigger-> BoardView.useEffect[board,count,setCount]",
            "BoardView.count -trigger-> BoardView.useEffect[board,count,setCount]",
            "BoardView.count -import-> import:react",
        ]));
        expect(relations).not.toContain("BoardView.useEffect[board,count,setCount] -write-> BoardView.count");
        expect(relations.filter((relation) => relation.includes("-trigger->"))).toHaveLength(2);
    });

    it("ignores names shadowed by local declarations", () => {
        const source = `const value = 1;

export function compute(input: number) {
    const value = input * 2;
    return value;
}

export function readValue() {
    return value;
}
`;
        const relations = relationsOf(source, "compute.ts");

        expect(relations).toEqual(["readValue -read-> value"]);
    });

    it("connects destructured hook results to the imported hook", () => {
        const source = `import { useBoardLoad } from "./useBoardLoad";
import { handlers } from "./handlers";

const { GET, POST } = handlers;

export function BoardClient() {
    const { initialSnapshot, ownsBoard } = useBoardLoad();
    return <div>{ownsBoard ? initialSnapshot : null}</div>;
}
`;
        const relations = relationsOf(source);

        expect(relations).toEqual(expect.arrayContaining([
            "BoardClient.useBoardLoad -import-> import:./useBoardLoad",
            "value -import-> import:./handlers",
        ]));
    });

    it("connects frame props to their parameter type", () => {
        const source = `import type { CardStore } from "./card-store";

type Memo = { id: string };

type LayerProps = {
    memos: Memo[];
    store: CardStore;
};

export function Layer({ memos, store }: LayerProps) {
    const [open, setOpen] = useState(false);
    return <div>{open ? memos.length : store.size}</div>;
}

export function MemoView({ memo, title }: { memo: Memo; title: string }) {
    const [open, setOpen] = useState(false);
    return <div>{open ? memo.id : title}</div>;
}
`;
        const relations = relationsOf(source);

        expect(relations).toEqual(expect.arrayContaining([
            "Layer.props.memos -type-> LayerProps",
            "Layer.props.store -type-> LayerProps",
            "MemoView.props.memo -type-> Memo",
        ]));
        expect(relations).not.toContain("Layer -type-> LayerProps");
        expect(relations).not.toContain("MemoView -type-> Memo");
        expect(relations).not.toContain("MemoView.props.title -type-> Memo");
    });

    it("connects class members through this", () => {
        const source = `export class Store {
    count = 0;

    add() {
        this.count += 1;
        this.log();
    }

    log() {
        console.log(this.count);
    }
}
`;
        const relations = relationsOf(source, "store.ts");

        expect(relations).toEqual([
            "Store.add -write-> Store.count",
            "Store.add -call-> Store.log",
            "Store.log -read-> Store.count",
        ]);
    });

    it("links zod schemas as entities for values and types", () => {
        const source = `import { z } from "zod";

export const boardSchema = z.object({ title: z.string() });

export type Board = z.infer<typeof boardSchema>;

export function parseBoard(value: unknown): Board {
    return boardSchema.parse(value);
}
`;
        const relations = relationsOf(source, "schema.ts");

        expect(relations).toEqual(expect.arrayContaining([
            "boardSchema -import-> import:zod",
            "Board -type-> boardSchema",
            "parseBoard -type-> Board",
            "parseBoard -read-> boardSchema",
        ]));
    });
    it("connects what a component returns and ignores HTML tag names", () => {
        const source = `import { Panel } from "./Panel";

export function BoardView() {
    const [label, setLabel] = useState("");
    const handleSave = () => setLabel("");

    return (
        <label>
            <Panel onSave={handleSave} />
        </label>
    );
}
`;
        const relations = relationsOf(source);

        expect(relations).toContain("BoardView.return -import-> import:./Panel");
        expect(relations).toContain("BoardView.return -call-> BoardView.handleSave");
        expect(relations).not.toContain("BoardView.return -read-> BoardView.label");
    });
    it("connects code outside cards to the frame itself", () => {
        const source = `import { Canvas } from "./Canvas";
import { formatTitle } from "./format";

export function BoardView({ title }: { title: string }) {
    const [open, setOpen] = useState(false);
    const heading = formatTitle(title, open);
    const canvas = <Canvas heading={heading} />;

    return <main>{canvas}</main>;
}
`;
        const relations = relationsOf(source);

        expect(relations).toContain("BoardView -import-> import:./Canvas");
        expect(relations).toContain("BoardView -import-> import:./format");
        expect(relations).not.toContain("BoardView -read-> BoardView.open");
        expect(relations).not.toContain("BoardView -read-> BoardView.props.title");
    });
});
