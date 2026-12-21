import type { Node } from "web-tree-sitter";
import { importKeyOf, type CodeObject, type CodeObjectKind, type TextRange } from "../../model/code-objects.js";
import {
    addObject,
    blockRangeOf,
    createObjectContext,
    rangeOf,
    walkNamed,
    type ObjectContext,
} from "../tree-sitter/syntax-tree.js";
import {
    decoratorNamesOf,
    definitionOf,
    lastSegmentOf,
    moduleStatementsOf,
    parsePython,
    pythonCommentTypes,
    pythonImportsOf,
} from "./python-source.js";

type PendingOverload = {
    name: string;
    start: number;
};

const dataclassDecorators = new Set(["dataclass", "define", "frozen", "mutable"]);
const attrsDecorators = new Set(["attr.s", "attr.attrs", "attrs.define"]);
const entityBases = new Set(["Enum", "IntEnum", "StrEnum", "Flag", "IntFlag", "TypedDict", "NamedTuple", "BaseModel", "Protocol"]);
const typeFactories = new Set(["TypeVar", "NewType", "ParamSpec", "TypeVarTuple"]);
const propertyDecoratorSuffixes = [".setter", ".getter", ".deleter"];
const patternTypes = new Set(["pattern_list", "tuple_pattern", "list_pattern"]);
const nestedScopeTypes = new Set(["function_definition", "class_definition", "lambda"]);
const exportListName = "__all__";
const constantNamePattern = /^[A-Z][A-Z0-9_]*$/;

function blockRange(node: Node, context: ObjectContext): TextRange {
    return blockRangeOf(node, context.text, pythonCommentTypes);
}

function entityDetailOf(node: Node, definition: Node): string | null {
    for (const decorator of decoratorNamesOf(node)) {
        if (dataclassDecorators.has(lastSegmentOf(decorator)) || attrsDecorators.has(decorator)) {
            return `@${lastSegmentOf(decorator)}`;
        }
    }

    const bases = definition.childForFieldName("superclasses")?.namedChildren ?? [];
    for (const base of bases) {
        if (base.type === "keyword_argument") {
            continue;
        }
        const baseName = lastSegmentOf(base.text.split("[")[0].trim());
        if (entityBases.has(baseName)) {
            return baseName;
        }
    }

    return null;
}

function methodDetailOf(node: Node, name: string): string {
    for (const decorator of decoratorNamesOf(node)) {
        if (decorator === "staticmethod" || decorator === "classmethod" || decorator === "property") {
            return decorator;
        }
        if (propertyDecoratorSuffixes.some((suffix) => decorator.endsWith(suffix))) {
            return "property";
        }
    }
    return name === "__init__" ? "constructor" : "method";
}

const isOverload = (node: Node) => decoratorNamesOf(node).some((decorator) => lastSegmentOf(decorator) === "overload");

function assignedIdentifiersOf(left: Node | null): Node[] {
    if (!left) {
        return [];
    }
    if (left.type === "identifier") {
        return [left];
    }
    if (patternTypes.has(left.type)) {
        return left.namedChildren.flatMap((child) => assignedIdentifiersOf(child));
    }
    return [];
}

function assignmentOf(statement: Node): Node | null {
    const expression = statement.type === "expression_statement" ? statement.firstNamedChild : null;
    return expression?.type === "assignment" ? expression : null;
}

function addFunctions(statements: Node[], frameKey: string | null, context: ObjectContext) {
    let pending: PendingOverload | null = null;

    for (const statement of statements) {
        const definition = definitionOf(statement);
        if (definition.type !== "function_definition") {
            continue;
        }

        const nameNode = definition.childForFieldName("name");
        if (!nameNode) {
            continue;
        }

        const name = nameNode.text;
        const range = blockRange(statement, context);

        if (isOverload(statement)) {
            if (!pending || pending.name !== name) {
                pending = { name, start: range.start };
            }
            continue;
        }

        const start = pending && pending.name === name ? pending.start : range.start;
        pending = null;

        addObject(context, {
            kind: "function",
            detail: frameKey ? methodDetailOf(statement, name) : "function",
            name,
            baseKey: frameKey ? `${frameKey}.${name}` : name,
            frameKey,
            range: { start, end: range.end },
            nameRange: rangeOf(nameNode),
        });
    }
}

function selfNameOf(method: Node): string | null {
    const first = method.childForFieldName("parameters")?.firstNamedChild;
    if (first?.type === "identifier") {
        return first.text;
    }
    return null;
}

function addInstanceAttributes(body: Node, frameKey: string, memberNames: Set<string>, context: ObjectContext) {
    const constructor = body.namedChildren
        .map((statement) => definitionOf(statement))
        .find((definition) => {
            return definition.type === "function_definition" && definition.childForFieldName("name")?.text === "__init__";
        });
    const selfName = constructor ? selfNameOf(constructor) : null;
    const constructorBody = constructor?.childForFieldName("body");
    if (!selfName || !constructorBody) {
        return;
    }

    walkNamed(constructorBody, (node) => {
        if (nestedScopeTypes.has(node.type)) {
            return false;
        }
        if (node.type !== "assignment" && node.type !== "augmented_assignment") {
            return;
        }

        const left = node.childForFieldName("left");
        const targets = left && patternTypes.has(left.type) ? left.namedChildren : [left];

        for (const target of targets) {
            const attribute = target?.type === "attribute" ? target.childForFieldName("attribute") : null;
            const object = target?.childForFieldName("object");
            if (!attribute || object?.text !== selfName || memberNames.has(attribute.text)) {
                continue;
            }

            memberNames.add(attribute.text);
            addObject(context, {
                kind: "state",
                detail: "instance",
                name: attribute.text,
                baseKey: `${frameKey}.${attribute.text}`,
                frameKey,
                range: rangeOf(node.parent?.type === "expression_statement" ? node.parent : node),
                nameRange: rangeOf(attribute),
            });
        }
    });
}

function addClassBody(body: Node, frameKey: string, context: ObjectContext) {
    const statements = body.namedChildren;
    const memberNames = new Set<string>();

    for (const statement of statements) {
        const definition = definitionOf(statement);

        if (definition.type === "class_definition") {
            addClass(statement, frameKey, context);
            continue;
        }

        if (definition.type === "function_definition") {
            const name = definition.childForFieldName("name")?.text;
            if (name) {
                memberNames.add(name);
            }
            continue;
        }

        const assignment = assignmentOf(statement);
        for (const identifier of assignedIdentifiersOf(assignment?.childForFieldName("left") ?? null)) {
            if (memberNames.has(identifier.text)) {
                continue;
            }

            const isConstant = constantNamePattern.test(identifier.text);
            memberNames.add(identifier.text);
            addObject(context, {
                kind: isConstant ? "constant" : "state",
                detail: isConstant ? "const" : "attribute",
                name: identifier.text,
                baseKey: `${frameKey}.${identifier.text}`,
                frameKey,
                range: blockRange(statement, context),
                nameRange: rangeOf(identifier),
            });
        }
    }

    addFunctions(statements, frameKey, context);
    addInstanceAttributes(body, frameKey, memberNames, context);
}

function addClass(statement: Node, outerFrameKey: string | null, context: ObjectContext) {
    const definition = definitionOf(statement);
    const nameNode = definition.childForFieldName("name");
    if (!nameNode) {
        return;
    }

    const name = nameNode.text;
    const baseKey = outerFrameKey ? `${outerFrameKey}.${name}` : name;
    const entityDetail = entityDetailOf(statement, definition);

    if (entityDetail) {
        addObject(context, {
            kind: "entity",
            detail: entityDetail,
            name,
            baseKey,
            frameKey: outerFrameKey,
            range: blockRange(statement, context),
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
        range: blockRange(statement, context),
        nameRange: rangeOf(nameNode),
    });

    const body = definition.childForFieldName("body");
    if (body) {
        addClassBody(body, frame.key, context);
    }
}

function globalNamesOf(root: Node): Set<string> {
    const names = new Set<string>();

    walkNamed(root, (node) => {
        if (node.type === "global_statement") {
            for (const identifier of node.namedChildren) {
                names.add(identifier.text);
            }
            return false;
        }
    });

    return names;
}

function moduleVariableKindOf(assignment: Node, name: string, globalNames: Set<string>): [CodeObjectKind, string] {
    const annotation = assignment.childForFieldName("type")?.text ?? "";
    const value = assignment.childForFieldName("right");
    const factory = value?.type === "call" ? value.childForFieldName("function")?.text ?? "" : "";

    if (lastSegmentOf(annotation) === "TypeAlias" || typeFactories.has(lastSegmentOf(factory))) {
        return ["entity", "type"];
    }
    if (globalNames.has(name)) {
        return ["state", "global"];
    }
    return ["constant", "const"];
}

function addModuleVariables(statement: Node, assignment: Node, globalNames: Set<string>, variableNames: Set<string>, context: ObjectContext) {
    for (const identifier of assignedIdentifiersOf(assignment.childForFieldName("left"))) {
        const name = identifier.text;
        if (name === exportListName || variableNames.has(name)) {
            continue;
        }

        variableNames.add(name);
        const [kind, detail] = moduleVariableKindOf(assignment, name, globalNames);
        addObject(context, {
            kind,
            detail,
            name,
            baseKey: name,
            frameKey: null,
            range: blockRange(statement, context),
            nameRange: rangeOf(identifier),
        });
    }
}

function addImports(root: Node, context: ObjectContext) {
    for (const item of pythonImportsOf(root)) {
        addObject(context, {
            kind: "import",
            detail: "import",
            name: item.module,
            baseKey: importKeyOf(item.module),
            frameKey: null,
            range: blockRange(item.statement, context),
            nameRange: rangeOf(item.moduleNode),
            aliases: item.localNames,
            importTarget: {
                specifier: item.module,
                names: item.importedNames,
                paths: [],
                external: !item.module.startsWith("."),
            },
        });
    }
}

export function extractPythonObjects(text: string, fileName: string): CodeObject[] {
    const root = parsePython(text, fileName);
    const context = createObjectContext(text, fileName);
    const globalNames = globalNamesOf(root);
    const variableNames = new Set<string>();
    const statements = moduleStatementsOf(root);

    addImports(root, context);

    for (const statement of statements) {
        const definition = definitionOf(statement);

        if (definition.type === "class_definition") {
            addClass(statement, null, context);
            continue;
        }

        if (statement.type === "type_alias_statement") {
            const nameNode = statement.childForFieldName("left");
            if (nameNode) {
                addObject(context, {
                    kind: "entity",
                    detail: "type",
                    name: nameNode.text,
                    baseKey: nameNode.text,
                    frameKey: null,
                    range: blockRange(statement, context),
                    nameRange: rangeOf(nameNode),
                });
            }
            continue;
        }

        const assignment = assignmentOf(statement);
        if (assignment) {
            addModuleVariables(statement, assignment, globalNames, variableNames, context);
        }
    }

    addFunctions(statements, null, context);
    return context.objects.sort((left, right) => {
        return Number(right.kind === "import") - Number(left.kind === "import") || left.range.start - right.range.start;
    });
}
