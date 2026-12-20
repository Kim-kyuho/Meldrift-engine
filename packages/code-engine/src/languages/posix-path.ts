// 프로젝트 파일 경로는 "/"로 시작하고 "/"로 나눈다. 브라우저에는 node:path가 없어 쓰는 함수만 둔다.

export function dirname(filePath: string): string {
    const index = filePath.lastIndexOf("/");
    if (index < 0) {
        return ".";
    }
    if (index === 0) {
        return "/";
    }
    return filePath.slice(0, index);
}

export function basename(filePath: string): string {
    return filePath.slice(filePath.lastIndexOf("/") + 1);
}

export function extname(filePath: string): string {
    const name = basename(filePath);
    const index = name.lastIndexOf(".");
    return index > 0 ? name.slice(index) : "";
}

export function normalizePath(filePath: string): string {
    const absolute = filePath.startsWith("/");
    const segments: string[] = [];

    for (const segment of filePath.split("/")) {
        if (segment === "" || segment === ".") {
            continue;
        }
        if (segment !== "..") {
            segments.push(segment);
            continue;
        }
        if (segments.length > 0 && segments[segments.length - 1] !== "..") {
            segments.pop();
        } else if (!absolute) {
            segments.push("..");
        }
    }

    const joined = segments.join("/");
    if (absolute) {
        return `/${joined}`;
    }
    return joined || ".";
}

export function joinPath(...parts: string[]): string {
    return normalizePath(parts.filter((part) => part.length > 0).join("/"));
}
