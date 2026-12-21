import { claimUniqueKey, exportKeyOf, type CodeExport, type CodeObject } from "../../model/code-objects.js";
import { cSharpModifiersOf, cSharpTopLevelOf, parseCSharp } from "./csharp-source.js";

export function extractCSharpExports(text: string, fileName: string, objects: CodeObject[]): CodeExport[] {
    const root = parseCSharp(text, fileName);
    const usedKeys = new Set<string>();
    const exports: CodeExport[] = [];

    for (const { node } of cSharpTopLevelOf(root).types) {
        const name = node.childForFieldName("name")?.text;
        if (!name) {
            continue;
        }

        const target = objects.find((object) => object.key === name && object.kind !== "import");
        exports.push({
            key: claimUniqueKey(exportKeyOf(name), usedKeys),
            name,
            detail: cSharpModifiersOf(node).has("public") ? "public" : "internal",
            label: name,
            targetKey: target?.key ?? null,
        });
    }

    return exports;
}
