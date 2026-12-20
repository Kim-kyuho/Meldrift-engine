import type { CodeLanguage, CodeLanguageId, LanguageAdapter } from "../languages/language-adapter.js";
import { dirname, normalizePath } from "../languages/posix-path.js";
import { ImportIndex } from "./import-index.js";

export type ProjectChangeKind = "create" | "change" | "delete";

export type ProjectChange = {
    path: string;
    kind: ProjectChangeKind;
};

export type ProjectFile = {
    path: string;
    text: string;
};

type ChangeListener = (changes: ProjectChange[]) => void;

function ancestorsOf(filePath: string): string[] {
    const directories: string[] = [];
    let directory = dirname(filePath);

    while (directory !== "/" && directory !== ".") {
        directories.push(directory);
        directory = dirname(directory);
    }
    directories.push("/");

    return directories;
}

// 호스트(로컬 폴더, GitHub 등)가 읽어 준 파일을 메모리에 둔다. 경로는 "/"로 시작한다.
export class CodeProject {
    private readonly files = new Map<string, string>();
    private readonly directoryCounts = new Map<string, number>();
    private readonly listeners = new Set<ChangeListener>();
    private readonly importIndexes = new Map<CodeLanguageId, ImportIndex>();

    constructor(files: Iterable<ProjectFile> = []) {
        for (const file of files) {
            this.addFile(normalizePath(file.path), file.text);
        }
    }

    get paths(): string[] {
        return [...this.files.keys()];
    }

    readFile(filePath: string): string | null {
        return this.files.get(normalizePath(filePath)) ?? null;
    }

    fileExists(filePath: string): boolean {
        return this.files.has(normalizePath(filePath));
    }

    directoryExists(directoryPath: string): boolean {
        return this.directoryCounts.has(normalizePath(directoryPath));
    }

    writeFile(filePath: string, text: string) {
        const path = normalizePath(filePath);
        const previous = this.files.get(path);
        if (previous === text) {
            return;
        }

        if (previous === undefined) {
            this.addFile(path, text);
        } else {
            this.files.set(path, text);
        }
        this.emit([{ path, kind: previous === undefined ? "create" : "change" }]);
    }

    deleteFile(filePath: string) {
        const path = normalizePath(filePath);
        if (!this.files.delete(path)) {
            return;
        }

        for (const directory of ancestorsOf(path)) {
            const count = (this.directoryCounts.get(directory) ?? 0) - 1;
            if (count > 0) {
                this.directoryCounts.set(directory, count);
            } else {
                this.directoryCounts.delete(directory);
            }
        }
        this.emit([{ path, kind: "delete" }]);
    }

    onDidChange(listener: ChangeListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    importIndexFor(language: CodeLanguage, adapter: LanguageAdapter): ImportIndex {
        let importIndex = this.importIndexes.get(language.id);
        if (!importIndex) {
            importIndex = new ImportIndex(this, language, adapter);
            this.importIndexes.set(language.id, importIndex);
        }
        return importIndex;
    }

    dispose() {
        for (const importIndex of this.importIndexes.values()) {
            importIndex.dispose();
        }
        this.importIndexes.clear();
        this.listeners.clear();
    }

    private addFile(path: string, text: string) {
        this.files.set(path, text);
        for (const directory of ancestorsOf(path)) {
            this.directoryCounts.set(directory, (this.directoryCounts.get(directory) ?? 0) + 1);
        }
    }

    private emit(changes: ProjectChange[]) {
        for (const listener of this.listeners) {
            listener(changes);
        }
    }
}
