/** Escape text before placing it in HTML, including inside attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;").replace(/'/g, "&#39;");
}

const escapable = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

function unescapeMarkdown(value: string): string {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

/** Only navigation and image URLs with known safe schemes are emitted. */
export function safeUrl(value: string): boolean {
  if (/[\u0000-\u0020\u007f-\u009f]/.test(value) || value.includes("\\")) return false;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value);
  return !scheme || /^(https?|mailto|tel)$/i.test(scheme[1]);
}

export type InlineOptions = {
  references?: Map<string, { url: string; title?: string }>;
  /** Known footnote labels map to 0 until referenced, then to their display number. */
  footnotes?: Map<string, number>;
  footnoteCounts?: Map<string, number>;
  /** Record on each format the syntax it was written with, so the editor can show and keep it. */
  annotate?: boolean;
};

function sourceAttributes(options: InlineOptions, open: string, close: string): string {
  return options.annotate
    ? ` data-meldrift-source-open="${escapeHtml(open)}" data-meldrift-source-close="${escapeHtml(close)}"`
    : '';
}

export function normalizeReference(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Deliberately explicit: unknown shortcodes remain readable text.
const emojis: Record<string, string> = {
  smile: '😄', grinning: '😀', grin: '😁', joy: '😂', laughing: '😆',
  sweat_smile: '😅', rofl: '🤣', smiley: '😃', blush: '😊', wink: '😉',
  heart_eyes: '😍', thinking: '🤔', thinking_face: '🤔', crying_face: '😢',
  cry: '😢', sob: '😭', angry: '😠', sunglasses: '😎', tada: '🎉',
  heart: '❤️', broken_heart: '💔', fire: '🔥', star: '⭐', sparkles: '✨',
  thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', clap: '👏',
  wave: '👋', ok_hand: '👌', pray: '🙏', rocket: '🚀', eyes: '👀',
  white_check_mark: '✅', x: '❌', warning: '⚠️', bulb: '💡', coffee: '☕',
};

/** Allowed inline styles (colour, background and font size), normalized; null when any part is not allowed. */
export function safeStyle(value: string): string | null {
  const output: string[] = [];
  for (const item of value.split(';')) {
    if (!item.trim()) continue;
    const match = /^\s*(color|background|background-color|font-size)\s*:\s*([^;]+?)\s*$/i.exec(item);
    if (!match) return null;
    const property = match[1].toLowerCase();
    const setting = match[2].trim();
    if (property === 'font-size') {
      const size = /^(\d{1,3}(?:\.\d{1,2})?)(px|em|rem|%)$/i.exec(setting);
      if (!size) return null;
      const amount = Number(size[1]);
      if (amount <= 0 || amount > (size[2].toLowerCase() === 'px' ? 200 : size[2] === '%' ? 500 : 10)) return null;
    } else if (!/^(?:#[a-f\d]{3,4}|#[a-f\d]{6}|#[a-f\d]{8}|[a-z]{1,20})$/i.test(setting)) return null;
    output.push(`${property}: ${setting}`);
  }
  return output.length ? output.join('; ') : null;
}

// HTML only for formats that Markdown has no syntax for.
const htmlFormats = ['u', 'small', 'sup', 'sub', 'kbd', 'ruby', 'rt'];
const htmlFormatOpening = new RegExp(`^<(${htmlFormats.join('|')})\\s*>`, 'i');

/** Find a matching same-name closing tag, allowing nested elements of that name. */
function htmlClosing(input: string, tag: string, start: number): { index: number; end: number } | null {
  const re = new RegExp(`<\\/?${tag}(?=[\\s>/])[^>]*>`, 'gi');
  re.lastIndex = start;
  let level = 1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input))) {
    if (/^<\//.test(match[0])) { if (--level === 0) return { index: match.index, end: re.lastIndex }; }
    else if (!/\/>$/.test(match[0])) level++;
  }
  return null;
}

/** The matching `]` of each `[`, found in one pass so that many brackets stay fast. */
function closingBrackets(input: string): Map<number, number> {
  const closing = new Map<number, number>();
  const opened: number[] = [];
  for (let i = 0; i < input.length; i++) {
    if (input[i] === "\\") { i++; continue; }
    if (input[i] === "[") opened.push(i);
    if (input[i] === "]" && opened.length) closing.set(opened.pop()!, i);
  }
  return closing;
}

function readDestination(input: string, start: number): { end: number; url: string; title?: string } | null {
  let i = start;
  while (input[i] === " " || input[i] === "\t") i++;
  let url = "";
  if (input[i] === "<") {
    i++;
    while (i < input.length && input[i] !== ">" && input[i] !== "\n") {
      if (input[i] === "\\" && i + 1 < input.length) url += input[i++];
      url += input[i++];
    }
    if (input[i++] !== ">") return null;
  } else {
    let depth = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\" && i + 1 < input.length) { url += input.slice(i, i + 2); i += 2; continue; }
      if (ch === "(") depth++;
      if (ch === ")") { if (depth === 0) break; depth--; }
      if (/\s/.test(ch)) break;
      url += ch; i++;
    }
    if (depth !== 0) return null;
  }
  while (input[i] === " " || input[i] === "\t") i++;
  let title: string | undefined;
  if (input[i] === '"' || input[i] === "'") {
    const quote = input[i++];
    title = "";
    while (i < input.length && input[i] !== quote && input[i] !== "\n") {
      if (input[i] === "\\" && i + 1 < input.length) title += input[i++];
      title += input[i++];
    }
    if (input[i++] !== quote) return null;
    while (input[i] === " " || input[i] === "\t") i++;
  }
  if (input[i] !== ")") return null;
  return { end: i, url: unescapeMarkdown(url), title: title === undefined ? undefined : unescapeMarkdown(title) };
}

function findClosing(input: string, marker: string, start: number): number {
  for (let i = start; i <= input.length - marker.length; i++) {
    if (input[i] === "\\") { i++; continue; }
    if (input.startsWith(marker, i) && i > start && !/\s/.test(input[i - 1])) {
      if (marker[0] === "_" && /[\p{L}\p{N}]/u.test(input[i - 1] || "") && /[\p{L}\p{N}]/u.test(input[i + marker.length] || "")) continue;
      return i;
    }
  }
  return -1;
}

/** Render inline Markdown without allowing raw HTML or unsafe URL schemes. */
export function renderInline(input: string, options: InlineOptions = {}): string {
  return render(input, 0, true, options);
}

function render(input: string, depth: number, allowLinks: boolean, options: InlineOptions): string {
  if (depth > 32) return escapeHtml(input);
  let brackets: Map<number, number> | null = null;
  const closingBracket = (start: number) => (brackets ??= closingBrackets(input)).get(start) ?? -1;
  let output = "";
  for (let i = 0; i < input.length;) {
    const ch = input[i];
    if (ch === "\\" && input[i + 1] === "\n") {
      output += "<br>\n"; i += 2; continue;
    }
    if (ch === " ") {
      let end = i;
      while (input[end] === " ") end++;
      if (end - i >= 2 && input[end] === "\n") {
        output += "<br>\n"; i = end + 1; continue;
      }
    }
    if (ch === "\\" && i + 1 < input.length && escapable.test(input[i + 1])) {
      output += escapeHtml(input[i + 1]); i += 2; continue;
    }
    if (ch === "`") {
      let n = 1;
      while (input[i + n] === "`") n++;
      let j = i + n;
      while (j < input.length) {
        if (input[j] !== "`") { j++; continue; }
        let count = 1;
        while (input[j + count] === "`") count++;
        if (count === n) break;
        j += count;
      }
      if (j < input.length) {
        let code = input.slice(i + n, j).replace(/\n/g, " ");
        if (/^ .* $/.test(code) && /[^ ]/.test(code)) code = code.slice(1, -1);
        output += `<code${sourceAttributes(options, '`'.repeat(n), '`'.repeat(n))}>${escapeHtml(code)}</code>`; i = j + n; continue;
      }
      output += "`".repeat(n); i += n; continue;
    }
    if (ch === '<') {
      const rest = input.slice(i);
      const auto = /^<(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+)>/i.exec(rest);
      if (auto && allowLinks && safeUrl(auto[1])) {
        const address = auto[1];
        const label = address.replace(/^mailto:/i, '');
        output += `<a href="${escapeHtml(address)}"${sourceAttributes(options, '<', '>')}>${escapeHtml(label)}</a>`;
        i += auto[0].length; continue;
      }
      const br = /^<br\s*\/?>/i.exec(rest);
      if (br) { output += '<br>'; i += br[0].length; continue; }
      const opening = htmlFormatOpening.exec(rest);
      const span = /^<span\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>/i.exec(rest);
      // The tag name written to the output comes from the list, not from the input.
      const tag = (opening && htmlFormats.find(name => name === opening[1].toLowerCase())) || (span ? 'span' : '');
      if (tag) {
        const source = opening?.[0] || span![0];
        const style = span ? safeStyle(span[1] ?? span[2]) : null;
        const close = htmlClosing(input, tag, i + source.length);
        if (close && (!span || style !== null)) {
          const attrs = (style === null ? '' : ` style="${escapeHtml(style)}"`) + sourceAttributes(options, source, input.slice(close.index, close.end));
          output += `<${tag}${attrs}>${render(input.slice(i + source.length, close.index), depth + 1, allowLinks, options)}</${tag}>`;
          i = close.end; continue;
        }
      }
    }
    if (ch === ':') {
      const emoji = /^:([a-z\d_+-]+):/i.exec(input.slice(i));
      if (emoji && Object.prototype.hasOwnProperty.call(emojis, emoji[1])) { output += emojis[emoji[1]]; i += emoji[0].length; continue; }
    }
    const image = ch === "!" && input[i + 1] === "[";
    if (image) {
      // Images are separate cards in Meldrift. Preserve their Markdown literally.
      const close = closingBracket(i + 1);
      if (close !== -1) {
        const destination = input[close + 1] === '(' ? readDestination(input, close + 2) : null;
        const referenceEnd = input[close + 1] === '[' ? closingBracket(close + 1) : -1;
        const end = destination?.end ?? (referenceEnd !== -1 ? referenceEnd : close);
        output += escapeHtml(input.slice(i, end + 1)); i = end + 1; continue;
      }
    }
    if (ch === "[" && allowLinks) {
      const open = i + (image ? 1 : 0);
      const close = closingBracket(open);
      if (close !== -1 && input[open + 1] === '^' && options.footnotes) {
        const label = normalizeReference(input.slice(open + 2, close));
        if (options.footnotes.has(label)) {
          let number = options.footnotes.get(label)!;
          if (!number) {
            number = 1;
            for (const existing of options.footnotes.values()) number = Math.max(number, existing + 1);
            options.footnotes.set(label, number);
          }
          const count = (options.footnoteCounts?.get(label) || 0) + 1;
          options.footnoteCounts?.set(label, count);
          const suffix = count > 1 ? `-${count}` : '';
          output += `<sup id="fnref-${number}${suffix}"><a href="#fn-${number}">${number}</a></sup>`;
          i = close + 1; continue;
        }
      }
      if (close !== -1 && input[close + 1] === "(") {
        const destination = readDestination(input, close + 2);
        if (destination && safeUrl(destination.url)) {
          const label = input.slice(open + 1, close);
          const title = destination.title === undefined ? "" : ` title="${escapeHtml(destination.title)}"`;
          output += `<a href="${escapeHtml(destination.url)}"${title}${sourceAttributes(options, '[', input.slice(close, destination.end + 1))}>${render(label, depth + 1, false, options)}</a>`;
          i = destination.end + 1; continue;
        }
      }
      if (close !== -1 && input[close + 1] === '[' && options.references) {
        const referenceEnd = closingBracket(close + 1);
        if (referenceEnd !== -1) {
          const label = input.slice(open + 1, close);
          const reference = normalizeReference(input.slice(close + 2, referenceEnd) || label);
          const destination = options.references.get(reference);
          if (destination && safeUrl(destination.url)) {
            const title = destination.title === undefined ? '' : ` title="${escapeHtml(destination.title)}"`;
            output += `<a href="${escapeHtml(destination.url)}"${title}>${render(label, depth + 1, false, options)}</a>`;
            i = referenceEnd + 1; continue;
          }
        }
      }
    }
    let marker = "";
    if (ch === "*" || ch === "_") {
      if (input.startsWith(ch.repeat(3), i)) marker = ch.repeat(3);
      else if (input.startsWith(ch.repeat(2), i)) marker = ch.repeat(2);
      else marker = ch;
    } else if (input.startsWith("~~", i)) marker = "~~";
    else if (input.startsWith("==", i)) marker = "==";
    else if (ch === '~' || ch === '^') marker = ch;
    if (marker && i + marker.length < input.length && !/\s/.test(input[i + marker.length]) &&
        !(ch === "_" && /[\p{L}\p{N}]/u.test(input[i - 1] || "") && /[\p{L}\p{N}]/u.test(input[i + marker.length] || ""))) {
      const end = findClosing(input, marker, i + marker.length);
      if (end !== -1) {
        const content = input.slice(i + marker.length, end);
        if ((marker === '~' || marker === '^') && /\s/.test(content)) { output += escapeHtml(ch); i++; continue; }
        const body = render(content, depth + 1, allowLinks, options);
        const tag = marker === "~~" ? "del" : marker === "==" ? "mark" : marker === '~' ? 'sub' : marker === '^' ? 'sup' : marker.length === 2 ? "strong" : "em";
        const attrs = sourceAttributes(options, marker, marker);
        // The editor shows *** as one format: strong with its em hidden.
        if (marker.length === 3) output += options.annotate ? `<strong${attrs}><em data-meldrift-syntax-suppressed="">${body}</em></strong>` : `<em><strong>${body}</strong></em>`;
        else output += `<${tag}${attrs}>${body}</${tag}>`;
        i = end + marker.length; continue;
      }
    }
    output += escapeHtml(ch); i++;
  }
  return output;
}
