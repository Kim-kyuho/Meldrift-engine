import type { CardRect } from "../model/canvas-layout.js";
import { getRelationPath, type Point } from "./relation-path.js";

export type RouteEnds = {
    fromKey: string;
    toKey: string;
};

type Interval = RouteEnds & {
    start: number;
    end: number;
};

// 선택한 카드는 지나가지 않고, 나머지 카드는 지나갈 수 있지만 안을 지난 길이만큼 값을 더한다.
export type RouteCards = {
    blocking: CardRect[];
    passable: CardRect[];
};

// 앞서 찾은 선이 지나간 줄과 쓴 연결점. 출발 카드나 도착 카드가 같은 선은 합쳐져도 되므로 서로 피하지 않는다.
export type DrawnRoutes = {
    horizontal: Map<number, Interval[]>;
    vertical: Map<number, Interval[]>;
    ports: Map<string, RouteEnds[]>;
};

type Direction = 0 | 1 | 2 | 3;

// 선이 꺾이는 줄. vertical이면 x = coordinate인 세로줄이고, gap은 두 카드가 마주 보는 변 사이 거리.
type Junction = {
    vertical: boolean;
    coordinate: number;
    gap: number;
};

// 묶음으로 합치는 선이 드나드는 변(그 변의 가운데 연결점을 쓴다)과 꺾이는 줄.
export type RouteGuide = {
    from: Direction | null;
    to: Direction | null;
    junctions: Junction[];
};

export type GuideRoute = {
    key: string;
    ends: RouteEnds;
    from: CardRect;
    to: CardRect;
};

type Bundle = {
    rect: CardRect;
    side: Direction;
    outgoing: GuideRoute[];
    incoming: GuideRoute[];
};

type Port = {
    point: Point;
    stub: Point;
    direction: Direction;
    isCorner: boolean;
    cost: number;
};

type Grid = {
    xs: number[];
    ys: number[];
    obstacles: CardRect[];
    cards: CardRect[];
    rowObstacles: (CardRect[] | undefined)[];
    columnObstacles: (CardRect[] | undefined)[];
    rowCards: (CardRect[] | undefined)[];
    columnCards: (CardRect[] | undefined)[];
    nodeStates: Int8Array;
    horizontalEdgeStates: Int8Array;
    verticalEdgeStates: Int8Array;
};

type Goal = {
    state: number;
    port: Port;
    cost: number;
};

const routeMargin = 8;
const bendCost = 30;
const cornerPortCost = 2;
const sharedLineCost = 3;
const sharedPortCost = 150;
const cardCrossCost = 2;
const junctionCost = 1;
const clusterGapRatio = 2;
const searchPadding = 120;
const epsilon = 1e-6;

const unknown = 0;
const open = 1;
const blocked = 2;

const directionVectors: Point[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 },
];

const right: Direction = 0;
const down: Direction = 1;
const left: Direction = 2;
const up: Direction = 3;

const oppositeOf = (direction: Direction) => ((direction + 2) % 4) as Direction;

const noGuide: RouteGuide = { from: null, to: null, junctions: [] };

export const isSameBundle = (first: RouteEnds, second: RouteEnds) => {
    return first.fromKey === second.fromKey || first.toKey === second.toKey;
};

function portOf(point: Point, direction: Direction, isCorner: boolean): Port {
    const vector = directionVectors[direction];
    return {
        point,
        stub: { x: point.x + vector.x * routeMargin, y: point.y + vector.y * routeMargin },
        direction,
        isCorner,
        cost: isCorner ? cornerPortCost : 0,
    };
}

function portsOf(rect: CardRect): Port[] {
    const centerX = rect.x + rect.width / 2;
    const centerY = rect.y + rect.height / 2;
    const rightX = rect.x + rect.width;
    const bottomY = rect.y + rect.height;

    return [
        portOf({ x: centerX, y: rect.y }, up, false),
        portOf({ x: rightX, y: centerY }, right, false),
        portOf({ x: centerX, y: bottomY }, down, false),
        portOf({ x: rect.x, y: centerY }, left, false),
        portOf({ x: rect.x, y: rect.y }, up, true),
        portOf({ x: rect.x, y: rect.y }, left, true),
        portOf({ x: rightX, y: rect.y }, up, true),
        portOf({ x: rightX, y: rect.y }, right, true),
        portOf({ x: rightX, y: bottomY }, down, true),
        portOf({ x: rightX, y: bottomY }, right, true),
        portOf({ x: rect.x, y: bottomY }, down, true),
        portOf({ x: rect.x, y: bottomY }, left, true),
    ];
}

function inflate(rect: CardRect, amount: number): CardRect {
    return {
        x: rect.x - amount,
        y: rect.y - amount,
        width: rect.width + amount * 2,
        height: rect.height + amount * 2,
    };
}

function boundsOf(rects: CardRect[]): CardRect {
    const minX = Math.min(...rects.map((rect) => rect.x));
    const minY = Math.min(...rects.map((rect) => rect.y));
    const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
    const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function rectsIntersect(first: CardRect, second: CardRect): boolean {
    return first.x < second.x + second.width &&
        second.x < first.x + first.width &&
        first.y < second.y + second.height &&
        second.y < first.y + first.height;
}

function contains(outer: CardRect, inner: CardRect): boolean {
    return outer.x <= inner.x &&
        outer.y <= inner.y &&
        inner.x + inner.width <= outer.x + outer.width &&
        inner.y + inner.height <= outer.y + outer.height;
}

const isBetween = (value: number, start: number, length: number) => {
    return value > start + epsilon && value < start + length - epsilon;
};

function isStrictlyInside(point: Point, rect: CardRect): boolean {
    return isBetween(point.x, rect.x, rect.width) && isBetween(point.y, rect.y, rect.height);
}

const lengthWithin = (start: number, end: number, low: number, high: number) => {
    return Math.max(0, Math.min(end, high) - Math.max(start, low));
};

function isBlocked(point: Point, obstacles: CardRect[]): boolean {
    return obstacles.some((obstacle) => isStrictlyInside(point, obstacle));
}

// 넓힌 카드가 범위에 걸치면 그 범위 안의 경로를 막을 수 있다.
function isNearby(area: CardRect, rect: CardRect): boolean {
    return rectsIntersect(area, inflate(rect, routeMargin));
}

const portKeyOf = (point: Point) => `${point.x},${point.y}`;

export function createDrawnRoutes(): DrawnRoutes {
    return {
        horizontal: new Map(),
        vertical: new Map(),
        ports: new Map(),
    };
}

export function addDrawnRoute(drawn: DrawnRoutes, path: Point[], ends: RouteEnds): void {
    for (const point of [path[0], path[path.length - 1]]) {
        const key = portKeyOf(point);
        drawn.ports.set(key, [...(drawn.ports.get(key) ?? []), ends]);
    }

    for (let index = 0; index < path.length - 1; index += 1) {
        const start = path[index];
        const end = path[index + 1];
        const horizontal = start.y === end.y;
        const lines = horizontal ? drawn.horizontal : drawn.vertical;
        const coordinate = horizontal ? start.y : start.x;
        const interval = horizontal
            ? { ...ends, start: Math.min(start.x, end.x), end: Math.max(start.x, end.x) }
            : { ...ends, start: Math.min(start.y, end.y), end: Math.max(start.y, end.y) };
        lines.set(coordinate, [...(lines.get(coordinate) ?? []), interval]);
    }
}

function sharedLengthOf(drawn: DrawnRoutes, ends: RouteEnds, start: Point, end: Point): number {
    const horizontal = start.y === end.y;
    const intervals = horizontal ? drawn.horizontal.get(start.y) : drawn.vertical.get(start.x);
    if (!intervals) {
        return 0;
    }

    const low = horizontal ? Math.min(start.x, end.x) : Math.min(start.y, end.y);
    const high = horizontal ? Math.max(start.x, end.x) : Math.max(start.y, end.y);
    let shared = 0;
    for (const interval of intervals) {
        if (!isSameBundle(interval, ends)) {
            shared += lengthWithin(low, high, interval.start, interval.end);
        }
    }
    return shared;
}

function portCostOf(drawn: DrawnRoutes, ends: RouteEnds, port: Port): number {
    const users = drawn.ports.get(portKeyOf(port.point)) ?? [];
    const shared = users.some((other) => !isSameBundle(other, ends));
    return port.cost + (shared ? sharedPortCost : 0);
}

// 상대 카드가 놓인 쪽. 가로로 더 많이 떨어져 있으면 왼쪽·오른쪽, 세로로 더 많이 떨어져 있으면 위·아래, 겹치면 null.
function sideToward(rect: CardRect, other: CardRect): Direction | null {
    const horizontalGap = Math.max(other.x - (rect.x + rect.width), rect.x - (other.x + other.width));
    const verticalGap = Math.max(other.y - (rect.y + rect.height), rect.y - (other.y + other.height));
    if (horizontalGap < 0 && verticalGap < 0) {
        return null;
    }
    if (horizontalGap >= verticalGap) {
        return other.x > rect.x ? right : left;
    }
    return other.y > rect.y ? down : up;
}

function edgeOf(rect: CardRect, side: Direction): number {
    if (side === right) {
        return rect.x + rect.width;
    }
    if (side === left) {
        return rect.x;
    }
    if (side === down) {
        return rect.y + rect.height;
    }
    return rect.y;
}

// side 쪽 변에서 상대 카드의 마주 보는 변까지 거리. side는 sideToward로 구해 0 이상이다.
const gapToward = (rect: CardRect, side: Direction, other: CardRect) => {
    return Math.abs(edgeOf(other, oppositeOf(side)) - edgeOf(rect, side));
};

// side 쪽 변에서 gap만큼 떨어진 카드와의 가운데 줄
function junctionOf(rect: CardRect, side: Direction, gap: number): Junction {
    const vector = directionVectors[side];
    return {
        vertical: vector.x !== 0,
        coordinate: edgeOf(rect, side) + (vector.x + vector.y) * gap / 2,
        gap,
    };
}

// 가까운 상대 카드부터, 무리에서 가장 가까운 카드 거리의 clusterGapRatio배 안이면 같은 무리로 두어 같은 줄에서 갈라지게 한다.
function clusterJunctionsOf(rect: CardRect, side: Direction, others: CardRect[]): Junction[] {
    const order = others
        .map((other, index) => ({ index, gap: gapToward(rect, side, other) }))
        .sort((first, second) => first.gap - second.gap);
    const junctions: Junction[] = [];
    let junction: Junction | null = null;
    for (const { index, gap } of order) {
        if (!junction || gap > junction.gap * clusterGapRatio) {
            junction = junctionOf(rect, side, gap);
        }
        junctions[index] = junction;
    }
    return junctions;
}

// 한 카드의 같은 쪽으로 나가는 선이나 들어오는 선이 둘 이상이면 한 묶음으로 합친다.
// 같은 쪽에 나가는 선과 들어오는 선이 함께 있으면 선이 많은 쪽만 합친다(같으면 들어오는 쪽).
// 묶음 카드와 상대 카드 모두 서로 바라보는 변의 가운데 연결점으로 드나든다. 상대 카드가 다른 묶음에 들면 그 묶음을 따른다.
// 묶음이 아닌 선은 두 카드 사이 가운데 줄에서 꺾는다.
export function routeGuidesOf(routes: GuideRoute[]): Map<string, RouteGuide> {
    const bundles = new Map<string, Bundle>();
    const bundleOf = (key: string, rect: CardRect, side: Direction) => {
        const bundleKey = `${key}:${side}`;
        let bundle = bundles.get(bundleKey);
        if (!bundle) {
            bundle = { rect, side, outgoing: [], incoming: [] };
            bundles.set(bundleKey, bundle);
        }
        return bundle;
    };

    const guides = new Map<string, RouteGuide>();
    for (const route of routes) {
        guides.set(route.key, { from: null, to: null, junctions: [] });
        const fromSide = sideToward(route.from, route.to);
        if (fromSide !== null) {
            bundleOf(route.ends.fromKey, route.from, fromSide).outgoing.push(route);
        }
        const toSide = sideToward(route.to, route.from);
        if (toSide !== null) {
            bundleOf(route.ends.toKey, route.to, toSide).incoming.push(route);
        }
    }

    const facings: { guide: RouteGuide; gathersOutgoing: boolean; side: Direction }[] = [];
    for (const { rect, side, outgoing, incoming } of bundles.values()) {
        const gathersOutgoing = outgoing.length >= 2 && outgoing.length > incoming.length;
        const gathersIncoming = incoming.length >= 2 && incoming.length >= outgoing.length;
        if (!gathersOutgoing && !gathersIncoming) {
            continue;
        }

        const members = gathersOutgoing ? outgoing : incoming;
        const others = members.map((route) => (gathersOutgoing ? route.to : route.from));
        const junctions = clusterJunctionsOf(rect, side, others);
        members.forEach((route, index) => {
            const guide = guides.get(route.key);
            if (!guide) {
                return;
            }
            if (gathersOutgoing) {
                guide.from = side;
            } else {
                guide.to = side;
            }
            guide.junctions.push(junctions[index]);
            facings.push({ guide, gathersOutgoing, side });
        });
    }

    for (const { guide, gathersOutgoing, side } of facings) {
        if (gathersOutgoing && guide.to === null) {
            guide.to = oppositeOf(side);
        }
        if (!gathersOutgoing && guide.from === null) {
            guide.from = oppositeOf(side);
        }
    }

    for (const route of routes) {
        const guide = guides.get(route.key);
        const side = sideToward(route.from, route.to);
        if (guide && guide.junctions.length === 0 && side !== null) {
            guide.junctions.push(junctionOf(route.from, side, gapToward(route.from, side, route.to)));
        }
    }
    return guides;
}

// 꺾이는 줄과 나란히 지날 때 줄에서 떨어진 정도. 줄 위면 0, 두 카드 사이 거리만큼 떨어지면 1.
function junctionOffsetOf(junctions: Junction[], point: Point, vertical: boolean): number {
    let offset = Infinity;
    for (const junction of junctions) {
        if (junction.vertical !== vertical) {
            continue;
        }
        const distance = Math.abs((vertical ? point.x : point.y) - junction.coordinate);
        offset = Math.min(offset, distance / Math.max(junction.gap, 1), 1);
    }
    return offset === Infinity ? 0 : offset;
}

// 끝점이 프레임이면 그 프레임도 피한다. 다른 끝점을 담은 프레임은 빠져나가야 하므로 피하지 않는다.
function endpointObstaclesOf(from: CardRect, to: CardRect): CardRect[] {
    const obstacles: CardRect[] = [];
    if (!contains(from, to)) {
        obstacles.push(from);
    }
    if (!contains(to, from)) {
        obstacles.push(to);
    }
    return obstacles;
}

function sortedCoordinates(values: number[], min: number, max: number): number[] {
    const inside = values.filter((value) => value >= min && value <= max);
    return [...new Set([min, max, ...inside])].sort((first, second) => first - second);
}

// 지나갈 수 있는 카드도 넓힌 테두리를 격자에 넣어 카드 사이 간격으로 다닐 수 있게 한다. 꺾이는 줄도 넣는다.
function createGrid(
    area: CardRect,
    obstacles: CardRect[],
    cards: CardRect[],
    ports: Port[],
    junctions: Junction[],
): Grid {
    const lanes = [...obstacles, ...cards.map((card) => inflate(card, routeMargin))];
    const junctionCoordinatesOf = (vertical: boolean) => {
        return junctions.filter((junction) => junction.vertical === vertical).map((junction) => junction.coordinate);
    };
    const xs = sortedCoordinates(
        [
            ...lanes.flatMap((lane) => [lane.x, lane.x + lane.width]),
            ...ports.map((port) => port.stub.x),
            ...junctionCoordinatesOf(true),
        ],
        area.x,
        area.x + area.width,
    );
    const ys = sortedCoordinates(
        [
            ...lanes.flatMap((lane) => [lane.y, lane.y + lane.height]),
            ...ports.map((port) => port.stub.y),
            ...junctionCoordinatesOf(false),
        ],
        area.y,
        area.y + area.height,
    );

    return {
        xs,
        ys,
        obstacles,
        cards,
        rowObstacles: [],
        columnObstacles: [],
        rowCards: [],
        columnCards: [],
        nodeStates: new Int8Array(xs.length * ys.length),
        horizontalEdgeStates: new Int8Array(xs.length * ys.length),
        verticalEdgeStates: new Int8Array(xs.length * ys.length),
    };
}

// 가로줄(y)이나 세로줄(x)이 안쪽을 지나는 사각형만 남겨 둔다.
function rectsAcross(
    rects: CardRect[],
    cache: (CardRect[] | undefined)[],
    index: number,
    value: number,
    horizontal: boolean,
): CardRect[] {
    let across = cache[index];
    if (!across) {
        across = rects.filter((rect) => {
            return horizontal ? isBetween(value, rect.y, rect.height) : isBetween(value, rect.x, rect.width);
        });
        cache[index] = across;
    }
    return across;
}

const obstaclesOnRow = (grid: Grid, row: number) => {
    return rectsAcross(grid.obstacles, grid.rowObstacles, row, grid.ys[row], true);
};

const obstaclesOnColumn = (grid: Grid, column: number) => {
    return rectsAcross(grid.obstacles, grid.columnObstacles, column, grid.xs[column], false);
};

const cardsOnRow = (grid: Grid, row: number) => {
    return rectsAcross(grid.cards, grid.rowCards, row, grid.ys[row], true);
};

const cardsOnColumn = (grid: Grid, column: number) => {
    return rectsAcross(grid.cards, grid.columnCards, column, grid.xs[column], false);
};

function isOpenNode(grid: Grid, node: number): boolean {
    if (grid.nodeStates[node] === unknown) {
        const width = grid.xs.length;
        const x = grid.xs[node % width];
        const isInside = obstaclesOnRow(grid, Math.floor(node / width)).some((obstacle) => {
            return isBetween(x, obstacle.x, obstacle.width);
        });
        grid.nodeStates[node] = isInside ? blocked : open;
    }
    return grid.nodeStates[node] === open;
}

// 격자 좌표에 장애물 테두리가 모두 들어 있어 이웃한 두 점 사이의 중간점만 보면 된다.
function isOpenEdge(grid: Grid, node: number, next: number): boolean {
    const first = Math.min(node, next);
    const width = grid.xs.length;
    const column = first % width;
    const row = Math.floor(first / width);
    const horizontal = Math.abs(next - node) === 1;
    const states = horizontal ? grid.horizontalEdgeStates : grid.verticalEdgeStates;

    if (states[first] === unknown) {
        let isInside: boolean;
        if (horizontal) {
            const middleX = (grid.xs[column] + grid.xs[column + 1]) / 2;
            isInside = obstaclesOnRow(grid, row).some((obstacle) => isBetween(middleX, obstacle.x, obstacle.width));
        } else {
            const middleY = (grid.ys[row] + grid.ys[row + 1]) / 2;
            isInside = obstaclesOnColumn(grid, column).some((obstacle) => isBetween(middleY, obstacle.y, obstacle.height));
        }
        states[first] = isInside ? blocked : open;
    }
    return states[first] === open;
}

function crossedLengthOf(grid: Grid, node: number, next: number): number {
    const first = Math.min(node, next);
    const width = grid.xs.length;
    const column = first % width;
    const row = Math.floor(first / width);
    let crossed = 0;

    if (Math.abs(next - node) === 1) {
        for (const card of cardsOnRow(grid, row)) {
            crossed += lengthWithin(grid.xs[column], grid.xs[column + 1], card.x, card.x + card.width);
        }
        return crossed;
    }
    for (const card of cardsOnColumn(grid, column)) {
        crossed += lengthWithin(grid.ys[row], grid.ys[row + 1], card.y, card.y + card.height);
    }
    return crossed;
}

function neighborOf(grid: Grid, node: number, direction: Direction): number | null {
    const width = grid.xs.length;
    const column = node % width;
    const row = Math.floor(node / width);

    if (direction === right) {
        return column + 1 < width ? node + 1 : null;
    }
    if (direction === left) {
        return column > 0 ? node - 1 : null;
    }
    if (direction === down) {
        return row + 1 < grid.ys.length ? node + width : null;
    }
    return row > 0 ? node - width : null;
}

function nodeOf(grid: Grid, point: Point): number | null {
    const column = grid.xs.indexOf(point.x);
    const row = grid.ys.indexOf(point.y);
    if (column < 0 || row < 0) {
        return null;
    }
    return row * grid.xs.length + column;
}

function pointOf(grid: Grid, node: number): Point {
    const width = grid.xs.length;
    return { x: grid.xs[node % width], y: grid.ys[Math.floor(node / width)] };
}

// 정해진 변이 있으면 그 변의 가운데 연결점만 쓴다. 그 연결점이 막혀 있으면 모두 쓴다.
function usablePorts(rect: CardRect, obstacles: CardRect[], side: Direction | null): Port[] {
    const ports = portsOf(rect).filter((port) => !isBlocked(port.stub, obstacles));
    const middle = ports.filter((port) => port.direction === side && !port.isCorner);
    return middle.length > 0 ? middle : ports;
}

class MinHeap {
    private readonly states: number[] = [];
    private readonly scores: number[] = [];

    get size(): number {
        return this.states.length;
    }

    peekScore(): number {
        return this.scores[0];
    }

    push(state: number, score: number): void {
        this.states.push(state);
        this.scores.push(score);

        let index = this.states.length - 1;
        while (index > 0) {
            const parent = (index - 1) >> 1;
            if (this.scores[parent] <= score) {
                break;
            }
            this.move(parent, index);
            index = parent;
        }
        this.states[index] = state;
        this.scores[index] = score;
    }

    pop(): number {
        const top = this.states[0];
        const lastState = this.states.pop() as number;
        const lastScore = this.scores.pop() as number;
        if (this.states.length === 0) {
            return top;
        }

        let index = 0;
        while (true) {
            const leftChild = index * 2 + 1;
            if (leftChild >= this.states.length) {
                break;
            }
            const rightChild = leftChild + 1;
            const child = rightChild < this.states.length && this.scores[rightChild] < this.scores[leftChild]
                ? rightChild
                : leftChild;
            if (this.scores[child] >= lastScore) {
                break;
            }
            this.move(child, index);
            index = child;
        }
        this.states[index] = lastState;
        this.scores[index] = lastScore;
        return top;
    }

    private move(from: number, to: number): void {
        this.states[to] = this.states[from];
        this.scores[to] = this.scores[from];
    }
}

function simplify(points: Point[]): Point[] {
    const distinct = points.filter((point, index) => {
        const previous = points[index - 1];
        return !previous || previous.x !== point.x || previous.y !== point.y;
    });

    return distinct.filter((point, index) => {
        const previous = distinct[index - 1];
        const next = distinct[index + 1];
        if (!previous || !next) {
            return true;
        }
        const sameColumn = previous.x === point.x && point.x === next.x;
        const sameRow = previous.y === point.y && point.y === next.y;
        return !sameColumn && !sameRow;
    });
}

// 길이 + 꺾일 때마다 bendCost + 카드 안을 지난 값 + 앞선 선과 겹친 값 + 꺾이는 줄에서 떨어져 나란히 지난 값이
// 가장 작은 직각 경로. 출발·도착 연결점도 함께 고른다.
function findRoute(
    from: CardRect,
    to: CardRect,
    area: CardRect,
    obstacles: CardRect[],
    cards: CardRect[],
    drawn: DrawnRoutes,
    ends: RouteEnds,
    guide: RouteGuide,
): Point[] | null {
    const sources = usablePorts(from, obstacles, guide.from);
    const targets = usablePorts(to, obstacles, guide.to);
    if (sources.length === 0 || targets.length === 0) {
        return null;
    }

    const grid = createGrid(area, obstacles, cards, [...sources, ...targets], guide.junctions);
    const stateCount = grid.xs.length * grid.ys.length * 4;
    const costs = new Float64Array(stateCount).fill(Infinity);
    const previousStates = new Int32Array(stateCount).fill(-1);
    const closed = new Uint8Array(stateCount);
    const heap = new MinHeap();

    const targetsByNode = new Map<number, Port[]>();
    for (const target of targets) {
        const node = nodeOf(grid, target.stub);
        if (node !== null) {
            targetsByNode.set(node, [...(targetsByNode.get(node) ?? []), target]);
        }
    }

    const estimate = (node: number) => {
        const point = pointOf(grid, node);
        let nearest = Infinity;
        for (const target of targets) {
            nearest = Math.min(nearest, Math.abs(target.stub.x - point.x) + Math.abs(target.stub.y - point.y));
        }
        return nearest + routeMargin;
    };

    const startPorts = new Map<number, Port>();
    for (const source of sources) {
        const node = nodeOf(grid, source.stub);
        if (node === null) {
            continue;
        }
        const state = node * 4 + source.direction;
        const cost = routeMargin + portCostOf(drawn, ends, source);
        if (cost < costs[state]) {
            costs[state] = cost;
            startPorts.set(state, source);
            heap.push(state, cost + estimate(node));
        }
    }

    let goal: Goal | null = null;

    while (heap.size > 0) {
        if (goal && heap.peekScore() >= goal.cost) {
            break;
        }

        const state = heap.pop();
        if (closed[state]) {
            continue;
        }
        closed[state] = 1;

        const node = Math.floor(state / 4);
        const direction = (state % 4) as Direction;
        const cost = costs[state];

        for (const target of targetsByNode.get(node) ?? []) {
            const inward = oppositeOf(target.direction);
            if (direction === target.direction) {
                continue;
            }
            const total = cost + (direction === inward ? 0 : bendCost) + routeMargin + portCostOf(drawn, ends, target);
            if (!goal || total < goal.cost) {
                goal = { state, port: target, cost: total };
            }
        }

        for (const nextDirection of [right, down, left, up]) {
            if (nextDirection === oppositeOf(direction)) {
                continue;
            }
            const next = neighborOf(grid, node, nextDirection);
            if (next === null || !isOpenNode(grid, next) || !isOpenEdge(grid, node, next)) {
                continue;
            }

            const nextState = next * 4 + nextDirection;
            if (closed[nextState]) {
                continue;
            }
            const point = pointOf(grid, node);
            const nextPoint = pointOf(grid, next);
            const length = Math.abs(nextPoint.x - point.x) + Math.abs(nextPoint.y - point.y);
            const vertical = nextPoint.x === point.x;
            const nextCost = cost +
                length +
                (nextDirection === direction ? 0 : bendCost) +
                crossedLengthOf(grid, node, next) * cardCrossCost +
                sharedLengthOf(drawn, ends, point, nextPoint) * sharedLineCost +
                junctionOffsetOf(guide.junctions, point, vertical) * length * junctionCost;
            if (nextCost < costs[nextState]) {
                costs[nextState] = nextCost;
                previousStates[nextState] = state;
                heap.push(nextState, nextCost + estimate(next));
            }
        }
    }

    if (!goal) {
        return null;
    }

    const points: Point[] = [goal.port.point];
    let state = goal.state;
    while (state >= 0) {
        points.push(pointOf(grid, Math.floor(state / 4)));
        const previous = previousStates[state];
        if (previous < 0) {
            const source = startPorts.get(state);
            if (source) {
                points.push(source.point);
            }
        }
        state = previous;
    }
    return simplify(points.reverse());
}

// 가까운 카드만 보고 찾고, 막히면 모든 카드로, 그래도 막히면 이전 규칙으로 그린다.
export function routeRelation(
    from: CardRect,
    to: CardRect,
    ends: RouteEnds,
    cards: RouteCards,
    drawn: DrawnRoutes,
    guide: RouteGuide = noGuide,
): Point[] {
    const endpoints = endpointObstaclesOf(from, to);
    const search = (area: CardRect) => {
        const nearby = (rects: CardRect[]) => rects.filter((rect) => isNearby(area, rect));
        const obstacles = [...nearby(cards.blocking), ...endpoints].map((rect) => inflate(rect, routeMargin));
        return findRoute(from, to, area, obstacles, nearby(cards.passable), drawn, ends, guide);
    };

    const nearbyPath = search(inflate(boundsOf([from, to]), searchPadding));
    if (nearbyPath) {
        return nearbyPath;
    }

    const allPath = search(inflate(boundsOf([from, to, ...cards.blocking, ...cards.passable]), searchPadding));
    return allPath ?? getRelationPath(from, to);
}
