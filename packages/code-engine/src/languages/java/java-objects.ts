import type { Node } from "web-tree-sitter";
import { importKeyOf, type CodeObject, type CodeObjectKind } from "../../model/code-objects.js";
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
    boundNamesOf,
    implicitTypeNamesOf,
    importedTypeNameOf,
    javaCommentTypes,
    javaImportsOf,
    javaModifiersOf,
    javaTypeDeclarationTypes,
    lastSegmentOf,
    packageNameOf,
    packageNodeOf,
    parseJava,
    resolveJavaType,
} from "./java-source.js";

type WildcardImport = {
    packageName: string;
    object: CodeObject;
};

const entityDetails = new Map([
    ["interface_declaration", "interface"],
    ["enum_declaration", "enum"],
    ["record_declaration", "record"],
    ["annotation_type_declaration", "annotation"],
]);
const entityAnnotations = new Set(["@Entity", "@Embeddable", "@MappedSuperclass", "@Data", "@Value"]);
const callableMemberTypes = new Set(["method_declaration", "constructor_declaration"]);

function entityDetailOf(node: Node): string | null {
    const detail = entityDetails.get(node.type);
    if (detail) {
        return detail;
    }

    const annotation = [...javaModifiersOf(node)].find((modifier) => entityAnnotations.has(modifier));
    if (annotation) {
        return annotation;
    }

    const members = node.childForFieldName("body")?.namedChildren ?? [];
    return members.some((member) => callableMemberTypes.has(member.type)) ? null : "class";
}

function parameterTypesOf(node: Node): string {
    const parameters = node.childForFieldName("parameters")?.namedChildren ?? [];
    const types: string[] = [];

    for (const parameter of parameters) {
        if (parameter.type === "formal_parameter") {
            const type = parameter.childForFieldName("type");
            if (type) {
                types.push(stripTypeArguments(type.text));
            }
            continue;
        }

        if (parameter.type === "spread_parameter") {
            const type = parameter.namedChildren.find((child) => {
                return child.type !== "modifiers" && child.type !== "variable_declarator";
            });
            if (type) {
                types.push(`${stripTypeArguments(type.text)}...`);
            }
        }
    }

    return types.join(",");
}

function addFields(member: Node, frameKey: string, context: ObjectContext) {
    const modifiers = javaModifiersOf(member);
    const isStatic = modifiers.has("static");
    const isFinal = modifiers.has("final");
    const declarators = member.childrenForFieldName("declarator");
    let kind: CodeObjectKind = "state";
    let detail = "field";

    if (isStatic && isFinal) {
        kind = "constant";
        detail = "static final";
    } else if (isStatic) {
        detail = "static field";
    } else if (isFinal) {
        detail = "final field";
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
            range: declarators.length === 1 ? blockRangeOf(member, context.text, javaCommentTypes) : rangeOf(declarator),
            nameRange: rangeOf(nameNode),
        });
    }
}

function addCallable(member: Node, frameKey: string, overloaded: boolean, context: ObjectContext) {
    const nameNode = member.childForFieldName("name");
    if (!nameNode) {
        return;
    }

    const name = nameNode.text;
    const signature = `${name}(${parameterTypesOf(member)})`;
    let detail = "method";

    if (member.type === "constructor_declaration") {
        detail = "constructor";
    } else if (!member.childForFieldName("body")) {
        detail = "abstract";
    } else if (javaModifiersOf(member).has("static")) {
        detail = "static";
    }

    addObject(context, {
        kind: "function",
        detail,
        name: overloaded ? signature : name,
        baseKey: `${frameKey}.${signature}`,
        frameKey,
        range: blockRangeOf(member, context.text, javaCommentTypes),
        nameRange: rangeOf(nameNode),
        aliases: overloaded ? [name] : [],
    });
}

function addClassMembers(body: Node, frameKey: string, context: ObjectContext) {
    const members = body.namedChildren;
    const nameCounts = new Map<string, number>();

    for (const member of members) {
        const name = callableMemberTypes.has(member.type) ? member.childForFieldName("name")?.text : undefined;
        if (name) {
            nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
        }
    }

    for (const member of members) {
        if (member.type === "field_declaration") {
            addFields(member, frameKey, context);
            continue;
        }

        if (callableMemberTypes.has(member.type)) {
            const name = member.childForFieldName("name")?.text ?? "";
            addCallable(member, frameKey, (nameCounts.get(name) ?? 0) > 1, context);
            continue;
        }

        if (javaTypeDeclarationTypes.has(member.type)) {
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
    const range = blockRangeOf(node, context.text, javaCommentTypes);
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
        detail: "class",
        name,
        baseKey,
        frameKey: null,
        range,
        nameRange: rangeOf(nameNode),
    });

    const body = node.childForFieldName("body");
    if (body) {
        addClassMembers(body, frame.key, context);
    }
}

function addImports(root: Node, context: ObjectContext, workspace: WorkspaceIndex) {
    const imports = javaImportsOf(root);
    const wildcards: WildcardImport[] = [];

    for (const item of imports) {
        const specifier = item.isWildcard ? `${item.qualifiedName}.*` : item.qualifiedName;
        const isPackageWildcard = item.isWildcard && !item.isStatic;
        const object = addObject(context, {
            kind: "import",
            detail: item.isStatic ? "static import" : "import",
            name: item.isWildcard ? specifier : lastSegmentOf(item.qualifiedName),
            baseKey: importKeyOf(specifier),
            frameKey: null,
            range: blockRangeOf(item.node, context.text, javaCommentTypes),
            nameRange: rangeOf(item.pathNode),
            aliases: boundNamesOf(item),
            importTarget: {
                specifier,
                names: isPackageWildcard ? [] : [importedTypeNameOf(item)],
                paths: [],
                external: true,
            },
        });

        if (isPackageWildcard) {
            wildcards.push({ packageName: item.qualifiedName, object });
        }
    }

    const packageName = packageNameOf(root);
    const packageNode = packageNodeOf(root);
    const packageRange = packageNode ? rangeOf(packageNode) : { start: 0, end: 0 };

    for (const name of implicitTypeNamesOf(root, imports)) {
        const qualifiedName = packageName ? `${packageName}.${name}` : name;

        if (resolveJavaType(qualifiedName, context.fileName, workspace).length > 0) {
            addObject(context, {
                kind: "import",
                detail: "same package",
                name,
                baseKey: importKeyOf(qualifiedName),
                frameKey: null,
                range: packageRange,
                nameRange: packageRange,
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

        const wildcard = wildcards.find((item) => {
            return resolveJavaType(`${item.packageName}.${name}`, context.fileName, workspace).length > 0;
        });
        if (wildcard) {
            wildcard.object.aliases.push(name);
            wildcard.object.importTarget?.names.push(name);
        }
    }
}

export function extractJavaObjects(text: string, fileName: string, workspace: WorkspaceIndex): CodeObject[] {
    const root = parseJava(text, fileName);
    const context = createObjectContext(text, fileName);

    addImports(root, context, workspace);

    for (const node of root.namedChildren) {
        if (javaTypeDeclarationTypes.has(node.type)) {
            addType(node, null, context);
        }
    }

    return context.objects;
}
