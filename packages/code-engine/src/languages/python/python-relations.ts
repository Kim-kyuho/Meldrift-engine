import type { Node } from "web-tree-sitter";
import type { CodeObject, CodeRelation } from "../../model/code-objects.js";
import {
    declarationRole,
    resolveSyntaxRelations,
    skipRole,
    type IdentifierRole,
    type RelationSyntax,
} from "../tree-sitter/syntax-relations.js";
import { fieldOf, hasAncestorOfType, walkNamed } from "../tree-sitter/syntax-tree.js";
import { parsePython } from "./python-source.js";

const skippedParents = new Set([
    "import_statement",
    "import_from_statement",
    "aliased_import",
    "dotted_name",
    "relative_import",
    "global_statement",
    "nonlocal_statement",
]);
const parameterParents = new Set([
    "parameters",
    "lambda_parameters",
    "typed_parameter",
    "list_splat_pattern",
    "dictionary_splat_pattern",
]);
const namedDeclarationParents = new Set([
    "function_definition",
    "class_definition",
    "default_parameter",
    "typed_default_parameter",
    "named_expression",
]);
const assignmentTypes = new Set(["assignment", "augmented_assignment"]);
const loopTypes = new Set(["for_statement", "for_in_clause"]);
const patternTypes = new Set(["pattern_list", "tuple_pattern", "list_pattern"]);
const functionTypes = new Set(["function_definition", "lambda"]);
const typeNodes = new Set(["type"]);
const selfNames = new Set(["self", "cls"]);

function patternRootOf(node: Node): Node {
    let current = node;
    while (current.parent && patternTypes.has(current.parent.type)) {
        current = current.parent;
    }
    return current;
}

function isAssignedName(node: Node): boolean {
    const root = patternRootOf(node);
    const parent = root.parent;
    if (!parent || fieldOf(root) !== "left") {
        return false;
    }
    return assignmentTypes.has(parent.type) || loopTypes.has(parent.type);
}

function isAssignmentTarget(node: Node): boolean {
    const root = patternRootOf(node);
    return Boolean(root.parent && assignmentTypes.has(root.parent.type) && fieldOf(root) === "left");
}

function enclosingFunctionOf(node: Node): Node | null {
    let current = node.parent;

    while (current) {
        if (functionTypes.has(current.type)) {
            return current;
        }
        if (current.type === "class_definition") {
            return null;
        }
        current = current.parent;
    }

    return null;
}

function createPythonRoleOf(): (node: Node) => IdentifierRole {
    const globalNamesByFunction = new Map<number, Set<string>>();

    const globalNamesOf = (functionNode: Node): Set<string> => {
        const cached = globalNamesByFunction.get(functionNode.id);
        if (cached) {
            return cached;
        }

        const names = new Set<string>();
        const body = functionNode.childForFieldName("body");
        if (body) {
            walkNamed(body, (node) => {
                if (functionTypes.has(node.type) || node.type === "class_definition") {
                    return false;
                }
                if (node.type === "global_statement") {
                    node.namedChildren.forEach((identifier) => names.add(identifier.text));
                    return false;
                }
            });
        }
        globalNamesByFunction.set(functionNode.id, names);
        return names;
    };

    return (node: Node): IdentifierRole => {
        const parent = node.parent;
        if (!parent || skippedParents.has(parent.type)) {
            return skipRole;
        }

        const field = fieldOf(node);

        if (parent.type === "keyword_argument" && field === "name") {
            return skipRole;
        }

        if (parent.type === "attribute" && field === "attribute") {
            const object = parent.childForFieldName("object");
            if (object?.type === "identifier" && selfNames.has(object.text)) {
                return { type: "member", isWrite: isAssignmentTarget(parent) };
            }
            return skipRole;
        }

        if (namedDeclarationParents.has(parent.type) && field === "name") {
            return declarationRole;
        }
        if (parameterParents.has(parent.type) || parent.type === "as_pattern_target") {
            return declarationRole;
        }

        if (isAssignedName(node)) {
            const functionNode = enclosingFunctionOf(node);
            if (functionNode && globalNamesOf(functionNode).has(node.text)) {
                return { type: "name", isType: false, isWrite: true };
            }
            return declarationRole;
        }

        return {
            type: "name",
            isType: hasAncestorOfType(node, typeNodes),
            isWrite: false,
        };
    };
}

export function resolvePythonRelations(text: string, fileName: string, objects: CodeObject[]): CodeRelation[] {
    const syntax: RelationSyntax = {
        identifierTypes: new Set(["identifier"]),
        implicitMembers: false,
        roleOf: createPythonRoleOf(),
    };
    return resolveSyntaxRelations(parsePython(text, fileName), objects, syntax);
}
