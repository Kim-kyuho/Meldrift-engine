import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { extractTypeScriptExports } from "../dist/languages/typescript/typescript-exports.js";
import { extractTypeScriptObjects } from "../dist/languages/typescript/typescript-objects.js";
import { exportKeysFor } from "../dist/model/code-objects.js";

const fileName = "board.tsx";

const exportsOf = (text) => {
    const objects = extractTypeScriptObjects(text, fileName);
    return extractTypeScriptExports(text, fileName, objects);
};

describe("extractTypeScriptExports", () => {
    it("lists each exported name with the card that defines it", () => {
        const text = `import { z } from "zod";
import { formatTitle } from "./format";

export const boardSchema = z.object({ title: z.string() });

export type BoardProps = { title: string };

function BoardView({ title }: BoardProps) {
    return <h1>{formatTitle(title)}</h1>;
}

export { BoardView as View, formatTitle };
export { Canvas } from "./Canvas";
export * from "./types";
export default BoardView;
`;

        expect(exportsOf(text).map((item) => [item.key, item.detail, item.label, item.targetKey])).toEqual([
            ["export:boardSchema", "export", "boardSchema", "boardSchema"],
            ["export:BoardProps", "export", "BoardProps", "BoardProps"],
            ["export:View", "export", "View", "BoardView"],
            ["export:formatTitle", "export", "formatTitle", "import:./format"],
            ["export:Canvas", "export", "Canvas", "import:./Canvas"],
            ["export:*", "export *", "./types", "import:./types"],
            ["export:default", "export default", "BoardView", "BoardView"],
        ]);
    });

    it("finds the card wrapped by a default export expression", () => {
        const text = `import { memo } from "react";

function FrameCard() {
    return null;
}

export default memo(FrameCard);
`;

        expect(exportsOf(text)).toEqual([
            {
                key: "export:default",
                name: "default",
                detail: "export default",
                label: "FrameCard",
                targetKey: "FrameCard",
            },
        ]);
    });
});

describe("exportKeysFor", () => {
    const text = `export function a() {}
export function b() {}
export * from "./more";
`;

    it("matches imported names, and sends unknown names to export *", () => {
        const exports = exportsOf(text);

        expect(exportKeysFor(exports, ["b"])).toEqual(["export:b"]);
        expect(exportKeysFor(exports, ["c"])).toEqual(["export:*"]);
        expect(exportKeysFor(exports, ["*"])).toEqual(["export:a", "export:b", "export:*"]);
    });
});
