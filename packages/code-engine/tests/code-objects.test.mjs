import { describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { extractTypeScriptExports } from "../dist/languages/typescript/typescript-exports.js";
import { extractTypeScriptObjects } from "../dist/languages/typescript/typescript-objects.js";
import { innermostObjectAt, sourceObjectOf } from "../dist/model/code-objects.js";

const fileName = "board.tsx";

const source = `import { useState } from "react";

export function BoardView() {
    const [count, setCount] = useState(0);
    const label = String(count);

    const handleSave = () => {
        setCount(count + 1);
    };

    return <span>{label}</span>;
}
`;

const modelOf = (text) => {
    const objects = extractTypeScriptObjects(text, fileName);
    return {
        objects,
        exports: extractTypeScriptExports(text, fileName, objects),
        relations: [],
    };
};

describe("innermostObjectAt", () => {
    const { objects } = modelOf(source);
    const keyAt = (needle) => innermostObjectAt(objects, source.indexOf(needle))?.key ?? null;

    it("finds the smallest card around the cursor", () => {
        expect(keyAt("setCount(count + 1)")).toBe("BoardView.handleSave");
        expect(keyAt("useState(0)")).toBe("BoardView.count");
        expect(keyAt("\"react\"")).toBe("import:react");
    });

    it("falls back to the frame for code without a card, and to nothing outside frames", () => {
        expect(keyAt("String(count)")).toBe("BoardView");
        expect(innermostObjectAt(objects, source.indexOf("\n\nexport") + 1)).toBeNull();
    });
});

describe("sourceObjectOf", () => {
    it("returns the card itself, or the definition behind an export card", () => {
        const model = modelOf(source);

        expect(sourceObjectOf(model, "BoardView.handleSave")?.key).toBe("BoardView.handleSave");
        expect(sourceObjectOf(model, "export:BoardView")?.key).toBe("BoardView");
        expect(sourceObjectOf(model, "importer:src/App.tsx")).toBeNull();
    });
});
