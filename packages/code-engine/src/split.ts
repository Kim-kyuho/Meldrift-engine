export type SplitDirection = "horizontal" | "vertical";

export type SplitPane = "first" | "second";

export interface SplitViewOptions {
    /** `horizontal` puts the panes side by side, `vertical` one above the other. */
    direction?: SplitDirection;
    /** The first pane's share of the space, from 0 to 1. */
    ratio?: number;
    /** The smallest size of a pane in pixels. */
    minSize?: number;
    onResize?: (ratio: number) => void;
}

export interface SplitView {
    readonly element: HTMLElement;
    readonly first: HTMLElement;
    readonly second: HTMLElement;
    getDirection(): SplitDirection;
    setDirection(direction: SplitDirection): void;
    getRatio(): number;
    setRatio(ratio: number): void;
    getHiddenPane(): SplitPane | null;
    /** Hide one pane, or show both with `null`. The other pane fills the view, so one is always visible. */
    setHiddenPane(pane: SplitPane | null): void;
    destroy(): void;
}

const keyboardStep = 0.02;

/** Two panes with a divider that is dragged, or moved with the arrow keys, to resize them. */
export function createSplitView(container: HTMLElement, options: SplitViewOptions = {}): SplitView {
    const doc = container.ownerDocument;
    const minSize = options.minSize ?? 160;
    let direction: SplitDirection = options.direction ?? "horizontal";
    let ratio = options.ratio ?? 0.4;
    let hiddenPane: SplitPane | null = null;

    const root = doc.createElement("div");
    root.className = "meldrift-code-split";
    const first = doc.createElement("div");
    first.className = "meldrift-code-pane";
    const divider = doc.createElement("div");
    divider.className = "meldrift-code-divider";
    divider.setAttribute("role", "separator");
    divider.tabIndex = 0;
    const second = doc.createElement("div");
    second.className = "meldrift-code-pane";
    root.append(first, divider, second);
    container.append(root);

    const size = () => {
        const box = root.getBoundingClientRect();
        return direction === "horizontal" ? box.width : box.height;
    };

    function apply() {
        root.dataset.direction = direction;
        divider.setAttribute("aria-orientation", direction === "horizontal" ? "vertical" : "horizontal");
        divider.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
        first.style.flexBasis = `${ratio * 100}%`;
        first.hidden = hiddenPane === "first";
        second.hidden = hiddenPane === "second";
        divider.hidden = hiddenPane !== null;
        if (hiddenPane) {
            root.dataset.hiddenPane = hiddenPane;
        } else {
            delete root.dataset.hiddenPane;
        }
    }

    function setRatio(next: number) {
        const total = size();
        const min = total ? Math.min(0.5, minSize / total) : 0;
        ratio = Math.min(1 - min, Math.max(min, next));
        apply();
        options.onResize?.(ratio);
    }

    let endDrag: (() => void) | null = null;

    function handlePointerDown(event: PointerEvent) {
        event.preventDefault();
        const box = root.getBoundingClientRect();
        divider.setPointerCapture(event.pointerId);
        root.classList.add("is-resizing");

        const handleMove = (moveEvent: PointerEvent) => {
            if (moveEvent.pointerId !== event.pointerId) {
                return;
            }
            if (direction === "horizontal") {
                setRatio((moveEvent.clientX - box.left) / box.width);
            } else {
                setRatio((moveEvent.clientY - box.top) / box.height);
            }
        };
        const finish = (endEvent: PointerEvent | null) => {
            if (endEvent && endEvent.pointerId !== event.pointerId) {
                return;
            }
            divider.removeEventListener("pointermove", handleMove);
            divider.removeEventListener("pointerup", finish);
            divider.removeEventListener("pointercancel", finish);
            root.classList.remove("is-resizing");
            endDrag = null;
        };

        divider.addEventListener("pointermove", handleMove);
        divider.addEventListener("pointerup", finish);
        divider.addEventListener("pointercancel", finish);
        endDrag = () => finish(null);
    }

    function handleKeyDown(event: KeyboardEvent) {
        const back = direction === "horizontal" ? "ArrowLeft" : "ArrowUp";
        const forward = direction === "horizontal" ? "ArrowRight" : "ArrowDown";
        if (event.key !== back && event.key !== forward) {
            return;
        }
        event.preventDefault();
        setRatio(ratio + (event.key === forward ? keyboardStep : -keyboardStep));
    }

    divider.addEventListener("pointerdown", handlePointerDown);
    divider.addEventListener("keydown", handleKeyDown);
    apply();

    return {
        element: root,
        first,
        second,
        getDirection: () => direction,
        setDirection(next) {
            direction = next;
            apply();
        },
        getRatio: () => ratio,
        setRatio,
        getHiddenPane: () => hiddenPane,
        setHiddenPane(pane) {
            hiddenPane = pane;
            apply();
        },
        destroy() {
            endDrag?.();
            divider.removeEventListener("pointerdown", handlePointerDown);
            divider.removeEventListener("keydown", handleKeyDown);
            root.remove();
        },
    };
}
