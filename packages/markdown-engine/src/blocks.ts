import { renderInline, type InlineOptions } from './inline.js';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const calloutKinds = ['note', 'tip', 'important', 'warning', 'caution'];
const calloutLine = new RegExp(`^\\[!(${calloutKinds.join('|')})\\][ \\t]*$`, 'i');

type ListMarker = { indent: number; ordered: boolean; start: number; content: string; width: number };

function listMarker(line: string): ListMarker | null {
  const match = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(line);
  if (!match) return null;
  return {
    indent: match[1].length,
    ordered: /^\d/.test(match[2]),
    start: /^\d/.test(match[2]) ? parseInt(match[2], 10) : 1,
    content: match[4],
    width: match[1].length + match[2].length + match[3].length,
  };
}

function isRule(line: string): boolean {
  return /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function fence(line: string): RegExpExecArray | null {
  return /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
}

type Heading = { level: number; id: string; text: string };
type Context = { inline: InlineOptions; headings: Heading[]; slugs: Map<string, number>; usedSlugs: Set<string> };
const tocMarker = '<!--meldrift-table-of-contents-->';

function normalizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function plainText(html: string): string {
  // Removing a tag can join two halves into a new tag, so remove until none is left.
  let text = html;
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, '');
  } while (text !== previous);
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, match => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }[match] || match));
}

function headingHtml(level: number, body: string, ctx: Context): string {
  const html = renderInline(body, ctx.inline);
  const text = plainText(html);
  const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'heading';
  let count = ctx.slugs.get(base) || 0;
  let id = count ? `${base}-${count}` : base;
  while (ctx.usedSlugs.has(id)) id = `${base}-${++count}`;
  ctx.slugs.set(base, count + 1);
  ctx.usedSlugs.add(id);
  ctx.headings.push({ level, id, text });
  return `<h${level} id="${escapeHtml(id)}">${html}</h${level}>`;
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index];
  return /^ {0,3}#{1,6}(?:\s|$)/.test(line) || /^ {0,3}>/.test(line) ||
    Boolean(fence(line)) || isRule(line) || Boolean(listMarker(line)) || /^ {0,3}\[toc\][ \t]*$/i.test(line);
}

function renderLines(lines: string[], ctx: Context, depth = 0): string {
  // Quotes and lists nested deeper than this stay text, as inline formats do past the same depth.
  if (depth > 32) return `<p>${escapeHtml(lines.join('\n'))}</p>`;
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^ {0,3}\[toc\][ \t]*$/i.test(line)) { blocks.push(tocMarker); i++; continue; }

    const opening = fence(line);
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      const marker = opening[1];
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      const info = opening[2].trim().split(/\s+/)[0];
      const content: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) content.push(lines[i++]);
      if (i < lines.length) i++;
      const language = info ? ` class="language-${escapeHtml(info)}"` : '';
      blocks.push(`<pre><code${language}>${escapeHtml(content.join('\n'))}${content.length ? '\n' : ''}</code></pre>`);
      continue;
    }

    if (/^(?: {4}|\t)/.test(line)) {
      const content: string[] = [];
      while (i < lines.length && (/^(?: {4}|\t)/.test(lines[i]) || !lines[i].trim())) {
        content.push(lines[i].replace(/^(?: {4}|\t)/, ''));
        i++;
      }
      while (content.length && !content[content.length - 1].trim()) content.pop();
      blocks.push(`<pre><code>${escapeHtml(content.join('\n'))}\n</code></pre>`);
      continue;
    }

    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?)|[ \t]*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const body = (heading[2] || '').replace(/[ \t]+#+[ \t]*$/, '');
      blocks.push(headingHtml(level, body, ctx));
      i++;
      continue;
    }
    if (i + 1 < lines.length && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1]) && line.trim()) {
      const level = lines[i + 1].trim()[0] === '=' ? 1 : 2;
      blocks.push(headingHtml(level, line.trim(), ctx));
      i += 2;
      continue;
    }
    if (isRule(line)) { blocks.push('<hr>'); i++; continue; }

    if (/^ {0,3}>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length) {
        const match = /^ {0,3}>[ \t]?(.*)$/.exec(lines[i]);
        if (!match) break;
        quote.push(match[1]); i++;
      }
      const callout = calloutLine.exec(quote[0] || '');
      // The kind written to the output comes from the list, not from the input.
      const kind = callout && calloutKinds.find(name => name === callout[1].toLowerCase());
      if (kind) {
        const title = kind[0].toUpperCase() + kind.slice(1);
        blocks.push(`<aside class="callout callout-${kind}">\n<p class="callout-title">${title}</p>\n${renderLines(quote.slice(1), ctx, depth + 1)}\n</aside>`);
      } else blocks.push(`<blockquote>\n${renderLines(quote, ctx, depth + 1)}\n</blockquote>`);
      continue;
    }

    const first = listMarker(line);
    if (first) {
      const items: string[] = [];
      let loose = false;
      const ordered = first.ordered;
      while (i < lines.length) {
        const marker = listMarker(lines[i]);
        if (!marker || marker.indent !== first.indent || marker.ordered !== ordered) break;
        const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(marker.content);
        const itemLines = [task ? marker.content.slice(task[0].length) : marker.content];
        i++;
        while (i < lines.length) {
          if (!lines[i].trim()) {
            let next = i + 1;
            while (next < lines.length && !lines[next].trim()) next++;
            const nextMarker = next < lines.length ? listMarker(lines[next]) : null;
            const indented = next < lines.length && /^ +/.exec(lines[next])?.[0].length;
            if (nextMarker && nextMarker.indent === first.indent && nextMarker.ordered === ordered) { loose = true; i = next; break; }
            if (indented && indented >= marker.width) { loose = true; itemLines.push(''); i = next; continue; }
            i = next; break;
          }
          const indentation = /^ */.exec(lines[i])![0].length;
          if (indentation >= marker.width) { itemLines.push(lines[i].slice(marker.width)); i++; continue; }
          break;
        }
        const content = renderLines(itemLines, ctx, depth + 1);
        const checkbox = `<input type="checkbox" disabled${task && task[1] !== ' ' ? ' checked' : ''}>`;
        items.push(task ? (content ? content.replace(/^<p>/, `<p>${checkbox} `) : `<p>${checkbox}</p>`) : content);
      }
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered && first.start !== 1 ? ` start="${first.start}"` : '';
      const rendered = items.map(item => `<li>${loose ? `\n${item}\n` : item.replace(/^<p>([\s\S]*?)<\/p>(?=\n|$)/, '$1')}</li>`);
      blocks.push(`<${tag}${start}>\n${rendered.join('\n')}\n</${tag}>`);
      continue;
    }

    const paragraph = [line.replace(/^ {0,3}/, '')];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i) && !(i + 1 < lines.length && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1]))) {
      paragraph.push(lines[i].replace(/^ {0,3}/, '')); i++;
    }
    blocks.push(`<p>${renderInline(paragraph.join('\n'), ctx.inline)}</p>`);
  }
  return blocks.join('\n');
}

/** Render normalized Markdown blocks using the inline renderer for text content. */
export function renderBlocks(input: string, options: { annotate?: boolean } = {}): string {
  const normalized = input.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (normalized.endsWith('\n')) lines.pop();
  const references = new Map<string, { url: string; title?: string }>();
  const footnoteText = new Map<string, string>();
  const body: string[] = [];
  let activeFence: { marker: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (activeFence) {
      body.push(line);
      if (new RegExp(`^ {0,3}${activeFence.marker}{${activeFence.length},}\\s*$`).test(line)) activeFence = null;
      continue;
    }
    const opening = fence(line);
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      activeFence = { marker: opening[1][0], length: opening[1].length };
      body.push(line); continue;
    }
    if (/^(?: {4}|\t)/.test(line)) { body.push(line); continue; }
    const note = /^ {0,3}\[\^([^\]\n]+)\]:[ \t]*(.*)$/.exec(line);
    if (note) {
      const content = [note[2]];
      while (i + 1 < lines.length) {
        const continuation = /^(?: {4}|\t)(.*)$/.exec(lines[i + 1]);
        if (continuation) { content.push(continuation[1]); i++; continue; }
        if (!lines[i + 1].trim() && i + 2 < lines.length && /^(?: {4}|\t)/.test(lines[i + 2])) { content.push(''); i++; continue; }
        break;
      }
      const key = normalizeLabel(note[1]);
      if (!footnoteText.has(key)) footnoteText.set(key, content.join('\n'));
      body.push(''); continue;
    }
    const definition = /^ {0,3}\[([^\]^\n]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))(?:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|\(([^)\n]*)\)))?[ \t]*$/.exec(line);
    if (definition) {
      const key = normalizeLabel(definition[1]);
      if (!references.has(key)) references.set(key, { url: definition[2] || definition[3], title: definition[4] ?? definition[5] ?? definition[6] });
      body.push(''); continue;
    }
    body.push(line);
  }

  const footnotes = new Map(Array.from(footnoteText.keys(), key => [key, 0]));
  const footnoteCounts = new Map<string, number>();
  const ctx: Context = { inline: { references, footnotes, footnoteCounts, annotate: options.annotate }, headings: [], slugs: new Map(), usedSlugs: new Set() };
  let result = renderLines(body, ctx);
  const renderedNotes = new Map<string, string>();
  // Rendering a definition can itself reference another footnote. Render each
  // referenced definition once, then generate links after all counts are known.
  while (true) {
    const next = Array.from(footnotes.entries()).filter(([key, number]) => number > 0 && !renderedNotes.has(key)).sort((a, b) => a[1] - b[1])[0];
    if (!next) break;
    renderedNotes.set(next[0], '');
    renderedNotes.set(next[0], renderLines((footnoteText.get(next[0]) || '').split('\n'), ctx));
  }
  if (renderedNotes.size) {
    // Headings are public document anchors, so preserve them and allocate
    // non-conflicting IDs for footnotes and their back references instead.
    const occupied = new Set(ctx.usedSlugs);
    const allocateId = (base: string): string => {
      let id = base;
      let suffix = 1;
      while (occupied.has(id)) id = `${base}-${suffix++}`;
      occupied.add(id);
      return id;
    };
    const notes = Array.from(footnotes.entries()).filter(([key, number]) => number > 0 && renderedNotes.has(key)).sort((a, b) => a[1] - b[1]);
    const noteIds = new Map<number, string>();
    const refIds = new Map<string, string>();
    for (const [key, number] of notes) {
      noteIds.set(number, allocateId(`fn-${number}`));
      const count = footnoteCounts.get(key) || 1;
      for (let index = 1; index <= count; index++) {
        const original = `fnref-${number}${index > 1 ? `-${index}` : ''}`;
        refIds.set(original, allocateId(original));
      }
    }
    const items = notes.map(([key, number]) => {
      const count = footnoteCounts.get(key) || 1;
      const back = Array.from({ length: count }, (_, index) => {
        const original = `fnref-${number}${index ? `-${index + 1}` : ''}`;
        return `<a class="footnote-backref" href="#${refIds.get(original)}" aria-label="각주 참조 ${number}${index ? `-${index + 1}` : ''}로 돌아가기">↩</a>`;
      }).join(' ');
      return `<li id="${noteIds.get(number)}">${renderedNotes.get(key)} ${back}</li>`;
    });
    result += `${result ? '\n' : ''}<section class="footnotes">\n<ol>\n${items.join('\n')}\n</ol>\n</section>`;
    // Only rewrite footnote references emitted by the inline renderer; user
    // links such as [제목](#fn-1) must keep pointing to the heading unchanged.
    result = result.replace(/<sup id="(fnref-(\d+)(?:-\d+)?)"><a href="#fn-(\d+)">(\d+)<\/a><\/sup>/g,
      (original, reference: string, referenceNumber: string, noteNumber: string, label: string) => {
        if (referenceNumber !== noteNumber || noteNumber !== label) return original;
        const ref = refIds.get(reference);
        const note = noteIds.get(Number(noteNumber));
        return ref && note ? `<sup id="${ref}"><a href="#${note}">${label}</a></sup>` : original;
      });
  }
  const toc = `<nav class="table-of-contents" aria-label="목차">\n<ul>\n${ctx.headings.map(({ level, id, text }) => `<li class="toc-level-${level}"><a href="#${escapeHtml(id)}">${escapeHtml(text)}</a></li>`).join('\n')}\n</ul>\n</nav>`;
  return result.split(tocMarker).join(toc);
}
