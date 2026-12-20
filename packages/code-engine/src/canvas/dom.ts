/** `instanceof Element` fails for nodes of another window, such as an iframe. */
export function isElement(target: EventTarget | null): target is Element {
    return target !== null && (target as Node).nodeType === 1;
}
