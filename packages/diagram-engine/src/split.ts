export type SplitDirection = 'horizontal' | 'vertical';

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
  destroy(): void;
}

/** Two panes with a divider that is dragged, or moved with the arrow keys, to resize them. */
export function createSplitView(container: HTMLElement, options: SplitViewOptions = {}): SplitView {
  const doc = container.ownerDocument;
  const minSize = options.minSize ?? 120;
  let direction: SplitDirection = options.direction ?? 'horizontal';
  let ratio = options.ratio ?? 0.5;

  const root = doc.createElement('div');
  root.className = 'meldrift-diagram-split';
  const first = doc.createElement('div');
  first.className = 'meldrift-diagram-pane';
  const divider = doc.createElement('div');
  divider.className = 'meldrift-diagram-divider';
  divider.setAttribute('role', 'separator');
  divider.tabIndex = 0;
  const second = doc.createElement('div');
  second.className = 'meldrift-diagram-pane';
  root.append(first, divider, second);
  container.append(root);

  const size = () => {
    const box = root.getBoundingClientRect();
    return direction === 'horizontal' ? box.width : box.height;
  };

  function apply() {
    root.dataset.direction = direction;
    divider.setAttribute('aria-orientation', direction === 'horizontal' ? 'vertical' : 'horizontal');
    divider.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    first.style.flexBasis = `${ratio * 100}%`;
  }

  function setRatio(next: number) {
    const total = size();
    const min = total ? Math.min(0.5, minSize / total) : 0;
    ratio = Math.min(1 - min, Math.max(min, next));
    apply();
    options.onResize?.(ratio);
  }

  let endDrag: (() => void) | null = null;
  function onPointerDown(event: PointerEvent) {
    event.preventDefault();
    const box = root.getBoundingClientRect();
    try { divider.setPointerCapture(event.pointerId); } catch { /* not every pointer can be captured */ }
    root.classList.add('is-resizing');
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      setRatio(direction === 'horizontal' ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height);
    };
    const finish = (e: PointerEvent | null) => {
      if (e && e.pointerId !== event.pointerId) return;
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', finish);
      doc.removeEventListener('pointercancel', finish);
      root.classList.remove('is-resizing');
      endDrag = null;
    };
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', finish);
    doc.addEventListener('pointercancel', finish);
    endDrag = () => finish(null);
  }

  function onKeyDown(event: KeyboardEvent) {
    const back = direction === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    const forward = direction === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    setRatio(ratio + (event.key === forward ? 0.02 : -0.02));
  }

  divider.addEventListener('pointerdown', onPointerDown);
  divider.addEventListener('keydown', onKeyDown);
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
    destroy() {
      endDrag?.();
      divider.removeEventListener('pointerdown', onPointerDown);
      divider.removeEventListener('keydown', onKeyDown);
      root.remove();
    },
  };
}
