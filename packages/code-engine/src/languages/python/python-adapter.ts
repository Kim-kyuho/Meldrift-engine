import type { LanguageAdapter } from "../language-adapter.js";
import { extractPythonExports } from "./python-exports.js";
import { readPythonImports, readPythonImportSpecifiers } from "./python-imports.js";
import { extractPythonObjects } from "./python-objects.js";
import { resolvePythonRelations } from "./python-relations.js";
import { preparePython, resolvePythonModule } from "./python-source.js";

export const pythonAdapter: LanguageAdapter = {
    prepare: preparePython,
    extractCodeObjects: extractPythonObjects,
    resolveLocalRelations: resolvePythonRelations,
    readImportSpecifiers: readPythonImportSpecifiers,
    readImports: readPythonImports,
    resolveImport: resolvePythonModule,
    extractExports: extractPythonExports,
    clearResolutionCache: () => {},
};
