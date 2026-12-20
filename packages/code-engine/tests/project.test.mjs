import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeDocument, CodeProject } from '../dist/index.js';
import { joinPath, normalizePath } from '../dist/languages/posix-path.js';
import { useNodeModulesGrammars } from './support/tree-sitter-setup.mjs';

useNodeModulesGrammars();

const store = `export type Todo = { id: number; title: string };

export function createTodo(title: string): Todo {
  return { id: 1, title };
}
`;

const list = `import { createTodo } from "@/store";

export function addTodo(title: string) {
  return createTodo(title);
}
`;

function typeScriptProject() {
  return new CodeProject([
    { path: '/app/tsconfig.json', text: '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }' },
    { path: '/app/src/store.ts', text: store },
    { path: '/app/src/list.ts', text: list },
  ]);
}

function nextChange(document) {
  return new Promise(resolve => {
    const stop = document.onDidChange(snapshot => {
      stop();
      resolve(snapshot);
    });
  });
}

async function indexed(document) {
  while (document.snapshot().indexing) {
    await nextChange(document);
  }
  return document.snapshot();
}

test('paths are joined and normalized without node:path', () => {
  assert.equal(normalizePath('/app/./src/../lib//a.ts'), '/app/lib/a.ts');
  assert.equal(joinPath('/app/src', '..', 'pkg', '__init__.py'), '/app/pkg/__init__.py');
});

test('a project knows its files and folders', () => {
  const project = typeScriptProject();
  assert.equal(project.fileExists('/app/src/store.ts'), true);
  assert.equal(project.directoryExists('/app/src'), true);
  assert.equal(project.directoryExists('/app/lib'), false);

  project.deleteFile('/app/src/store.ts');
  project.deleteFile('/app/src/list.ts');
  assert.equal(project.directoryExists('/app/src'), false);
  assert.equal(project.directoryExists('/app'), true);
});

test('an import resolves through tsconfig paths and the target lists its importer', async () => {
  const project = typeScriptProject();
  const listDocument = await CodeDocument.open(project, '/app/src/list.ts');
  const importCard = listDocument.snapshot().model.objects.find(object => object.kind === 'import');
  assert.deepEqual(importCard.importTarget.paths, ['/app/src/store.ts']);
  assert.equal(importCard.importTarget.external, false);

  const storeDocument = await CodeDocument.open(project, '/app/src/store.ts');
  const snapshot = await indexed(storeDocument);
  assert.deepEqual(snapshot.importers.map(importer => [importer.key, importer.names, importer.targets]), [
    ['importer:app/src/list.ts', ['createTodo'], ['export:createTodo']],
  ]);

  assert.deepEqual(listDocument.linkTarget(importCard.key), {
    paths: ['/app/src/store.ts'],
    external: false,
    focus: { type: 'exports', names: ['createTodo'] },
  });
  assert.equal(storeDocument.resolveFocusKey({ type: 'exports', names: ['createTodo'] }), 'createTodo');
  assert.equal(listDocument.resolveFocusKey({ type: 'importOf', path: '/app/src/store.ts' }), importCard.key);
  listDocument.dispose();
  storeDocument.dispose();
  project.dispose();
});

test('a document follows its file and marks changed cards until saved', async () => {
  const project = typeScriptProject();
  const document = await CodeDocument.open(project, '/app/src/store.ts');
  const changed = nextChange(document);
  project.writeFile('/app/src/store.ts', store.replace('return { id: 1, title };', 'return { id: 2, title };'));

  const snapshot = await changed;
  assert.deepEqual(snapshot.dirtyKeys, ['createTodo']);

  document.markSaved();
  assert.deepEqual(document.snapshot().dirtyKeys, []);
  document.dispose();
  project.dispose();
});

test('the importer list updates when another file starts importing', async () => {
  const project = typeScriptProject();
  const document = await CodeDocument.open(project, '/app/src/store.ts');
  await indexed(document);

  const changed = nextChange(document);
  project.writeFile('/app/src/view.ts', 'import type { Todo } from "./store";\nexport const view = (todo: Todo) => todo.title;\n');
  const snapshot = await changed;
  assert.deepEqual(snapshot.importers.map(importer => importer.path), ['/app/src/list.ts', '/app/src/view.ts']);
  document.dispose();
  project.dispose();
});

test('python imports resolve against project files, not the disk', async () => {
  const project = new CodeProject([
    { path: '/py/shop/__init__.py', text: '' },
    { path: '/py/shop/cart.py', text: 'class Cart:\n    pass\n' },
    { path: '/py/main.py', text: 'from shop.cart import Cart\n\ncart = Cart()\n' },
  ]);
  const document = await CodeDocument.open(project, '/py/main.py');
  const importCard = document.snapshot().model.objects.find(object => object.kind === 'import');
  assert.deepEqual(importCard.importTarget.paths, ['/py/shop/cart.py']);
  document.dispose();
  project.dispose();
});

test('a file without an analyzer opens as unsupported', async () => {
  const project = new CodeProject([{ path: '/notes/todo.txt', text: 'hello' }]);
  const document = await CodeDocument.open(project, '/notes/todo.txt');
  assert.equal(document.languageSupported, false);
  assert.deepEqual(document.snapshot().model.objects, []);
  document.dispose();
});
