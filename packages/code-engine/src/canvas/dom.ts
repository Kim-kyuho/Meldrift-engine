/** `instanceof Element` fails for nodes of another window, such as an iframe. */
export function isElement(target: EventTarget | null): target is Element {
    return target !== null && (target as Node).nodeType === 1;
}

/**
 * WebKit은 선택할 수 없는 캔버스를 눌러도 문서에서 가장 가까운 글자(옆 편집기의 줄 번호·코드 등)부터 텍스트 선택을 시작하므로,
 * 누르고 있는 동안 문서의 텍스트 선택을 막는다. 캔버스 밖에서 떼도 풀리도록 문서에서 그 포인터를 떼면 스스로 풀리고,
 * 돌려준 함수로도 풀 수 있다.
 */
export function blockTextSelection(doc: Document, pointerId: number): () => void {
    const preventSelection = (event: Event) => event.preventDefault();
    const releaseOnPointerEnd = (event: PointerEvent) => {
        if (event.pointerId === pointerId) {
            release();
        }
    };
    const release = () => {
        doc.removeEventListener("selectstart", preventSelection, true);
        doc.removeEventListener("pointerup", releaseOnPointerEnd, true);
        doc.removeEventListener("pointercancel", releaseOnPointerEnd, true);
    };

    doc.addEventListener("selectstart", preventSelection, true);
    doc.addEventListener("pointerup", releaseOnPointerEnd, true);
    doc.addEventListener("pointercancel", releaseOnPointerEnd, true);
    return release;
}
