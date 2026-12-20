import type { CodeExport, CodeObject, CodeRelation } from "../model/code-objects.js";
import { extname } from "./posix-path.js";

export type ImportSpec = {
    specifier: string;
    names: string[];
};

export type WorkspaceIndex = {
    filesEndingWith(pathSuffix: string): string[];
    filesDeclaring(qualifiedName: string): string[];
    fileExists(filePath: string): boolean;
    directoryExists(directoryPath: string): boolean;
    readFile(filePath: string): string | null;
};

export interface LanguageAdapter {
    prepare(): Promise<void>;
    extractCodeObjects(text: string, fileName: string, workspace: WorkspaceIndex): CodeObject[];
    resolveLocalRelations(text: string, fileName: string, objects: CodeObject[]): CodeRelation[];
    readDeclarations?(text: string, fileName: string): string[];
    readImportSpecifiers(text: string, fileName: string): string[];
    readImports(text: string, fileName: string): ImportSpec[];
    resolveImport(spec: ImportSpec, fileName: string, workspace: WorkspaceIndex): string[];
    extractExports(text: string, fileName: string, objects: CodeObject[]): CodeExport[];
    clearResolutionCache(): void;
}

export type CodeLanguageId = "typescript" | "java" | "csharp" | "python";

// 분석기는 그 언어 파일을 열 때 불러온다. TypeScript 컴파일러와 문법 wasm이 크기 때문이다.
export type CodeLanguage = {
    id: CodeLanguageId;
    fileExtensions: readonly string[];
    excludedFolders: readonly string[];
    configFilePattern: RegExp | null;
    load(): Promise<LanguageAdapter>;
};

export const codeLanguages: readonly CodeLanguage[] = [
    {
        id: "typescript",
        fileExtensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
        excludedFolders: [],
        configFilePattern: /^(?:tsconfig|jsconfig).*\.json$/,
        load: async () => (await import("./typescript/typescript-adapter.js")).typeScriptAdapter,
    },
    {
        id: "java",
        fileExtensions: [".java"],
        excludedFolders: ["target", ".gradle"],
        configFilePattern: null,
        load: async () => (await import("./java/java-adapter.js")).javaAdapter,
    },
    {
        id: "csharp",
        fileExtensions: [".cs"],
        excludedFolders: ["bin", "obj"],
        configFilePattern: null,
        load: async () => (await import("./csharp/csharp-adapter.js")).cSharpAdapter,
    },
    {
        id: "python",
        fileExtensions: [".py"],
        excludedFolders: [".venv", "venv", ".tox", "__pycache__", "site-packages"],
        configFilePattern: null,
        load: async () => (await import("./python/python-adapter.js")).pythonAdapter,
    },
];

export const emptyWorkspaceIndex: WorkspaceIndex = {
    filesEndingWith: () => [],
    filesDeclaring: () => [],
    fileExists: () => false,
    directoryExists: () => false,
    readFile: () => null,
};

export function findFileLanguage(fileName: string): CodeLanguage | null {
    const extension = extname(fileName).toLowerCase();
    return codeLanguages.find((language) => language.fileExtensions.includes(extension)) ?? null;
}
