import type { LanguageAdapter } from "../language-adapter.js";
import { extractCSharpExports } from "./csharp-exports.js";
import {
    readCSharpDeclarations,
    readCSharpImports,
    readCSharpImportSpecifiers,
    resolveCSharpImport,
} from "./csharp-imports.js";
import { extractCSharpObjects } from "./csharp-objects.js";
import { resolveCSharpRelations } from "./csharp-relations.js";
import { prepareCSharp } from "./csharp-source.js";

export const cSharpAdapter: LanguageAdapter = {
    prepare: prepareCSharp,
    extractCodeObjects: extractCSharpObjects,
    resolveLocalRelations: resolveCSharpRelations,
    readDeclarations: readCSharpDeclarations,
    readImportSpecifiers: readCSharpImportSpecifiers,
    readImports: readCSharpImports,
    resolveImport: resolveCSharpImport,
    extractExports: extractCSharpExports,
    clearResolutionCache: () => {},
};
