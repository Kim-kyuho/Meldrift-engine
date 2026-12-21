import type { Node } from "web-tree-sitter";
import type { CodeObject, CodeRelation, CodeRelationKind } from "../../model/code-objects.js";
import { walkNamed } from "./syntax-tree.js";

export type IdentifierRole =
    | { type: "skip" }
    | { type: "declaration" }
    | { type: "name"; isType: boolean; isWrite: boolean }
    | { type: "member"; isWrite: boolean };

export type RelationSyntax = {
    identifierTypes: ReadonlySet<string>;
    implicitMembers: boolean;
    roleOf(node: Node): IdentifierRole;
};

type NameScope = Map<string, CodeObject[]>;

type NameScopes = {
    topLevel: NameScope;
    members: Map<string, NameScope>;
};

type IdentifierUse = {
    name: string;
    owner: CodeObject;
    role: IdentifierRole;
};

export const skipRole: IdentifierRole = { type: "skip" };
export const declarationRole: IdentifierRole = { type: "declaration" };

const ownerKinds = new Set(["function", "state", "constant", "entity"]);
const typeKinds = new Set(["frame", "entity", "import"]);

function addName(scope: NameScope, name: string, object: CodeObject) {
    const objects = scope.get(name) ?? [];
    if (!objects.includes(object)) {
        objects.push(object);
    }
    scope.set(name, objects);
}

function buildScopes(objects: CodeObject[]): NameScopes {
    const scopes: NameScopes = {
        topLevel: new Map(),
        members: new Map(),
    };

    for (const object of objects) {
        const names = object.kind === "import" ? object.aliases : [object.name, ...object.aliases];
        let scope = scopes.topLevel;

        if (object.frameKey !== null) {
            scope = scopes.members.get(object.frameKey) ?? new Map();
            scopes.members.set(object.frameKey, scope);
        }

        for (const name of names) {
            addName(scope, name, object);
        }
    }

    return scopes;
}

function outermostOwnersOf(objects: CodeObject[]): CodeObject[] {
    const candidates = objects
        .filter((object) => ownerKinds.has(object.kind))
        .sort((left, right) => left.range.start - right.range.start || right.range.end - left.range.end);
    const owners: CodeObject[] = [];

    for (const candidate of candidates) {
        const last = owners[owners.length - 1];
        if (last && candidate.range.end <= last.range.end) {
            continue;
        }
        owners.push(candidate);
    }

    return owners;
}

function findOwner(owners: CodeObject[], position: number): CodeObject | null {
    let low = 0;
    let high = owners.length - 1;

    while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const owner = owners[middle];

        if (position < owner.range.start) {
            high = middle - 1;
        } else if (position >= owner.range.end) {
            low = middle + 1;
        } else {
            return owner;
        }
    }

    return null;
}

function rangeSize(object: CodeObject): number {
    return object.range.end - object.range.start;
}

function framesContaining(frames: CodeObject[], start: number, end: number): CodeObject[] {
    return frames
        .filter((frame) => frame.range.start <= start && end <= frame.range.end)
        .sort((left, right) => rangeSize(left) - rangeSize(right));
}

function relationKindOf(role: IdentifierRole, target: CodeObject): CodeRelationKind | null {
    const isType = role.type === "name" && role.isType;
    const isWrite = role.type !== "skip" && role.type !== "declaration" && role.isWrite;

    switch (target.kind) {
        case "import":
            return "import";
        case "function":
            return "call";
        case "frame":
            return isType ? "type" : "call";
        case "entity":
            return isType ? "type" : "read";
        case "state":
        case "prop":
        case "constant":
            return isWrite ? "write" : "read";
        default:
            return null;
    }
}

export function resolveSyntaxRelations(root: Node, objects: CodeObject[], syntax: RelationSyntax): CodeRelation[] {
    const scopes = buildScopes(objects);
    const owners = outermostOwnersOf(objects);
    const frames = objects.filter((object) => object.kind === "frame");
    const framesByKey = new Map(frames.map((frame) => [frame.key, frame]));
    const uses: IdentifierUse[] = [];
    const localNames = new Map<string, Set<string>>();
    const relations: CodeRelation[] = [];
    const relationIds = new Set<string>();

    const findOwnerAt = (position: number) => {
        return findOwner(owners, position) ?? framesContaining(frames, position, position + 1)[0] ?? null;
    };

    const frameOf = (owner: CodeObject): CodeObject | null => {
        if (owner.kind === "frame") {
            return owner;
        }
        return owner.frameKey ? framesByKey.get(owner.frameKey) ?? null : null;
    };

    walkNamed(root, (node) => {
        if (!syntax.identifierTypes.has(node.type)) {
            return;
        }

        const owner = findOwnerAt(node.startIndex);
        if (!owner) {
            return;
        }

        const use: IdentifierUse = {
            name: node.text,
            owner,
            role: syntax.roleOf(node),
        };
        uses.push(use);

        if (use.role.type === "declaration" && use.name !== owner.name && !owner.aliases.includes(use.name)) {
            const names = localNames.get(owner.key) ?? new Set<string>();
            names.add(use.name);
            localNames.set(owner.key, names);
        }
    });

    const matchesOf = (use: IdentifierUse, scope: NameScope | undefined): CodeObject[] => {
        const found = scope?.get(use.name) ?? [];
        if (use.role.type === "name" && use.role.isType) {
            return found.filter((object) => typeKinds.has(object.kind));
        }
        return found;
    };

    const targetsOf = (use: IdentifierUse): CodeObject[] => {
        const frame = frameOf(use.owner);

        if (use.role.type === "member") {
            return frame ? matchesOf(use, scopes.members.get(frame.key)) : [];
        }
        if (localNames.get(use.owner.key)?.has(use.name)) {
            return [];
        }
        if (syntax.implicitMembers && frame) {
            for (const enclosing of framesContaining(frames, frame.range.start, frame.range.end)) {
                const found = matchesOf(use, scopes.members.get(enclosing.key));
                if (found.length > 0) {
                    return found;
                }
            }
        }
        return matchesOf(use, scopes.topLevel);
    };

    const addRelation = (from: string, to: string, kind: CodeRelationKind) => {
        const id = `${from}\u0000${to}\u0000${kind}`;
        if (relationIds.has(id)) {
            return;
        }
        relationIds.add(id);
        relations.push({ from, to, kind });
    };

    for (const use of uses) {
        if (use.role.type === "skip" || use.role.type === "declaration") {
            continue;
        }

        for (const target of targetsOf(use)) {
            const owner = use.owner;
            if (target.key === owner.key || target.key === owner.frameKey) {
                continue;
            }
            if (owner.kind === "frame" && target.frameKey === owner.key) {
                continue;
            }

            const kind = relationKindOf(use.role, target);
            if (kind) {
                addRelation(owner.key, target.key, kind);
            }
        }
    }

    return relations;
}
