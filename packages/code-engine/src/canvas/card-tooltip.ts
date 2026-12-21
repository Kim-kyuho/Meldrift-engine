import { labelPartsOf, shortenLabel } from "../model/canvas-layout.js";
import type { CanvasCardData } from "./canvas-cards.js";

const tooltipDelay = 400;
const tooltipGap = 6;
const viewportMargin = 8;
const tooltipLineLength = 48;

function wrapLabel(label: string): string[] {
    const lines: string[] = [];
    let line = "";

    for (const part of labelPartsOf(label)) {
        if (line && `${line}${part}`.trimEnd().length > tooltipLineLength) {
            lines.push(line.trimEnd());
            line = "";
        }
        line += part;
    }
    if (line) {
        lines.push(line.trimEnd());
    }

    return lines;
}

function titleLinesOf(head: string, label: string): string[] {
    if (shortenLabel(label) === label) {
        return [`${head} ${label}`.trim()];
    }
    return [head, ...wrapLabel(label)];
}

export function tooltipOf(card: CanvasCardData): string {
    const lines: string[] = [];

    if (card.importer) {
        lines.push(card.importer.label);
        if (card.importer.names.length > 0) {
            lines.push(`Uses: ${card.importer.names.join(", ")}`);
        }
        return lines.join("\n");
    }

    if (card.codeExport) {
        lines.push(...titleLinesOf(card.badge, card.label));
        if (card.codeExport.name !== card.label) {
            lines.push(`as ${card.codeExport.name}`);
        }
        if (!card.codeExport.targetKey) {
            lines.push("Definition not found");
        }
        return lines.join("\n");
    }

    const object = card.object;
    if (!object) {
        return card.label;
    }

    lines.push(...titleLinesOf(`${card.exported ? "export " : ""}${card.badge}`, card.label));

    if (object.importTarget) {
        lines.push(`from "${object.importTarget.specifier}"`);
        if (object.importTarget.names.length > 0) {
            lines.push(object.importTarget.names.join(", "));
        }
        if (object.importTarget.paths.length === 0) {
            lines.push("Source not found");
        }
    }

    if (object.returnItems && object.returnItems.length > 0) {
        lines.push(object.returnItems.join("\n"));
    }

    if (card.missingDeps.length > 0) {
        lines.push(`Dependencies without a card: ${card.missingDeps.join(", ")}`);
    }

    return lines.join("\n");
}

// 카드에 잠시 머물면 전체 이름과 출처를 보여 준다. 화면 밖으로 나가지 않게 아래 또는 위에 둔다.
export class CardTooltip {
    private readonly element: HTMLDivElement;
    private timer: number | null = null;

    constructor(private readonly doc: Document) {
        this.element = doc.createElement("div");
        this.element.className = "meldrift-code-tooltip";
        this.element.setAttribute("role", "tooltip");
        this.element.hidden = true;
    }

    show(anchor: HTMLElement, text: () => string) {
        this.hide();
        const view = this.doc.defaultView ?? window;
        this.timer = view.setTimeout(() => {
            this.timer = null;
            this.open(anchor.getBoundingClientRect(), text());
        }, tooltipDelay);
    }

    hide() {
        if (this.timer !== null) {
            (this.doc.defaultView ?? window).clearTimeout(this.timer);
            this.timer = null;
        }
        this.element.hidden = true;
        this.element.remove();
    }

    private open(anchor: DOMRect, text: string) {
        const view = this.doc.defaultView ?? window;
        this.element.textContent = text;
        this.element.style.visibility = "hidden";
        this.element.hidden = false;
        this.doc.body.append(this.element);

        const { width, height } = this.element.getBoundingClientRect();
        const below = anchor.bottom + tooltipGap;
        const top = below + height <= view.innerHeight - viewportMargin
            ? below
            : Math.max(viewportMargin, anchor.top - tooltipGap - height);
        const left = Math.max(viewportMargin, Math.min(anchor.left, view.innerWidth - viewportMargin - width));

        this.element.style.left = `${left}px`;
        this.element.style.top = `${top}px`;
        this.element.style.visibility = "";
    }
}
