import type { Node } from "web-tree-sitter";
import type { ImportSpec, WorkspaceIndex } from "../language-adapter.js";
import { dirname } from "../posix-path.js";
import { fieldOf, hasToken, isTypeLikeName, walkNamed } from "../tree-sitter/syntax-tree.js";
import { loadGrammar, parseSyntax } from "../tree-sitter/tree-sitter-runtime.js";
import { preferNearestFiles } from "../workspace-paths.js";

export type JavaImport = {
    node: Node;
    pathNode: Node;
    qualifiedName: string;
    isStatic: boolean;
    isWildcard: boolean;
};

export const javaCommentTypes = new Set(["line_comment", "block_comment"]);

export const javaTypeDeclarationTypes = new Set([
    "class_declaration",
    "interface_declaration",
    "enum_declaration",
    "record_declaration",
    "annotation_type_declaration",
]);

const qualifiedNameTypes = new Set(["scoped_identifier", "identifier"]);
const annotationTypes = new Set(["marker_annotation", "annotation"]);

export const prepareJava = () => loadGrammar("java");

export const parseJava = (text: string, fileName: string) => parseSyntax("java", text, fileName);

export const lastSegmentOf = (qualifiedName: string) => qualifiedName.slice(qualifiedName.lastIndexOf(".") + 1);

export function javaModifiersOf(node: Node): Set<string> {
    const modifiers = new Set<string>();
    const modifiersNode = node.namedChildren.find((child) => child.type === "modifiers");

    for (const child of modifiersNode?.children ?? []) {
        if (annotationTypes.has(child.type)) {
            const name = child.childForFieldName("name")?.text;
            if (name) {
                modifiers.add(`@${lastSegmentOf(name)}`);
            }
            continue;
        }
        modifiers.add(child.type);
    }

    return modifiers;
}

export function packageNodeOf(root: Node): Node | null {
    return root.namedChildren.find((child) => child.type === "package_declaration") ?? null;
}

export function packageNameOf(root: Node): string {
    const packageNode = packageNodeOf(root);
    const nameNode = packageNode?.namedChildren.find((child) => qualifiedNameTypes.has(child.type));
    return nameNode ? nameNode.text.replace(/\s+/g, "") : "";
}

export function javaImportsOf(root: Node): JavaImport[] {
    const imports: JavaImport[] = [];

    for (const node of root.namedChildren) {
        if (node.type !== "import_declaration") {
            continue;
        }

        const pathNode = node.namedChildren.find((child) => qualifiedNameTypes.has(child.type));
        if (!pathNode) {
            continue;
        }

        imports.push({
            node,
            pathNode,
            qualifiedName: pathNode.text.replace(/\s+/g, ""),
            isStatic: hasToken(node, "static"),
            isWildcard: node.namedChildren.some((child) => child.type === "asterisk"),
        });
    }

    return imports;
}

export function importedTypeNameOf(item: JavaImport): string {
    const segments = item.qualifiedName.split(".");
    if (item.isStatic && !item.isWildcard && segments.length > 1) {
        return segments[segments.length - 2];
    }
    return segments[segments.length - 1];
}

export function boundNamesOf(item: JavaImport): string[] {
    return item.isWildcard ? [] : [lastSegmentOf(item.qualifiedName)];
}

export function declaredTypeNamesOf(root: Node): Set<string> {
    const names = new Set<string>();

    walkNamed(root, (node) => {
        if (javaTypeDeclarationTypes.has(node.type)) {
            const name = node.childForFieldName("name")?.text;
            if (name) {
                names.add(name);
            }
        }
    });

    return names;
}

function isUsedTypeName(node: Node): boolean {
    if (node.type === "type_identifier") {
        const parent = node.parent;
        return parent?.type !== "scoped_type_identifier" || parent.firstNamedChild?.id === node.id;
    }

    if (node.type !== "identifier" || !isTypeLikeName(node.text)) {
        return false;
    }

    const parent = node.parent;
    if (!parent || parent.type === "scoped_identifier") {
        return false;
    }

    const field = fieldOf(node);
    if (field === "name") {
        return annotationTypes.has(parent.type);
    }
    return field !== "field";
}

export function usedTypeNamesOf(root: Node): string[] {
    const names = new Set<string>();

    walkNamed(root, (node) => {
        if (node.type === "package_declaration" || node.type === "import_declaration") {
            return false;
        }
        if (isUsedTypeName(node)) {
            names.add(node.text);
        }
    });

    return [...names];
}

export function implicitTypeNamesOf(root: Node, imports: JavaImport[]): string[] {
    const declared = declaredTypeNamesOf(root);
    const imported = new Set(imports.flatMap((item) => boundNamesOf(item)));
    return usedTypeNamesOf(root).filter((name) => !declared.has(name) && !imported.has(name));
}

export function javaImportSpecsOf(root: Node): ImportSpec[] {
    const imports = javaImportsOf(root);
    const specs: ImportSpec[] = [];
    const scopes = [packageNameOf(root)];

    for (const item of imports) {
        if (item.isWildcard && !item.isStatic) {
            scopes.push(item.qualifiedName);
            continue;
        }
        specs.push({
            specifier: item.qualifiedName,
            names: [importedTypeNameOf(item)],
        });
    }

    for (const name of implicitTypeNamesOf(root, imports)) {
        for (const scope of scopes) {
            specs.push({
                specifier: scope ? `${scope}.${name}` : name,
                names: [name],
            });
        }
    }

    return specs;
}

export function resolveJavaType(qualifiedName: string, fileName: string, workspace: WorkspaceIndex): string[] {
    const segments = qualifiedName.split(".");

    for (let end = segments.length; end > 0; end -= 1) {
        if (!isTypeLikeName(segments[end - 1])) {
            continue;
        }

        let files = workspace.filesEndingWith(`${segments.slice(0, end).join("/")}.java`);
        if (end === 1) {
            files = files.filter((file) => dirname(file) === dirname(fileName));
        }
        if (files.length > 0) {
            return preferNearestFiles(files, fileName);
        }
    }

    return [];
}
