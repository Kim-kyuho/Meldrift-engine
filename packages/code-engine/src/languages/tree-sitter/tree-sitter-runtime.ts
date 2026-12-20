import { Language, Parser, type Node, type Tree } from "web-tree-sitter";
import { locateWasmFile } from "./grammar-location.js";

export type GrammarName = "java" | "c_sharp" | "python";

type ParsedTree = {
    fileName: string;
    text: string;
    tree: Tree;
};

export const treeSitterRuntimeFile = "web-tree-sitter.wasm";

let runtimeReady: Promise<void> | null = null;
const grammarLoads = new Map<GrammarName, Promise<void>>();
const parsers = new Map<GrammarName, Parser>();
const lastParsed = new Map<GrammarName, ParsedTree>();

export const grammarFileOf = (grammar: GrammarName) => `tree-sitter-${grammar}.wasm`;

function initRuntime(): Promise<void> {
    if (!runtimeReady) {
        runtimeReady = Parser.init({
            locateFile: (fileName: string) => locateWasmFile(fileName),
        });
    }
    return runtimeReady;
}

async function createParser(grammar: GrammarName) {
    await initRuntime();
    const language = await Language.load(locateWasmFile(grammarFileOf(grammar)));
    const parser = new Parser();
    parser.setLanguage(language);
    parsers.set(grammar, parser);
}

export function loadGrammar(grammar: GrammarName): Promise<void> {
    let loading = grammarLoads.get(grammar);
    if (!loading) {
        loading = createParser(grammar);
        grammarLoads.set(grammar, loading);
    }
    return loading;
}

export function parseSyntax(grammar: GrammarName, text: string, fileName: string): Node {
    const cached = lastParsed.get(grammar);
    if (cached && cached.fileName === fileName && cached.text === text) {
        return cached.tree.rootNode;
    }

    const parser = parsers.get(grammar);
    if (!parser) {
        throw new Error(`The ${grammar} grammar is not loaded.`);
    }

    const tree = parser.parse(text);
    if (!tree) {
        throw new Error(`Failed to parse ${fileName}.`);
    }

    cached?.tree.delete();
    lastParsed.set(grammar, { fileName, text, tree });
    return tree.rootNode;
}
