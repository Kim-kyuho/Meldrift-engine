import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configureTreeSitter } from '../../dist/languages/tree-sitter/grammar-location.js';
import { isPathEndingWith } from '../../dist/languages/workspace-paths.js';

const grammars = fileURLToPath(new URL('../../grammars/', import.meta.url));

export function useNodeModulesGrammars() {
  configureTreeSitter(fileName => `${grammars}${fileName}`);
}

// Files the test names, plus real files on disk such as the Python fixture project.
export function workspaceOf(files, declarations = {}) {
  return {
    filesEndingWith: pathSuffix => files.filter(file => isPathEndingWith(file, pathSuffix)),
    filesDeclaring: qualifiedName => declarations[qualifiedName] ?? [],
    fileExists: filePath => files.includes(filePath) || existsSync(filePath),
    directoryExists: directoryPath => existsSync(directoryPath),
    readFile: filePath => (existsSync(filePath) ? readFileSync(filePath, 'utf8') : null),
  };
}
