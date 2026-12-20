import type { Node } from "web-tree-sitter";
import { claimUniqueKey, exportKeyOf, type CodeExport, type CodeObject } from "../../model/code-objects.js";
import { uniqueValues } from "../tree-sitter/syntax-tree.js";
import { parsePython } from "./python-source.js";

const exportListName = "__all__";
const exportListTypes = new Set(["list", "tuple"]);

function exportListOf(root: Node): string[] | null {
    for (const statement of root.namedChildren) {
        const assignment = statement.type === "expression_statement" ? statement.firstNamedChild : null;
        if (assignment?.type !== "assignment" || assignment.childForFieldName("left")?.text !== exportListName) {
            continue;
        }

        const value = assignment.childForFieldName("right");
        if (!value || !exportListTypes.has(value.type)) {
            return null;
        }

        return value.namedChildren
            .filter((item) => item.type === "string")
            .map((item) => item.namedChildren.find((child) => child.type === "string_content")?.text ?? "")
            .filter((name) => name.length > 0);
    }

    return null;
}

function targetOf(objects: CodeObject[], name: string): CodeObject | null {
    const topLevel = objects.filter((object) => object.frameKey === null);
    const definition = topLevel.find((object) => object.kind !== "import" && object.name === name);
    const importObject = topLevel.find((object) => object.kind === "import" && object.aliases.includes(name));
    return definition ?? importObject ?? null;
}

export function extractPythonExports(text: string, fileName: string, objects: CodeObject[]): CodeExport[] {
    const exportList = exportListOf(parsePython(text, fileName));
    const usedKeys = new Set<string>();
    const names = uniqueValues(exportList ?? objects
        .filter((object) => object.frameKey === null && object.kind !== "import" && !object.name.startsWith("_"))
        .map((object) => object.name));

    return names.map((name) => ({
        key: claimUniqueKey(exportKeyOf(name), usedKeys),
        name,
        detail: exportList ? exportListName : "public",
        label: name,
        targetKey: targetOf(objects, name)?.key ?? null,
    }));
}
