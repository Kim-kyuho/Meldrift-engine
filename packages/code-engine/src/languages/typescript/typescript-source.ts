import ts from "typescript";

type ParsedSource = {
    fileName: string;
    text: string;
    sourceFile: ts.SourceFile;
};

let lastParsed: ParsedSource | null = null;

function scriptKindOf(fileName: string): ts.ScriptKind {
    const lowerName = fileName.toLowerCase();

    if (lowerName.endsWith(".tsx")) {
        return ts.ScriptKind.TSX;
    }
    if (lowerName.endsWith(".jsx")) {
        return ts.ScriptKind.JSX;
    }
    if (lowerName.endsWith(".js") || lowerName.endsWith(".mjs") || lowerName.endsWith(".cjs")) {
        return ts.ScriptKind.JS;
    }
    return ts.ScriptKind.TS;
}

export function parseTypeScript(text: string, fileName: string): ts.SourceFile {
    if (lastParsed && lastParsed.fileName === fileName && lastParsed.text === text) {
        return lastParsed.sourceFile;
    }

    const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKindOf(fileName));
    lastParsed = { fileName, text, sourceFile };
    return sourceFile;
}

export function unwrapExpression(expression: ts.Expression): ts.Expression {
    let current = expression;

    while (
        ts.isParenthesizedExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isSatisfiesExpression(current) ||
        ts.isTypeAssertionExpression(current) ||
        ts.isNonNullExpression(current)
    ) {
        current = current.expression;
    }

    return current;
}

export function calleeNameOf(call: ts.CallExpression): string | null {
    const callee = unwrapExpression(call.expression);

    if (ts.isIdentifier(callee)) {
        return callee.text;
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        return callee.name.text;
    }
    return null;
}

export function leftmostIdentifierOf(expression: ts.Expression): ts.Identifier | null {
    let current = unwrapExpression(expression);

    while (true) {
        if (ts.isIdentifier(current)) {
            return current;
        }
        if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isCallExpression(current)) {
            current = unwrapExpression(current.expression);
            continue;
        }
        return null;
    }
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
    if (!ts.canHaveModifiers(node)) {
        return false;
    }
    return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false;
}

export function propertyNameText(name: ts.PropertyName, sourceFile: ts.SourceFile): string {
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
        return name.text;
    }
    return name.getText(sourceFile);
}
