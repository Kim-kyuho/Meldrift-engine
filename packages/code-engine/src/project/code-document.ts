import {
    emptyWorkspaceIndex,
    findFileLanguage,
    type CodeLanguage,
    type LanguageAdapter,
} from "../languages/language-adapter.js";
import { basename, normalizePath } from "../languages/posix-path.js";
import {
    emptyCodeModel,
    exportKeysFor,
    importerKeyOf,
    type CodeModel,
    type CodeObject,
    type ImporterLink,
} from "../model/code-objects.js";
import type { CodeProject, ProjectChange } from "./code-project.js";
import type { ImportIndex } from "./import-index.js";

export type FocusRequest =
    | { type: "key"; key: string }
    | { type: "exports"; names: string[] }
    | { type: "importOf"; path: string };

export type LinkTarget = {
    paths: string[];
    external: boolean;
    focus: FocusRequest;
};

export type CodeSnapshot = {
    path: string;
    text: string;
    model: CodeModel;
    importers: ImporterLink[];
    indexing: boolean;
    dirtyKeys: string[];
};

type ImporterSource = {
    filePath: string;
    names: string[];
};

type SnapshotListener = (snapshot: CodeSnapshot) => void;

const nodeModulesSegment = "/node_modules/";

async function preparedAdapterOf(language: CodeLanguage | null): Promise<LanguageAdapter | null> {
    if (!language) {
        return null;
    }

    try {
        const adapter = await language.load();
        await adapter.prepare();
        return adapter;
    } catch (error) {
        console.error("[Meldrift Code] Failed to load the parser", language.id, error);
        return null;
    }
}

// 프로젝트 파일 하나의 코드 모델. 파일 내용은 프로젝트에서 읽고, 프로젝트가 바뀌면 따라간다.
export class CodeDocument {
    private model: CodeModel = emptyCodeModel;
    private modelText = "";
    private savedText = "";
    private savedBlocks = new Map<string, string>();
    private importerSources: ImporterSource[] = [];
    private importers: ImporterLink[] = [];
    private readonly importIndex: ImportIndex | null;
    private readonly listeners = new Set<SnapshotListener>();
    private readonly stops: (() => void)[] = [];

    static async open(project: CodeProject, filePath: string): Promise<CodeDocument> {
        const path = normalizePath(filePath);
        const language = findFileLanguage(path);
        const adapter = await preparedAdapterOf(language);
        const document = new CodeDocument(project, path, language, adapter);
        document.start();
        return document;
    }

    private constructor(
        private readonly project: CodeProject,
        readonly path: string,
        private readonly language: CodeLanguage | null,
        private readonly adapter: LanguageAdapter | null,
    ) {
        this.importIndex = language && adapter ? project.importIndexFor(language, adapter) : null;
        this.modelText = project.readFile(path) ?? "";
        this.model = this.buildModel(this.modelText);
        this.markSaved();
    }

    get languageSupported(): boolean {
        return this.adapter !== null;
    }

    get languageId(): string | null {
        return this.language?.id ?? null;
    }

    get text(): string {
        return this.modelText;
    }

    onDidChange(listener: SnapshotListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    snapshot(): CodeSnapshot {
        return {
            path: this.path,
            text: this.modelText,
            model: this.model,
            importers: this.importers,
            indexing: this.importIndex ? !this.importIndex.isReady : false,
            dirtyKeys: this.dirtyKeys(),
        };
    }

    // 지금 내용을 저장된 내용으로 본다. 카드의 저장 안 됨 표시가 사라진다.
    markSaved() {
        this.savedText = this.modelText;
        this.savedBlocks = new Map(
            this.model.objects.map((object) => [object.key, this.modelText.slice(object.range.start, object.range.end)]),
        );
        this.emit();
    }

    linkTarget(key: string): LinkTarget | null {
        const importer = this.importers.find((link) => link.key === key);
        if (importer) {
            return {
                paths: [importer.path],
                external: false,
                focus: { type: "importOf", path: this.path },
            };
        }

        const target = this.model.objects.find((object) => object.key === key)?.importTarget;
        if (!target || target.paths.length === 0) {
            return null;
        }

        return {
            paths: target.paths,
            external: target.external,
            focus: { type: "exports", names: target.names },
        };
    }

    resolveFocusKey(request: FocusRequest): string | null {
        if (request.type === "key") {
            return request.key;
        }

        if (request.type === "exports") {
            const [key] = exportKeysFor(this.model.exports, request.names);
            const target = this.model.exports.find((item) => item.key === key);
            return target ? target.targetKey ?? target.key : null;
        }

        const importObject = this.model.objects.find((object) => {
            return object.importTarget?.paths.includes(request.path) ?? false;
        });
        return importObject?.key ?? null;
    }

    dispose() {
        for (const stop of this.stops) {
            stop();
        }
        this.listeners.clear();
    }

    private start() {
        this.stops.push(this.project.onDidChange((changes) => this.handleProjectChange(changes)));

        if (!this.importIndex) {
            return;
        }
        this.stops.push(this.importIndex.onDidChange(() => this.handleIndexChange()));
        if (this.importIndex.isReady) {
            this.refreshImporters();
            return;
        }
        void this.importIndex.start();
    }

    private emit() {
        if (this.listeners.size === 0) {
            return;
        }

        const snapshot = this.snapshot();
        for (const listener of this.listeners) {
            listener(snapshot);
        }
    }

    private handleProjectChange(changes: ProjectChange[]) {
        if (!changes.some((change) => change.path === this.path && change.kind !== "delete")) {
            return;
        }

        const text = this.project.readFile(this.path) ?? "";
        if (text === this.modelText) {
            return;
        }

        this.modelText = text;
        this.model = this.buildModel(text);
        this.updateImporterTargets();
        this.emit();
    }

    private handleIndexChange() {
        this.model = this.buildModel(this.modelText);
        this.refreshImporters();
        this.emit();
    }

    private buildModel(text: string): CodeModel {
        if (!this.adapter) {
            return emptyCodeModel;
        }

        try {
            const objects = this.adapter.extractCodeObjects(text, this.path, this.importIndex ?? emptyWorkspaceIndex);
            this.resolveImportTargets(objects);

            return {
                objects,
                exports: this.adapter.extractExports(text, this.path, objects),
                relations: this.adapter.resolveLocalRelations(text, this.path, objects),
            };
        } catch (error) {
            console.error("[Meldrift Code] Failed to read code objects", error);
            return emptyCodeModel;
        }
    }

    private resolveImportTargets(objects: CodeObject[]) {
        if (!this.adapter || !this.importIndex) {
            return;
        }

        for (const object of objects) {
            const target = object.importTarget;
            if (!target) {
                continue;
            }

            const spec = { specifier: target.specifier, names: target.names };
            const resolvedPaths = this.adapter.resolveImport(spec, this.path, this.importIndex);
            if (resolvedPaths.length === 0) {
                continue;
            }

            target.paths = resolvedPaths;
            target.external = resolvedPaths.every((resolvedPath) => {
                return resolvedPath.includes(nodeModulesSegment) || !this.project.fileExists(resolvedPath);
            });
        }
    }

    private dirtyKeys(): string[] {
        if (this.modelText === this.savedText) {
            return [];
        }

        return this.model.objects
            .filter((object) => {
                return this.savedBlocks.get(object.key) !== this.modelText.slice(object.range.start, object.range.end);
            })
            .map((object) => object.key);
    }

    private refreshImporters() {
        if (!this.adapter || !this.importIndex) {
            return;
        }

        const sources: ImporterSource[] = [];

        for (const importerPath of this.importIndex.importersOf(this.path)) {
            const specifiers = new Set(
                this.importIndex.importsOf(importerPath)
                    .filter((edge) => edge.target === this.path)
                    .map((edge) => edge.specifier),
            );
            const names = new Set<string>();
            const text = this.project.readFile(importerPath);
            if (text === null) {
                continue;
            }

            try {
                for (const spec of this.adapter.readImports(text, importerPath)) {
                    if (specifiers.has(spec.specifier)) {
                        spec.names.forEach((name) => names.add(name));
                    }
                }
            } catch {
                continue;
            }

            sources.push({ filePath: importerPath, names: [...names] });
        }

        this.importerSources = sources;
        this.updateImporterTargets();
    }

    private updateImporterTargets() {
        this.importers = this.importerSources.map((source) => ({
            key: importerKeyOf(source.filePath.replace(/^\//, "")),
            path: source.filePath,
            label: basename(source.filePath),
            names: source.names,
            targets: exportKeysFor(this.model.exports, source.names),
        }));
    }
}
