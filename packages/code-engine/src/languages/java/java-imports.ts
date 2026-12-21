import type { ImportSpec, WorkspaceIndex } from "../language-adapter.js";
import { uniqueValues } from "../tree-sitter/syntax-tree.js";
import { javaImportSpecsOf, parseJava, resolveJavaType } from "./java-source.js";

const wildcardSuffix = ".*";

export function readJavaImports(text: string, fileName: string): ImportSpec[] {
    return javaImportSpecsOf(parseJava(text, fileName));
}

export function readJavaImportSpecifiers(text: string, fileName: string): string[] {
    return readJavaImports(text, fileName).map((spec) => spec.specifier);
}

export function resolveJavaImport(spec: ImportSpec, fileName: string, workspace: WorkspaceIndex): string[] {
    if (!spec.specifier.endsWith(wildcardSuffix)) {
        return resolveJavaType(spec.specifier, fileName, workspace);
    }

    const scope = spec.specifier.slice(0, -wildcardSuffix.length);
    return uniqueValues(spec.names.flatMap((name) => resolveJavaType(`${scope}.${name}`, fileName, workspace)));
}
