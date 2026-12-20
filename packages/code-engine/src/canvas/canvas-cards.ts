import { layoutCardsOf, type LayoutCard } from "../model/canvas-layout.js";
import {
    exportedKeysOf,
    type CodeExport,
    type CodeModel,
    type CodeObject,
    type CodeRelation,
    type ImporterLink,
} from "../model/code-objects.js";

export type FocusTarget = {
    key: string;
    seq: number;
};

export type RelationDirection = "outgoing" | "incoming";

export type CanvasCardData = LayoutCard & {
    object: CodeObject | null;
    codeExport: CodeExport | null;
    importer: ImporterLink | null;
    missingDeps: string[];
};

export type CanvasFrameData = {
    key: string;
    name: string;
    detail: string;
    exported: boolean;
};

function namesInScope(objects: CodeObject[], frameKey: string | null): Set<string> {
    const names = new Set<string>();

    for (const object of objects) {
        if (object.frameKey !== frameKey && object.frameKey !== null) {
            continue;
        }
        names.add(object.name);
        for (const alias of object.aliases) {
            names.add(alias);
        }
    }

    return names;
}

function missingDepsOf(object: CodeObject, objects: CodeObject[]): string[] {
    if (object.effectDeps?.type !== "list") {
        return [];
    }

    const names = namesInScope(objects, object.frameKey);
    return object.effectDeps.names.filter((name) => !names.has(name));
}

export function buildCanvasCards(model: CodeModel, importers: ImporterLink[]): CanvasCardData[] {
    const objectByKey = new Map(model.objects.map((object) => [object.key, object]));
    const exportByKey = new Map(model.exports.map((item) => [item.key, item]));
    const importerByKey = new Map(importers.map((importer) => [importer.key, importer]));

    return layoutCardsOf(model, importers).map((card) => {
        const object = objectByKey.get(card.key) ?? null;

        return {
            ...card,
            object,
            codeExport: exportByKey.get(card.key) ?? null,
            importer: importerByKey.get(card.key) ?? null,
            missingDeps: object ? missingDepsOf(object, model.objects) : [],
        };
    });
}

export function buildCanvasFrames(model: CodeModel): CanvasFrameData[] {
    const exportedKeys = exportedKeysOf(model);

    return model.objects
        .filter((object) => object.kind === "frame")
        .map((object) => ({
            key: object.key,
            name: object.name,
            detail: object.detail,
            exported: exportedKeys.has(object.key),
        }));
}

export function buildAllRelations(model: CodeModel, importers: ImporterLink[]): CodeRelation[] {
    const relations = [...model.relations];

    for (const item of model.exports) {
        if (item.targetKey) {
            relations.push({ from: item.key, to: item.targetKey, kind: "export" });
        }
    }

    for (const importer of importers) {
        for (const target of importer.targets) {
            relations.push({ from: importer.key, to: target, kind: "import" });
        }
    }

    return relations;
}

export function focusKeysOf(selectedKey: string | null, model: CodeModel): Set<string> {
    const keys = new Set<string>();

    if (!selectedKey) {
        return keys;
    }

    keys.add(selectedKey);
    for (const object of model.objects) {
        if (object.frameKey === selectedKey) {
            keys.add(object.key);
        }
    }

    return keys;
}

export function relatedKeysOf(relations: CodeRelation[], focusKeys: Set<string>): Map<string, RelationDirection> {
    const related = new Map<string, RelationDirection>();

    for (const relation of relations) {
        if (focusKeys.has(relation.from) && !focusKeys.has(relation.to)) {
            related.set(relation.to, "outgoing");
        } else if (focusKeys.has(relation.to) && !focusKeys.has(relation.from) && !related.has(relation.from)) {
            related.set(relation.from, "incoming");
        }
    }

    return related;
}
