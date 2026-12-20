import ts from "typescript";
import {
    claimUniqueKey,
    exportKeyOf,
    namespaceExportName,
    type CodeExport,
    type CodeObject,
} from "../../model/code-objects.js";
import { hasModifier, parseTypeScript, unwrapExpression } from "./typescript-source.js";

type ExportEntry = {
    name: string;
    detail: string;
    label: string | null;
    localName: string | null;
    statement: ts.Statement;
};

const defaultExportName = "default";
const namedDetail = "export";
const defaultDetail = "export default";
const namespaceDetail = "export *";

function namedEntry(name: string, localName: string | null, statement: ts.Statement): ExportEntry {
    return {
        name,
        detail: namedDetail,
        label: name,
        localName,
        statement,
    };
}

function defaultEntry(label: string | null, localName: string | null, statement: ts.Statement): ExportEntry {
    return {
        name: defaultExportName,
        detail: defaultDetail,
        label,
        localName,
        statement,
    };
}

function exportDeclarationEntries(statement: ts.ExportDeclaration): ExportEntry[] {
    const clause = statement.exportClause;
    const specifier = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : null;

    if (!clause) {
        return [{
            name: namespaceExportName,
            detail: namespaceDetail,
            label: specifier ?? namespaceExportName,
            localName: null,
            statement,
        }];
    }

    if (ts.isNamespaceExport(clause)) {
        return [namedEntry(clause.name.text, null, statement)];
    }

    return clause.elements.map((element) => {
        const sourceName = (element.propertyName ?? element.name).text;
        const localName = specifier ? null : sourceName;
        if (element.name.text === defaultExportName) {
            return defaultEntry(sourceName, localName, statement);
        }
        return namedEntry(element.name.text, localName, statement);
    });
}

function exportEntriesOf(statement: ts.Statement): ExportEntry[] {
    if (ts.isExportAssignment(statement)) {
        const expression = unwrapExpression(statement.expression);
        const localName = ts.isIdentifier(expression) ? expression.text : null;
        return [defaultEntry(localName, localName, statement)];
    }

    if (ts.isExportDeclaration(statement)) {
        return exportDeclarationEntries(statement);
    }

    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
        return [];
    }

    if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations
            .map((declaration) => declaration.name)
            .filter((name): name is ts.Identifier => ts.isIdentifier(name))
            .map((name) => namedEntry(name.text, name.text, statement));
    }

    if (
        ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isEnumDeclaration(statement)
    ) {
        const localName = statement.name?.text ?? null;
        if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
            return [defaultEntry(localName, localName, statement)];
        }
        return localName ? [namedEntry(localName, localName, statement)] : [];
    }

    return [];
}

function topLevelObjectsByName(objects: CodeObject[]): Map<string, CodeObject> {
    const byName = new Map<string, CodeObject>();
    const add = (name: string, object: CodeObject) => {
        if (!byName.has(name)) {
            byName.set(name, object);
        }
    };

    for (const object of objects) {
        if (object.frameKey !== null || object.kind === "import") {
            continue;
        }
        add(object.name, object);
        object.aliases.forEach((alias) => add(alias, object));
    }

    for (const object of objects) {
        if (object.kind === "import") {
            object.aliases.forEach((alias) => add(alias, object));
        }
    }

    return byName;
}

function declaringObjectOf(statement: ts.Statement, sourceFile: ts.SourceFile, objects: CodeObject[]): CodeObject | null {
    const start = statement.getStart(sourceFile);

    return objects.find((object) => {
        return object.frameKey === null && object.range.start <= start && start < object.range.end;
    }) ?? null;
}

function firstReferencedObjectOf(expression: ts.Expression, byName: Map<string, CodeObject>): CodeObject | null {
    const referenced: CodeObject[] = [];

    const visit = (node: ts.Node) => {
        if (ts.isFunctionLike(node)) {
            return;
        }
        if (ts.isIdentifier(node)) {
            const object = byName.get(node.text);
            if (object) {
                referenced.push(object);
            }
            return;
        }
        ts.forEachChild(node, visit);
    };

    visit(expression);
    return referenced.find((object) => object.kind !== "import") ?? referenced[0] ?? null;
}

function targetOf(
    entry: ExportEntry,
    sourceFile: ts.SourceFile,
    objects: CodeObject[],
    byName: Map<string, CodeObject>,
): CodeObject | null {
    if (entry.localName) {
        const named = byName.get(entry.localName);
        if (named) {
            return named;
        }
    }

    const declaring = declaringObjectOf(entry.statement, sourceFile, objects);
    if (declaring) {
        return declaring;
    }

    if (ts.isExportAssignment(entry.statement)) {
        return firstReferencedObjectOf(entry.statement.expression, byName);
    }

    return null;
}

export function extractTypeScriptExports(text: string, fileName: string, objects: CodeObject[]): CodeExport[] {
    const sourceFile = parseTypeScript(text, fileName);
    const byName = topLevelObjectsByName(objects);
    const usedKeys = new Set<string>();
    const exports: CodeExport[] = [];

    for (const statement of sourceFile.statements) {
        for (const entry of exportEntriesOf(statement)) {
            const target = targetOf(entry, sourceFile, objects, byName);
            exports.push({
                key: claimUniqueKey(exportKeyOf(entry.name), usedKeys),
                name: entry.name,
                detail: entry.detail,
                label: entry.label ?? target?.name ?? defaultExportName,
                targetKey: target?.key ?? null,
            });
        }
    }

    return exports;
}
