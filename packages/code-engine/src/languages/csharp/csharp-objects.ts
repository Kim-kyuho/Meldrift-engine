import type { Node } from "web-tree-sitter";
import { importKeyOf, type CodeObject, type CodeObjectKind, type TextRange } from "../../model/code-objects.js";
import type { WorkspaceIndex } from "../language-adapter.js";
import {
    addObject,
    blockRangeOf,
    createObjectContext,
    rangeOf,
    stripTypeArguments,
    type ObjectContext,
} from "../tree-sitter/syntax-tree.js";
import {
    cSharpCommentTypes,
    cSharpModifiersOf,
    cSharpTopLevelOf,
    cSharpTypeDeclarationTypes,
    filesDeclaringType,
    implicitTypeNamesOf,
    isNamespaceUsing,
    lastSegmentOf,
    namespaceHeaderRangeOf,
    namespaceScopesOf,
    parseCSharp,
    qualify,
    type CSharpTopLevel,
    type CSharpUsing,
} from "./csharp-source.js";

type NamespaceUsing = {
    namespace: string;
    object: CodeObject;
};

type CallableName = {
    name: string;
    nameRange: TextRange;
    hasParameters: boolean;
};

const entityDetails = new Map([
    ["interface_declaration", "interface"],
    ["enum_declaration", "enum"],
    ["record_declaration", "record"],
    ["delegate_declaration", "delegate"],
]);
const callableMemberTypes = new Set([
    "method_declaration",
    "constructor_declaration",
    "destructor_declaration",
    "operator_declaration",
    "conversion_operator_declaration",
    "indexer_declaration",
    "event_declaration",
]);
const callableDetails = new Map([
    ["constructor_declaration", "constructor"],
    ["destructor_declaration", "destructor"],
    ["operator_declaration", "operator"],
    ["conversion_operator_declaration", "operator"],
    ["indexer_declaration", "indexer"],
    ["event_declaration", "event"],
]);

function isAutoProperty(member: Node): boolean {
    const accessors = member.childForFieldName("accessors");
    if (member.childForFieldName("value") || !accessors) {
        return false;
    }
    return accessors.namedChildren.every((accessor) => {
        return accessor.type !== "accessor_declaration" || !accessor.childForFieldName("body");
    });
}

function hasAttribute(node: Node, name: string): boolean {
    return node.namedChildren
        .filter((child) => child.type === "attribute_list")
        .some((list) => {
            return list.namedChildren.some((attribute) => {
                const attributeName = attribute.childForFieldName("name")?.text ?? "";
                return lastSegmentOf(attributeName) === name || lastSegmentOf(attributeName) === `${name}Attribute`;
            });
        });
}

function entityDetailOf(node: Node): string | null {
    const detail = entityDetails.get(node.type);
    if (detail) {
        return detail;
    }
    if (hasAttribute(node, "Table")) {
        return "[Table]";
    }

    const members = node.childForFieldName("body")?.namedChildren ?? [];
    const hasBehavior = members.some((member) => {
        return callableMemberTypes.has(member.type) || (member.type === "property_declaration" && !isAutoProperty(member));
    });
    if (hasBehavior) {
        return null;
    }
    return node.type === "struct_declaration" ? "struct" : "class";
}

function parameterTypesOf(member: Node): string {
    const parameters = member.childForFieldName("parameters")?.namedChildren ?? [];
    return parameters
        .filter((parameter) => parameter.type === "parameter")
        .map((parameter) => stripTypeArguments(parameter.childForFieldName("type")?.text ?? ""))
        .join(",");
}

function callableNameOf(member: Node): CallableName | null {
    if (member.type === "operator_declaration" || member.type === "conversion_operator_declaration") {
        const operatorNode = member.childForFieldName(member.type === "operator_declaration" ? "operator" : "type");
        if (!operatorNode) {
            return null;
        }
        return {
            name: `operator ${operatorNode.text}`,
            nameRange: rangeOf(operatorNode),
            hasParameters: true,
        };
    }

    if (member.type === "indexer_declaration") {
        const thisToken = member.children.find((child) => child.type === "this");
        return {
            name: "this[]",
            nameRange: rangeOf(thisToken ?? member),
            hasParameters: true,
        };
    }

    const nameNode = member.childForFieldName("name");
    if (!nameNode) {
        return null;
    }

    return {
        name: member.type === "destructor_declaration" ? `~${nameNode.text}` : nameNode.text,
        nameRange: rangeOf(nameNode),
        hasParameters: member.type !== "event_declaration",
    };
}

function addFields(member: Node, frameKey: string, context: ObjectContext) {
    const modifiers = cSharpModifiersOf(member);
    const declarators = member.namedChildren
        .find((child) => child.type === "variable_declaration")
        ?.namedChildren.filter((child) => child.type === "variable_declarator") ?? [];
    let kind: CodeObjectKind = "state";
    let detail = "field";

    if (member.type === "event_field_declaration") {
        detail = "event";
    } else if (modifiers.has("const")) {
        kind = "constant";
        detail = "const";
    } else if (modifiers.has("static") && modifiers.has("readonly")) {
        kind = "constant";
        detail = "static readonly";
    } else if (modifiers.has("static")) {
        detail = "static field";
    } else if (modifiers.has("readonly")) {
        detail = "readonly field";
    }

    for (const declarator of declarators) {
        const nameNode = declarator.childForFieldName("name");
        if (!nameNode) {
            continue;
        }

        addObject(context, {
            kind,
            detail,
            name: nameNode.text,
            baseKey: `${frameKey}.${nameNode.text}`,
            frameKey,
            range: declarators.length === 1 ? blockRangeOf(member, context.text, cSharpCommentTypes) : rangeOf(declarator),
            nameRange: rangeOf(nameNode),
        });
    }
}

function addProperty(member: Node, frameKey: string, context: ObjectContext) {
    const nameNode = member.childForFieldName("name");
    if (!nameNode) {
        return;
    }

    addObject(context, {
        kind: isAutoProperty(member) ? "state" : "function",
        detail: "property",
        name: nameNode.text,
        baseKey: `${frameKey}.${nameNode.text}`,
        frameKey,
        range: blockRangeOf(member, context.text, cSharpCommentTypes),
        nameRange: rangeOf(nameNode),
    });
}

function addCallable(member: Node, callable: CallableName, frameKey: string, overloaded: boolean, context: ObjectContext) {
    const signature = callable.hasParameters ? `${callable.name}(${parameterTypesOf(member)})` : callable.name;
    const modifiers = cSharpModifiersOf(member);
    let detail = callableDetails.get(member.type) ?? "method";

    if (member.type === "method_declaration") {
        if (modifiers.has("abstract") || !member.childForFieldName("body")) {
            detail = "abstract";
        } else if (modifiers.has("static")) {
            detail = "static";
        }
    }

    addObject(context, {
        kind: "function",
        detail,
        name: overloaded ? signature : callable.name,
        baseKey: `${frameKey}.${signature}`,
        frameKey,
        range: blockRangeOf(member, context.text, cSharpCommentTypes),
        nameRange: callable.nameRange,
        aliases: overloaded ? [callable.name] : [],
    });
}

function addTypeMembers(body: Node, frameKey: string, context: ObjectContext) {
    const members = body.namedChildren;
    const callables = new Map<Node, CallableName>();
    const nameCounts = new Map<string, number>();

    for (const member of members) {
        const callable = callableMemberTypes.has(member.type) ? callableNameOf(member) : null;
        if (callable) {
            callables.set(member, callable);
            nameCounts.set(callable.name, (nameCounts.get(callable.name) ?? 0) + 1);
        }
    }

    for (const member of members) {
        const callable = callables.get(member);
        if (callable) {
            addCallable(member, callable, frameKey, (nameCounts.get(callable.name) ?? 0) > 1, context);
            continue;
        }

        if (member.type === "field_declaration" || member.type === "event_field_declaration") {
            addFields(member, frameKey, context);
            continue;
        }

        if (member.type === "property_declaration") {
            addProperty(member, frameKey, context);
            continue;
        }

        if (cSharpTypeDeclarationTypes.has(member.type)) {
            addType(member, frameKey, context);
        }
    }
}

function addType(node: Node, outerFrameKey: string | null, context: ObjectContext) {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) {
        return;
    }

    const name = nameNode.text;
    const baseKey = outerFrameKey ? `${outerFrameKey}.${name}` : name;
    const range = blockRangeOf(node, context.text, cSharpCommentTypes);
    const entityDetail = entityDetailOf(node);

    if (entityDetail) {
        addObject(context, {
            kind: "entity",
            detail: entityDetail,
            name,
            baseKey,
            frameKey: outerFrameKey,
            range,
            nameRange: rangeOf(nameNode),
        });
        return;
    }

    const frame = addObject(context, {
        kind: "frame",
        detail: node.type === "struct_declaration" ? "struct" : "class",
        name,
        baseKey,
        frameKey: null,
        range,
        nameRange: rangeOf(nameNode),
    });

    const body = node.childForFieldName("body");
    if (body) {
        addTypeMembers(body, frame.key, context);
    }
}

function usingDetailOf(using: CSharpUsing): string {
    if (using.isGlobal) {
        return "global using";
    }
    if (using.isStatic) {
        return "using static";
    }
    return using.alias ? "using alias" : "using";
}

function addUsings(root: Node, topLevel: CSharpTopLevel, context: ObjectContext, workspace: WorkspaceIndex) {
    const namespaceUsings: NamespaceUsing[] = [];

    for (const using of topLevel.usings) {
        const isNamespace = isNamespaceUsing(using);
        const object = addObject(context, {
            kind: "import",
            detail: usingDetailOf(using),
            name: using.alias ?? (using.isStatic ? lastSegmentOf(using.target) : using.target),
            baseKey: importKeyOf(using.target),
            frameKey: null,
            range: blockRangeOf(using.node, context.text, cSharpCommentTypes),
            nameRange: rangeOf(using.targetNode),
            aliases: using.alias ? [using.alias] : [],
            importTarget: {
                specifier: using.target,
                names: isNamespace ? [] : [lastSegmentOf(using.target)],
                paths: [],
                external: true,
            },
        });

        if (isNamespace) {
            namespaceUsings.push({ namespace: using.target, object });
        }
    }

    const scopes = namespaceScopesOf(topLevel.namespaces);
    const namespaceNode = topLevel.namespaces[0]?.node;
    const namespaceRange = namespaceNode ? namespaceHeaderRangeOf(namespaceNode) : { start: 0, end: 0 };

    for (const name of implicitTypeNamesOf(root, topLevel.usings)) {
        const scope = scopes.find((candidate) => {
            return filesDeclaringType(qualify(candidate, name), context.fileName, workspace).length > 0;
        });

        if (scope !== undefined) {
            const qualifiedName = qualify(scope, name);
            addObject(context, {
                kind: "import",
                detail: "same namespace",
                name,
                baseKey: importKeyOf(qualifiedName),
                frameKey: null,
                range: namespaceRange,
                nameRange: namespaceRange,
                aliases: [name],
                importTarget: {
                    specifier: qualifiedName,
                    names: [name],
                    paths: [],
                    external: false,
                },
            });
            continue;
        }

        const using = namespaceUsings.find((item) => {
            return filesDeclaringType(qualify(item.namespace, name), context.fileName, workspace).length > 0;
        });
        if (using) {
            using.object.aliases.push(name);
            using.object.importTarget?.names.push(name);
        }
    }
}

export function extractCSharpObjects(text: string, fileName: string, workspace: WorkspaceIndex): CodeObject[] {
    const root = parseCSharp(text, fileName);
    const topLevel = cSharpTopLevelOf(root);
    const context = createObjectContext(text, fileName);

    addUsings(root, topLevel, context, workspace);

    for (const { node } of topLevel.types) {
        addType(node, null, context);
    }

    return context.objects;
}
