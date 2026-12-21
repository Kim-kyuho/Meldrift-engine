import type { LanguageAdapter } from "../language-adapter.js";
import { extractJavaExports } from "./java-exports.js";
import { readJavaImports, readJavaImportSpecifiers, resolveJavaImport } from "./java-imports.js";
import { extractJavaObjects } from "./java-objects.js";
import { resolveJavaRelations } from "./java-relations.js";
import { prepareJava } from "./java-source.js";

export const javaAdapter: LanguageAdapter = {
    prepare: prepareJava,
    extractCodeObjects: extractJavaObjects,
    resolveLocalRelations: resolveJavaRelations,
    readImportSpecifiers: readJavaImportSpecifiers,
    readImports: readJavaImports,
    resolveImport: resolveJavaImport,
    extractExports: extractJavaExports,
    clearResolutionCache: () => {},
};
