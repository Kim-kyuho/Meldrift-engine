import type { Node, Tree } from "web-tree-sitter";
import {
    claimUniqueKey,
    type CodeObject,
    type CodeObjectKind,
    type ImportTarget,
    type TextRange,
} from "../../model/code-objects.js";

export type ObjectContext = {
    text: string;
    fileName: string;
    usedKeys: Set<string>;
    objects: CodeObject[];
};

export type ObjectInput = {
    kind: CodeObjectKind;
    detail: string;
    name: string;
    baseKey: string;
    frameKey: string | null;
    range: TextRange;
    nameRange: TextRange;
    aliases?: string[];
    importTarget?: ImportTarget | null;
};

const fieldsByTree = new WeakMap<Tree, Map<number, string>>();

export function createObjectContext(text: string, fileName: string): ObjectContext {
    return {
        text,
        fileName,
        usedKeys: new Set(),
        objects: [],
    };
}

export function addObject(context: ObjectContext, input: ObjectInput): CodeObject {
    const object: CodeObject = {
        key: claimUniqueKey(input.baseKey, context.usedKeys),
        kind: input.kind,
        detail: input.detail,
        name: input.name,
        frameKey: input.frameKey,
        range: input.range,
        nameRange: input.nameRange,
        aliases: input.aliases ?? [],
        effectDeps: null,
        importTarget: input.importTarget ?? null,
        returnItems: null,
    };

    context.objects.push(object);
    return object;
}

export function rangeOf(node: Node): TextRange {
    return {
        start: node.startIndex,
        end: node.endIndex,
    };
}

function countNewlines(value: string): number {
    let count = 0;

    for (let index = 0; index < value.length; index += 1) {
        if (value.charCodeAt(index) === 10) {
            count += 1;
        }
    }

    return count;
}

function startsLine(text: string, index: number): boolean {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        const char = text[cursor];
        if (char === "\n") {
            return true;
        }
        if (char !== " " && char !== "\t" && char !== "\r") {
            return false;
        }
    }

    return true;
}

export function blockRangeOf(node: Node, text: string, commentTypes: ReadonlySet<string>): TextRange {
    let start = node.startIndex;
    let previous = node.previousSibling;

    while (
        previous &&
        commentTypes.has(previous.type) &&
        startsLine(text, previous.startIndex) &&
        countNewlines(text.slice(previous.endIndex, start)) <= 1
    ) {
        start = previous.startIndex;
        previous = previous.previousSibling;
    }

    return {
        start,
        end: node.endIndex,
    };
}

function fieldsOf(tree: Tree): Map<number, string> {
    const cached = fieldsByTree.get(tree);
    if (cached) {
        return cached;
    }

    const fields = new Map<number, string>();
    const cursor = tree.walk();
    let done = false;

    while (!done) {
        const fieldName = cursor.currentFieldName;
        if (fieldName) {
            fields.set(cursor.nodeId, fieldName);
        }
        if (cursor.gotoFirstChild()) {
            continue;
        }
        while (!cursor.gotoNextSibling()) {
            if (!cursor.gotoParent()) {
                done = true;
                break;
            }
        }
    }

    cursor.delete();
    fieldsByTree.set(tree, fields);
    return fields;
}

export function fieldOf(node: Node): string | null {
    return fieldsOf(node.tree).get(node.id) ?? null;
}

export function hasToken(node: Node, token: string): boolean {
    return node.children.some((child) => child.type === token);
}

export function namedChildOfType(node: Node, types: ReadonlySet<string>): Node | null {
    return node.namedChildren.find((child) => types.has(child.type)) ?? null;
}

export function walkNamed(node: Node, visit: (node: Node) => boolean | void) {
    if (visit(node) === false) {
        return;
    }

    for (const child of node.namedChildren) {
        walkNamed(child, visit);
    }
}

export function hasAncestorOfType(node: Node, types: ReadonlySet<string>, stopTypes?: ReadonlySet<string>): boolean {
    let current = node.parent;

    while (current) {
        if (types.has(current.type)) {
            return true;
        }
        if (stopTypes?.has(current.type)) {
            return false;
        }
        current = current.parent;
    }

    return false;
}

export function stripTypeArguments(typeText: string): string {
    let result = "";
    let depth = 0;

    for (const char of typeText) {
        if (char === "<") {
            depth += 1;
        } else if (char === ">") {
            depth = Math.max(0, depth - 1);
        } else if (depth === 0 && !/\s/.test(char)) {
            result += char;
        }
    }

    return result;
}

export function uniqueValues<T>(values: Iterable<T>): T[] {
    return [...new Set(values)];
}

export const isTypeLikeName = (name: string) => /^[A-Z]/.test(name);
