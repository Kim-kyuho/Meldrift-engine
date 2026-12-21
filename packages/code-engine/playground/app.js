import * as engine from '../dist/index.js';

const { CodeProject, configureTreeSitter, createCodeWorkspace, findFileLanguage } = engine;

configureTreeSitter(file => new URL(`../grammars/${file}`, document.baseURI).href);

const excludedFolders = new Set([
  'node_modules', '.git', 'dist', 'out', 'build', 'coverage', '.next', '.vscode-test',
  'target', '.gradle', 'bin', 'obj', '.venv', 'venv', '.tox', '__pycache__', 'site-packages',
]);
const configFile = /^(?:tsconfig|jsconfig).*\.json$/;
const maxFileSize = 1024 * 1024;
const maxFiles = 5000;
const layoutPrefix = 'meldrift-code-playground:layout:';

const sampleFiles = {
  'tsconfig.json': `{
  "compilerOptions": { "jsx": "react-jsx", "baseUrl": ".", "paths": { "@/*": ["src/*"] } }
}
`,
  'src/store.ts': `export type Todo = {
  id: number;
  title: string;
  done: boolean;
};

export const MAX_TODOS = 100;

let nextId = 1;

export function createTodo(title: string): Todo {
  return { id: nextId++, title, done: false };
}

export function toggleTodo(todo: Todo): Todo {
  return { ...todo, done: !todo.done };
}

export function remaining(todos: Todo[]): number {
  return todos.filter((todo) => !todo.done).length;
}
`,
  'src/TodoList.tsx': `import { useEffect, useState } from "react";
import { createTodo, remaining, toggleTodo, MAX_TODOS, type Todo } from "@/store";

type TodoListProps = {
  title: string;
  onCountChange: (count: number) => void;
};

export default function TodoList({ title, onCountChange }: TodoListProps) {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [draft, setDraft] = useState("");

  const addTodo = () => {
    if (!draft || todos.length >= MAX_TODOS) {
      return;
    }
    setTodos([...todos, createTodo(draft)]);
    setDraft("");
  };

  const toggle = (id: number) => {
    setTodos(todos.map((todo) => (todo.id === id ? toggleTodo(todo) : todo)));
  };

  useEffect(() => {
    onCountChange(remaining(todos));
  }, [todos, onCountChange]);

  return (
    <section>
      <h2>{title}</h2>
      <input value={draft} onChange={(event) => setDraft(event.target.value)} />
      <button onClick={addTodo}>Add</button>
      {todos.map((todo) => (
        <label key={todo.id}>
          <input type="checkbox" checked={todo.done} onChange={() => toggle(todo.id)} />
          {todo.title}
        </label>
      ))}
    </section>
  );
}
`,
  'src/App.tsx': `import { useState } from "react";
import TodoList from "./TodoList";
import { MAX_TODOS } from "./store";

export function App() {
  const [count, setCount] = useState(0);

  return (
    <main>
      <p>{count} left of {MAX_TODOS}</p>
      <TodoList title="Today" onCountChange={setCount} />
    </main>
  );
}
`,
  'python/shop/__init__.py': '',
  'python/shop/cart.py': `from dataclasses import dataclass, field

TAX_RATE = 0.1


@dataclass
class Item:
    name: str
    price: int


@dataclass
class Cart:
    items: list[Item] = field(default_factory=list)

    def add(self, item: Item) -> None:
        self.items.append(item)

    def subtotal(self) -> int:
        return sum(item.price for item in self.items)

    def total(self) -> float:
        return self.subtotal() * (1 + TAX_RATE)
`,
  'python/main.py': `from shop.cart import Cart, Item


def checkout(names: list[str]) -> float:
    cart = Cart()
    for name in names:
        cart.add(Item(name, 1000))
    return cart.total()
`,
  'java/com/example/model/User.java': `package com.example.model;

public class User {
    private final String name;

    public User(String name) {
        this.name = name;
    }

    public String getName() {
        return name;
    }
}
`,
  'java/com/example/service/UserService.java': `package com.example.service;

import com.example.model.User;
import java.util.ArrayList;
import java.util.List;

public class UserService {
    private static final int LIMIT = 10;
    private final List<User> users = new ArrayList<>();

    public User add(String name) {
        if (users.size() >= LIMIT) {
            throw new IllegalStateException("full");
        }
        User user = new User(name);
        users.add(user);
        return user;
    }

    public List<User> all() {
        return users;
    }
}
`,
  'csharp/Orders/OrderService.cs': `namespace Shop.Orders;

public record Order(int Id, decimal Amount);

public class OrderService
{
    private const decimal Discount = 0.05m;
    private readonly List<Order> orders = new();

    public Order Place(decimal amount)
    {
        var order = new Order(orders.Count + 1, Apply(amount));
        orders.Add(order);
        return order;
    }

    private static decimal Apply(decimal amount) => amount * (1 - Discount);
}
`,
};

const workspaceElement = document.querySelector('#workspace');
const fileList = document.querySelector('#files');
const filter = document.querySelector('#filter');
const status = document.querySelector('#status');
const folderInput = document.querySelector('#folder-input');
const fileInput = document.querySelector('#file-input');
const paneButtons = {
  canvas: document.querySelector('#toggle-canvas'),
  source: document.querySelector('#toggle-source'),
};

let project = null;
let projectName = '';
let workspace = null;
let codePaths = [];
let hiddenPane = null;

function setStatus(text) {
  status.textContent = text;
}

// 한쪽은 항상 보이도록, 남은 한쪽의 버튼은 끌 수 없다.
function renderPaneButtons() {
  for (const [pane, button] of Object.entries(paneButtons)) {
    const visible = hiddenPane !== pane;
    button.setAttribute('aria-pressed', String(visible));
    button.disabled = visible && hiddenPane !== null;
  }
}

function togglePane(pane) {
  hiddenPane = hiddenPane === pane ? null : pane;
  workspace?.setHiddenPane(hiddenPane);
  renderPaneButtons();
}

function isWanted(path) {
  return findFileLanguage(path) !== null || configFile.test(path.slice(path.lastIndexOf('/') + 1));
}

function isExcluded(path) {
  return path.split('/').some(segment => excludedFolders.has(segment));
}

function layoutKey(path) {
  return `${layoutPrefix}${projectName}:${path}`;
}

function readLayout(path) {
  try {
    return JSON.parse(localStorage.getItem(layoutKey(path)) ?? 'null');
  } catch {
    return null;
  }
}

function saveLayout(path, layout) {
  try {
    localStorage.setItem(layoutKey(path), JSON.stringify(layout));
  } catch {
    // Storage is full or blocked; the layout is kept only until reload.
  }
}

function renderFileList() {
  const query = filter.value.trim().toLowerCase();
  const current = workspace?.getPath();
  const items = [];
  let folder = null;

  for (const path of codePaths) {
    if (query && !path.toLowerCase().includes(query)) {
      continue;
    }

    const slash = path.lastIndexOf('/');
    const pathFolder = path.slice(0, slash) || '/';
    if (pathFolder !== folder) {
      folder = pathFolder;
      const label = document.createElement('li');
      label.className = 'folder';
      label.textContent = folder;
      items.push(label);
    }

    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = path.slice(slash + 1);
    button.title = path;
    button.dataset.path = path;
    button.setAttribute('aria-current', String(path === current));
    item.append(button);
    items.push(item);
  }

  if (items.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = project ? '맞는 파일이 없습니다.' : '폴더나 파일을 열어 주세요.';
    items.push(empty);
  }
  fileList.replaceChildren(...items);
}

async function openFile(path, focus = null) {
  if (!workspace) {
    return;
  }
  await workspace.open(path, focus);
  renderFileList();
}

function loadProject(name, files) {
  workspace?.destroy();
  project?.dispose();

  projectName = name;
  project = new CodeProject(files);
  codePaths = files.map(file => file.path).filter(path => findFileLanguage(path)).sort();
  workspace = createCodeWorkspace(workspaceElement, {
    project,
    hiddenPane,
    layoutOf: readLayout,
    onLayoutChange: saveLayout,
    onOpenFile: (path, focus) => {
      void openFile(path, focus);
    },
    onMessage: setStatus,
  });

  filter.value = '';
  renderFileList();
  setStatus(`${name}: 코드 파일 ${codePaths.length}개`);
}

async function readDirectory(handle, prefix, files) {
  for await (const entry of handle.values()) {
    if (files.length >= maxFiles) {
      return;
    }
    const path = `${prefix}/${entry.name}`;
    if (entry.kind === 'directory') {
      if (!excludedFolders.has(entry.name)) {
        await readDirectory(entry, path, files);
      }
      continue;
    }
    if (!isWanted(path)) {
      continue;
    }
    const file = await entry.getFile();
    if (file.size <= maxFileSize) {
      files.push({ path, text: await file.text() });
    }
  }
}

async function readFileList(fileObjects, pathOf) {
  const files = [];
  for (const file of fileObjects) {
    const path = pathOf(file);
    if (files.length >= maxFiles || isExcluded(path) || !isWanted(path) || file.size > maxFileSize) {
      continue;
    }
    files.push({ path, text: await file.text() });
  }
  return files;
}

async function openFolder() {
  if (!('showDirectoryPicker' in window)) {
    folderInput.click();
    return;
  }

  let handle;
  try {
    handle = await window.showDirectoryPicker();
  } catch {
    return;
  }
  setStatus(`${handle.name} 읽는 중…`);
  const files = [];
  await readDirectory(handle, `/${handle.name}`, files);
  loadProject(handle.name, files);
}

document.querySelector('#open-folder').addEventListener('click', () => {
  void openFolder();
});
document.querySelector('#open-files').addEventListener('click', () => fileInput.click());
document.querySelector('#sample').addEventListener('click', () => {
  loadProject('sample', Object.entries(sampleFiles).map(([path, text]) => ({ path: `/sample/${path}`, text })));
  void openFile('/sample/src/TodoList.tsx');
});

folderInput.addEventListener('change', async () => {
  const fileObjects = [...folderInput.files];
  folderInput.value = '';
  if (fileObjects.length === 0) {
    return;
  }
  const name = fileObjects[0].webkitRelativePath.split('/')[0];
  setStatus(`${name} 읽는 중…`);
  loadProject(name, await readFileList(fileObjects, file => `/${file.webkitRelativePath}`));
});

fileInput.addEventListener('change', async () => {
  const fileObjects = [...fileInput.files];
  fileInput.value = '';
  if (fileObjects.length === 0) {
    return;
  }
  const files = await readFileList(fileObjects, file => `/files/${file.name}`);
  loadProject('files', files);
  if (files.length > 0) {
    void openFile(files[0].path);
  }
});

fileList.addEventListener('click', event => {
  const button = event.target.closest('button[data-path]');
  if (button) {
    void openFile(button.dataset.path);
  }
});
filter.addEventListener('input', renderFileList);
for (const [pane, button] of Object.entries(paneButtons)) {
  button.addEventListener('click', () => togglePane(pane));
}

renderFileList();
renderPaneButtons();

// For browser checks.
Object.assign(window, { engine, playground: { loadProject, openFile, getWorkspace: () => workspace, getProject: () => project, sampleFiles } });
