import type { Node } from "web-tree-sitter";
import type { CodeObject, CodeRelation } from "../../model/code-objects.js";
import {
    declarationRole,
    resolveSyntaxRelations,
    skipRole,
    type IdentifierRole,
    type RelationSyntax,
} from "../tree-sitter/syntax-relations.js";
import { fieldOf } from "../tree-sitter/syntax-tree.js";
import { parseJava } from "./java-source.js";

const declarationParents = new Set([
    "class_declaration",
    "interface_declaration",
    "enum_declaration",
    "record_declaration",
    "annotation_type_declaration",
    "annotation_type_element_declaration",
    "method_declaration",
    "constructor_declaration",
    "variable_declarator",
    "formal_parameter",
    "catch_formal_parameter",
    "enhanced_for_statement",
    "resource",
    "enum_constant",
]);
const skippedParents = new Set([
    "package_declaration",
    "import_declaration",
    "scoped_identifier",
    "labeled_statement",
    "break_statement",
    "continue_statement",
]);
const annotationTypes = new Set(["marker_annotation", "annotation"]);

function isWriteTarget(node: Node): boolean {
    const parent = node.parent;
    if (!parent) {
        return false;
    }
    if (parent.type === "update_expression") {
        return true;
    }
    return parent.type === "assignment_expression" && fieldOf(node) === "left";
}

function isConstructedType(node: Node): boolean {
    const parent = node.parent;
    if (parent?.type === "object_creation_expression") {
        return true;
    }
    return parent?.type === "generic_type" &&
        parent.firstNamedChild?.id === node.id &&
        parent.parent?.type === "object_creation_expression";
}

function javaRoleOf(node: Node): IdentifierRole {
    const parent = node.parent;
    if (!parent || skippedParents.has(parent.type)) {
        return skipRole;
    }

    const field = fieldOf(node);

    if (declarationParents.has(parent.type) && field === "name") {
        return declarationRole;
    }
    if (parent.type === "type_parameter" || parent.type === "inferred_parameters") {
        return declarationRole;
    }
    if (parent.type === "lambda_expression" && field === "parameters") {
        return declarationRole;
    }
    if (parent.type === "element_value_pair" && field === "key") {
        return skipRole;
    }
    if (annotationTypes.has(parent.type) && field !== "name") {
        return skipRole;
    }

    if (parent.type === "method_invocation" && field === "name") {
        const object = parent.childForFieldName("object");
        if (!object) {
            return { type: "name", isType: false, isWrite: false };
        }
        return object.type === "this" ? { type: "member", isWrite: false } : skipRole;
    }

    if (parent.type === "field_access" && field === "field") {
        const object = parent.childForFieldName("object");
        return object?.type === "this" ? { type: "member", isWrite: isWriteTarget(parent) } : skipRole;
    }

    if (
        (parent.type === "method_reference" || parent.type === "scoped_type_identifier") &&
        parent.firstNamedChild?.id !== node.id
    ) {
        return skipRole;
    }

    if (node.type === "type_identifier") {
        return { type: "name", isType: !isConstructedType(node), isWrite: false };
    }
    return { type: "name", isType: false, isWrite: isWriteTarget(node) };
}

const javaRelationSyntax: RelationSyntax = {
    identifierTypes: new Set(["identifier", "type_identifier"]),
    implicitMembers: true,
    roleOf: javaRoleOf,
};

export function resolveJavaRelations(text: string, fileName: string, objects: CodeObject[]): CodeRelation[] {
    return resolveSyntaxRelations(parseJava(text, fileName), objects, javaRelationSyntax);
}
