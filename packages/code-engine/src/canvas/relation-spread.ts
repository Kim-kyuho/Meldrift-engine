import type { CardRect } from "../model/canvas-layout.js";
import type { Point } from "./relation-path.js";
import { isSameBundle, type RouteEnds } from "./relation-route.js";

export type SpreadRoute = {
    path: Point[];
    from: CardRect;
    to: CardRect;
    ends: RouteEnds;
};

type Segment = {
    ends: RouteEnds;
    endpoints: CardRect[];
    horizontal: boolean;
    coordinate: number;
    start: number;
    end: number;
    fixed: boolean;
    startTurn: number;
    endTurn: number;
};

type Room = {
    before: number;
    after: number;
};

type Placement = {
    segment: Segment;
    coordinate: number;
};

const lineGap = 6;
const minimumLineGap = 2;
const cardClearance = 3;
const epsilon = 1e-6;

// 구간 끝에서 이어지는 구간이 좌표가 작은 쪽(-1)으로 가는지 큰 쪽(1)으로 가는지
function turnOf(corner: Point, neighbor: Point | undefined, horizontal: boolean): number {
    if (!neighbor) {
        return 0;
    }
    return Math.sign(horizontal ? neighbor.y - corner.y : neighbor.x - corner.x);
}

// 처음·마지막 구간은 연결점에 붙어 있어 옮기지 않는다.
function segmentsOf({ path, from, to, ends }: SpreadRoute): Segment[] {
    const segments: Segment[] = [];
    const lastIndex = path.length - 2;

    for (let index = 0; index <= lastIndex; index += 1) {
        const first = path[index];
        const second = path[index + 1];
        const horizontal = first.y === second.y;
        const firstAlong = horizontal ? first.x : first.y;
        const secondAlong = horizontal ? second.x : second.y;
        const firstTurn = turnOf(first, path[index - 1], horizontal);
        const secondTurn = turnOf(second, path[index + 2], horizontal);
        const forward = firstAlong <= secondAlong;

        segments.push({
            ends,
            endpoints: [from, to],
            horizontal,
            coordinate: horizontal ? first.y : first.x,
            start: Math.min(firstAlong, secondAlong),
            end: Math.max(firstAlong, secondAlong),
            fixed: index === 0 || index === lastIndex,
            startTurn: forward ? firstTurn : secondTurn,
            endTurn: forward ? secondTurn : firstTurn,
        });
    }
    return segments;
}

function overlappingGroupsOf(segments: Segment[]): Segment[][] {
    const lines = new Map<string, Segment[]>();
    for (const segment of segments) {
        const key = `${segment.horizontal ? "horizontal" : "vertical"}:${segment.coordinate}`;
        lines.set(key, [...(lines.get(key) ?? []), segment]);
    }

    const groups: Segment[][] = [];
    for (const line of lines.values()) {
        const sorted = [...line].sort((first, second) => first.start - second.start);
        let group: Segment[] = [];
        let groupEnd = -Infinity;
        for (const segment of sorted) {
            if (segment.start < groupEnd - epsilon) {
                group.push(segment);
                groupEnd = Math.max(groupEnd, segment.end);
                continue;
            }
            if (group.length > 1) {
                groups.push(group);
            }
            group = [segment];
            groupEnd = segment.end;
        }
        if (group.length > 1) {
            groups.push(group);
        }
    }
    return groups;
}

const isInside = (value: number, segment: Segment) => {
    return value > segment.start + epsilon && value < segment.end - epsilon;
};

// 상대 구간 안에서 작은 쪽으로 꺾는 구간을 작은 쪽에 두면 서로 엇갈리지 않는다.
function compareSegments(first: Segment, second: Segment): number {
    let vote = 0;
    if (isInside(first.start, second)) {
        vote += first.startTurn;
    }
    if (isInside(first.end, second)) {
        vote += first.endTurn;
    }
    if (isInside(second.start, first)) {
        vote -= second.startTurn;
    }
    if (isInside(second.end, first)) {
        vote -= second.endTurn;
    }
    return vote;
}

// 선택한 카드와 선들의 끝점 카드까지 옮길 수 있는 거리. 나머지 카드는 선이 지나갈 수 있어 보지 않는다.
function roomOf(group: Segment[], blocking: CardRect[]): Room {
    const cards = [...blocking, ...group.flatMap((segment) => segment.endpoints)];
    const { horizontal, coordinate } = group[0];
    const start = Math.min(...group.map((segment) => segment.start));
    const end = Math.max(...group.map((segment) => segment.end));
    let before = Infinity;
    let after = Infinity;

    for (const card of cards) {
        const cardStart = horizontal ? card.x : card.y;
        const cardEnd = horizontal ? card.x + card.width : card.y + card.height;
        if (cardEnd < start - epsilon || cardStart > end + epsilon) {
            continue;
        }

        const low = horizontal ? card.y : card.x;
        const high = horizontal ? card.y + card.height : card.x + card.width;
        if (high <= coordinate) {
            before = Math.min(before, coordinate - high);
        } else if (low >= coordinate) {
            after = Math.min(after, low - coordinate);
        }
    }
    return { before: before - cardClearance, after: after - cardClearance };
}

// 움직이지 않는 구간이 있으면 그 자리를 0으로 두고, 없으면 가운데를 0에 맞춘다.
function slotOffsetsOf(slotCount: number, fixedSlot: number, room: Room): number[] | null {
    const lastSlot = slotCount - 1;
    let gap = lineGap;
    let firstOffset: number;

    if (fixedSlot >= 0) {
        if (fixedSlot > 0) {
            gap = Math.min(gap, room.before / fixedSlot);
        }
        if (fixedSlot < lastSlot) {
            gap = Math.min(gap, room.after / (lastSlot - fixedSlot));
        }
        firstOffset = -fixedSlot * gap;
    } else {
        gap = Math.min(gap, (room.before + room.after) / lastSlot);
        firstOffset = Math.min(Math.max(-lastSlot * gap / 2, -room.before), room.after - lastSlot * gap);
    }

    if (gap < minimumLineGap) {
        return null;
    }
    return Array.from({ length: slotCount }, (_, index) => firstOffset + index * gap);
}

const placementKeyOf = (horizontal: boolean, roundedCoordinate: number) => {
    return `${horizontal ? "horizontal" : "vertical"}:${roundedCoordinate}`;
};

function place(placements: Map<string, Placement[]>, segment: Segment, coordinate: number): void {
    const key = placementKeyOf(segment.horizontal, Math.round(coordinate));
    placements.set(key, [...(placements.get(key) ?? []), { segment, coordinate }]);
}

function unplace(placements: Map<string, Placement[]>, segment: Segment, coordinate: number): void {
    const key = placementKeyOf(segment.horizontal, Math.round(coordinate));
    placements.set(key, (placements.get(key) ?? []).filter((placement) => placement.segment !== segment));
}

// 다른 선의 구간이 minimumLineGap 안에서 같은 범위를 지나면 겹쳐 보인다.
function isCrowded(placements: Map<string, Placement[]>, segment: Segment, coordinate: number): boolean {
    const rounded = Math.round(coordinate);
    const reach = Math.ceil(minimumLineGap);
    for (let key = rounded - reach; key <= rounded + reach; key += 1) {
        for (const placement of placements.get(placementKeyOf(segment.horizontal, key)) ?? []) {
            const other = placement.segment;
            const nearby = Math.abs(placement.coordinate - coordinate) < minimumLineGap;
            const overlapping = Math.min(segment.end, other.end) - Math.max(segment.start, other.start) > epsilon;
            if (!isSameBundle(other.ends, segment.ends) && nearby && overlapping) {
                return true;
            }
        }
    }
    return false;
}

// 벌린 자리가 다른 선과 겹치면 묶음 전체를 조금 밀어 본다. 움직이지 않는 구간이 있으면 밀 수 없다.
function shiftedOffsetsOf(
    members: { segment: Segment; offset: number }[],
    room: Room,
    canShift: boolean,
    placements: Map<string, Placement[]>,
): number {
    const shifts = canShift ? [0, lineGap / 4, -lineGap / 4, lineGap / 2, -lineGap / 2] : [0];
    const lowest = Math.min(...members.map((member) => member.offset));
    const highest = Math.max(...members.map((member) => member.offset));

    for (const shift of shifts) {
        if (lowest + shift < -room.before || highest + shift > room.after) {
            continue;
        }
        const crowded = members.some(({ segment, offset }) => {
            return isCrowded(placements, segment, segment.coordinate + offset + shift);
        });
        if (!crowded) {
            return shift;
        }
    }
    return 0;
}

// 출발 카드나 도착 카드가 같은 구간은 합쳐져 있으므로 한 자리에 둔다. 움직이지 않는 구간이 있는 자리는 모두 한 자리로 모은다.
function slotsOf(ordered: Segment[]): { slots: Segment[][]; fixedSlot: number } {
    const slots: Segment[][] = [];
    for (const segment of ordered) {
        const slot = slots.find((candidate) => candidate.some((member) => isSameBundle(member.ends, segment.ends)));
        if (slot) {
            slot.push(segment);
        } else {
            slots.push([segment]);
        }
    }

    const pinned = slots.filter((slot) => slot.some((segment) => segment.fixed));
    if (pinned.length === 0) {
        return { slots, fixedSlot: -1 };
    }
    const merged = pinned.flat();
    const kept = slots
        .filter((slot) => slot === pinned[0] || !pinned.includes(slot))
        .map((slot) => (slot === pinned[0] ? merged : slot));
    return { slots: kept, fixedSlot: kept.indexOf(merged) };
}

function spreadGroup(
    group: Segment[],
    blocking: CardRect[],
    placements: Map<string, Placement[]>,
    offsets: Map<Segment, number>,
): void {
    const { slots, fixedSlot } = slotsOf([...group].sort(compareSegments));
    if (slots.length < 2) {
        return;
    }

    const room = roomOf(group, blocking);
    const slotOffsets = slotOffsetsOf(slots.length, fixedSlot, room);
    if (!slotOffsets) {
        return;
    }

    const members = slots.flatMap((slot, index) => {
        return slot
            .filter((segment) => !segment.fixed)
            .map((segment) => ({ segment, offset: slotOffsets[index] }));
    });
    for (const { segment } of members) {
        unplace(placements, segment, segment.coordinate);
    }
    const shift = shiftedOffsetsOf(members, room, fixedSlot < 0, placements);
    for (const { segment, offset } of members) {
        offsets.set(segment, offset + shift);
        place(placements, segment, segment.coordinate + offset + shift);
    }
}

// 꺾인 점은 앞뒤 구간 중 가로 구간에서 y를, 세로 구간에서 x를 받는다.
function movedPathOf(path: Point[], segments: Segment[], offsets: Map<Segment, number>): Point[] {
    if (!segments.some((segment) => offsets.has(segment))) {
        return path;
    }

    return path.map((point, index) => {
        let { x, y } = point;
        for (const segment of [segments[index - 1], segments[index]]) {
            if (!segment) {
                continue;
            }
            const moved = segment.coordinate + (offsets.get(segment) ?? 0);
            if (segment.horizontal) {
                y = moved;
            } else {
                x = moved;
            }
        }
        return { x, y };
    });
}

// 같은 줄에서 겹치는 구간을 lineGap 간격으로 나란히 벌린다. 출발 카드나 도착 카드가 같은 선은 벌리지 않는다.
export function spreadOverlappingRoutes(routes: Map<string, SpreadRoute>, blocking: CardRect[]): Map<string, Point[]> {
    const segmentsByRoute = new Map<string, Segment[]>();
    for (const [key, route] of routes) {
        segmentsByRoute.set(key, segmentsOf(route));
    }

    const segments = [...segmentsByRoute.values()].flat();
    const placements = new Map<string, Placement[]>();
    for (const segment of segments) {
        place(placements, segment, segment.coordinate);
    }

    const offsets = new Map<Segment, number>();
    for (const group of overlappingGroupsOf(segments)) {
        spreadGroup(group, blocking, placements, offsets);
    }

    const spread = new Map<string, Point[]>();
    for (const [key, route] of routes) {
        spread.set(key, movedPathOf(route.path, segmentsByRoute.get(key) ?? [], offsets));
    }
    return spread;
}
