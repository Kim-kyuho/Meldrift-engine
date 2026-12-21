import { blockTextSelection, isElement } from "./dom.js";
import { getWheelDelta } from "./wheel-delta.js";

export const minBoardZoom = 0.25;
export const maxBoardZoom = 2;

export type BoardViewportOptions = {
    scroller: HTMLElement;
    sizeLayer: HTMLElement;
    board: HTMLElement;
    getZoom: () => number;
    setZoom: (zoom: number) => void;
};

type BoardPanState = {
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    isDragging: boolean;
};

/** 핀치를 일으킨 입력. 터치 두 손가락, 트랙패드 핀치(ctrlKey wheel), Safari 트랙패드 핀치(gesture 이벤트). */
type PinchSource = "touch" | "wheel" | "gesture";

type PinchState = {
    source: PinchSource;
    distance: number;
    zoom: number;
    /** wheel 핀치가 쌓아 가는 반올림 전 배율. 1% 반올림에 작은 이동량이 묻히지 않게 따로 둔다. */
    rawZoom: number;
    offsetX: number;
    offsetY: number;
    scrollLeft: number;
    scrollTop: number;
    boardWidth: number;
    boardHeight: number;
};

type PendingPinchFrame = {
    zoom: number;
    scrollLeft: number;
    scrollTop: number;
};

/** Safari의 GestureEvent. 표준 DOM 타입에 없어 쓰는 필드만 적는다. */
type SafariGestureEvent = Event & {
    scale: number;
    clientX: number;
    clientY: number;
};

const panThreshold = 5;
const panClearDelay = 160;
// wheel 핀치는 끝을 알리는 이벤트가 없으므로 이 시간 동안 다음 wheel이 없으면 끝난 것으로 본다.
const wheelPinchEndDelay = 150;
const wheelZoomSpeed = 0.01;
// Ctrl + 마우스 휠 한 칸(100px)이 트랙패드 핀치보다 훨씬 크게 들어오므로 한 번에 바뀌는 양을 제한한다.
const maxWheelZoomDelta = 10;
const panBlockingSelector = [
    "[data-card-key]",
    "[data-frame-handle='true']",
    "[data-region-handle='true']",
    "[data-board-control='true']",
    "button",
    "input",
    "textarea",
    "a",
    "[contenteditable='true']",
].join(", ");

// iPadOS는 트랙패드·마우스 스크롤을 네이티브 스크롤 뷰로 움직이고, wheel은 제스처의 첫 이벤트만 막을 수 있다.
// 직접 옮기면 긴 제스처 도중 네이티브 스크롤과 엇갈려 손을 떼면 원래 위치로 되돌아가므로 브라우저에 맡긴다.
// 터치 기기이면서 Safari 제스처 이벤트가 있으면 iPadOS(iPhone 포함)의 WebKit이다.
const usesNativeWheelScroll = (view: Window) => view.navigator.maxTouchPoints > 0 && "GestureEvent" in view;

const touchDistance = (touches: TouchList) =>
    Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
    );

const touchMidpoint = (touches: TouchList) => ({
    clientX: (touches[0].clientX + touches[1].clientX) / 2,
    clientY: (touches[0].clientY + touches[1].clientY) / 2,
});

export function isBoardPanning(scroller: HTMLElement): boolean {
    return scroller.dataset.panning === "true";
}

// 마우스로 빈 곳을 끌어 보드를 옮기고, 트랙패드 두 손가락 이동과 마우스 휠로 스크롤한다.
function attachBoardPan(scroller: HTMLElement): () => void {
    const view = scroller.ownerDocument.defaultView ?? window;
    let panState: BoardPanState | null = null;
    let clearTimer: number | null = null;
    let releaseTextSelection: (() => void) | null = null;

    const clearPanMode = () => {
        if (clearTimer !== null) {
            view.clearTimeout(clearTimer);
            clearTimer = null;
        }
        delete scroller.dataset.panning;
    };

    const canStartPan = (target: EventTarget | null) => {
        return isElement(target) && !target.closest(panBlockingSelector);
    };

    const handlePointerDown = (event: PointerEvent) => {
        if (event.pointerType !== "mouse" || event.button !== 0 || !canStartPan(event.target)) {
            return;
        }

        clearPanMode();
        panState = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            scrollLeft: scroller.scrollLeft,
            scrollTop: scroller.scrollTop,
            isDragging: false,
        };
        // 끌기로 판정되는 거리 전에도 WebKit이 텍스트 선택을 시작하므로 누르자마자 막는다.
        releaseTextSelection?.();
        releaseTextSelection = blockTextSelection(scroller.ownerDocument, event.pointerId);
    };

    const handlePointerMove = (event: PointerEvent) => {
        if (!panState || panState.pointerId !== event.pointerId) {
            return;
        }

        const deltaX = event.clientX - panState.startX;
        const deltaY = event.clientY - panState.startY;

        if (!panState.isDragging) {
            if (Math.hypot(deltaX, deltaY) < panThreshold) {
                return;
            }
            panState.isDragging = true;
            scroller.setPointerCapture(event.pointerId);
        }

        scroller.dataset.panning = "true";
        event.preventDefault();
        scroller.scrollLeft = panState.scrollLeft - deltaX;
        scroller.scrollTop = panState.scrollTop - deltaY;
    };

    const handlePointerEnd = (event: PointerEvent) => {
        if (!panState || panState.pointerId !== event.pointerId) {
            return;
        }

        const wasDragging = panState.isDragging;
        panState = null;
        if (scroller.hasPointerCapture(event.pointerId)) {
            scroller.releasePointerCapture(event.pointerId);
        }

        // 끌기를 마친 직후의 click이 선택을 지우지 않도록 잠시 표시를 남긴다.
        if (wasDragging) {
            clearTimer = view.setTimeout(clearPanMode, panClearDelay);
            return;
        }
        clearPanMode();
    };

    const handleWheel = (event: WheelEvent) => {
        // ctrlKey가 붙은 wheel은 트랙패드 핀치라 줌으로 처리한다.
        if (event.ctrlKey || event.defaultPrevented) {
            return;
        }
        event.preventDefault();

        const delta = getWheelDelta(event, scroller);
        // Windows·Linux의 Shift + 마우스 휠은 세로 이동량만 오므로 가로 이동으로 바꾼다.
        const horizontalWheel = event.shiftKey && delta.x === 0;
        scroller.scrollLeft += horizontalWheel ? delta.y : delta.x;
        scroller.scrollTop += horizontalWheel ? 0 : delta.y;
    };

    const nativeWheel = usesNativeWheelScroll(view);
    scroller.addEventListener("pointerdown", handlePointerDown);
    scroller.addEventListener("pointermove", handlePointerMove);
    scroller.addEventListener("pointerup", handlePointerEnd);
    scroller.addEventListener("pointercancel", handlePointerEnd);
    if (!nativeWheel) {
        scroller.addEventListener("wheel", handleWheel, { passive: false });
    }

    return () => {
        clearPanMode();
        releaseTextSelection?.();
        releaseTextSelection = null;
        scroller.removeEventListener("pointerdown", handlePointerDown);
        scroller.removeEventListener("pointermove", handlePointerMove);
        scroller.removeEventListener("pointerup", handlePointerEnd);
        scroller.removeEventListener("pointercancel", handlePointerEnd);
        if (!nativeWheel) {
            scroller.removeEventListener("wheel", handleWheel);
        }
    };
}

// 두 손가락 핀치, 트랙패드 핀치, Ctrl + 휠로 확대한다. 기준점이 화면의 같은 자리에 남도록 스크롤도 옮긴다.
function attachBoardPinchZoom({ scroller, sizeLayer, board, getZoom, setZoom }: BoardViewportOptions): () => void {
    const view = scroller.ownerDocument.defaultView ?? window;
    let pinch: PinchState | null = null;
    let pendingFrame: PendingPinchFrame | null = null;
    let animationFrame: number | null = null;
    let previousOverflow: string | null = null;
    let wheelEndTimer: number | null = null;
    let activeTouchCount = 0;

    const clampZoom = (zoom: number) => Math.min(maxBoardZoom, Math.max(minBoardZoom, zoom));

    const clearWheelEndTimer = () => {
        if (wheelEndTimer !== null) {
            view.clearTimeout(wheelEndTimer);
            wheelEndTimer = null;
        }
    };

    const restoreOverflow = () => {
        if (previousOverflow !== null) {
            scroller.style.overflow = previousOverflow;
            previousOverflow = null;
        }
    };

    const applyPendingFrame = () => {
        animationFrame = null;
        if (!pendingFrame || !pinch) {
            return;
        }

        const translateX = pinch.scrollLeft - pendingFrame.scrollLeft;
        const translateY = pinch.scrollTop - pendingFrame.scrollTop;
        board.style.transform = `translate(${translateX}px, ${translateY}px) scale(${pendingFrame.zoom})`;
    };

    const beginPinch = (source: PinchSource, clientX: number, clientY: number, distance = 0): PinchState => {
        previousOverflow = scroller.style.overflow;
        scroller.style.overflow = "hidden";

        const rect = scroller.getBoundingClientRect();
        const zoom = getZoom();
        pinch = {
            source,
            distance,
            zoom,
            rawZoom: zoom,
            offsetX: clientX - rect.left,
            offsetY: clientY - rect.top,
            scrollLeft: scroller.scrollLeft,
            scrollTop: scroller.scrollTop,
            boardWidth: board.offsetWidth,
            boardHeight: board.offsetHeight,
        };
        pendingFrame = null;
        return pinch;
    };

    // 시작할 때의 기준점(두 손가락 가운데·커서)이 화면의 같은 자리에 남도록 배율과 스크롤을 정하고, 다음 프레임에 한 번만 그린다.
    const schedulePinchZoom = (state: PinchState, rawZoom: number) => {
        const nextZoom = clampZoom(Math.round(rawZoom * 100) / 100);
        const boardX = (state.scrollLeft + state.offsetX) / state.zoom;
        const boardY = (state.scrollTop + state.offsetY) / state.zoom;
        const maxScrollLeft = Math.max(0, state.boardWidth * nextZoom - scroller.clientWidth);
        const maxScrollTop = Math.max(0, state.boardHeight * nextZoom - scroller.clientHeight);

        pendingFrame = {
            zoom: nextZoom,
            scrollLeft: Math.min(maxScrollLeft, Math.max(0, boardX * nextZoom - state.offsetX)),
            scrollTop: Math.min(maxScrollTop, Math.max(0, boardY * nextZoom - state.offsetY)),
        };

        if (animationFrame === null) {
            animationFrame = view.requestAnimationFrame(applyPendingFrame);
        }
    };

    const endPinch = () => {
        clearWheelEndTimer();
        if (!pinch) {
            return;
        }

        if (animationFrame !== null) {
            view.cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        const finalZoom = pendingFrame?.zoom ?? pinch.zoom;
        sizeLayer.style.width = `${pinch.boardWidth * finalZoom}px`;
        sizeLayer.style.height = `${pinch.boardHeight * finalZoom}px`;
        board.style.transform = `scale(${finalZoom})`;
        scroller.scrollLeft = pendingFrame?.scrollLeft ?? pinch.scrollLeft;
        scroller.scrollTop = pendingFrame?.scrollTop ?? pinch.scrollTop;
        restoreOverflow();

        pinch = null;
        pendingFrame = null;

        if (finalZoom !== getZoom()) {
            setZoom(finalZoom);
        }
    };

    const handleTouchStart = (event: TouchEvent) => {
        activeTouchCount = event.touches.length;

        if (event.touches.length !== 2) {
            endPinch();
            return;
        }
        if (pinch) {
            return;
        }

        if (event.cancelable) {
            event.preventDefault();
        }
        const midpoint = touchMidpoint(event.touches);
        beginPinch("touch", midpoint.clientX, midpoint.clientY, touchDistance(event.touches));
    };

    const handleTouchMove = (event: TouchEvent) => {
        if (!pinch || pinch.source !== "touch" || event.touches.length !== 2 || pinch.distance === 0) {
            return;
        }

        event.preventDefault();
        schedulePinchZoom(pinch, pinch.zoom * (touchDistance(event.touches) / pinch.distance));
    };

    const handleTouchEnd = (event: TouchEvent) => {
        activeTouchCount = event.touches.length;
        if (event.touches.length < 2) {
            endPinch();
        }
    };

    const handleTouchCancel = () => {
        activeTouchCount = 0;
        endPinch();
    };

    // 트랙패드 핀치(Chrome·Edge·Firefox)와 Ctrl + 마우스 휠은 ctrlKey가 붙은 wheel로 들어온다.
    // 막지 않으면 브라우저가 화면 전체를 확대한다.
    const handleWheel = (event: WheelEvent) => {
        if (!event.ctrlKey) {
            return;
        }
        event.preventDefault();

        const state = pinch ?? beginPinch("wheel", event.clientX, event.clientY);
        if (state.source !== "wheel") {
            return;
        }

        const deltaY = Math.min(
            maxWheelZoomDelta,
            Math.max(-maxWheelZoomDelta, getWheelDelta(event, scroller).y),
        );
        state.rawZoom = clampZoom(state.rawZoom * Math.exp(-deltaY * wheelZoomSpeed));
        schedulePinchZoom(state, state.rawZoom);

        clearWheelEndTimer();
        wheelEndTimer = view.setTimeout(endPinch, wheelPinchEndDelay);
    };

    // Safari의 트랙패드 핀치는 wheel 대신 gesture 이벤트로 들어온다.
    // iPhone·iPad의 두 손가락 핀치도 gesture 이벤트를 함께 보내므로, 화면에 손가락이 있으면 터치 핀치에 맡긴다.
    const handleGestureStart = (event: Event) => {
        if (activeTouchCount > 0 || pinch) {
            return;
        }
        event.preventDefault();
        const gesture = event as SafariGestureEvent;
        beginPinch("gesture", gesture.clientX, gesture.clientY);
    };

    const handleGestureChange = (event: Event) => {
        if (!pinch || pinch.source !== "gesture") {
            return;
        }
        event.preventDefault();
        schedulePinchZoom(pinch, pinch.zoom * (event as SafariGestureEvent).scale);
    };

    const handleGestureEnd = (event: Event) => {
        if (pinch?.source !== "gesture") {
            return;
        }
        event.preventDefault();
        endPinch();
    };

    scroller.addEventListener("touchstart", handleTouchStart, { passive: false });
    scroller.addEventListener("touchmove", handleTouchMove, { passive: false });
    scroller.addEventListener("touchend", handleTouchEnd);
    scroller.addEventListener("touchcancel", handleTouchCancel);
    scroller.addEventListener("wheel", handleWheel, { passive: false });
    scroller.addEventListener("gesturestart", handleGestureStart);
    scroller.addEventListener("gesturechange", handleGestureChange);
    scroller.addEventListener("gestureend", handleGestureEnd);

    return () => {
        clearWheelEndTimer();
        if (animationFrame !== null) {
            view.cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }
        if (pinch) {
            board.style.transform = `scale(${getZoom()})`;
            scroller.scrollLeft = pinch.scrollLeft;
            scroller.scrollTop = pinch.scrollTop;
        }
        pinch = null;
        pendingFrame = null;
        restoreOverflow();

        scroller.removeEventListener("touchstart", handleTouchStart);
        scroller.removeEventListener("touchmove", handleTouchMove);
        scroller.removeEventListener("touchend", handleTouchEnd);
        scroller.removeEventListener("touchcancel", handleTouchCancel);
        scroller.removeEventListener("wheel", handleWheel);
        scroller.removeEventListener("gesturestart", handleGestureStart);
        scroller.removeEventListener("gesturechange", handleGestureChange);
        scroller.removeEventListener("gestureend", handleGestureEnd);
    };
}

export function attachBoardViewport(options: BoardViewportOptions): () => void {
    const detachPinch = attachBoardPinchZoom(options);
    const detachPan = attachBoardPan(options.scroller);

    return () => {
        detachPan();
        detachPinch();
    };
}
