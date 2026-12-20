import ts from "typescript";
import type { ImportSpec, WorkspaceIndex } from "../language-adapter.js";
import { dirname } from "../posix-path.js";
import { exportDeclarationNamesOf, importClauseNamesOf } from "./typescript-objects.js";
import { parseTypeScript } from "./typescript-source.js";

const defaultCompilerOptions: ts.CompilerOptions = {
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
};

const compilerOptionsByConfig = new Map<string, ts.CompilerOptions>();

// 브라우저에는 ts.sys가 없으므로 프로젝트 파일 목록으로 모듈을 찾는다.
function resolutionHostOf(workspace: WorkspaceIndex): ts.ModuleResolutionHost {
    return {
        fileExists: (fileName) => workspace.fileExists(fileName),
        readFile: (fileName) => workspace.readFile(fileName) ?? undefined,
        directoryExists: (directoryName) => workspace.directoryExists(directoryName),
        getCurrentDirectory: () => "/",
        useCaseSensitiveFileNames: true,
    };
}

function configHostOf(workspace: WorkspaceIndex): ts.ParseConfigFileHost {
    return {
        fileExists: (fileName) => workspace.fileExists(fileName),
        readFile: (fileName) => workspace.readFile(fileName) ?? undefined,
        readDirectory: () => [],
        getCurrentDirectory: () => "/",
        useCaseSensitiveFileNames: true,
        onUnRecoverableConfigFileDiagnostic: () => {},
    };
}

function findProjectConfig(fileName: string, workspace: WorkspaceIndex): string | undefined {
    const directory = dirname(fileName);
    const fileExists = (configPath: string) => workspace.fileExists(configPath);

    return ts.findConfigFile(directory, fileExists, "tsconfig.json") ??
        ts.findConfigFile(directory, fileExists, "jsconfig.json");
}

function compilerOptionsFor(fileName: string, workspace: WorkspaceIndex): ts.CompilerOptions {
    const configPath = findProjectConfig(fileName, workspace);
    if (!configPath) {
        return defaultCompilerOptions;
    }

    const cached = compilerOptionsByConfig.get(configPath);
    if (cached) {
        return cached;
    }

    const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, configHostOf(workspace));
    const options = parsed ? { ...defaultCompilerOptions, ...parsed.options } : defaultCompilerOptions;
    compilerOptionsByConfig.set(configPath, options);
    return options;
}

export function clearTypeScriptResolutionCache() {
    compilerOptionsByConfig.clear();
}

export function readTypeScriptImportSpecifiers(text: string): string[] {
    return ts.preProcessFile(text, true, true).importedFiles.map((file) => file.fileName);
}

export function readTypeScriptImports(text: string, fileName: string): ImportSpec[] {
    const sourceFile = parseTypeScript(text, fileName);
    const imports: ImportSpec[] = [];

    for (const statement of sourceFile.statements) {
        if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
            imports.push({
                specifier: statement.moduleSpecifier.text,
                names: importClauseNamesOf(statement).imported,
            });
            continue;
        }

        if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
            imports.push({
                specifier: statement.moduleSpecifier.text,
                names: exportDeclarationNamesOf(statement),
            });
        }
    }

    return imports;
}

export function resolveTypeScriptImport(spec: ImportSpec, fileName: string, workspace: WorkspaceIndex): string[] {
    const options = compilerOptionsFor(fileName, workspace);
    const resolution = ts.resolveModuleName(spec.specifier, fileName, options, resolutionHostOf(workspace));
    const resolvedFileName = resolution.resolvedModule?.resolvedFileName;

    if (!resolvedFileName) {
        return [];
    }
    return [resolvedFileName];
}
