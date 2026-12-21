import type { Node } from "web-tree-sitter";
import type { ImportSpec, WorkspaceIndex } from "../language-adapter.js";
import { dirname, joinPath } from "../posix-path.js";
import { uniqueValues, walkNamed } from "../tree-sitter/syntax-tree.js";
import { loadGrammar, parseSyntax } from "../tree-sitter/tree-sitter-runtime.js";
import { preferNearestFiles } from "../workspace-paths.js";

export type PythonImport = {
    statement: Node;
    moduleNode: Node;
    module: string;
    importedNames: string[];
    localNames: string[];
};

export const pythonCommentTypes = new Set(["comment"]);

const wholeModule = "*";
const packageInitFile = "__init__.py";
const conditionalBlockTypes = new Set(["if_statement", "try_statement", "else_clause", "elif_clause", "except_clause", "finally_clause", "block"]);
const statementContainerTypes = new Set(["module", "block"]);

export const preparePython = () => loadGrammar("python");

export const parsePython = (text: string, fileName: string) => parseSyntax("python", text, fileName);

export const lastSegmentOf = (dottedName: string) => dottedName.slice(dottedName.lastIndexOf(".") + 1);

export function definitionOf(node: Node): Node {
    if (node.type === "decorated_definition") {
        return node.childForFieldName("definition") ?? node;
    }
    return node;
}

export function decoratorNamesOf(node: Node): string[] {
    if (node.type !== "decorated_definition") {
        return [];
    }

    return node.namedChildren
        .filter((child) => child.type === "decorator")
        .flatMap((decorator) => {
            let expression = decorator.firstNamedChild;
            if (expression?.type === "call") {
                expression = expression.childForFieldName("function");
            }
            return expression ? [expression.text.replace(/\s+/g, "")] : [];
        });
}

function joinModule(module: string, name: string): string {
    return module.endsWith(".") ? `${module}${name}` : `${module}.${name}`;
}

function importsOfStatement(statement: Node): PythonImport[] {
    if (statement.type === "import_statement") {
        return statement.childrenForFieldName("name").map((nameNode) => {
            const moduleNode = nameNode.type === "aliased_import" ? nameNode.childForFieldName("name") ?? nameNode : nameNode;
            const module = moduleNode.text;
            const alias = nameNode.type === "aliased_import" ? nameNode.childForFieldName("alias")?.text : undefined;

            return {
                statement,
                moduleNode,
                module,
                importedNames: [wholeModule],
                localNames: [alias ?? module.split(".")[0]],
            };
        });
    }

    const moduleNode = statement.childForFieldName("module_name");
    if (!moduleNode) {
        return [];
    }

    const importedNames: string[] = [];
    const localNames: string[] = [];

    for (const nameNode of statement.childrenForFieldName("name")) {
        if (nameNode.type === "aliased_import") {
            importedNames.push(nameNode.childForFieldName("name")?.text ?? "");
            localNames.push(nameNode.childForFieldName("alias")?.text ?? "");
            continue;
        }
        importedNames.push(nameNode.text);
        localNames.push(nameNode.text);
    }

    if (statement.namedChildren.some((child) => child.type === "wildcard_import")) {
        importedNames.push(wholeModule);
    }

    return [{
        statement,
        moduleNode,
        module: moduleNode.text.replace(/\s+/g, ""),
        importedNames,
        localNames,
    }];
}

export function moduleStatementsOf(root: Node): Node[] {
    const statements: Node[] = [];

    walkNamed(root, (node) => {
        if (node.type === "module" || conditionalBlockTypes.has(node.type)) {
            return true;
        }
        if (node.parent && statementContainerTypes.has(node.parent.type)) {
            statements.push(node);
        }
        return false;
    });

    return statements;
}

export function pythonImportsOf(root: Node): PythonImport[] {
    return moduleStatementsOf(root)
        .filter((statement) => statement.type === "import_statement" || statement.type === "import_from_statement")
        .flatMap((statement) => importsOfStatement(statement));
}

export function pythonImportSpecsOf(root: Node): ImportSpec[] {
    const specs: ImportSpec[] = [];

    for (const item of pythonImportsOf(root)) {
        specs.push({
            specifier: item.module,
            names: item.importedNames,
        });

        if (item.statement.type !== "import_from_statement") {
            continue;
        }
        for (const name of item.importedNames) {
            if (name !== wholeModule) {
                specs.push({
                    specifier: joinModule(item.module, name),
                    names: [wholeModule],
                });
            }
        }
    }

    return specs;
}

function moduleFilesIn(baseDirectory: string, segments: string[], workspace: WorkspaceIndex): string[] {
    const modulePath = joinPath(baseDirectory, ...segments);
    const candidates = segments.length === 0
        ? [joinPath(modulePath, packageInitFile)]
        : [`${modulePath}.py`, joinPath(modulePath, packageInitFile)];

    return candidates.filter((candidate) => workspace.fileExists(candidate)).slice(0, 1);
}

function topPackageParentOf(fileName: string, workspace: WorkspaceIndex): string {
    let directory = dirname(fileName);

    while (workspace.fileExists(joinPath(directory, packageInitFile))) {
        const parent = dirname(directory);
        if (parent === directory) {
            break;
        }
        directory = parent;
    }

    return directory;
}

function isImportRoot(file: string, suffixSegmentCount: number, workspace: WorkspaceIndex): boolean {
    let directory = dirname(file);

    for (let index = 1; index < suffixSegmentCount; index += 1) {
        directory = dirname(directory);
    }

    return !workspace.fileExists(joinPath(directory, packageInitFile));
}

function resolveModule(module: string, fileName: string, workspace: WorkspaceIndex): string[] {
    const level = module.length - module.replace(/^\.+/, "").length;
    const modulePath = module.slice(level);
    const segments = modulePath ? modulePath.split(".") : [];

    if (level > 0) {
        let baseDirectory = dirname(fileName);
        for (let index = 1; index < level; index += 1) {
            baseDirectory = dirname(baseDirectory);
        }
        return moduleFilesIn(baseDirectory, segments, workspace);
    }

    if (segments.length === 0) {
        return [];
    }

    const direct = moduleFilesIn(topPackageParentOf(fileName, workspace), segments, workspace);
    if (direct.length > 0) {
        return direct;
    }

    const moduleFile = `${segments.join("/")}.py`;
    const packageFile = `${segments.join("/")}/${packageInitFile}`;
    const files = [
        ...workspace.filesEndingWith(moduleFile).filter((file) => isImportRoot(file, segments.length, workspace)),
        ...workspace.filesEndingWith(packageFile).filter((file) => isImportRoot(file, segments.length + 1, workspace)),
    ];
    return preferNearestFiles(files, fileName);
}

export function resolvePythonModule(spec: ImportSpec, fileName: string, workspace: WorkspaceIndex): string[] {
    const files = resolveModule(spec.specifier, fileName, workspace);

    for (const name of spec.names) {
        if (name !== wholeModule) {
            files.push(...resolveModule(joinModule(spec.specifier, name), fileName, workspace));
        }
    }

    return uniqueValues(files);
}
