import type { LanguageAdapter } from "../language-adapter.js";
import {
    clearTypeScriptResolutionCache,
    readTypeScriptImports,
    readTypeScriptImportSpecifiers,
    resolveTypeScriptImport,
} from "./typescript-imports.js";
import { extractTypeScriptExports } from "./typescript-exports.js";
import { extractTypeScriptObjects } from "./typescript-objects.js";
import { resolveTypeScriptRelations } from "./typescript-relations.js";

export const typeScriptAdapter: LanguageAdapter = {
    prepare: async () => {},
    extractCodeObjects: extractTypeScriptObjects,
    resolveLocalRelations: resolveTypeScriptRelations,
    readImportSpecifiers: readTypeScriptImportSpecifiers,
    readImports: readTypeScriptImports,
    resolveImport: resolveTypeScriptImport,
    extractExports: extractTypeScriptExports,
    clearResolutionCache: clearTypeScriptResolutionCache,
};
