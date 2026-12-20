import type { CardRect } from "../model/canvas-layout.js";
import type { CodeRelation, CodeRelationKind } from "../model/code-objects.js";
import { RelationRouter, routeKeyOf } from "./relation-routes.js";

export type RelationStyle = {
    color: string;
    width: number;
    dash?: string;
};

export const relationStyles: Record<CodeRelationKind, RelationStyle> = {
    call: { color: "#64748b", width: 1.5 },
    read: { color: "#0284c7", width: 1.5, dash: "5 4" },
    write: { color: "#0284c7", width: 1.5 },
    type: { color: "#a16207", width: 1.5, dash: "2 3" },
    import: { color: "#94a3b8", width: 1.25, dash: "5 4" },
    export: { color: "#10b981", width: 1.25, dash: "5 4" },
    trigger: { color: "#f97316", width: 2 },
};

export type RelationsState = {
    relations: CodeRelation[];
    rects: Map<string, CardRect>;
    cardRects: Map<string, CardRect>;
    dragging: boolean;
    highlightKeys: Set<string>;
    blockingKeys: Set<string>;
    width: number;
    height: number;
};

const svgNamespace = "http://www.w3.org/2000/svg";
const relationKinds = Object.keys(relationStyles) as CodeRelationKind[];

export function createSvgElement<K extends keyof SVGElementTagNameMap>(
    doc: Document,
    name: K,
    attributes: Record<string, string>,
): SVGElementTagNameMap[K] {
    const element = doc.createElementNS(svgNamespace, name);
    for (const [attribute, value] of Object.entries(attributes)) {
        element.setAttribute(attribute, value);
    }
    return element;
}

// 관계선은 선택하지 않은 카드 위, 선택한 카드 밑에 그린다.
export class RelationsLayer {
    readonly element: SVGSVGElement;
    private readonly lines: SVGGElement;
    private readonly router = new RelationRouter();
    private readonly markerPrefix: string;

    constructor(doc: Document, idPrefix: string) {
        this.markerPrefix = `${idPrefix}-relation-arrow`;
        this.element = createSvgElement(doc, "svg", { "aria-hidden": "true", class: "meldrift-code-relations" });

        const defs = createSvgElement(doc, "defs", {});
        for (const kind of relationKinds) {
            const marker = createSvgElement(doc, "marker", {
                id: this.markerIdOf(kind),
                viewBox: "0 0 8 8",
                refX: "7",
                refY: "4",
                markerWidth: "7",
                markerHeight: "7",
                orient: "auto-start-reverse",
            });
            marker.append(createSvgElement(doc, "path", { d: "M0,0 L8,4 L0,8 z", fill: relationStyles[kind].color }));
            defs.append(marker);
        }

        this.lines = createSvgElement(doc, "g", {});
        this.element.append(defs, this.lines);
    }

    render(state: RelationsState) {
        const doc = this.element.ownerDocument;
        const routes = this.router.route(state.relations, state.rects, state.cardRects, state.blockingKeys, state.dragging);
        const hasHighlight = state.highlightKeys.size > 0;
        const lines: SVGPolylineElement[] = [];

        this.element.setAttribute("width", String(state.width));
        this.element.setAttribute("height", String(state.height));

        for (const relation of state.relations) {
            const path = routes.get(routeKeyOf(relation));
            if (!path || !state.rects.has(relation.from) || !state.rects.has(relation.to)) {
                continue;
            }

            const style = relationStyles[relation.kind];
            const highlighted = state.highlightKeys.has(relation.from) || state.highlightKeys.has(relation.to);
            const line = createSvgElement(doc, "polyline", {
                points: path.map((point) => `${point.x},${point.y}`).join(" "),
                fill: "none",
                stroke: style.color,
                "stroke-width": String(style.width),
                "stroke-linejoin": "round",
                "stroke-opacity": hasHighlight && !highlighted ? "0.2" : "1",
                "marker-end": `url(#${this.markerIdOf(relation.kind)})`,
            });
            if (style.dash) {
                line.setAttribute("stroke-dasharray", style.dash);
            }
            lines.push(line);
        }

        this.lines.replaceChildren(...lines);
    }

    private markerIdOf(kind: CodeRelationKind): string {
        return `${this.markerPrefix}-${kind}`;
    }
}
