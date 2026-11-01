/** Language names offered for code blocks, as written after a Markdown fence. */
export const codeLanguages: readonly string[] = [
  'abap', 'actionscript', 'ada', 'agda', 'apache', 'apex', 'apl', 'applescript', 'arduino', 'asciidoc', 'asm', 'astro',
  'autohotkey', 'awk', 'bash', 'basic', 'batch', 'bibtex', 'brainfuck', 'c', 'c#', 'c++', 'clojure', 'cmake', 'cobol',
  'coffeescript', 'commonlisp', 'console', 'coq', 'cpp', 'crystal', 'cs', 'csharp', 'css', 'csv', 'cuda', 'cypher',
  'cython', 'd', 'dart', 'diff', 'django', 'dockerfile', 'dot', 'elixir', 'elm', 'erb', 'erlang', 'f#', 'fish',
  'fortran', 'fsharp', 'gdscript', 'gherkin', 'git', 'glsl', 'gnuplot', 'go', 'golang', 'gradle', 'graphql', 'groovy',
  'haml', 'handlebars', 'haskell', 'haxe', 'hcl', 'hlsl', 'html', 'http', 'idris', 'ini', 'java', 'javascript', 'jinja',
  'js', 'json', 'json5', 'jsonc', 'jsx', 'julia', 'kotlin', 'kt', 'latex', 'less', 'liquid', 'lisp', 'llvm', 'log',
  'lua', 'makefile', 'markdown', 'mathematica', 'matlab', 'md', 'mips', 'nginx', 'nim', 'nix', 'objc', 'objectivec',
  'ocaml', 'octave', 'pascal', 'perl', 'php', 'plaintext', 'plsql', 'powershell', 'prisma', 'prolog', 'properties',
  'protobuf', 'pug', 'puppet', 'purescript', 'py', 'python', 'r', 'racket', 'razor', 'rb', 'reason', 'regex',
  'rescript', 'rs', 'rst', 'ruby', 'rust', 'sas', 'sass', 'scala', 'scheme', 'scss', 'sh', 'shell', 'smalltalk',
  'solidity', 'sparql', 'sql', 'stylus', 'svelte', 'swift', 'tcl', 'terraform', 'tex', 'text', 'toml', 'ts', 'tsx',
  'twig', 'typescript', 'vb', 'vbnet', 'verilog', 'vhdl', 'vim', 'vue', 'wasm', 'wgsl', 'xml', 'xquery', 'yaml', 'yml',
  'zig', 'zsh',
];

/** The language of a code block, from the `language-*` class of its code element. */
export function codeLanguageOf(pre: HTMLElement): string {
  const code = pre.querySelector(':scope > code');
  return /(?:^|\s)language-(\S+)/.exec(code?.getAttribute('class') || '')?.[1] || '';
}

export interface CodeLanguagePicker {
  /** Show the picker below a code block, or hide it. */
  show(pre: HTMLElement | null): void;
  /** Follow the code block after scrolling or a layout change. */
  position(): void;
  /** Whether the language input has focus. */
  focused(): boolean;
  destroy(): void;
}

interface PickerHandlers {
  /** Apply a language that differs from the current one ('' removes it). */
  select(pre: HTMLElement, language: string): void;
  /** Return the caret to the code after choosing or cancelling. */
  leave(pre: HTMLElement): void;
}

let pickers = 0;

/**
 * A language input that floats below the active code block, outside the
 * editable element, so it never becomes part of the document or its HTML.
 */
export function createCodeLanguagePicker(doc: Document, languages: readonly string[], handlers: PickerHandlers): CodeLanguagePicker {
  const id = `meldrift-code-language-${++pickers}`;
  const container = doc.createElement('div');
  container.dataset.meldriftCodeLanguage = '';
  container.hidden = true;
  container.style.position = 'fixed';
  container.style.zIndex = '20';
  const input = doc.createElement('input');
  input.type = 'text';
  input.placeholder = '언어 선택';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', '코드 언어');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', `${id}-list`);
  input.setAttribute('aria-expanded', 'false');
  const list = doc.createElement('ul');
  list.id = `${id}-list`;
  list.dataset.meldriftCodeLanguageList = '';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  container.append(input, list);

  let pre: HTMLElement | null = null;
  let filter = '';
  let matches: string[] = [];
  let active = -1;

  function position() {
    if (!pre || container.hidden) return;
    const view = doc.defaultView;
    const rect = pre.getBoundingClientRect();
    container.style.visibility = view && (rect.bottom < 0 || rect.top > view.innerHeight) ? 'hidden' : '';
    container.style.top = `${rect.bottom}px`;
    container.style.right = `${doc.documentElement.clientWidth - rect.right}px`;
    // Open the suggestions upward when there is no room below the block.
    if (view) container.dataset.placement = rect.bottom + 260 > view.innerHeight && rect.bottom > 260 ? 'top' : 'bottom';
  }

  function render() {
    const query = filter.trim().toLowerCase();
    matches = query
      ? [...languages.filter(name => name.startsWith(query)), ...languages.filter(name => !name.startsWith(query) && name.includes(query))]
      : [...languages];
    if (active >= matches.length) active = matches.length - 1;
    list.replaceChildren(...matches.map((name, index) => {
      const item = doc.createElement('li');
      item.id = `${id}-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(index === active));
      item.textContent = name;
      return item;
    }));
    list.hidden = !matches.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', `${id}-${active}`);
      (list.children[active] as HTMLElement).scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function close() {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function commit(value: string) {
    if (!pre) return;
    const language = value.trim().split(/\s+/)[0] || '';
    input.value = language;
    if (language !== codeLanguageOf(pre)) handlers.select(pre, language);
  }

  function finish(value: string | null) {
    const target = pre;
    if (value !== null) commit(value);
    else if (target) input.value = codeLanguageOf(target);
    close();
    if (target) handlers.leave(target);
  }

  function onFocus() {
    input.select();
    // Every language is listed, with the current one marked, until the user types.
    filter = '';
    active = languages.indexOf(input.value);
    render();
  }

  function onInput() {
    filter = input.value;
    active = filter.trim() ? 0 : -1;
    render();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) render();
      if (!matches.length) return;
      active = event.key === 'ArrowDown' ? (active + 1) % matches.length : (active <= 0 ? matches.length : active) - 1;
      render();
    } else if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey && !list.hidden && active >= 0)) {
      event.preventDefault();
      finish(!list.hidden && active >= 0 ? matches[active] : input.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(null);
    }
  }

  function onBlur() {
    // Clicking elsewhere keeps what was typed, as a change event would.
    commit(input.value);
    close();
  }

  // Keep the focus in the input while choosing an item with the mouse.
  function onListMouseDown(event: MouseEvent) { event.preventDefault(); }
  function onListClick(event: MouseEvent) {
    const item = (event.target as Element).closest?.('li');
    if (item && list.contains(item)) finish(item.textContent || '');
  }

  input.addEventListener('focus', onFocus);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('blur', onBlur);
  list.addEventListener('mousedown', onListMouseDown);
  list.addEventListener('click', onListClick);

  return {
    show(next) {
      if (next === pre && !container.hidden) return position();
      pre = next;
      if (!pre) {
        container.hidden = true;
        close();
        return;
      }
      if (!container.isConnected) doc.body.append(container);
      input.value = codeLanguageOf(pre);
      container.hidden = false;
      close();
      position();
    },
    position,
    focused: () => doc.activeElement === input,
    destroy() {
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('blur', onBlur);
      list.removeEventListener('mousedown', onListMouseDown);
      list.removeEventListener('click', onListClick);
      container.remove();
      pre = null;
    },
  };
}
