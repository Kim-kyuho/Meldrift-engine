import type { CardRect } from "../model/canvas-layout.js";

export type Point = {
    x: number;
    y: number;
};

type SideAnchor = Point & {
    axis: "horizontal" | "vertical";
};

const distanceSquared = (point: Point, target: Point) => (point.x - target.x) ** 2 + (point.y - target.y) ** 2;

const centerOf = (rect: CardRect): Point => ({
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
});

// Meldrift getCardCornerAnchor와 같은 규칙: 상대 쪽을 바라보는 변의 중간점 중 가장 가까운 점을 고른다.
function getSideAnchor(rect: CardRect, toward: Point): SideAnchor {
    const center = centerOf(rect);
    const edges: { anchor: SideAnchor; faces: boolean }[] = [
        { anchor: { x: center.x, y: rect.y, axis: "vertical" }, faces: toward.y < rect.y },
        { anchor: { x: rect.x + rect.width, y: center.y, axis: "horizontal" }, faces: toward.x > rect.x + rect.width },
        { anchor: { x: center.x, y: rect.y + rect.height, axis: "vertical" }, faces: toward.y > rect.y + rect.height },
        { anchor: { x: rect.x, y: center.y, axis: "horizontal" }, faces: toward.x < rect.x },
    ];
    const facing = edges.filter((edge) => edge.faces);
    const candidates = (facing.length > 0 ? facing : edges).map((edge) => edge.anchor);

    let nearest = candidates[0];
    for (const candidate of candidates) {
        if (distanceSquared(candidate, toward) < distanceSquared(nearest, toward)) {
            nearest = candidate;
        }
    }
    return nearest;
}

export function getRelationPath(from: CardRect, to: CardRect): Point[] {
    const start = getSideAnchor(from, centerOf(to));
    const end = getSideAnchor(to, centerOf(from));
    const startPoint = { x: start.x, y: start.y };
    const endPoint = { x: end.x, y: end.y };

    if (start.axis === "horizontal" && end.axis === "horizontal") {
        const middleX = (start.x + end.x) / 2;
        return [startPoint, { x: middleX, y: start.y }, { x: middleX, y: end.y }, endPoint];
    }

    if (start.axis === "vertical" && end.axis === "vertical") {
        const middleY = (start.y + end.y) / 2;
        return [startPoint, { x: start.x, y: middleY }, { x: end.x, y: middleY }, endPoint];
    }

    if (start.axis === "horizontal") {
        return [startPoint, { x: end.x, y: start.y }, endPoint];
    }

    return [startPoint, { x: start.x, y: end.y }, endPoint];
}
