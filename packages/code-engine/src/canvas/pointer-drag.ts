import type { CardPosition } from "../model/canvas-layout.js";
import { blockTextSelection, isElement } from "./dom.js";

export type PointerDragHandlers = {
    getZoom: () => number;
    onStart?: () => void;
    onMove: (delta: CardPosition) => void;
    onEnd: (delta: CardPosition, dragged: boolean) => void;
};

const dragThreshold = 3;

// 카드·프레임·영역을 끈다. 보드 배율로 나눈 이동량을 보드 좌표로 알린다.
export function attachPointerDrag(
    handle: HTMLElement,
    handlers: PointerDragHandlers,
    cancelSelector: string | null = null,
): () => void {
    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let zoom = 1;
    let dragged = false;
    let releaseTextSelection: (() => void) | null = null;

    const deltaOf = (event: PointerEvent): CardPosition => ({
        x: (event.clientX - startX) / zoom,
        y: (event.clientY - startY) / zoom,
    });

    const handlePointerDown = (event: PointerEvent) => {
        if (pointerId !== null || (event.pointerType === "mouse" && event.button !== 0)) {
            return;
        }
        if (cancelSelector && isElement(event.target) && event.target.closest(cancelSelector)) {
            return;
        }

        pointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        zoom = handlers.getZoom();
        dragged = false;
        releaseTextSelection = blockTextSelection(handle.ownerDocument, event.pointerId);
        handle.setPointerCapture(event.pointerId);
        handlers.onStart?.();
    };

    const handlePointerMove = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) {
            return;
        }

        const delta = deltaOf(event);
        if (Math.abs(delta.x) + Math.abs(delta.y) >= dragThreshold) {
            dragged = true;
        }
        handlers.onMove(delta);
    };

    const finish = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) {
            return;
        }

        pointerId = null;
        if (handle.hasPointerCapture(event.pointerId)) {
            handle.releasePointerCapture(event.pointerId);
        }
        handlers.onEnd(dragged ? deltaOf(event) : { x: 0, y: 0 }, dragged);
    };

    handle.addEventListener("pointerdown", handlePointerDown);
    handle.addEventListener("pointermove", handlePointerMove);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);

    return () => {
        releaseTextSelection?.();
        releaseTextSelection = null;
        handle.removeEventListener("pointerdown", handlePointerDown);
        handle.removeEventListener("pointermove", handlePointerMove);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
    };
}
