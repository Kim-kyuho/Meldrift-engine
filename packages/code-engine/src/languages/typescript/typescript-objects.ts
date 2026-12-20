import ts from "typescript";
import {
    claimUniqueKey,
    effectKeyOf,
    importKeyOf,
    type CodeObject,
    type CodeObjectKind,
    type EffectDeps,
    type TextRange,
} from "../../model/code-objects.js";
import {
    calleeNameOf,
    hasModifier,
    leftmostIdentifierOf,
    parseTypeScript,
    propertyNameText,
    unwrapExpression,
} from "./typescript-source.js";

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

type ExtractContext = {
    sourceFile: ts.SourceFile;
    text: string;
    usedKeys: Set<string>;
    objects: CodeObject[];
};

type BindingNames = {
    name: string;
    nameNode: ts.Node;
    aliases: string[];
};

type ObjectInput = {
    kind: CodeObjectKind;
    detail: string;
    name: string;
    baseKey: string;
    frameKey: string | null;
    range: TextRange;
    nameRange: TextRange;
    aliases?: string[];
    effectDeps?: EffectDeps | null;
    returnItems?: string[] | null;
};

type PendingSignature = {
    name: string;
    start: number;
    end: number;
    nameRange: TextRange;
};

const functionWrapperNames = new Set(["useCallback", "memo", "forwardRef"]);
export const effectHookNames = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);
const contextFactoryNames = new Set(["createContext"]);
const hookNamePattern = /^use($|[A-Z0-9])/;

const isHookName = (name: string) => hookNamePattern.test(name);

function addObject(context: ExtractContext, input: ObjectInput): CodeObject {
    const object: CodeObject = {
        key: claimUniqueKey(input.baseKey, context.usedKeys),
        kind: input.kind,
        detail: input.detail,
        name: input.name,
        frameKey: input.frameKey,
        range: input.range,
        nameRange: input.nameRange,
        aliases: input.aliases ?? [],
        effectDeps: input.effectDeps ?? null,
        importTarget: null,
        returnItems: input.returnItems ?? null,
    };

    context.objects.push(object);
    return object;
}

function countNewlines(value: string): number {
    let count = 0;

    for (let index = 0; index < value.length; index += 1) {
        if (value.charCodeAt(index) === 10) {
            count += 1;
        }
    }

    return count;
}

function blockStartOf(node: ts.Node, context: ExtractContext): number {
    let start = node.getStart(context.sourceFile);
    const comments = ts.getLeadingCommentRanges(context.text, node.pos) ?? [];

    for (let index = comments.length - 1; index >= 0; index -= 1) {
        const comment = comments[index];
        if (countNewlines(context.text.slice(comment.end, start)) > 1) {
            break;
        }
        start = comment.pos;
    }

    return start;
}

function blockRangeOf(node: ts.Node, context: ExtractContext): TextRange {
    return {
        start: blockStartOf(node, context),
        end: node.end,
    };
}

function nodeRangeOf(node: ts.Node, context: ExtractContext): TextRange {
    return {
        start: node.getStart(context.sourceFile),
        end: node.end,
    };
}

function functionNodeOf(expression: ts.Expression | undefined): FunctionNode | null {
    if (!expression) {
        return null;
    }

    const unwrapped = unwrapExpression(expression);

    if (ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped)) {
        return unwrapped;
    }

    if (ts.isCallExpression(unwrapped)) {
        const callee = calleeNameOf(unwrapped);
        if (callee && functionWrapperNames.has(callee)) {
            return functionNodeOf(unwrapped.arguments[0]);
        }
    }

    return null;
}

function functionWrapperOf(expression: ts.Expression): string | null {
    const unwrapped = unwrapExpression(expression);

    if (ts.isCallExpression(unwrapped)) {
        const callee = calleeNameOf(unwrapped);
        if (callee && functionWrapperNames.has(callee)) {
            return callee;
        }
    }

    return null;
}

function isZodSchema(expression: ts.Expression): boolean {
    const unwrapped = unwrapExpression(expression);

    if (!ts.isCallExpression(unwrapped)) {
        return false;
    }

    return leftmostIdentifierOf(unwrapped)?.text === "z";
}

function hookCallOf(expression: ts.Expression | undefined): ts.CallExpression | null {
    if (!expression) {
        return null;
    }

    const unwrapped = unwrapExpression(expression);
    if (!ts.isCallExpression(unwrapped)) {
        return null;
    }

    const callee = calleeNameOf(unwrapped);
    if (!callee || !isHookName(callee) || effectHookNames.has(callee)) {
        return null;
    }

    return unwrapped;
}

function collectBindingIdentifiers(name: ts.BindingName, identifiers: ts.Identifier[]) {
    if (ts.isIdentifier(name)) {
        identifiers.push(name);
        return;
    }

    for (const element of name.elements) {
        if (ts.isBindingElement(element)) {
            collectBindingIdentifiers(element.name, identifiers);
        }
    }
}

function bindingNamesOf(name: ts.BindingName, fallbackName: string): BindingNames | null {
    const identifiers: ts.Identifier[] = [];
    collectBindingIdentifiers(name, identifiers);

    if (identifiers.length === 0) {
        return null;
    }

    if (ts.isObjectBindingPattern(name)) {
        return {
            name: fallbackName,
            nameNode: name,
            aliases: identifiers.map((identifier) => identifier.text),
        };
    }

    return {
        name: identifiers[0].text,
        nameNode: identifiers[0],
        aliases: identifiers.slice(1).map((identifier) => identifier.text),
    };
}

function effectDepsOf(call: ts.CallExpression): EffectDeps {
    const depsArgument = call.arguments[1];

    if (!depsArgument) {
        return { type: "everyRender" };
    }

    const deps = unwrapExpression(depsArgument);
    if (!ts.isArrayLiteralExpression(deps)) {
        const identifier = leftmostIdentifierOf(deps);
        return identifier ? { type: "list", names: [identifier.text] } : { type: "everyRender" };
    }

    if (deps.elements.length === 0) {
        return { type: "mount" };
    }

    const names: string[] = [];
    for (const element of deps.elements) {
        const identifier = ts.isSpreadElement(element) ? null : leftmostIdentifierOf(element);
        if (identifier && !names.includes(identifier.text)) {
            names.push(identifier.text);
        }
    }

    return names.length > 0 ? { type: "list", names } : { type: "mount" };
}

function frameDetailOf(name: string): string {
    if (isHookName(name)) {
        return "hook";
    }
    if (/^[A-Z]/.test(name)) {
        return "component";
    }
    return "function";
}

function collectFrameChildren(body: ts.Block, frameKey: string, context: ExtractContext): CodeObject[] {
    const children: CodeObject[] = [];

    for (const statement of body.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.body && statement.name) {
            children.push(addObject(context, {
                kind: "function",
                detail: "function",
                name: statement.name.text,
                baseKey: `${frameKey}.${statement.name.text}`,
                frameKey,
                range: blockRangeOf(statement, context),
                nameRange: nodeRangeOf(statement.name, context),
            }));
            continue;
        }

        if (ts.isVariableStatement(statement)) {
            const declarations = statement.declarationList.declarations;

            for (const declaration of declarations) {
                const range = declarations.length === 1
                    ? blockRangeOf(statement, context)
                    : nodeRangeOf(declaration, context);
                const functionNode = functionNodeOf(declaration.initializer);

                if (functionNode && ts.isIdentifier(declaration.name)) {
                    children.push(addObject(context, {
                        kind: "function",
                        detail: functionWrapperOf(declaration.initializer!) ?? "function",
                        name: declaration.name.text,
                        baseKey: `${frameKey}.${declaration.name.text}`,
                        frameKey,
                        range,
                        nameRange: nodeRangeOf(declaration.name, context),
                    }));
                    continue;
                }

                const hookCall = hookCallOf(declaration.initializer);
                if (!hookCall) {
                    continue;
                }

                const hookName = calleeNameOf(hookCall) ?? "hook";
                const binding = bindingNamesOf(declaration.name, hookName);
                if (!binding) {
                    continue;
                }

                children.push(addObject(context, {
                    kind: "state",
                    detail: hookName,
                    name: binding.name,
                    baseKey: `${frameKey}.${binding.name}`,
                    frameKey,
                    range,
                    nameRange: nodeRangeOf(binding.nameNode, context),
                    aliases: binding.aliases,
                }));
            }
            continue;
        }

        if (ts.isExpressionStatement(statement)) {
            const expression = unwrapExpression(statement.expression);
            if (!ts.isCallExpression(expression)) {
                continue;
            }

            const hookName = calleeNameOf(expression);
            if (!hookName || !effectHookNames.has(hookName)) {
                continue;
            }

            const effectDeps = effectDepsOf(expression);
            children.push(addObject(context, {
                kind: "effect",
                detail: hookName,
                name: hookName,
                baseKey: effectKeyOf(frameKey, hookName, effectDeps),
                frameKey,
                range: blockRangeOf(statement, context),
                nameRange: nodeRangeOf(expression.expression, context),
                effectDeps,
            }));
        }
    }

    return children;
}

function isEmptyReturnValue(expression: ts.Expression): boolean {
    const unwrapped = unwrapExpression(expression);

    if (
        unwrapped.kind === ts.SyntaxKind.NullKeyword ||
        unwrapped.kind === ts.SyntaxKind.TrueKeyword ||
        unwrapped.kind === ts.SyntaxKind.FalseKeyword
    ) {
        return true;
    }
    return ts.isIdentifier(unwrapped) && unwrapped.text === "undefined";
}

function collectReturnStatements(node: ts.Node, returns: ts.ReturnStatement[]) {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
        return;
    }

    if (ts.isReturnStatement(node)) {
        if (node.expression && !isEmptyReturnValue(node.expression)) {
            returns.push(node);
        }
        return;
    }

    ts.forEachChild(node, (child) => collectReturnStatements(child, returns));
}

function isComponentTagName(tagName: string): boolean {
    return /^[A-Z]/.test(tagName) || tagName.includes(".");
}

function returnItemsOf(expression: ts.Expression, context: ExtractContext): string[] {
    const items: string[] = [];
    const addItem = (item: string) => {
        if (!items.includes(item)) {
            items.push(item);
        }
    };
    const root = unwrapExpression(expression);

    if (ts.isObjectLiteralExpression(root)) {
        for (const property of root.properties) {
            if (ts.isSpreadAssignment(property)) {
                addItem(`...${property.expression.getText(context.sourceFile)}`);
            } else if (property.name) {
                addItem(propertyNameText(property.name, context.sourceFile));
            }
        }
        return items;
    }

    if (ts.isArrayLiteralExpression(root)) {
        for (const element of root.elements) {
            const unwrapped = ts.isSpreadElement(element) ? null : unwrapExpression(element);
            if (unwrapped && ts.isIdentifier(unwrapped)) {
                addItem(unwrapped.text);
            }
        }
        return items;
    }

    if (ts.isIdentifier(root)) {
        return [root.text];
    }

    if (ts.isJsxElement(root) || ts.isJsxSelfClosingElement(root)) {
        const opening = ts.isJsxElement(root) ? root.openingElement : root;
        addItem(`<${opening.tagName.getText(context.sourceFile)}>`);
    }

    const visit = (node: ts.Node, insideFunction: boolean) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
            const tagName = node.tagName.getText(context.sourceFile);
            if (isComponentTagName(tagName)) {
                addItem(`<${tagName}>`);
            }
        } else if (!insideFunction && ts.isCallExpression(node)) {
            const callee = unwrapExpression(node.expression);
            if (ts.isIdentifier(callee)) {
                addItem(`${callee.text}()`);
            }
        }

        const nextInsideFunction = insideFunction || ts.isFunctionLike(node);
        ts.forEachChild(node, (child) => visit(child, nextInsideFunction));
    };

    visit(root, false);
    return items;
}

function collectFrameReturns(body: ts.Block, frameKey: string, context: ExtractContext): CodeObject[] {
    const returns: ts.ReturnStatement[] = [];
    for (const statement of body.statements) {
        collectReturnStatements(statement, returns);
    }

    return returns.map((statement) => {
        const keywordStart = statement.getStart(context.sourceFile);
        return addObject(context, {
            kind: "return",
            detail: "return",
            name: "return",
            baseKey: `${frameKey}.return`,
            frameKey,
            range: blockRangeOf(statement, context),
            nameRange: { start: keywordStart, end: keywordStart + "return".length },
            returnItems: returnItemsOf(statement.expression!, context),
        });
    });
}

function addFrameProps(functionNode: FunctionNode, frameKey: string, frameDetail: string, context: ExtractContext) {
    const detail = frameDetail === "component" ? "prop" : "param";

    for (const parameter of functionNode.parameters) {
        const identifiers: ts.Identifier[] = [];
        collectBindingIdentifiers(parameter.name, identifiers);

        for (const identifier of identifiers) {
            if (identifier.text === "this") {
                continue;
            }

            const owner = ts.isBindingElement(identifier.parent) ? identifier.parent : identifier;
            addObject(context, {
                kind: "prop",
                detail,
                name: identifier.text,
                baseKey: `${frameKey}.props.${identifier.text}`,
                frameKey,
                range: nodeRangeOf(owner, context),
                nameRange: nodeRangeOf(identifier, context),
            });
        }
    }
}

function addFunctionLike(
    functionNode: FunctionNode,
    name: string,
    range: TextRange,
    nameRange: TextRange,
    detail: string,
    context: ExtractContext,
) {
    const frameIndex = context.objects.length;
    const frame = addObject(context, {
        kind: "frame",
        detail: frameDetailOf(name),
        name,
        baseKey: name,
        frameKey: null,
        range,
        nameRange,
    });

    const body = functionNode.body;
    if (!body || !ts.isBlock(body) || collectFrameChildren(body, frame.key, context).length === 0) {
        frame.kind = "function";
        frame.detail = detail;
        return;
    }

    collectFrameReturns(body, frame.key, context);
    const childObjects = context.objects
        .splice(frameIndex + 1)
        .sort((left, right) => left.range.start - right.range.start);
    addFrameProps(functionNode, frame.key, frame.detail, context);
    context.objects.push(...childObjects);
}

function addSignatureCard(pending: PendingSignature, frameKey: string | null, detail: string, context: ExtractContext) {
    addObject(context, {
        kind: "function",
        detail,
        name: pending.name,
        baseKey: frameKey ? `${frameKey}.${pending.name}` : pending.name,
        frameKey,
        range: { start: pending.start, end: pending.end },
        nameRange: pending.nameRange,
    });
}

function addClassMembers(node: ts.ClassLikeDeclaration, classKey: string, context: ExtractContext): number {
    let count = 0;
    let pending: PendingSignature | null = null;

    const flushPending = () => {
        if (pending) {
            addSignatureCard(pending, classKey, "signature", context);
            count += 1;
            pending = null;
        }
    };

    for (const member of node.members) {
        const range = blockRangeOf(member, context);

        if (ts.isMethodDeclaration(member) || ts.isConstructorDeclaration(member)) {
            const name = ts.isConstructorDeclaration(member) ? "constructor" : propertyNameText(member.name, context.sourceFile);
            const nameNode = ts.isConstructorDeclaration(member) ? member.getFirstToken(context.sourceFile) ?? member : member.name;
            const nameRange = nodeRangeOf(nameNode, context);

            if (!member.body) {
                if (pending && pending.name !== name) {
                    flushPending();
                }
                pending = pending ?? { name, start: range.start, end: member.end, nameRange };
                pending.end = member.end;
                continue;
            }

            const start: number = pending && pending.name === name ? pending.start : range.start;
            if (pending && pending.name !== name) {
                flushPending();
            }
            pending = null;

            addObject(context, {
                kind: "function",
                detail: ts.isConstructorDeclaration(member) ? "constructor" : "method",
                name,
                baseKey: `${classKey}.${name}`,
                frameKey: classKey,
                range: { start, end: member.end },
                nameRange,
            });
            count += 1;
            continue;
        }

        flushPending();

        if (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
            const name = propertyNameText(member.name, context.sourceFile);
            addObject(context, {
                kind: "function",
                detail: ts.isGetAccessorDeclaration(member) ? "getter" : "setter",
                name,
                baseKey: `${classKey}.${name}`,
                frameKey: classKey,
                range,
                nameRange: nodeRangeOf(member.name, context),
            });
            count += 1;
            continue;
        }

        if (ts.isPropertyDeclaration(member)) {
            const name = propertyNameText(member.name, context.sourceFile);
            const isFunction = functionNodeOf(member.initializer) !== null;
            const isConstant = hasModifier(member, ts.SyntaxKind.StaticKeyword) && hasModifier(member, ts.SyntaxKind.ReadonlyKeyword);
            let kind: CodeObjectKind = "state";
            let detail = "field";

            if (isFunction) {
                kind = "function";
                detail = "property";
            } else if (isConstant) {
                kind = "constant";
                detail = "static";
            }

            addObject(context, {
                kind,
                detail,
                name,
                baseKey: `${classKey}.${name}`,
                frameKey: classKey,
                range,
                nameRange: nodeRangeOf(member.name, context),
            });
            count += 1;
        }
    }

    flushPending();
    return count;
}

function addClass(node: ts.ClassDeclaration, context: ExtractContext) {
    const name = node.name?.text ?? "default";
    const range = blockRangeOf(node, context);
    const nameRange = nodeRangeOf(node.name ?? node, context);
    const frame = addObject(context, {
        kind: "frame",
        detail: "class",
        name,
        baseKey: name,
        frameKey: null,
        range,
        nameRange,
    });

    const memberCount = addClassMembers(node, frame.key, context);
    if (memberCount === 0) {
        frame.kind = "entity";
    }
}

function addTopLevelVariables(statement: ts.VariableStatement, context: ExtractContext) {
    const declarations = statement.declarationList.declarations;
    const flags = statement.declarationList.flags;
    const isMutable = (flags & (ts.NodeFlags.Const | ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing)) === 0;
    const mutableDetail = (flags & ts.NodeFlags.Let) !== 0 ? "let" : "var";

    for (const declaration of declarations) {
        const range = declarations.length === 1
            ? blockRangeOf(statement, context)
            : nodeRangeOf(declaration, context);
        const initializer = declaration.initializer;
        const functionNode = functionNodeOf(initializer);

        if (functionNode && ts.isIdentifier(declaration.name)) {
            addFunctionLike(
                functionNode,
                declaration.name.text,
                range,
                nodeRangeOf(declaration.name, context),
                functionWrapperOf(initializer!) ?? "function",
                context,
            );
            continue;
        }

        const binding = bindingNamesOf(declaration.name, "value");
        if (!binding) {
            continue;
        }

        let kind: CodeObjectKind = "constant";
        let detail = "const";
        const unwrapped = initializer ? unwrapExpression(initializer) : null;

        if (initializer && isZodSchema(initializer)) {
            kind = "entity";
            detail = "zod";
        } else if (isMutable) {
            kind = "state";
            detail = mutableDetail;
        } else if (unwrapped && ts.isCallExpression(unwrapped) && contextFactoryNames.has(calleeNameOf(unwrapped) ?? "")) {
            kind = "state";
            detail = "context";
        }

        addObject(context, {
            kind,
            detail,
            name: binding.name,
            baseKey: binding.name,
            frameKey: null,
            range,
            nameRange: nodeRangeOf(binding.nameNode, context),
            aliases: binding.aliases,
        });
    }
}

function addImport(
    statement: ts.ImportDeclaration | ts.ExportDeclaration,
    specifier: ts.StringLiteral,
    importedNames: string[],
    localNames: string[],
    context: ExtractContext,
) {
    const object = addObject(context, {
        kind: "import",
        detail: ts.isImportDeclaration(statement) ? "import" : "export",
        name: specifier.text,
        baseKey: importKeyOf(specifier.text),
        frameKey: null,
        range: blockRangeOf(statement, context),
        nameRange: nodeRangeOf(specifier, context),
        aliases: localNames,
    });

    object.importTarget = {
        specifier: specifier.text,
        names: importedNames,
        paths: [],
        external: !specifier.text.startsWith(".") && !specifier.text.startsWith("/"),
    };
}

export function importClauseNamesOf(declaration: ts.ImportDeclaration): { imported: string[]; local: string[] } {
    const imported: string[] = [];
    const local: string[] = [];
    const clause = declaration.importClause;

    if (!clause) {
        return { imported, local };
    }

    if (clause.name) {
        imported.push("default");
        local.push(clause.name.text);
    }

    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
        imported.push("*");
        local.push(bindings.name.text);
    } else if (bindings) {
        for (const element of bindings.elements) {
            imported.push((element.propertyName ?? element.name).text);
            local.push(element.name.text);
        }
    }

    return { imported, local };
}

export function exportDeclarationNamesOf(declaration: ts.ExportDeclaration): string[] {
    const clause = declaration.exportClause;

    if (!clause) {
        return ["*"];
    }
    if (ts.isNamespaceExport(clause)) {
        return ["*"];
    }
    return clause.elements.map((element) => (element.propertyName ?? element.name).text);
}

function visitTopLevelStatement(statement: ts.Statement, context: ExtractContext) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const names = importClauseNamesOf(statement);
        addImport(statement, statement.moduleSpecifier, names.imported, names.local, context);
        return;
    }

    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        addImport(statement, statement.moduleSpecifier, exportDeclarationNamesOf(statement), [], context);
        return;
    }

    if (ts.isClassDeclaration(statement)) {
        addClass(statement, context);
        return;
    }

    if (ts.isVariableStatement(statement)) {
        addTopLevelVariables(statement, context);
        return;
    }

    if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isEnumDeclaration(statement)) {
        let detail = "type";
        if (ts.isInterfaceDeclaration(statement)) {
            detail = "interface";
        } else if (ts.isEnumDeclaration(statement)) {
            detail = "enum";
        }

        addObject(context, {
            kind: "entity",
            detail,
            name: statement.name.text,
            baseKey: statement.name.text,
            frameKey: null,
            range: blockRangeOf(statement, context),
            nameRange: nodeRangeOf(statement.name, context),
        });
        return;
    }

    if (ts.isExportAssignment(statement)) {
        const functionNode = functionNodeOf(statement.expression);
        if (functionNode) {
            addFunctionLike(
                functionNode,
                "default",
                blockRangeOf(statement, context),
                nodeRangeOf(statement.expression, context),
                "function",
                context,
            );
        }
    }
}

export function extractTypeScriptObjects(text: string, fileName: string): CodeObject[] {
    const sourceFile = parseTypeScript(text, fileName);
    const context: ExtractContext = {
        sourceFile,
        text,
        usedKeys: new Set(),
        objects: [],
    };
    let pending: PendingSignature | null = null;

    const flushPending = () => {
        if (pending) {
            addSignatureCard(pending, null, "signature", context);
            pending = null;
        }
    };

    for (const statement of sourceFile.statements) {
        if (ts.isFunctionDeclaration(statement)) {
            const name = statement.name?.text ?? "default";
            const range = blockRangeOf(statement, context);
            const nameRange = nodeRangeOf(statement.name ?? statement, context);

            if (!statement.body) {
                if (pending && pending.name !== name) {
                    flushPending();
                }
                pending = pending ?? { name, start: range.start, end: statement.end, nameRange };
                pending.end = statement.end;
                continue;
            }

            const start: number = pending && pending.name === name ? pending.start : range.start;
            if (pending && pending.name !== name) {
                flushPending();
            }
            pending = null;

            addFunctionLike(statement, name, { start, end: statement.end }, nameRange, "function", context);
            continue;
        }

        flushPending();
        visitTopLevelStatement(statement, context);
    }

    flushPending();
    return context.objects;
}
