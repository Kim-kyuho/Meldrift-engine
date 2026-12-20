import type { ImportSpec } from "../language-adapter.js";
import { parsePython, pythonImportSpecsOf } from "./python-source.js";

export function readPythonImports(text: string, fileName: string): ImportSpec[] {
    return pythonImportSpecsOf(parsePython(text, fileName));
}

export function readPythonImportSpecifiers(text: string, fileName: string): string[] {
    return readPythonImports(text, fileName).map((spec) => spec.specifier);
}
