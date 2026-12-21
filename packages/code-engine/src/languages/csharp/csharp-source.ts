import type { Node } from "web-tree-sitter";
import type { TextRange } from "../../model/code-objects.js";
import type { ImportSpec, WorkspaceIndex } from "../language-adapter.js";
import { fieldOf, hasToken, isTypeLikeName, uniqueValues, walkNamed } from "../tree-sitter/syntax-tree.js";
import { loadGrammar, parseSyntax } from "../tree-sitter/tree-sitter-runtime.js";

export type CSharpUsing = {
    node: Node;
    targetNode: Node;
    target: string;
    alias: string | null;
    isStatic: boolean;
    isGlobal: boolean;
};

export type CSharpNamespace = {
    node: Node;
    name: string;
};

export type CSharpTypeDeclaration = {
    node: Node;
    namespace: string;
};

export type CSharpTopLevel = {
    usings: CSharpUsing[];
    namespaces: CSharpNamespace[];
    types: CSharpTypeDeclaration[];
};

export const cSharpCommentTypes = new Set(["comment"]);

export const cSharpTypeDeclarationTypes = new Set([
    "class_declaration",
    "struct_declaration",
    "interface_declaration",
    "enum_declaration",
    "record_declaration",
    "delegate_declaration",
]);

const namespaceTypes = new Set(["namespace_declaration", "file_scoped_namespace_declaration"]);

export const prepareCSharp = () => loadGrammar("c_sharp");

export const parseCSharp = (text: string, fileName: string) => parseSyntax("c_sharp", text, fileName);

export const lastSegmentOf = (qualifiedName: string) => qualifiedName.slice(qualifiedName.lastIndexOf(".") + 1);

export const qualify = (scope: string, name: string) => (scope ? `${scope}.${name}` : name);

const compactNameOf = (node: Node) => node.text.replace(/\s+/g, "");

export function cSharpModifiersOf(node: Node): Set<string> {
    return new Set(node.namedChildren.filter((child) => child.type === "modifier").map((child) => child.text));
}

function usingOf(node: Node): CSharpUsing | null {
    const aliasNode = node.childForFieldName("name");
    const targetNode = node.namedChildren.filter((child) => child.id !== aliasNode?.id).at(-1);
    if (!targetNode) {
        return null;
    }

    return {
        node,
        targetNode,
        target: compactNameOf(targetNode),
        alias: aliasNode?.text ?? null,
        isStatic: hasToken(node, "static"),
        isGlobal: hasToken(node, "global"),
    };
}

function collectTopLevel(container: Node, namespace: string, topLevel: CSharpTopLevel) {
    let currentNamespace = namespace;

    for (const child of container.namedChildren) {
        if (child.type === "using_directive") {
            const using = usingOf(child);
            if (using) {
                topLevel.usings.push(using);
            }
            continue;
        }

        if (namespaceTypes.has(child.type)) {
            const nameNode = child.childForFieldName("name");
            const name = nameNode ? qualify(namespace, compactNameOf(nameNode)) : namespace;
            topLevel.namespaces.push({ node: child, name });

            const body = child.childForFieldName("body");
            if (body) {
                collectTopLevel(body, name, topLevel);
            } else {
                currentNamespace = name;
            }
            continue;
        }

        if (cSharpTypeDeclarationTypes.has(child.type)) {
            topLevel.types.push({ node: child, namespace: currentNamespace });
        }
    }
}

export function cSharpTopLevelOf(root: Node): CSharpTopLevel {
    const topLevel: CSharpTopLevel = {
        usings: [],
        namespaces: [],
        types: [],
    };
    collectTopLevel(root, "", topLevel);
    return topLevel;
}

export function namespaceHeaderRangeOf(node: Node): TextRange {
    const nameNode = node.childForFieldName("name");
    if (node.type === "namespace_declaration" && nameNode) {
        return { start: node.startIndex, end: nameNode.endIndex };
    }
    return { start: node.startIndex, end: node.endIndex };
}

export function namespaceScopesOf(namespaces: CSharpNamespace[]): string[] {
    const scopes: string[] = [];

    for (const namespace of namespaces) {
        const segments = namespace.name.split(".");
        for (let end = segments.length; end > 0; end -= 1) {
            scopes.push(segments.slice(0, end).join("."));
        }
    }

    scopes.push("");
    return uniqueValues(scopes);
}

function declaredTypeNamesOf(root: Node): Set<string> {
    const names = new Set<string>();

    walkNamed(root, (node) => {
        if (cSharpTypeDeclarationTypes.has(node.type)) {
            const name = node.childForFieldName("name")?.text;
            if (name) {
                names.add(name);
            }
        }
    });

    return names;
}

function isInNamespaceName(node: Node): boolean {
    let current = node;

    while (current.parent?.type === "qualified_name") {
        current = current.parent;
    }

    return namespaceTypes.has(current.parent?.type ?? "") && fieldOf(current) === "name";
}

function isUsedTypeName(node: Node): boolean {
    if (node.type !== "identifier" || !isTypeLikeName(node.text)) {
        return false;
    }

    const parent = node.parent;
    if (!parent || isInNamespaceName(node)) {
        return false;
    }
    if (parent.type === "qualified_name") {
        return parent.firstNamedChild?.id === node.id;
    }

    const field = fieldOf(node);
    return field !== "name" || parent.type === "attribute";
}

function usedTypeNamesOf(root: Node): string[] {
    const names = new Set<string>();

    walkNamed(root, (node) => {
        if (node.type === "using_directive") {
            return false;
        }
        if (isUsedTypeName(node)) {
            names.add(node.text);
        }
    });

    return [...names];
}

export function implicitTypeNamesOf(root: Node, usings: CSharpUsing[]): string[] {
    const declared = declaredTypeNamesOf(root);
    const aliases = new Set(usings.flatMap((using) => (using.alias ? [using.alias] : [])));
    return usedTypeNamesOf(root).filter((name) => !declared.has(name) && !aliases.has(name));
}

export const isNamespaceUsing = (using: CSharpUsing) => !using.alias && !using.isStatic;

export function cSharpImportSpecsOf(root: Node): ImportSpec[] {
    const topLevel = cSharpTopLevelOf(root);
    const scopes = namespaceScopesOf(topLevel.namespaces);
    const specs: ImportSpec[] = [];

    for (const using of topLevel.usings) {
        if (isNamespaceUsing(using)) {
            scopes.push(using.target);
            continue;
        }
        specs.push({
            specifier: using.target,
            names: [lastSegmentOf(using.target)],
        });
    }

    for (const name of implicitTypeNamesOf(root, topLevel.usings)) {
        for (const scope of scopes) {
            specs.push({
                specifier: qualify(scope, name),
                names: [name],
            });
        }
    }

    return specs;
}

export function cSharpDeclarationsOf(root: Node): string[] {
    return cSharpTopLevelOf(root).types.flatMap(({ node, namespace }) => {
        const name = node.childForFieldName("name")?.text;
        return name ? [qualify(namespace, name)] : [];
    });
}

export function filesDeclaringType(qualifiedName: string, fileName: string, workspace: WorkspaceIndex): string[] {
    return workspace.filesDeclaring(qualifiedName).filter((file) => file !== fileName);
}
