import ts from "typescript";
import type { CodeObject, CodeRelation, CodeRelationKind, TextRange } from "../../model/code-objects.js";
import { effectHookNames } from "./typescript-objects.js";
import { calleeNameOf, parseTypeScript, propertyNameText } from "./typescript-source.js";

type NameScope = Map<string, CodeObject>;

type RelationScopes = {
    topLevel: NameScope;
    frames: Map<string, NameScope>;
    classMembers: Map<string, NameScope>;
};

type ParameterTypeOwners = {
    node: ts.Node;
    owners: CodeObject[];
};

const sourceKinds = new Set(["function", "effect", "state", "constant", "entity", "return"]);
const setterHookNames = new Set(["useState", "useReducer"]);

function addName(scope: NameScope, name: string, object: CodeObject) {
    if (!scope.has(name)) {
        scope.set(name, object);
    }
}

function isDeclaredName(object: CodeObject, text: string): boolean {
    return text.slice(object.nameRange.start, object.nameRange.end) === object.name;
}

function buildScopes(objects: CodeObject[], text: string): RelationScopes {
    const scopes: RelationScopes = {
        topLevel: new Map(),
        frames: new Map(),
        classMembers: new Map(),
    };
    const classFrameKeys = new Set(
        objects
            .filter((object) => object.kind === "frame" && object.detail === "class")
            .map((object) => object.key),
    );

    for (const object of objects) {
        if (object.kind === "import") {
            for (const localName of object.aliases) {
                addName(scopes.topLevel, localName, object);
            }
            continue;
        }

        if (object.frameKey === null) {
            if (isDeclaredName(object, text)) {
                addName(scopes.topLevel, object.name, object);
            }
            for (const alias of object.aliases) {
                addName(scopes.topLevel, alias, object);
            }
            continue;
        }

        if (classFrameKeys.has(object.frameKey)) {
            const members = scopes.classMembers.get(object.frameKey) ?? new Map();
            addName(members, object.name, object);
            scopes.classMembers.set(object.frameKey, members);
            continue;
        }

        const frameScope = scopes.frames.get(object.frameKey) ?? new Map();
        if (isDeclaredName(object, text)) {
            addName(frameScope, object.name, object);
        }
        for (const alias of object.aliases) {
            addName(frameScope, alias, object);
        }
        scopes.frames.set(object.frameKey, frameScope);
    }

    return scopes;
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

function isDeclarationName(node: ts.Identifier): boolean {
    const parent = node.parent;

    if (
        ts.isVariableDeclaration(parent) ||
        ts.isParameter(parent) ||
        ts.isFunctionDeclaration(parent) ||
        ts.isFunctionExpression(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isClassExpression(parent) ||
        ts.isTypeParameterDeclaration(parent) ||
        ts.isTypeAliasDeclaration(parent) ||
        ts.isInterfaceDeclaration(parent) ||
        ts.isEnumDeclaration(parent) ||
        ts.isEnumMember(parent)
    ) {
        return parent.name === node;
    }

    if (ts.isBindingElement(parent)) {
        return parent.name === node || parent.propertyName === node;
    }

    return false;
}

function isMemberName(node: ts.Identifier): boolean {
    const parent = node.parent;

    if (
        ts.isPropertyAssignment(parent) ||
        ts.isPropertyDeclaration(parent) ||
        ts.isPropertySignature(parent) ||
        ts.isMethodDeclaration(parent) ||
        ts.isMethodSignature(parent) ||
        ts.isGetAccessorDeclaration(parent) ||
        ts.isSetAccessorDeclaration(parent) ||
        ts.isJsxAttribute(parent)
    ) {
        return parent.name === node;
    }

    if (ts.isQualifiedName(parent)) {
        return parent.right === node;
    }

    return ts.isImportSpecifier(parent) ||
        ts.isExportSpecifier(parent) ||
        ts.isImportClause(parent) ||
        ts.isNamespaceImport(parent) ||
        ts.isLabeledStatement(parent) ||
        ts.isBreakOrContinueStatement(parent);
}

function isIntrinsicTagName(node: ts.Identifier): boolean {
    const parent = node.parent;
    const isTagName = (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent)) &&
        parent.tagName === node;

    return isTagName && /^[a-z]/.test(node.text);
}

function isTypePosition(node: ts.Node): boolean {
    let current: ts.Node | undefined = node.parent;

    while (current && !ts.isSourceFile(current)) {
        if (ts.isTypeNode(current)) {
            return true;
        }
        if (ts.isExpression(current) || ts.isStatement(current) || ts.isBlock(current)) {
            return false;
        }
        current = current.parent;
    }

    return false;
}

function isAssignmentTarget(node: ts.Identifier): boolean {
    let expression: ts.Node = node;
    const parent = node.parent;

    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        expression = parent;
    }

    while (
        (ts.isPropertyAccessExpression(expression.parent) || ts.isElementAccessExpression(expression.parent)) &&
        expression.parent.expression === expression
    ) {
        expression = expression.parent;
    }

    const container = expression.parent;
    if (ts.isBinaryExpression(container) && container.left === expression) {
        const operator = container.operatorToken.kind;
        return operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment;
    }

    if (ts.isPrefixUnaryExpression(container) || ts.isPostfixUnaryExpression(container)) {
        return container.operator === ts.SyntaxKind.PlusPlusToken || container.operator === ts.SyntaxKind.MinusMinusToken;
    }

    return false;
}

function relationKindOf(node: ts.Identifier, name: string, target: CodeObject): CodeRelationKind | null {
    switch (target.kind) {
        case "import":
            return "import";
        case "function":
        case "frame":
            return "call";
        case "entity":
            return isTypePosition(node) ? "type" : "read";
        case "state":
        case "prop":
        case "constant": {
            const isSetter = target.kind === "state" &&
                setterHookNames.has(target.detail) &&
                target.aliases.includes(name);
            return isSetter || isAssignmentTarget(node) ? "write" : "read";
        }
        default:
            return null;
    }
}

function propsWithin(props: CodeObject[], node: ts.Node, sourceFile: ts.SourceFile): CodeObject[] {
    const start = node.getStart(sourceFile);
    return props.filter((prop) => prop.range.start >= start && prop.range.end <= node.end);
}

function bindingPropertyNameOf(element: ts.BindingElement, sourceFile: ts.SourceFile): string | null {
    if (element.dotDotDotToken) {
        return null;
    }
    if (element.propertyName) {
        return propertyNameText(element.propertyName, sourceFile);
    }
    return ts.isIdentifier(element.name) ? element.name.text : null;
}

function parameterTypeOwnersOf(
    parameter: ts.ParameterDeclaration,
    props: CodeObject[],
    sourceFile: ts.SourceFile,
): ParameterTypeOwners[] {
    const type = parameter.type;
    const name = parameter.name;
    const parameterProps = propsWithin(props, name, sourceFile);

    if (!type || parameterProps.length === 0) {
        return [];
    }

    if (!ts.isTypeLiteralNode(type) || !ts.isObjectBindingPattern(name)) {
        return [{ node: type, owners: parameterProps }];
    }

    return type.members.map((member) => {
        const memberName = member.name ? propertyNameText(member.name, sourceFile) : null;
        const element = name.elements.find((candidate) => {
            return memberName !== null && bindingPropertyNameOf(candidate, sourceFile) === memberName;
        });
        return { node: member, owners: element ? propsWithin(props, element, sourceFile) : [] };
    });
}

function scopeKeyOf(owner: CodeObject): string | null {
    return owner.kind === "frame" ? owner.key : owner.frameKey;
}

function collectLocalNames(
    sourceFile: ts.SourceFile,
    findOwnerAt: (position: number) => CodeObject | null,
    scopes: RelationScopes,
): Map<string, Set<string>> {
    const localNames = new Map<string, Set<string>>();

    const isOwnName = (owner: CodeObject, name: string) => {
        if (owner.kind === "frame") {
            return scopes.frames.get(owner.key)?.has(name) ?? false;
        }
        return owner.name === name || owner.aliases.includes(name);
    };

    const visit = (node: ts.Node) => {
        if (ts.isIdentifier(node) && isDeclarationName(node)) {
            const owner = findOwnerAt(node.getStart(sourceFile));
            if (owner && !isOwnName(owner, node.text)) {
                const names = localNames.get(owner.key) ?? new Set<string>();
                names.add(node.text);
                localNames.set(owner.key, names);
            }
        }
        ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return localNames;
}

export function resolveTypeScriptRelations(text: string, fileName: string, objects: CodeObject[]): CodeRelation[] {
    const sourceFile = parseTypeScript(text, fileName);
    const scopes = buildScopes(objects, text);
    const owners = objects
        .filter((object) => sourceKinds.has(object.kind))
        .sort((left, right) => left.range.start - right.range.start);
    const frames = objects
        .filter((object) => object.kind === "frame" && object.detail !== "class")
        .sort((left, right) => left.range.start - right.range.start);
    const props = objects.filter((object) => object.kind === "prop");
    const findOwnerAt = (position: number) => findOwner(owners, position) ?? findOwner(frames, position);
    const localNames = collectLocalNames(sourceFile, findOwnerAt, scopes);
    const depsRanges = new Map<string, TextRange>();
    const relations: CodeRelation[] = [];
    const relationIds = new Set<string>();

    const addRelation = (from: string, to: string, kind: CodeRelationKind) => {
        const id = `${from}\u0000${to}\u0000${kind}`;
        if (from === to || relationIds.has(id)) {
            return;
        }
        relationIds.add(id);
        relations.push({ from, to, kind });
    };

    const resolveName = (owner: CodeObject, name: string): CodeObject | null => {
        if (localNames.get(owner.key)?.has(name)) {
            return null;
        }
        const scopeKey = scopeKeyOf(owner);
        if (scopeKey) {
            const frameTarget = scopes.frames.get(scopeKey)?.get(name);
            if (frameTarget) {
                return frameTarget;
            }
        }
        return scopes.topLevel.get(name) ?? null;
    };

    const visitIdentifier = (node: ts.Identifier, owner: CodeObject | null) => {
        if (!owner || isDeclarationName(node)) {
            return;
        }

        const position = node.getStart(sourceFile);

        const parent = node.parent;
        let target: CodeObject | null = null;

        if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
            if (parent.expression.kind !== ts.SyntaxKind.ThisKeyword || !owner.frameKey) {
                return;
            }
            target = scopes.classMembers.get(owner.frameKey)?.get(node.text) ?? null;
        } else if (isMemberName(node) || isIntrinsicTagName(node)) {
            return;
        } else {
            target = resolveName(owner, node.text);
        }

        if (!target || target.key === owner.key || target.kind === "effect") {
            return;
        }
        if (owner.kind === "frame" && target.frameKey === owner.key) {
            return;
        }

        const depsRange = depsRanges.get(owner.key);
        if (depsRange && position >= depsRange.start && position < depsRange.end) {
            addRelation(target.key, owner.key, "trigger");
            return;
        }

        const kind = relationKindOf(node, node.text, target);
        if (kind) {
            addRelation(owner.key, target.key, kind);
        }
    };

    const visitParameterType = (node: ts.Node, owners: CodeObject[]) => {
        if (ts.isIdentifier(node)) {
            for (const owner of owners) {
                visitIdentifier(node, owner);
            }
        }

        ts.forEachChild(node, (child) => visitParameterType(child, owners));
    };

    const visit = (node: ts.Node) => {
        if (ts.isParameter(node)) {
            const typeOwners = parameterTypeOwnersOf(node, props, sourceFile);
            if (typeOwners.length > 0) {
                for (const typeOwner of typeOwners) {
                    if (typeOwner.owners.length > 0) {
                        visitParameterType(typeOwner.node, typeOwner.owners);
                    } else {
                        visit(typeOwner.node);
                    }
                }
                ts.forEachChild(node, (child) => {
                    if (child !== node.type) {
                        visit(child);
                    }
                });
                return;
            }
        }

        if (ts.isCallExpression(node)) {
            const hookName = calleeNameOf(node);
            const depsArgument = node.arguments[1];
            if (hookName && effectHookNames.has(hookName) && depsArgument) {
                const owner = findOwnerAt(node.getStart(sourceFile));
                if (owner && owner.kind === "effect" && !depsRanges.has(owner.key)) {
                    depsRanges.set(owner.key, {
                        start: depsArgument.getStart(sourceFile),
                        end: depsArgument.end,
                    });
                }
            }
        }

        if (ts.isIdentifier(node)) {
            visitIdentifier(node, findOwnerAt(node.getStart(sourceFile)));
        }

        ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return relations;
}
