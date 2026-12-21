import { claimUniqueKey, exportKeyOf, type CodeExport, type CodeObject } from "../../model/code-objects.js";
import { javaModifiersOf, javaTypeDeclarationTypes, parseJava } from "./java-source.js";

export function extractJavaExports(text: string, fileName: string, objects: CodeObject[]): CodeExport[] {
    const root = parseJava(text, fileName);
    const usedKeys = new Set<string>();
    const exports: CodeExport[] = [];

    for (const node of root.namedChildren) {
        if (!javaTypeDeclarationTypes.has(node.type)) {
            continue;
        }

        const name = node.childForFieldName("name")?.text;
        if (!name) {
            continue;
        }

        const target = objects.find((object) => object.key === name && object.kind !== "import");
        exports.push({
            key: claimUniqueKey(exportKeyOf(name), usedKeys),
            name,
            detail: javaModifiersOf(node).has("public") ? "public" : "package",
            label: name,
            targetKey: target?.key ?? null,
        });
    }

    return exports;
}
