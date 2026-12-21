import { existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The parsers load these files at run time, so they ship next to dist.
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const wasmFiles = [
  ['web-tree-sitter', 'web-tree-sitter.wasm'],
  ['tree-sitter-java', 'tree-sitter-java.wasm'],
  ['tree-sitter-c-sharp', 'tree-sitter-c_sharp.wasm'],
  ['tree-sitter-python', 'tree-sitter-python.wasm'],
];

// Workspaces hoist packages, so look in each node_modules up from the package.
function findInstalled(name, file) {
  for (let folder = packageRoot; ; folder = dirname(folder)) {
    const candidate = join(folder, 'node_modules', name, file);
    if (existsSync(candidate)) {
      return candidate;
    }
    if (dirname(folder) === folder) {
      throw new Error(`${name}/${file} is not installed`);
    }
  }
}

await mkdir(join(packageRoot, 'grammars'), { recursive: true });
for (const [name, file] of wasmFiles) {
  await copyFile(findInstalled(name, file), join(packageRoot, 'grammars', file));
}
