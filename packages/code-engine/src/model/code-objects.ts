export type TextRange = {
    start: number;
    end: number;
};

export type CodeObjectKind =
    | "frame"
    | "function"
    | "effect"
    | "state"
    | "prop"
    | "constant"
    | "entity"
    | "import"
    | "return";

export type EffectDeps =
    | { type: "list"; names: string[] }
    | { type: "mount" }
    | { type: "everyRender" };

export type ImportTarget = {
    specifier: string;
    names: string[];
    paths: string[];
    external: boolean;
};

export type CodeObject = {
    key: string;
    kind: CodeObjectKind;
    detail: string;
    name: string;
    frameKey: string | null;
    range: TextRange;
    nameRange: TextRange;
    aliases: string[];
    effectDeps: EffectDeps | null;
    importTarget: ImportTarget | null;
    returnItems: string[] | null;
};

export type CodeExport = {
    key: string;
    name: string;
    detail: string;
    label: string;
    targetKey: string | null;
};

export type CodeRelationKind = "call" | "read" | "write" | "type" | "import" | "trigger" | "export";

export type CodeRelation = {
    from: string;
    to: string;
    kind: CodeRelationKind;
};

export type CodeModel = {
    objects: CodeObject[];
    exports: CodeExport[];
    relations: CodeRelation[];
};

export type ImporterLink = {
    key: string;
    path: string;
    label: string;
    names: string[];
    targets: string[];
};

export const emptyCodeModel: CodeModel = {
    objects: [],
    exports: [],
    relations: [],
};

export const importKeyOf = (specifier: string) => `import:${specifier}`;

export const importerKeyOf = (relativePath: string) => `importer:${relativePath}`;

export const isImporterKey = (key: string) => key.startsWith("importer:");

export const exportKeyOf = (name: string) => `export:${name}`;

export const namespaceExportName = "*";

export function exportKeysFor(exports: CodeExport[], names: string[]): string[] {
    const keys: string[] = [];
    const namespaceExports = exports.filter((item) => item.name === namespaceExportName);

    for (const name of names) {
        let matched = name === namespaceExportName ? exports : exports.filter((item) => item.name === name);
        if (matched.length === 0) {
            matched = namespaceExports;
        }
        for (const item of matched) {
            if (!keys.includes(item.key)) {
                keys.push(item.key);
            }
        }
    }

    return keys;
}

export function exportedKeysOf(model: CodeModel): Set<string> {
    const keys = new Set<string>();

    for (const item of model.exports) {
        if (item.targetKey) {
            keys.add(item.targetKey);
        }
    }

    return keys;
}

export function claimUniqueKey(baseKey: string, usedKeys: Set<string>): string {
    let key = baseKey;
    let index = 2;

    while (usedKeys.has(key)) {
        key = `${baseKey}#${index}`;
        index += 1;
    }

    usedKeys.add(key);
    return key;
}

export function effectKeyOf(frameKey: string, hookName: string, deps: EffectDeps): string {
    if (deps.type === "mount") {
        return `${frameKey}.${hookName}[]`;
    }
    if (deps.type === "everyRender") {
        return `${frameKey}.${hookName}[*]`;
    }
    return `${frameKey}.${hookName}[${deps.names.join(",")}]`;
}

export function effectDepsLabelOf(deps: EffectDeps): string {
    if (deps.type === "mount") {
        return "mount";
    }
    if (deps.type === "everyRender") {
        return "every render";
    }
    return deps.names.join(", ");
}

export function innermostObjectAt(objects: CodeObject[], offset: number): CodeObject | null {
    let found: CodeObject | null = null;

    for (const object of objects) {
        if (offset < object.range.start || offset > object.range.end) {
            continue;
        }
        if (!found || object.range.end - object.range.start < found.range.end - found.range.start) {
            found = object;
        }
    }

    return found;
}

export function sourceObjectOf(model: CodeModel, key: string): CodeObject | null {
    const object = model.objects.find((candidate) => candidate.key === key);
    if (object) {
        return object;
    }

    const targetKey = model.exports.find((item) => item.key === key)?.targetKey;
    if (!targetKey) {
        return null;
    }
    return model.objects.find((candidate) => candidate.key === targetKey) ?? null;
}
