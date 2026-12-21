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
import { parseCSharp } from "./csharp-source.js";

const declarationParents = new Set([
    "class_declaration",
    "struct_declaration",
    "interface_declaration",
    "enum_declaration",
    "record_declaration",
    "delegate_declaration",
    "method_declaration",
    "constructor_declaration",
    "destructor_declaration",
    "property_declaration",
    "event_declaration",
    "variable_declarator",
    "parameter",
    "type_parameter",
    "enum_member_declaration",
    "local_function_statement",
    "catch_declaration",
    "declaration_pattern",
]);
const skippedParents = new Set([
    "using_directive",
    "qualified_name",
    "namespace_declaration",
    "file_scoped_namespace_declaration",
    "name_colon",
    "labeled_statement",
    "goto_statement",
]);
const typeParents = new Set([
    "base_list",
    "type_argument_list",
    "nullable_type",
    "array_type",
    "pointer_type",
    "ref_type",
    "type_parameter_constraint",
]);
const incrementTokens = new Set(["++", "--"]);

function isWriteTarget(node: Node): boolean {
    const parent = node.parent;
    if (!parent) {
        return false;
    }
    if (parent.type === "prefix_unary_expression" || parent.type === "postfix_unary_expression") {
        return parent.children.some((child) => incrementTokens.has(child.type));
    }
    return parent.type === "assignment_expression" && fieldOf(node) === "left";
}

function isTypePosition(node: Node): boolean {
    let current = node;

    while (current.parent?.type === "generic_name" && current.parent.firstNamedChild?.id === current.id) {
        current = current.parent;
    }

    const parent = current.parent;
    if (!parent || parent.type === "object_creation_expression") {
        return false;
    }

    const field = fieldOf(current);
    return field === "type" || field === "returns" || typeParents.has(parent.type);
}

function isInitializerMember(node: Node): boolean {
    const parent = node.parent;
    return parent?.type === "assignment_expression" &&
        fieldOf(node) === "left" &&
        parent.parent?.type === "initializer_expression";
}

function cSharpRoleOf(node: Node): IdentifierRole {
    if (node.type === "implicit_parameter") {
        return declarationRole;
    }

    const parent = node.parent;
    if (!parent || skippedParents.has(parent.type) || isInitializerMember(node)) {
        return skipRole;
    }

    const field = fieldOf(node);

    if (declarationParents.has(parent.type) && field === "name") {
        return declarationRole;
    }
    if (parent.type === "foreach_statement" && field === "left") {
        return declarationRole;
    }

    if (parent.type === "member_access_expression" && field === "name") {
        const expression = parent.childForFieldName("expression");
        return expression?.type === "this" ? { type: "member", isWrite: isWriteTarget(parent) } : skipRole;
    }

    return {
        type: "name",
        isType: isTypePosition(node),
        isWrite: isWriteTarget(node),
    };
}

const cSharpRelationSyntax: RelationSyntax = {
    identifierTypes: new Set(["identifier", "implicit_parameter"]),
    implicitMembers: true,
    roleOf: cSharpRoleOf,
};

export function resolveCSharpRelations(text: string, fileName: string, objects: CodeObject[]): CodeRelation[] {
    return resolveSyntaxRelations(parseCSharp(text, fileName), objects, cSharpRelationSyntax);
}
