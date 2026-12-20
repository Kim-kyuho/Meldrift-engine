// 문법 wasm 위치. 분석기보다 먼저 정할 수 있게 web-tree-sitter를 불러오지 않는 모듈에 둔다.
let locateWasm = (fileName: string) => fileName;

export function configureTreeSitter(locate: (fileName: string) => string) {
    locateWasm = locate;
}

export function locateWasmFile(fileName: string): string {
    return locateWasm(fileName);
}
