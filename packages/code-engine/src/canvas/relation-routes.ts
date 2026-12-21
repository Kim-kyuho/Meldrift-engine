import type { CardRect } from "../model/canvas-layout.js";
import type { CodeRelation } from "../model/code-objects.js";
import { getRelationPath, type Point } from "./relation-path.js";
import {
    addDrawnRoute,
    createDrawnRoutes,
    routeGuidesOf,
    routeRelation,
    type RouteCards,
    type RouteEnds,
} from "./relation-route.js";
import { spreadOverlappingRoutes } from "./relation-spread.js";

type RoutedRelation = {
    key: string;
    ends: RouteEnds;
    from: CardRect;
    to: CardRect;
};

type FoundRoute = {
    path: Point[];
    from: CardRect;
    to: CardRect;
    ends: RouteEnds;
};

// 끄는 동안 한 번 움직일 때 다시 찾는 선의 수. 넘는 선은 놓을 때까지 이전 규칙으로 그린다.
const dragRouteLimit = 12;

export const routeKeyOf = (relation: CodeRelation) => `${relation.from}->${relation.to}:${relation.kind}`;

const rectSignatureOf = (rect: CardRect) => `${rect.x},${rect.y},${rect.width},${rect.height}`;

const centerDistanceOf = ({ from, to }: RoutedRelation) => {
    const deltaX = to.x + to.width / 2 - (from.x + from.width / 2);
    const deltaY = to.y + to.height / 2 - (from.y + from.height / 2);
    return Math.abs(deltaX) + Math.abs(deltaY);
};

// 짧은 관계부터 찾아 긴 관계가 돌아가게 한다.
function routedRelationsOf(relations: CodeRelation[], rects: Map<string, CardRect>): RoutedRelation[] {
    const routed: RoutedRelation[] = [];
    const keys = new Set<string>();

    for (const relation of relations) {
        const key = routeKeyOf(relation);
        const from = rects.get(relation.from);
        const to = rects.get(relation.to);
        if (keys.has(key) || !from || !to) {
            continue;
        }
        keys.add(key);
        routed.push({ key, ends: { fromKey: relation.from, toKey: relation.to }, from, to });
    }
    return routed.sort((first, second) => centerDistanceOf(first) - centerDistanceOf(second));
}

function signatureOf(routed: RoutedRelation[], cardRects: Map<string, CardRect>, blockingKeys: Set<string>): string {
    const relationParts = routed.map(({ key, from, to }) => `${key}@${rectSignatureOf(from)}>${rectSignatureOf(to)}`);
    const cardParts = [...cardRects].map(([key, rect]) => `${key}:${rectSignatureOf(rect)}`);
    return [...relationParts, ...cardParts, [...blockingKeys].join(",")].join(";");
}

function routeCardsOf(cardRects: Map<string, CardRect>, blockingKeys: Set<string>): RouteCards {
    const cards: RouteCards = { blocking: [], passable: [] };
    for (const [key, rect] of cardRects) {
        if (blockingKeys.has(key)) {
            cards.blocking.push(rect);
        } else {
            cards.passable.push(rect);
        }
    }
    return cards;
}

// 두 끝점이 같은 만큼 움직였으면 경로도 그만큼 옮긴다.
function movedPathOf(found: FoundRoute, from: CardRect, to: CardRect): Point[] | null {
    const deltaX = from.x - found.from.x;
    const deltaY = from.y - found.from.y;
    const sameSize = from.width === found.from.width &&
        from.height === found.from.height &&
        to.width === found.to.width &&
        to.height === found.to.height;
    if (!sameSize || to.x - found.to.x !== deltaX || to.y - found.to.y !== deltaY) {
        return null;
    }
    return found.path.map((point) => ({ x: point.x + deltaX, y: point.y + deltaY }));
}

// 선끼리 서로 피하므로 보이는 선을 한꺼번에 찾고, 관계·카드·선택이 그대로면 지난 결과를 쓴다.
// 끄는 동안에는 끝점이 따로 움직인 선만 다시 찾고, 놓으면 모두 다시 찾는다.
export class RelationRouter {
    private signature: string | null = null;
    private routes = new Map<string, FoundRoute>();
    private paths = new Map<string, Point[]>();

    route(
        relations: CodeRelation[],
        rects: Map<string, CardRect>,
        cardRects: Map<string, CardRect>,
        blockingKeys: Set<string>,
        dragging: boolean,
    ): Map<string, Point[]> {
        const routed = routedRelationsOf(relations, rects);
        const signature = dragging ? null : signatureOf(routed, cardRects, blockingKeys);
        if (signature !== null && signature === this.signature) {
            return this.paths;
        }

        const cards = routeCardsOf(cardRects, blockingKeys);
        const guides = routeGuidesOf(routed);
        const drawn = createDrawnRoutes();
        const routes = new Map<string, FoundRoute>();
        let draggedRoutes = 0;
        for (const { key, ends, from, to } of routed) {
            const previous = this.routes.get(key);
            const movedPath = dragging && previous ? movedPathOf(previous, from, to) : null;
            let path: Point[];
            if (movedPath) {
                path = movedPath;
            } else if (dragging && draggedRoutes >= dragRouteLimit) {
                path = getRelationPath(from, to);
            } else {
                path = routeRelation(from, to, ends, cards, drawn, guides.get(key));
                if (dragging) {
                    draggedRoutes += 1;
                }
            }
            addDrawnRoute(drawn, path, ends);
            routes.set(key, { path, from, to, ends });
        }

        this.paths = spreadOverlappingRoutes(routes, cards.blocking);
        this.signature = signature;
        this.routes = routes;
        return this.paths;
    }
}
