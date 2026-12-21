import type { CodeLanguage, LanguageAdapter, WorkspaceIndex } from "../languages/language-adapter.js";
import { basename, dirname, extname } from "../languages/posix-path.js";
import { isPathEndingWith } from "../languages/workspace-paths.js";
import type { CodeProject, ProjectChange } from "./code-project.js";

export type ImportEdge = {
    specifier: string;
    target: string;
};

const excludedFolders = ["node_modules", "dist", "out", "build", "coverage", ".next", ".git", ".vscode-test"];
const maxIndexedFiles = 20000;
const yieldEvery = 50;
const changeDelay = 300;
const nodeModulesSegment = "/node_modules/";

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const scopeOf = (qualifiedName: string) => qualifiedName.slice(0, Math.max(0, qualifiedName.lastIndexOf(".")));

// 프로젝트에서 같은 언어 파일의 import를 모두 읽어 "이 파일을 쓰는 파일"과 선언 위치를 찾는다.
export class ImportIndex implements WorkspaceIndex {
    private readonly importsBySource = new Map<string, ImportEdge[]>();
    private readonly importersByTarget = new Map<string, Set<string>>();
    private readonly filesByBaseName = new Map<string, Set<string>>();
    private readonly declarationsByFile = new Map<string, string[]>();
    private readonly filesByDeclaration = new Map<string, Set<string>>();
    private readonly listeners = new Set<() => void>();
    private readonly pendingFiles = new Set<string>();
    private readonly excluded: Set<string>;
    private stopWatching: (() => void) | null = null;
    private changeTimer: ReturnType<typeof setTimeout> | null = null;
    private building: Promise<void> | null = null;
    private ready = false;
    private disposed = false;

    constructor(
        private readonly project: CodeProject,
        private readonly language: CodeLanguage,
        private readonly adapter: LanguageAdapter,
    ) {
        this.excluded = new Set([...excludedFolders, ...language.excludedFolders]);
    }

    get isReady(): boolean {
        return this.ready;
    }

    start(): Promise<void> {
        if (!this.building) {
            this.stopWatching = this.project.onDidChange((changes) => this.handleChanges(changes));
            this.building = this.build().catch((error: unknown) => {
                console.error("[Meldrift Code] Failed to build the import index", error);
            });
        }
        return this.building;
    }

    onDidChange(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    importersOf(filePath: string): string[] {
        return [...(this.importersByTarget.get(filePath) ?? [])].sort();
    }

    importsOf(filePath: string): ImportEdge[] {
        return this.importsBySource.get(filePath) ?? [];
    }

    filesEndingWith(pathSuffix: string): string[] {
        const baseName = pathSuffix.slice(pathSuffix.lastIndexOf("/") + 1);
        return [...(this.filesByBaseName.get(baseName) ?? [])].filter((file) => isPathEndingWith(file, pathSuffix));
    }

    filesDeclaring(qualifiedName: string): string[] {
        return [...(this.filesByDeclaration.get(qualifiedName) ?? [])];
    }

    fileExists(filePath: string): boolean {
        return this.project.fileExists(filePath);
    }

    directoryExists(directoryPath: string): boolean {
        return this.project.directoryExists(directoryPath);
    }

    readFile(filePath: string): string | null {
        return this.project.readFile(filePath);
    }

    dispose() {
        this.disposed = true;
        if (this.changeTimer) {
            clearTimeout(this.changeTimer);
        }
        this.stopWatching?.();
        this.listeners.clear();
    }

    private emitChange() {
        for (const listener of this.listeners) {
            listener();
        }
    }

    private isIndexedFile(filePath: string): boolean {
        if (!this.language.fileExtensions.includes(extname(filePath).toLowerCase())) {
            return false;
        }
        return !filePath.split("/").some((segment) => this.excluded.has(segment));
    }

    private isConfigFile(filePath: string): boolean {
        return this.language.configFilePattern?.test(basename(filePath)) ?? false;
    }

    private async build() {
        await this.adapter.prepare();

        const files = this.project.paths.filter((file) => this.isIndexedFile(file)).slice(0, maxIndexedFiles);
        files.forEach((file) => this.addKnownFile(file));

        if (this.adapter.readDeclarations) {
            await this.forEachFile(files, (file) => this.updateDeclarations(file));
        }
        await this.forEachFile(files, (file) => this.indexFile(file));

        if (this.disposed) {
            return;
        }
        this.ready = true;
        this.emitChange();
    }

    private async forEachFile(files: string[], task: (file: string) => unknown) {
        for (let index = 0; index < files.length && !this.disposed; index += 1) {
            task(files[index]);
            if (index % yieldEvery === yieldEvery - 1) {
                await yieldToEventLoop();
            }
        }
    }

    private handleChanges(changes: ProjectChange[]) {
        for (const change of changes) {
            if (this.isConfigFile(change.path)) {
                this.resetResolution();
                continue;
            }
            if (!this.isIndexedFile(change.path)) {
                continue;
            }

            this.pendingFiles.add(change.path);
            if (change.kind !== "change") {
                this.queueSiblings(change.path);
            }
        }
        this.scheduleFlush();
    }

    private queueSiblings(filePath: string) {
        const directory = dirname(filePath);

        for (const files of this.filesByBaseName.values()) {
            for (const file of files) {
                if (dirname(file) === directory) {
                    this.pendingFiles.add(file);
                }
            }
        }
    }

    private scheduleFlush() {
        if (this.pendingFiles.size === 0) {
            return;
        }
        if (this.changeTimer) {
            clearTimeout(this.changeTimer);
        }
        this.changeTimer = setTimeout(() => this.flushPendingFiles(), changeDelay);
    }

    private flushPendingFiles() {
        this.changeTimer = null;
        const files = new Set(this.pendingFiles);
        this.pendingFiles.clear();

        if (this.adapter.readDeclarations) {
            for (const filePath of [...files]) {
                const changedScopes = this.updateDeclarations(filePath);
                this.filesInScopes(changedScopes).forEach((file) => files.add(file));
            }
        }

        for (const filePath of files) {
            this.indexFile(filePath);
        }
        this.emitChange();
    }

    private resetResolution() {
        this.adapter.clearResolutionCache();
        for (const source of this.importsBySource.keys()) {
            this.pendingFiles.add(source);
        }
    }

    private addKnownFile(filePath: string) {
        const baseName = basename(filePath);
        const files = this.filesByBaseName.get(baseName) ?? new Set<string>();
        files.add(filePath);
        this.filesByBaseName.set(baseName, files);
    }

    private forgetFile(filePath: string) {
        this.filesByBaseName.get(basename(filePath))?.delete(filePath);
    }

    private updateDeclarations(filePath: string): Set<string> {
        const text = this.project.readFile(filePath);
        const next = text === null ? [] : this.readDeclarations(text, filePath);
        const previous = this.declarationsByFile.get(filePath) ?? [];

        for (const name of previous) {
            this.filesByDeclaration.get(name)?.delete(filePath);
        }
        for (const name of next) {
            const files = this.filesByDeclaration.get(name) ?? new Set<string>();
            files.add(filePath);
            this.filesByDeclaration.set(name, files);
        }

        if (next.length > 0) {
            this.declarationsByFile.set(filePath, next);
        } else {
            this.declarationsByFile.delete(filePath);
        }

        if (previous.join("\n") === next.join("\n")) {
            return new Set();
        }
        return new Set([...previous, ...next].map(scopeOf));
    }

    private filesInScopes(scopes: Set<string>): string[] {
        if (scopes.size === 0) {
            return [];
        }

        return [...this.declarationsByFile.entries()]
            .filter(([, declarations]) => declarations.some((name) => scopes.has(scopeOf(name))))
            .map(([file]) => file);
    }

    private removeSource(source: string) {
        for (const edge of this.importsBySource.get(source) ?? []) {
            this.importersByTarget.get(edge.target)?.delete(source);
        }
        this.importsBySource.delete(source);
    }

    private readDeclarations(text: string, source: string): string[] {
        try {
            return this.adapter.readDeclarations?.(text, source) ?? [];
        } catch (error) {
            console.error("[Meldrift Code] Failed to read declarations", source, error);
            return [];
        }
    }

    private readSpecifiers(text: string, source: string): string[] {
        try {
            return this.adapter.readImportSpecifiers(text, source);
        } catch (error) {
            console.error("[Meldrift Code] Failed to read imports", source, error);
            return [];
        }
    }

    private indexFile(source: string) {
        this.removeSource(source);

        const text = this.project.readFile(source);
        if (text === null) {
            this.forgetFile(source);
            return;
        }
        this.addKnownFile(source);

        const edges: ImportEdge[] = [];
        for (const specifier of this.readSpecifiers(text, source)) {
            for (const target of this.adapter.resolveImport({ specifier, names: [] }, source, this)) {
                const isDuplicate = edges.some((edge) => edge.specifier === specifier && edge.target === target);
                if (target === source || target.includes(nodeModulesSegment) || isDuplicate) {
                    continue;
                }

                edges.push({ specifier, target });
                const importers = this.importersByTarget.get(target) ?? new Set<string>();
                importers.add(source);
                this.importersByTarget.set(target, importers);
            }
        }

        this.importsBySource.set(source, edges);
    }
}
