# Meldrift Mermaid 라이브러리 & 소스 코드 정리

작성 기준: `feature/meldrift-engine` 브랜치 (2026-11-14)

---

## 1. 사용 중인 라이브러리

### 1.1 핵심 Mermaid 라이브러리

| 패키지                       | 실제 설치 버전 (`package-lock.json`) | `apps/free/package.json` | `apps/plus/package.json` | `packages/ui/package.json` | 역할                                   |
| ---------------------------- | ------------------------------------ | ------------------------ | ------------------------ | -------------------------- | -------------------------------------- |
| `mermaid`                    | `12.3.0`                             | `^12.3.0`                | `^12.3.0`                | `^11.17.2`                 | 다이어그램 파싱 및 SVG 렌더링 코어     |
| `@mermaid-js/mermaid-zenuml` | `1.0.1`                              | `^1.0.1`                 | `^1.0.1`                 | `^0.2.3`                   | ZenUML 시퀀스 다이어그램 외부 플러그인 |

> **참고**: npm workspace 호이스팅에 따라 루트 `node_modules`에는 `mermaid@12.3.0`과 `@mermaid-js/mermaid-zenuml@1.0.1`이 단일 버전으로 설치되어 공유됩니다.

### 1.2 Mermaid 카드 편집·미리보기 연동 라이브러리

| 패키지                                                       | 실제 설치 버전 (`package-lock.json`) | `packages/ui/package.json`                 | 역할                                        |
| ------------------------------------------------------------ | ------------------------------------ | ------------------------------------------ | ------------------------------------------- |
| `@codemirror/view`                                           | `6.43.15`                            | `^6.43.15`                                 | Mermaid 소스 코드 에디터 뷰·테마·툴팁       |
| `@codemirror/state`                                          | `6.7.6`                              | `^6.7.6`                                   | 에디터 문서 상태 관리                       |
| `@codemirror/commands`                                       | `6.11.1`                             | `^6.11.1`                                  | 기본 키맵 및 에디터 히스토리(Undo/Redo)     |
| `@codemirror/autocomplete`                                   | `6.20.4`                             | `^6.20.4`                                  | `getMermaidCompletions` 연동 문맥 자동완성  |
| `react-rnd`                                                  | `10.5.3`                             | `^10.5.3`                                  | 보드 위 Mermaid 카드 드래그·리사이즈        |
| `react-markdown` / `remark-gfm` / `rehype-raw` / `rehype-sanitize` | -                                    | `^10.1.0` / `^4.0.1` / `^7.0.0` / `^6.0.0` | 컴파일된 Markdown 미리보기(비-Mermaid 구간) |

---

## 2. 아키텍처 및 파일 구성

| 계층                          | 파일 경로                                                    | 역할                                                         |
| ----------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| **Core (프레임워크 독립)**    | `packages/core/src/mermaid-language.ts`                      | 34종 다이어그램 정의·감지·템플릿·Hand-drawn 토글·심볼 추출·문맥 자동완성 엔진 |
| **UI - 렌더러 훅**            | `packages/ui/src/features/mermaid/useMermaidRenderer.ts`     | `mermaid` 초기화, ZenUML 등록, 비동기 렌더 티켓, 반응형 SVG 변환, ZenUML 스타일 및 임시 DOM 정리 |
| **UI - 코드 에디터**          | `packages/ui/src/features/mermaid/MermaidCodeEditor.tsx`     | CodeMirror 6 래퍼 + `getMermaidCompletions` 자동완성 연결    |
| **UI - 카드 상태 훅**         | `packages/ui/src/features/mermaid/useMermaidCard.ts`         | 카드 초안(`source`, 좌표/크기), 터치 더블탭, 빈 보드 클릭 저장, 드래그/리사이즈 제어 |
| **UI - 카드 컴포넌트**        | `packages/ui/src/features/mermaid/MermaidCard.tsx`           | `Rnd` 카드 프레임, 다이어그램 종류 선택, lazy 에디터, SVG 미리보기, 손그림 토글 |
| **UI - 카드 툴바**            | `packages/ui/src/features/mermaid/MermaidToolBar.tsx`        | 포털 툴바 (앞으로/뒤로/삭제)                                 |
| **UI - 보드 컬렉션 훅**       | `packages/ui/src/features/mermaid/useBoardMermaids.ts`       | 보드 내 Mermaid 카드 목록 CRUD 및 임시 음수 ID 생성/확정     |
| **UI - Markdown 미리보기**    | `packages/ui/src/features/markdown/mermaid-sections.ts`      | 컴파일된 Markdown에서 ` ```mermaid ` 코드 블록 구간 분리     |
| **UI - Markdown 미리보기 뷰** | `packages/ui/src/features/markdown/BoardMarkdownPreview.tsx` | 분리된 Mermaid 섹션을 `useMermaidRenderer`로 SVG 렌더링      |
| **Board Data - 컴파일**       | `packages/board-data/src/board-markdown.ts`                  | 메모 모서리 50px 반경 내 Mermaid 카드를 ` ```mermaid ` 블록으로 컴파일 |
| **UI - 스타일**               | `packages/ui/styles/globals.css`                             | `.mermaid-rendered svg` 반응형 크기 규칙 및 미리보기 최소 높이 |

### 주요 동작 포인트
1. **렌더링 안정성 (`useMermaidRenderer.ts`)**:
   - `startOnLoad: false`, `securityLevel: "strict"`로 초기화하고 `registerExternalDiagrams([zenuml])` 완료를 대기한 뒤 `render()`를 호출합니다.
   - `renderTicketRef`로 최신 입력에 대한 비동기 결과만 반영하여 빠른 타이핑 시 이전 결과가 덮어쓰는 경쟁 상태를 막습니다.
   - ZenUML이 `<head>`에 주입해 Tailwind CSS 변수를 덮어쓰는 전역 `<style>` 태그와 Mermaid 임시 렌더 DOM(`d{id}`, `i{id}`)을 렌더 직후 정리합니다.
2. **반응형 SVG**:
   - 루트 `<svg>` 태그의 고정 `width`/`height`만 제거하고 `preserveAspectRatio="xMidYMid meet"`를 추가한 뒤 CSS(`.mermaid-rendered svg`)로 카드 크기에 맞춥니다.
3. **자체 자동완성 엔진 (`mermaid-language.ts`)**:
   - Flowchart, Sequence, Class, State, ER, Swimlanes, Architecture, Radar, Event Modeling, Wardley, Cynefin, Tree View, Railroad 등 **34종 다이어그램**의 템플릿과 키워드를 내장하고 있습니다.
   - 소스에서 이미 선언한 노드/참여자/클래스 심볼을 파싱해 이후 입력에서 자동완성 후보로 재제안합니다.

---

## 3. 전체 소스 코드

### 3.1 `packages/core/src/mermaid-language.ts`

````ts
export type MermaidDiagramDefinition = {
    id: string;
    label: string;
    declarations: readonly string[];
    template: string;
    keywords: readonly string[];
};

const definition = <T extends MermaidDiagramDefinition>(value: T) => value;

export const mermaidDiagramDefinitions = [
    definition({
        id: "flowchart",
        label: "Flowchart",
        declarations: ["flowchart", "graph"],
        template: `flowchart LR\n    A["Start"] --> B["End"]`,
        keywords: ["subgraph", "end", "direction", "classDef", "class", "style", "linkStyle", "click"],
    }),
    definition({
        id: "swimlanes",
        label: "Swimlanes",
        declarations: ["swimlane-beta"],
        template: `swimlane-beta LR\n    subgraph Team\n      A["Start"]\n      B["End"]\n    end\n    A --> B`,
        keywords: ["subgraph", "end", "direction", "classDef", "class", "style"],
    }),
    definition({
        id: "sequence",
        label: "Sequence",
        declarations: ["sequenceDiagram"],
        template: `sequenceDiagram\n    participant A as User\n    participant B as System\n    A->>B: Request`,
        keywords: ["participant", "actor", "create", "destroy", "autonumber", "Note", "loop", "alt", "else", "opt", "par", "and", "critical", "option", "break", "rect", "end"],
    }),
    definition({
        id: "class",
        label: "Class",
        declarations: ["classDiagram"],
        template: `classDiagram\n    class ClassA\n    class ClassB\n    ClassA --> ClassB`,
        keywords: ["class", "namespace", "direction", "note", "click", "callback", "link"],
    }),
    definition({
        id: "state",
        label: "State",
        declarations: ["stateDiagram-v2", "stateDiagram"],
        template: `stateDiagram-v2\n    [*] --> State1\n    State1 --> [*]`,
        keywords: ["state", "direction", "note", "fork", "join", "choice", "concurrency"],
    }),
    definition({
        id: "er",
        label: "Entity Relationship",
        declarations: ["erDiagram"],
        template: `erDiagram\n    CUSTOMER ||--o{ ORDER : places`,
        keywords: ["direction", "string", "int", "float", "boolean", "date", "PK", "FK", "UK"],
    }),
    definition({
        id: "journey",
        label: "User Journey",
        declarations: ["journey"],
        template: `journey\n    title User journey\n    section Start\n      Open application: 5: User`,
        keywords: ["title", "section"],
    }),
    definition({
        id: "gantt",
        label: "Gantt",
        declarations: ["gantt"],
        template: `gantt\n    title Project\n    dateFormat YYYY-MM-DD\n    section Plan\n      Task: 2026-01-01, 1d`,
        keywords: ["title", "dateFormat", "axisFormat", "tickInterval", "excludes", "includes", "todayMarker", "section", "done", "active", "crit", "milestone"],
    }),
    definition({
        id: "pie",
        label: "Pie",
        declarations: ["pie"],
        template: `pie showData\n    title Distribution\n    "Item" : 100`,
        keywords: ["showData", "title"],
    }),
    definition({
        id: "quadrant",
        label: "Quadrant",
        declarations: ["quadrantChart"],
        template: `quadrantChart\n    title Priority\n    x-axis Low --> High\n    y-axis Low --> High\n    Item: [0.5, 0.5]`,
        keywords: ["title", "x-axis", "y-axis", "quadrant-1", "quadrant-2", "quadrant-3", "quadrant-4", "classDef"],
    }),
    definition({
        id: "requirement",
        label: "Requirement",
        declarations: ["requirementDiagram"],
        template: `requirementDiagram\n    requirement requirement1 {\n      id: 1\n      text: Requirement\n      risk: low\n      verifymethod: test\n    }`,
        keywords: ["requirement", "functionalRequirement", "interfaceRequirement", "performanceRequirement", "physicalRequirement", "designConstraint", "element", "contains", "copies", "derives", "satisfies", "verifies", "refines", "traces"],
    }),
    definition({
        id: "git",
        label: "Git Graph",
        declarations: ["gitGraph"],
        template: `gitGraph\n    commit\n    branch feature\n    checkout feature\n    commit`,
        keywords: ["commit", "branch", "checkout", "switch", "merge", "cherry-pick", "reset", "tag", "type", "id"],
    }),
    definition({
        id: "c4",
        label: "C4",
        declarations: ["C4Context", "C4Container", "C4Component", "C4Dynamic", "C4Deployment"],
        template: `C4Context\n    Person(user, "User")\n    System(system, "System")\n    Rel(user, system, "Uses")`,
        keywords: ["title", "Person", "Person_Ext", "System", "System_Ext", "SystemDb", "Container", "Component", "Rel", "BiRel", "Rel_U", "Rel_D", "Rel_L", "Rel_R", "UpdateLayoutConfig"],
    }),
    definition({
        id: "mindmap",
        label: "Mindmap",
        declarations: ["mindmap"],
        template: `mindmap\n  root((Mindmap))\n    Topic\n      Detail`,
        keywords: ["root", "icon", "class"],
    }),
    definition({
        id: "timeline",
        label: "Timeline",
        declarations: ["timeline"],
        template: `timeline\n    title Timeline\n    2026 : Event`,
        keywords: ["title", "section"],
    }),
    definition({
        id: "zenuml",
        label: "ZenUML",
        declarations: ["zenuml"],
        template: `zenuml\n    @Actor User\n    User -> System: Request`,
        keywords: ["@Actor", "@Boundary", "@Control", "@Database", "@Entity", "@Starter", "@AzureFunction", "if", "else", "while", "for", "try", "catch", "finally", "opt", "par"],
    }),
    definition({
        id: "sankey",
        label: "Sankey",
        declarations: ["sankey-beta", "sankey"],
        template: `sankey-beta\n    Source,Target,1`,
        keywords: [],
    }),
    definition({
        id: "xychart",
        label: "XY Chart",
        declarations: ["xychart-beta", "xychart"],
        template: `xychart-beta\n    title "Chart"\n    x-axis [1, 2, 3]\n    y-axis "Value" 0 --> 10\n    line [2, 5, 8]`,
        keywords: ["title", "x-axis", "y-axis", "line", "bar"],
    }),
    definition({
        id: "block",
        label: "Block",
        declarations: ["block-beta", "block"],
        template: `block-beta\n    columns 1\n    A["Block"]`,
        keywords: ["columns", "block", "space", "classDef", "class", "style"],
    }),
    definition({
        id: "packet",
        label: "Packet",
        declarations: ["packet-beta", "packet"],
        template: `packet-beta\n    0-7: "Header"\n    8-15: "Payload"`,
        keywords: ["title"],
    }),
    definition({
        id: "kanban",
        label: "Kanban",
        declarations: ["kanban"],
        template: `kanban\n    todo[Todo]\n      task1[Task]`,
        keywords: ["icon", "assigned", "ticket", "priority"],
    }),
    definition({
        id: "architecture",
        label: "Architecture",
        declarations: ["architecture-beta", "architecture"],
        template: `architecture-beta\n    group api(cloud)[API]\n    service server(server)[Server] in api`,
        keywords: ["group", "service", "junction", "in", "at", "icon"],
    }),
    definition({
        id: "radar",
        label: "Radar",
        declarations: ["radar-beta"],
        template: `radar-beta\n    title Skills\n    axis coding["Coding"], design["Design"]\n    curve user["User"]{8, 6}`,
        keywords: ["title", "axis", "curve", "showLegend", "max", "min", "ticks"],
    }),
    definition({
        id: "eventmodeling",
        label: "Event Modeling",
        declarations: ["eventmodeling"],
        template: `eventmodeling\n    tf 01 ui Interface\n    tf 02 cmd Command\n    tf 03 evt Event`,
        keywords: ["tf", "timeframe", "rf", "resetframe", "ui", "pcr", "processor", "cmd", "command", "rmo", "readmodel", "evt", "event", "data"],
    }),
    definition({
        id: "treemap",
        label: "Treemap",
        declarations: ["treemap"],
        template: `treemap\n    "Root"\n      "Child": 1`,
        keywords: ["title"],
    }),
    definition({
        id: "venn",
        label: "Venn",
        declarations: ["venn-beta"],
        template: `venn-beta\n    title "Sets"\n    set A["A"]\n    set B["B"]\n    union A,B["A and B"]`,
        keywords: ["title", "set", "union"],
    }),
    definition({
        id: "ishikawa",
        label: "Ishikawa",
        declarations: ["ishikawa-beta", "ishikawa"],
        template: `ishikawa-beta\n    Problem\n    Cause\n      Detail`,
        keywords: [],
    }),
    definition({
        id: "wardley",
        label: "Wardley",
        declarations: ["wardley-beta"],
        template: `wardley-beta\n    title Wardley Map\n    anchor User [0.95, 0.63]\n    component Need [0.90, 0.70]\n    User -> Need`,
        keywords: ["title", "anchor", "component", "evolve", "pipeline", "note", "market", "build", "buy", "outsource", "inertia"],
    }),
    definition({
        id: "cynefin",
        label: "Cynefin",
        declarations: ["cynefin-beta"],
        template: `cynefin-beta\n    title Cynefin\n    complex\n      "Investigate"\n    clear\n      "Known procedure"`,
        keywords: ["title", "complex", "complicated", "clear", "chaotic", "confusion"],
    }),
    definition({
        id: "treeView",
        label: "Tree View",
        declarations: ["treeView-beta"],
        template: `treeView-beta\n    └── root\n        └── child`,
        keywords: ["icon"],
    }),
    definition({
        id: "railroad",
        label: "Railroad",
        declarations: ["railroad-beta"],
        template: "railroad-beta",
        keywords: [],
    }),
    definition({
        id: "railroadEbnf",
        label: "Railroad EBNF",
        declarations: ["railroad-ebnf-beta"],
        template: "railroad-ebnf-beta",
        keywords: [],
    }),
    definition({
        id: "railroadAbnf",
        label: "Railroad ABNF",
        declarations: ["railroad-abnf-beta"],
        template: "railroad-abnf-beta",
        keywords: [],
    }),
    definition({
        id: "railroadPeg",
        label: "Railroad PEG",
        declarations: ["railroad-peg-beta"],
        template: "railroad-peg-beta",
        keywords: [],
    }),
] as const;

export type MermaidDiagramType = (typeof mermaidDiagramDefinitions)[number]["id"];

export type MermaidSymbol = {
    id: string;
    label: string;
};

export type MermaidCompletion = {
    label: string;
    apply: string;
    detail: string;
    kind: "keyword" | "node" | "relation" | "symbol" | "snippet";
};

export type MermaidCompletionResult = {
    from: number;
    options: MermaidCompletion[];
};

const flowchartShapes = [
    { label: "Rectangle", suffix: `["Text"]` },
    { label: "Rounded rectangle", suffix: `("Text")` },
    { label: "Stadium", suffix: `(["Text"])` },
    { label: "Subroutine", suffix: `[["Text"]]` },
    { label: "Cylinder", suffix: `[("Text")]` },
    { label: "Circle", suffix: `(("Text"))` },
    { label: "Double circle", suffix: `((("Text")))` },
    { label: "Asymmetric", suffix: `>"Text"]` },
    { label: "Diamond", suffix: `{"Text"}` },
    { label: "Hexagon", suffix: `{{"Text"}}` },
    { label: "Parallelogram", suffix: `[/"Text"/]` },
    { label: "Parallelogram alt", suffix: `[\\"Text"\\]` },
    { label: "Trapezoid", suffix: `[/"Text"\\]` },
    { label: "Trapezoid alt", suffix: `[\\"Text"/]` },
] as const;

const relationOptions: Partial<Record<MermaidDiagramType, readonly MermaidCompletion[]>> = {
    flowchart: [
        { label: "-->", apply: " --> ", detail: "Arrow", kind: "relation" },
        { label: "---", apply: " --- ", detail: "Open link", kind: "relation" },
        { label: "-.->", apply: " -.-> ", detail: "Dotted arrow", kind: "relation" },
        { label: "-.-", apply: " -.- ", detail: "Dotted link", kind: "relation" },
        { label: "==>", apply: " ==> ", detail: "Thick arrow", kind: "relation" },
        { label: "===", apply: " === ", detail: "Thick link", kind: "relation" },
        { label: "--o", apply: " --o ", detail: "Circle edge", kind: "relation" },
        { label: "--x", apply: " --x ", detail: "Cross edge", kind: "relation" },
    ],
    sequence: [
        { label: "->>", apply: "->> ", detail: "Solid message", kind: "relation" },
        { label: "-->>", apply: "-->> ", detail: "Dotted message", kind: "relation" },
        { label: "->", apply: "-> ", detail: "Solid line", kind: "relation" },
        { label: "-->", apply: "--> ", detail: "Dotted line", kind: "relation" },
        { label: "-x", apply: "-x ", detail: "Lost message", kind: "relation" },
        { label: "-)" , apply: "-) ", detail: "Async message", kind: "relation" },
    ],
    class: ["<|--", "*--", "o--", "-->", "--", "..>", "..|>", ".."].map((relation) => ({
        label: relation,
        apply: `${relation} `,
        detail: "Class relation",
        kind: "relation" as const,
    })),
    state: [
        { label: "-->", apply: "--> ", detail: "Transition", kind: "relation" },
    ],
    er: ["||--||", "||--o|", "||--o{", "}|--|{", "}o--o{", "}|..|{", "||..o{"].map((relation) => ({
        label: relation,
        apply: `${relation} `,
        detail: "ER cardinality",
        kind: "relation" as const,
    })),
};

const declarationLine = (source: string) => {
    const lines = source.split(/\r?\n/);
    let insideFrontmatter = false;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("%%")) {
            continue;
        }

        if (line === "---") {
            insideFrontmatter = !insideFrontmatter;
            continue;
        }

        if (!insideFrontmatter) {
            return line;
        }
    }

    return "";
};

export const getMermaidDiagramDefinition = (type: MermaidDiagramType) =>
    mermaidDiagramDefinitions.find((item) => item.id === type) ?? mermaidDiagramDefinitions[0];

export const findMermaidDiagramType = (source: string): MermaidDiagramType | null => {
    const firstLine = declarationLine(source).toLowerCase();
    const match = mermaidDiagramDefinitions.find((item) =>
        item.declarations.some((declaration) => {
            const normalized = declaration.toLowerCase();
            return firstLine === normalized || firstLine.startsWith(`${normalized} `);
        })
    );

    return match?.id ?? null;
};

export const detectMermaidDiagramType = (source: string): MermaidDiagramType =>
    findMermaidDiagramType(source) ?? "flowchart";

export const getMermaidTemplate = (type: MermaidDiagramType) =>
    getMermaidDiagramDefinition(type).template;

const handDrawnDirective = `%%{init: {"look": "handDrawn"}}%%`;
const handDrawnPattern = /^[ \t]*%%\{\s*init\s*:\s*\{\s*"look"\s*:\s*"handDrawn"\s*\}\s*\}%%[ \t]*\r?\n?/m;
const frontmatterPattern = /^\s*---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/;

export const hasMermaidHandDrawnLook = (source: string) => handDrawnPattern.test(source);

export const toggleMermaidHandDrawnLook = (source: string) => {
    if (hasMermaidHandDrawnLook(source)) {
        return source.replace(handDrawnPattern, "");
    }

    // 프론트매터는 반드시 맨 앞이어야 하므로 있으면 그 뒤에 지시자를 넣는다.
    const frontmatter = source.match(frontmatterPattern);
    if (!frontmatter) {
        return `${handDrawnDirective}\n${source}`;
    }

    return `${frontmatter[0]}${handDrawnDirective}\n${source.slice(frontmatter[0].length)}`;
};

const collectFlowchartSymbols = (source: string): MermaidSymbol[] => {
    const symbols = new Map<string, MermaidSymbol>();
    const nodePattern = /\b([A-Za-z_][\w-]*)\s*(\[\[|\[\(|\[\/|\[\\|\[|\(\(\(|\(\(|\(|\{\{|\{|>)([^\n;]*?)(?:\]\]|\)\]|\/\]|\\\]|\]|\)\)\)|\)\)|\)|\}\}|\}|\])/g;

    for (const match of source.matchAll(nodePattern)) {
        const id = match[1];
        const label = match[3].replace(/^\s*["']|["']\s*$/g, "").trim() || id;
        symbols.set(id, { id, label });
    }

    const edgePattern = /\b([A-Za-z_][\w-]*)\s*(?:-->|---|-\.->|-\.-|==>|===|--o|--x)\s*([A-Za-z_][\w-]*)/g;
    for (const match of source.matchAll(edgePattern)) {
        [match[1], match[2]].forEach((id) => {
            if (!symbols.has(id)) {
                symbols.set(id, { id, label: id });
            }
        });
    }

    return [...symbols.values()];
};

const collectNamedSymbols = (source: string, type: MermaidDiagramType): MermaidSymbol[] => {
    if (type === "flowchart") {
        return collectFlowchartSymbols(source);
    }

    const symbols = new Map<string, MermaidSymbol>();
    const patterns: Partial<Record<MermaidDiagramType, readonly RegExp[]>> = {
        sequence: [/^\s*(?:participant|actor)\s+([\w-]+)(?:\s+as\s+(.+))?/gim],
        class: [/^\s*class\s+([\w-]+)/gim],
        state: [/^\s*state\s+"?([^"\n]+)"?\s+as\s+([\w-]+)/gim, /^\s*([\w-]+)\s*-->/gim],
        er: [/^\s*([A-Za-z_][\w-]*)\s+[|}o{]/gim, /^\s*([A-Za-z_][\w-]*)\s*\{/gim],
        venn: [/^\s*set\s+([\w-]+)(?:\["?([^\]"]+)"?\])?/gim],
        architecture: [/^\s*(?:group|service|junction)\s+([\w-]+)/gim],
        requirement: [/^\s*(?:requirement|functionalRequirement|interfaceRequirement|performanceRequirement|physicalRequirement|designConstraint|element)\s+([\w-]+)/gim],
    };

    for (const pattern of patterns[type] ?? []) {
        for (const match of source.matchAll(pattern)) {
            const id = type === "state" && match[2] ? match[2] : match[1];
            const label = type === "state" && match[2] ? match[1] : match[2] ?? id;
            symbols.set(id, { id, label: label.trim() });
        }
    }

    return [...symbols.values()];
};

export const collectMermaidSymbols = (source: string, type = detectMermaidDiagramType(source)) =>
    collectNamedSymbols(source, type);

const currentWordRange = (source: string, cursor: number) => {
    const beforeCursor = source.slice(0, cursor);
    const word = beforeCursor.match(/[A-Za-z_@][\w@-]*$/)?.[0] ?? "";
    return { from: cursor - word.length, word };
};

const symbolCompletions = (symbols: MermaidSymbol[]): MermaidCompletion[] =>
    symbols.map((symbol) => ({
        label: symbol.id,
        apply: symbol.id,
        detail: symbol.label === symbol.id ? "Existing object" : symbol.label,
        kind: "symbol",
    }));

const flowchartShapeCompletions = (id: string): MermaidCompletion[] =>
    flowchartShapes.map((shape) => ({
        label: `${id}${shape.suffix}`,
        apply: `${id}${shape.suffix}`,
        detail: shape.label,
        kind: "node",
    }));

export const getMermaidCompletions = (
    source: string,
    cursor: number,
    fallbackType?: MermaidDiagramType,
): MermaidCompletionResult | null => {
    const safeCursor = Math.max(0, Math.min(cursor, source.length));
    const type = source.trim() ? detectMermaidDiagramType(source) : fallbackType ?? "flowchart";
    const definitionItem = getMermaidDiagramDefinition(type);
    const beforeCursor = source.slice(0, safeCursor);
    const lineStart = beforeCursor.lastIndexOf("\n") + 1;
    const line = beforeCursor.slice(lineStart);
    const symbols = collectNamedSymbols(source, type);

    if (type === "flowchart") {
        const nodeIdMatch = line.match(/^(\s*)([A-Za-z_][\w-]*)$/);
        if (nodeIdMatch) {
            const id = nodeIdMatch[2];
            const from = lineStart + nodeIdMatch[1].length;
            return {
                from,
                options: [
                    ...flowchartShapeCompletions(id),
                    ...symbolCompletions(symbols),
                ],
            };
        }

        if (/(?:-->|---|-\.->|-\.-|==>|===|--o|--x)\s*[A-Za-z_\w-]*$/.test(line)) {
            const { from, word } = currentWordRange(source, safeCursor);
            return {
                from,
                options: [
                    ...(word ? flowchartShapeCompletions(word) : []),
                    ...symbolCompletions(symbols),
                    { label: "New node", apply: `Node["Text"]`, detail: "Create object", kind: "node" },
                ],
            };
        }

        if (/(?:\]\]|\)\]|\/\]|\\\]|\]|\)\)\)|\)\)|\)|\}\}|\})\s*$/.test(line)) {
            return {
                from: safeCursor,
                options: [...(relationOptions.flowchart ?? [])],
            };
        }
    }

    const relationList = relationOptions[type];
    if (relationList && /(?:^|\s)[A-Za-z_][\w-]*\s+$/.test(line)) {
        return { from: safeCursor, options: [...relationList] };
    }

    if (relationList && relationList.some((relation) => line.includes(relation.label))) {
        const { from } = currentWordRange(source, safeCursor);
        return { from, options: symbolCompletions(symbols) };
    }

    const { from, word } = currentWordRange(source, safeCursor);
    if (!word) {
        return null;
    }

    const keywordOptions: MermaidCompletion[] = definitionItem.keywords.map((keyword) => ({
        label: keyword,
        apply: keyword,
        detail: definitionItem.label,
        kind: "keyword",
    }));

    return {
        from,
        options: [...keywordOptions, ...symbolCompletions(symbols)],
    };
};
````

---

### 3.2 `packages/ui/src/features/mermaid/useMermaidRenderer.ts`

````ts
import { useEffect, useRef, useState } from "react";
import mermaidRenderer from "mermaid";
import zenuml from "@mermaid-js/mermaid-zenuml";

type UseMermaidRendererOptions = {
    source: string;
    mermaidId: number;
};

let mermaidRenderIndex = 0;

mermaidRenderer.initialize({
    startOnLoad: false,
    securityLevel: "strict",
});

const mermaidReady = mermaidRenderer.registerExternalDiagrams([zenuml]);

// 루트 svg 태그에만 적용한다. 루트에 없는 속성을 찾느라 안쪽 노드의 width·height를 지우면 도형과 라벨이 사라진다.
const makeMermaidSvgResponsive = (svg: string) =>
    svg.replace(/<svg\b[^>]*>/, (rootTag) =>
        rootTag
            .replace(/\swidth="[^"]*"/, "")
            .replace(/\sheight="[^"]*"/, "")
            .replace("<svg", "<svg preserveAspectRatio=\"xMidYMid meet\""),
    );
        
// zenUml의 스타일 설정이 글로벌Css를 덮어버리는 문제를 막기위한 처리
const removeZenUmlGlobalStyles = () => {
    document.querySelectorAll("style").forEach((style) => {
        const css = style.textContent ?? "";

        if (css.includes(".zenuml .sequence-diagram") && css.includes("--tw-ring-shadow")) {
            style.remove();
        }
    });
};

const renderMermaidSvg = async (renderId: string, source: string) => {
    await mermaidReady;

    try {
        const { svg } = await mermaidRenderer.render(renderId, source);

        return makeMermaidSvgResponsive(svg);
    } finally {
        removeZenUmlGlobalStyles();
    }
};

const removeMermaidRenderArtifacts = (renderId: string) => {
    document.getElementById(`d${renderId}`)?.remove();
    document.getElementById(`i${renderId}`)?.remove();

    const renderElement = document.getElementById(renderId);
    if (renderElement && !renderElement.closest(".mermaid-rendered")) {
        renderElement.remove();
    }
};

export function useMermaidRenderer({ source, mermaidId }: UseMermaidRendererOptions) {
    const [svg, setSvg] = useState("");
    const [renderError, setRenderError] = useState("");
    const renderTicketRef = useRef(0);

    useEffect(() => {
        const renderTicket = renderTicketRef.current + 1;
        renderTicketRef.current = renderTicket;

        if (!source.trim()) {
            void Promise.resolve().then(() => {
                if (renderTicketRef.current !== renderTicket) {
                    return;
                }

                setSvg("");
                setRenderError("");
            });
            return;
        }

        const renderId = `meldrift-mermaid-${Math.abs(mermaidId)}-${mermaidRenderIndex++}`;

        renderMermaidSvg(renderId, source)
            .then((svg) => {
                if (renderTicketRef.current !== renderTicket) {
                    return;
                }

                setSvg(svg);
                setRenderError("");
            })
            .catch((error) => {
                if (renderTicketRef.current !== renderTicket) {
                    return;
                }

                setSvg("");
                setRenderError(error instanceof Error ? error.message : "Mermaid syntax error.");
            })
            .finally(() => {
                removeMermaidRenderArtifacts(renderId);
            });
    }, [mermaidId, source]);

    return {
        svg,
        renderError,
    };
}
````

---

### 3.3 `packages/ui/src/features/mermaid/MermaidCodeEditor.tsx`

````tsx
"use client";

import { useEffect, useRef } from "react";
import {
    autocompletion,
    completionKeymap,
    startCompletion,
    type Completion,
    type CompletionContext,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, tooltips } from "@codemirror/view";
import { getMermaidCompletions } from "@meldrift/core/mermaid-language";

type MermaidCodeEditorProps = {
    value: string;
    onChange: (value: string) => void;
};

/** 자동완성 목록은 다섯 줄까지만 보이고 나머지는 스크롤로 본다. */
const completionRowHeight = 28;
const completionRowPadding = 4;
const completionVisibleRows = 5;

const completionType: Record<string, string> = {
    keyword: "keyword",
    node: "variable",
    relation: "text",
    symbol: "variable",
    snippet: "text",
};

const mermaidCompletionSource = (context: CompletionContext) => {
    const source = context.state.doc.toString();
    const result = getMermaidCompletions(source, context.pos);

    if (!result || (result.from === context.pos && !context.explicit && result.options.length === 0)) {
        return null;
    }

    const options: Completion[] = result.options.map((option) => ({
        label: option.label,
        detail: option.detail,
        type: completionType[option.kind],
        apply: (view, _completion, from, to) => {
            view.dispatch({
                changes: { from, to, insert: option.apply },
                selection: { anchor: from + option.apply.length },
            });

            if (option.kind === "node" || option.kind === "relation") {
                queueMicrotask(() => startCompletion(view));
            }
        },
    }));

    return {
        from: result.from,
        options,
        validFor: /^[\w@-]*$/,
    };
};

const mermaidEditorTheme = EditorView.theme({
    "&": {
        height: "100%",
        backgroundColor: "#fafafa",
        color: "#171717",
        fontSize: "16px",
    },
    ".cm-scroller": {
        overflow: "auto",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    },
    ".cm-content": {
        minHeight: "100%",
        padding: "8px 10px",
        caretColor: "#171717",
    },
    ".cm-line": {
        padding: "0",
    },
    ".cm-focused": {
        outline: "none",
    },
    ".cm-cursor": {
        borderLeftColor: "#171717",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
        backgroundColor: "#bae6fd",
    },
    ".cm-tooltip-autocomplete": {
        border: "0",
        borderRadius: "6px",
        boxShadow: "0 8px 24px rgb(0 0 0 / 0.16)",
        overflow: "hidden",
    },
    ".cm-tooltip-autocomplete > ul": {
        // 줄 높이의 배수로 잘라야 여섯 번째 줄이 반쯤 걸쳐 보이지 않는다.
        maxHeight: `${completionRowHeight * completionVisibleRows}px`,
        overflowY: "auto",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    },
    ".cm-tooltip-autocomplete > ul > li": {
        // 팝업은 document.body에 붙어 에디터의 글자 크기를 물려받지 못하므로 줄 높이를 직접 고정한다.
        padding: `${completionRowPadding}px 8px`,
        lineHeight: `${completionRowHeight - completionRowPadding * 2}px`,
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "#e0f2fe",
        color: "#171717",
    },
});

export default function MermaidCodeEditor({ value, onChange }: MermaidCodeEditorProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const editorRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    // 에디터는 한 번만 만들므로 첫 문서만 여기서 읽고, 이후 반영은 아래 동기화 이펙트가 맡는다.
    const initialValueRef = useRef(value);

    useEffect(() => {
        onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
        if (!containerRef.current) {
            return;
        }

        const editor = new EditorView({
            parent: containerRef.current,
            state: EditorState.create({
                doc: initialValueRef.current,
                extensions: [
                    history(),
                    drawSelection(),
                    EditorView.lineWrapping,
                    keymap.of([...defaultKeymap, ...historyKeymap, ...completionKeymap]),
                    autocompletion({
                        override: [mermaidCompletionSource],
                        activateOnTyping: true,
                        closeOnBlur: true,
                    }),
                    tooltips({ parent: document.body }),
                    mermaidEditorTheme,
                    EditorView.contentAttributes.of({
                        "aria-label": "Mermaid source",
                        spellcheck: "false",
                    }),
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged) {
                            onChangeRef.current(update.state.doc.toString());
                        }
                    }),
                ],
            }),
        });

        editorRef.current = editor;

        return () => {
            editor.destroy();
            editorRef.current = null;
        };
    }, []);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor || editor.state.doc.toString() === value) {
            return;
        }

        editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: value },
        });
    }, [value]);

    return <div ref={containerRef} className="min-h-0 min-w-0 flex-1 overflow-hidden" />;
}
````

---

### 3.4 `packages/ui/src/features/mermaid/useMermaidCard.ts`

````ts
import { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { DraggableData, RndDragEvent, RndResizeCallback } from "react-rnd";
import type { MermaidCardData, SelectionRect } from "@meldrift/core/cards";
import { noop } from "../../internal/noop";

export type { MermaidCardData };

type UseMermaidCardOptions = {
    mermaid: MermaidCardData;
    /** 권한 개념이 없는 앱은 기본값을 그대로 쓴다. */
    canEdit?: boolean;
    isEditing: boolean;
    onEditing: () => void;
    onEditingClear: () => void;
    onPermissionDenied?: () => void;
    onUpdate: (
        id: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        width: number,
        height: number,
    ) => void;
    onInsert: (
        tempId: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        z: number,
        width: number,
        height: number,
    ) => void;
    onDelete: (id: number) => void;
    onGeometryChange?: (geometry: SelectionRect) => void;
};

export function useMermaidCard({
    mermaid,
    canEdit = true,
    isEditing,
    onEditing,
    onEditingClear,
    onPermissionDenied = noop,
    onInsert,
    onUpdate,
    onDelete,
    onGeometryChange,
}: UseMermaidCardOptions) {
    const [source, setSource] = useState(mermaid.source);
    const [cardState, setCardState] = useState({
        x: mermaid.x,
        y: mermaid.y,
        width: mermaid.width,
        height: mermaid.height,
    });
    const [syncedPosition, setSyncedPosition] = useState({ x: mermaid.x, y: mermaid.y });
    if (!isEditing && (syncedPosition.x !== mermaid.x || syncedPosition.y !== mermaid.y)) {
        setSyncedPosition({ x: mermaid.x, y: mermaid.y });
        setCardState((prev) => ({ ...prev, x: mermaid.x, y: mermaid.y }));
    }
    const [dragHandlePressed, setDragHandlePressed] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    const lastMermaidTapRef = useRef(0);
    const sourceRef = useRef(source);
    const cardStateRef = useRef(cardState);
    // 카드 내부에서 드래그하여 카드 외부에서 Pointer up 이벤트가 발생한 경우 내용 저장을 방지하기 위한 Ref
    const outsidePressStartedRef = useRef(false);

    useEffect(() => {
        sourceRef.current = source;
    }, [source]);

    useEffect(() => {
        cardStateRef.current = cardState;
    }, [cardState]);

    const insertMermaid = useCallback(() => {
        const latestCardState = cardStateRef.current;

        onInsert(
            mermaid.id,
            mermaid.boardId,
            sourceRef.current,
            Math.round(latestCardState.x),
            Math.round(latestCardState.y),
            mermaid.z,
            Math.round(latestCardState.width),
            Math.round(latestCardState.height),
        );
    }, [mermaid.boardId, mermaid.id, mermaid.z, onInsert]);

    const updateMermaid = useCallback(() => {
        const latestCardState = cardStateRef.current;

        onUpdate(
            mermaid.id,
            mermaid.boardId,
            sourceRef.current,
            Math.round(latestCardState.x),
            Math.round(latestCardState.y),
            Math.round(latestCardState.width),
            Math.round(latestCardState.height),
        );
    }, [mermaid.boardId, mermaid.id, onUpdate]);

    const saveMermaidDraft = useCallback(() => {
        if (mermaid.id < 0) {
            insertMermaid();
            return;
        }

        updateMermaid();
    }, [insertMermaid, mermaid.id, updateMermaid]);

    const editMermaid = () => {
        if (!canEdit) {
            onPermissionDenied();
            return;
        }

        onEditing();
    };

    const handleDoubleTap = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch") {
            return;
        }

        const currentTime = event.timeStamp;
        const isDoubleTap =
            currentTime - lastMermaidTapRef.current > 80 &&
            currentTime - lastMermaidTapRef.current < 300;
        lastMermaidTapRef.current = currentTime;

        if (isDoubleTap) {
            editMermaid();
        }
    };

    useEffect(() => {
        const handlePressStart = (event: PointerEvent) => {
            const target = event.target as Node;
            const targetElement = target instanceof Element ? target : null;
            const isPressInsideCard = targetElement?.closest(`.mermaid-rnd-${mermaid.id}`);
            const isPressInsideBoardToolBar = targetElement?.closest(".board-toolbar");
            const isPressInsideBoard = targetElement?.closest(".board-scroll-layer");

            outsidePressStartedRef.current = Boolean(
                isPressInsideBoard &&
                !isPressInsideCard &&
                !isPressInsideBoardToolBar
            );
        };

        const handlePressOutside = (event: PointerEvent) => {
            const target = event.target as Node;
            const targetElement = target instanceof Element ? target : null;
            const isPressInsideCard = targetElement?.closest(`.mermaid-rnd-${mermaid.id}`);
            const isPressInsideBoardToolBar = targetElement?.closest(".board-toolbar");
            const isPressInsideBoard = targetElement?.closest(".board-scroll-layer");
            const isPressInsideEmptyBoard = Boolean(
                isPressInsideBoard &&
                !isPressInsideCard &&
                !isPressInsideBoardToolBar
            );

            const startedInsideEmptyBoard = outsidePressStartedRef.current;
            outsidePressStartedRef.current = false;

            if (isEditing && startedInsideEmptyBoard && isPressInsideEmptyBoard) {
                saveMermaidDraft();
                onEditingClear();
            }
        };

        document.addEventListener("pointerdown", handlePressStart);
        document.addEventListener("pointerup", handlePressOutside);

        return () => {
            document.removeEventListener("pointerdown", handlePressStart);
            document.removeEventListener("pointerup", handlePressOutside);
        };
    }, [isEditing, saveMermaidDraft, mermaid.id, onEditingClear]);

    const handleMermaidPress = (event: ReactMouseEvent<HTMLDivElement>) => {
        event.stopPropagation();
    };

    const handleDragStop = (_event: RndDragEvent, data: DraggableData) => {
        const nextCardState = { ...cardStateRef.current, x: data.x, y: data.y };
        cardStateRef.current = nextCardState;
        setCardState(nextCardState);
        onGeometryChange?.(nextCardState);
    };

    const handleResizeStop: RndResizeCallback = (_event, _direction, ref, _delta, position) => {
        const nextCardState = {
            x: position.x,
            y: position.y,
            width: ref.offsetWidth,
            height: ref.offsetHeight,
        };

        cardStateRef.current = nextCardState;
        setCardState(nextCardState);
        onGeometryChange?.(nextCardState);
    };

    const openDeleteDialog = () => {
        setDeleteDialogOpen(true);
    };

    const closeDeleteDialog = () => {
        setDeleteDialogOpen(false);
    };

    const confirmDelete = () => {
        onDelete(mermaid.id);
        onEditingClear();
        setDeleteDialogOpen(false);
    };

    return {
        cardState,
        source,
        setSource,
        isEditing,
        deleteDialogOpen,
        dragHandlePressed,
        setDragHandlePressed,
        editMermaid,
        handleDoubleTap,
        handleMermaidPress,
        handleDragStop,
        handleResizeStop,
        openDeleteDialog,
        closeDeleteDialog,
        confirmDelete,
    };
}
````

---

### 3.5 `packages/ui/src/features/mermaid/MermaidCard.tsx`

````tsx
"use client";

import { lazy, Suspense } from "react";
import { PenTool } from "lucide-react";
import { Rnd } from "react-rnd";
import { noop } from "../../internal/noop";
import ConfirmDialog from "../../shared/ConfirmDialog";
import { MermaidCardData, useMermaidCard } from "./useMermaidCard";
import { useMermaidRenderer } from "./useMermaidRenderer";
import { ACTIVE_CARD_Z, type SelectionOffset, type SelectionRect } from "@meldrift/core/cards";
import {
    detectMermaidDiagramType,
    getMermaidTemplate,
    hasMermaidHandDrawnLook,
    mermaidDiagramDefinitions,
    toggleMermaidHandDrawnLook,
    type MermaidDiagramType,
} from "@meldrift/core/mermaid-language";
import MermaidToolBar from "./MermaidToolBar";

const MermaidCodeEditor = lazy(() => import("./MermaidCodeEditor"));

type MermaidCardProps = {
    mermaid: MermaidCardData;
    zoom: number;
    /** 권한 개념이 없는 앱은 기본값을 그대로 쓴다. */
    canEdit?: boolean;
    isEditing: boolean;
    groupOffset?: SelectionOffset;
    onEditing: () => void;
    onEditingClear: () => void;
    onPermissionDenied?: () => void;
    onUpdate: (
        id: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        width: number,
        height: number,
    ) => void;
    onInsert: (
        tempId: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        z: number,
        width: number,
        height: number,
    ) => void;
    onDelete: (id: number) => void;
    onGeometryChange?: (geometry: SelectionRect) => void;
    onBringToFront: () => void;
    onSendToBack: () => void;
};

export default function MermaidCard({
    mermaid,
    zoom,
    canEdit = true,
    isEditing,
    groupOffset,
    onEditing,
    onEditingClear,
    onPermissionDenied = noop,
    onInsert,
    onUpdate,
    onDelete,
    onGeometryChange,
    onBringToFront,
    onSendToBack,
}: MermaidCardProps) {
    const {
        cardState,
        source,
        setSource,
        deleteDialogOpen,
        dragHandlePressed,
        setDragHandlePressed,
        editMermaid,
        handleDoubleTap,
        handleMermaidPress,
        handleDragStop,
        handleResizeStop,
        openDeleteDialog,
        closeDeleteDialog,
        confirmDelete,
    } = useMermaidCard({
        mermaid,
        canEdit,
        isEditing,
        onEditing,
        onEditingClear,
        onPermissionDenied,
        onInsert,
        onUpdate,
        onDelete,
        onGeometryChange,
    });
    const { svg, renderError } = useMermaidRenderer({
        source,
        mermaidId: mermaid.id,
    });
    const handDrawn = hasMermaidHandDrawnLook(source);

    return (
        <>
            <Rnd
                data-editing={isEditing}
                className={`mermaid-rnd-${mermaid.id} select-none rounded-xl ${isEditing ? "card-editing" : ""}`}
                style={{
                    zIndex: isEditing ? ACTIVE_CARD_Z : mermaid.z,
                    translate: groupOffset ? `${groupOffset.x}px ${groupOffset.y}px` : undefined,
                }}
                default={{
                    x: mermaid.x,
                    y: mermaid.y,
                    width: mermaid.width,
                    height: mermaid.height,
                }}
                position={{
                    x: cardState.x,
                    y: cardState.y,
                }}
                size={{
                    width: cardState.width,
                    height: cardState.height,
                }}
                bounds="parent"
                scale={zoom}
                minWidth={180}
                minHeight={180}
                dragHandleClassName="mermaid-drag-handle"
                disableDragging={!isEditing || !canEdit}
                enableResizing={isEditing}
                onDrag={handleDragStop}
                onDragStop={handleDragStop}
                onResize={handleResizeStop}
                onResizeStop={handleResizeStop}
            >
                <div
                    className="relative h-full w-full rounded-xl"
                    onClick={handleMermaidPress}
                    onDoubleClick={editMermaid}
                    onPointerDown={handleDoubleTap}
                >
                    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-xl">
                        {isEditing && (
                            <div className="flex h-2/5 min-h-24 flex-col border-b border-neutral-200 bg-neutral-50">
                                <select
                                    aria-label="Mermaid diagram type"
                                    value={detectMermaidDiagramType(source)}
                                    onChange={(event) => setSource(getMermaidTemplate(event.target.value as MermaidDiagramType))}
                                    className="h-8 w-full shrink-0 border-0 border-b border-neutral-200 bg-white px-2 text-sm font-semibold text-neutral-700 outline-none"
                                >
                                    {mermaidDiagramDefinitions.map((diagram) => (
                                        <option key={diagram.id} value={diagram.id}>
                                            {diagram.label}
                                        </option>
                                    ))}
                                </select>
                                <Suspense fallback={<div className="min-h-0 min-w-0 flex-1 bg-neutral-50" />}>
                                    <MermaidCodeEditor value={source} onChange={setSource} />
                                </Suspense>
                            </div>
                        )}

                        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
                            {renderError ? (
                                <pre className="w-full whitespace-pre-wrap rounded-md bg-rose-50 p-3 text-xs text-rose-700">
                                    {renderError}
                                </pre>
                            ) : svg ? (
                                <div
                                    className="mermaid-rendered h-full w-full"
                                    dangerouslySetInnerHTML={{ __html: svg }}
                                />
                            ) : (
                                <div className="text-sm text-neutral-400">Mermaid source is empty.</div>
                            )}
                        </div>

                        {isEditing && (
                            <div
                                className="mermaid-drag-handle absolute bottom-2 left-1/2 z-10 flex h-5 w-24 -translate-x-1/2 cursor-grab items-center justify-center rounded-full active:cursor-grabbing"
                                onPointerDown={() => setDragHandlePressed(true)}
                                onPointerUp={() => setDragHandlePressed(false)}
                                onPointerCancel={() => setDragHandlePressed(false)}
                                onPointerLeave={() => setDragHandlePressed(false)}
                            >
                                <div className={`h-1.5 w-24 rounded-full transition duration-150 ${dragHandlePressed ? "bg-black/70" : "bg-black/25"}`} />
                            </div>
                        )}

                        {isEditing && (
                            <button
                                type="button"
                                aria-label="Hand drawn look"
                                aria-pressed={handDrawn}
                                title="Hand drawn look"
                                onClick={() => setSource(toggleMermaidHandDrawnLook(source))}
                                className={`absolute bottom-2 right-2 z-10 flex h-7 w-7 items-center justify-center rounded-full transition duration-150 ${
                                    handDrawn ? "bg-neutral-900 text-white" : "bg-black/10 text-neutral-500 hover:bg-black/20"
                                }`}
                            >
                                <PenTool className="h-3.5 w-3.5" />
                            </button>
                        )}

                    </div>
                </div>
            </Rnd>

            {isEditing && (
                <MermaidToolBar
                    onBringToFront={onBringToFront}
                    onSendToBack={onSendToBack}
                    onDelete={openDeleteDialog}
                />
            )}

            {deleteDialogOpen && (
                <ConfirmDialog
                    message="Delete this mermaid?"
                    onConfirm={confirmDelete}
                    onCancel={closeDeleteDialog}
                />
            )}
        </>
    );
}
````

---

### 3.6 `packages/ui/src/features/mermaid/MermaidToolBar.tsx`

````tsx
"use client";

import { BringToFront, SendToBack, Trash2 } from "lucide-react";
import { CardToolButton, CardToolPortal } from "../../shared/CardToolPortal";

type MermaidToolBarProps = {
    onBringToFront: () => void;
    onSendToBack: () => void;
    layerDisabled?: boolean;
    onDelete: () => void;
};

export default function MermaidToolBar({
    onBringToFront,
    onSendToBack,
    onDelete,
    layerDisabled = false,
}: MermaidToolBarProps) {
    return (
        <CardToolPortal>
            <CardToolButton label="Bring Mermaid to front" onClick={onBringToFront} disabled={layerDisabled}>
                <BringToFront />
            </CardToolButton>
            <CardToolButton label="Send Mermaid to back" onClick={onSendToBack} disabled={layerDisabled}>
                <SendToBack />
            </CardToolButton>
            <CardToolButton label="Delete Mermaid" onClick={onDelete} className="text-rose-600">
                <Trash2 />
            </CardToolButton>
        </CardToolPortal>
    );
}
````

---

### 3.7 `packages/ui/src/features/mermaid/useBoardMermaids.ts`

````ts
import { RefObject, useState } from "react";
import { createSyncId, nextPositiveId, type BoardMermaid } from "@meldrift/board-data/board-state";

export type { BoardMermaid } from "@meldrift/board-data/board-state";

type UseBoardMermaidsOptions = {
    initialMermaids: BoardMermaid[];
    boardId: number;
    boardZoom: number;
    cardLocationRef: RefObject<HTMLDivElement | null>;
    getTopmostZ?: () => number;
};

type BoardPoint = {
    x: number;
    y: number;
};

const defaultMermaidSource = `flowchart LR
    A["Start"] --> B["Mermaid Card"]`;

export function useBoardMermaids({
    initialMermaids,
    boardId,
    boardZoom,
    cardLocationRef,
    getTopmostZ,
}: UseBoardMermaidsOptions) {
    const [mermaids, setMermaids] = useState<BoardMermaid[]>(initialMermaids);
    const [editingMermaidId, setEditingMermaidId] = useState<number | null>(null);

    const getMermaidAutoLocation = (): BoardPoint => {
        const locationElement = cardLocationRef.current;
        if (!locationElement) {
            return { x: 0, y: 0 };
        }

        return {
            x: Math.max(0, (locationElement.scrollLeft + locationElement.clientWidth / 2) / boardZoom - 240),
            y: Math.max(0, (locationElement.scrollTop + locationElement.clientHeight / 2) / boardZoom - 180),
        };
    };

    const handleCreateTempMermaid = () => {
        const { x, y } = getMermaidAutoLocation();
        const z = getTopmostZ ? getTopmostZ() : 1;
        const tempMermaid: BoardMermaid = {
            id: -Date.now(),
            syncId: createSyncId(),
            boardId,
            source: defaultMermaidSource,
            x: Math.round(x),
            y: Math.round(y),
            z,
            width: 480,
            height: 360,
        };

        setMermaids((prev) => [...prev, tempMermaid]);
        setEditingMermaidId(tempMermaid.id);
    };

    const handleInsertMermaid = async (
        tempId: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        z: number,
        width: number,
        height: number,
    ) => {
        setMermaids((prev) => {
            const id = nextPositiveId(prev.map((mermaid) => mermaid.id));
            return prev.map((mermaid) => mermaid.id === tempId
                ? { ...mermaid, id, boardId, source, x, y, z, width, height }
                : mermaid);
        });
    };

    const handleUpdateMermaid = async (
        id: number,
        boardId: number,
        source: string,
        x: number,
        y: number,
        width: number,
        height: number,
    ) => {
        setMermaids((prev) =>
            prev.map((mermaid) =>
                mermaid.id === id
                    ? { ...mermaid, boardId, source, x, y, width, height }
                    : mermaid
            )
        );
    };

    const handleDeleteMermaid = async (id: number) => {
        setMermaids((prev) => prev.filter((mermaid) => mermaid.id !== id));
        setEditingMermaidId((prev) => prev === id ? null : prev);
    };

    return {
        mermaids,
        setMermaids,
        editingMermaidId,
        setEditingMermaidId,
        handleCreateTempMermaid,
        handleInsertMermaid,
        handleUpdateMermaid,
        handleDeleteMermaid,
    };
}
````

---

### 3.8 `packages/ui/src/features/markdown/mermaid-sections.ts`

````ts
export function splitMermaidSections(markdown: string): string[] {
    const sections: string[] = [];
    const openingFence = "```mermaid";
    let sectionStart = 0;
    let searchStart = 0;

    while (searchStart < markdown.length) {
        const opening = markdown.indexOf(openingFence, searchStart);
        if (opening === -1) {
            break;
        }

        let headerEnd = opening + openingFence.length;
        let contentStart = -1;
        while (headerEnd < markdown.length && /\s/.test(markdown[headerEnd])) {
            if (markdown[headerEnd] === "\n") {
                contentStart = headerEnd + 1;
            }
            headerEnd += 1;
        }

        if (contentStart === -1) {
            searchStart = headerEnd;
            continue;
        }

        const closing = markdown.indexOf("```", contentStart);
        if (closing === -1) {
            break;
        }

        sections.push(markdown.slice(sectionStart, opening), markdown.slice(contentStart, closing));
        sectionStart = closing + 3;
        searchStart = sectionStart;
    }

    sections.push(markdown.slice(sectionStart));
    return sections;
}
````

---

### 3.9 `packages/ui/src/features/markdown/BoardMarkdownPreview.tsx`

````tsx
"use client";

import { Download, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { createPortal } from "react-dom";
import PressableButton from "../../shared/PressableButton";
import { useMermaidRenderer } from "../mermaid/useMermaidRenderer";
import { splitMermaidSections } from "./mermaid-sections";

type BoardMarkdownPreviewProps = {
    markdown: string;
    errorMessage: string;
    loading: boolean;
    downloading?: boolean;
    previewImageUrls?: Record<string, string>;
    downloadTitle?: string;
    onDownload: () => void;
    onClose: () => void;
};

function MarkdownMermaid({ source, diagramId }: { source: string; diagramId: number }) {
    const { svg, renderError } = useMermaidRenderer({
        source,
        mermaidId: diagramId,
    });

    if (renderError) {
        return (
            <pre className="whitespace-pre-wrap rounded-md bg-rose-50 p-3 text-xs text-rose-700">
                {renderError}
            </pre>
        );
    }

    if (!svg) {
        return <p className="text-sm text-neutral-400">Rendering Mermaid diagram...</p>;
    }

    return (
        <div
            className="mermaid-rendered h-80 w-full"
            dangerouslySetInnerHTML={{ __html: svg }}
        />
    );
}

export default function BoardMarkdownPreview({
    markdown,
    errorMessage,
    loading,
    downloading = false,
    previewImageUrls,
    downloadTitle = "Download Markdown",
    onDownload,
    onClose,
}: BoardMarkdownPreviewProps) {
    const markdownSections = splitMermaidSections(markdown);

    return createPortal(
        <>
            <div
                className="fixed inset-0 bg-black/50"
                style={{ zIndex: 60000 }}
                onClick={onClose}
            />
            <section
                className="fixed left-1/2 top-1/2 flex h-[min(52rem,calc(100dvh-2rem))] w-[min(64rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-white text-neutral-900 shadow-xl"
                style={{ zIndex: 60001 }}
                aria-label="Compiled Markdown document"
            >
                <header className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
                    <h2 className="text-base font-bold">Compiled Markdown</h2>
                    <PressableButton
                        className="p-1"
                        onClick={onClose}
                        aria-label="Close Markdown view"
                    >
                        <X className="h-4 w-4" />
                    </PressableButton>
                </header>

                <div className="relative min-h-0 flex-1">
                    {markdown && !loading && !errorMessage && (
                        <PressableButton
                            className="absolute right-5 top-4 z-10 rounded-full bg-white p-3 shadow-md sm:right-8 sm:top-6"
                            onClick={onDownload}
                            disabled={downloading}
                            aria-label="Download Markdown"
                            title={downloadTitle}
                        >
                            <Download className="h-4 w-4" />
                        </PressableButton>
                    )}
                    <div className="h-full overflow-auto px-5 py-4 sm:px-8 sm:py-6">
                        {loading ? (
                            <p className="text-sm text-neutral-500">Compiling Markdown...</p>
                        ) : errorMessage ? (
                            <p className="text-sm font-semibold text-rose-600">{errorMessage}</p>
                        ) : markdown ? (
                            <article className="board-markdown-content">
                                {markdownSections.map((section, index) =>
                                    index % 2 === 1 ? (
                                        <MarkdownMermaid
                                            key={`mermaid-${index}`}
                                            source={section.trim()}
                                            diagramId={index}
                                        />
                                    ) : (
                                        <ReactMarkdown
                                            key={`markdown-${index}`}
                                            remarkPlugins={[remarkGfm]}
                                            rehypePlugins={[rehypeRaw, rehypeSanitize]}
                                            components={{
                                                img: ({ src, alt, title }) => (
                                                    // eslint-disable-next-line @next/next/no-img-element
                                                    <img
                                                        src={typeof src === "string"
                                                            ? previewImageUrls?.[src] ?? src
                                                            : src}
                                                        alt={alt ?? ""}
                                                        title={title}
                                                    />
                                                ),
                                            }}
                                        >
                                            {section}
                                        </ReactMarkdown>
                                    )
                                )}
                            </article>
                        ) : (
                            <p className="text-sm text-neutral-500">No memo content exists.</p>
                        )}
                    </div>
                </div>
            </section>
        </>,
        document.body
    );
}
````

---

### 3.10 `packages/board-data/src/board-markdown.ts`

````ts
import TurndownService from "turndown";
import { cardTypeOrder, isCardWithinCornerRadius, type CardType } from "@meldrift/core/cards";
import type { BoardSnapshot } from "@meldrift/board-data/board-state";
import { sortMemosByOrder } from "@meldrift/core/memo-order";
import { tableSourceToMarkdown } from "@meldrift/core/table-card";

export type BoardMarkdownImageAsset = {
    path: string;
    data: Uint8Array;
    mimeType: string;
};

export type BoardMarkdownDocument = {
    markdown: string;
    imageAssets: BoardMarkdownImageAsset[];
};

type BoardCard = {
    // 메모는 문서의 뼈대라 카드 후보가 아니다. 카드 종류가 늘면 여기서 컴파일 에러로 잡힌다.
    type: Exclude<CardType, "memo">;
    id: number;
    content: string;
    label: string | null;
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    imageAsset: BoardMarkdownImageAsset | null;
};

const turndown = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
});

turndown.addRule("strikethrough", {
    filter: ["del", "s"],
    replacement: (content) => `~~${content}~~`,
});

const escapeImageLabel = (label: string) => label.replaceAll("[", "\\[").replaceAll("]", "\\]");

function renderCard(card: BoardCard) {
    if (card.type === "image") {
        return `![${escapeImageLabel(card.label?.trim() || "Image")}](${card.content})`;
    }
    if (card.type === "mermaid") {
        return `\`\`\`mermaid\n${card.content.trim()}\n\`\`\``;
    }
    return tableSourceToMarkdown(JSON.parse(card.content));
}

export function compileBoardMarkdown(snapshot: BoardSnapshot) {
    return compileBoardMarkdownDocument(snapshot).markdown;
}

export function compileBoardMarkdownDocument(snapshot: BoardSnapshot): BoardMarkdownDocument {
    const cards: BoardCard[] = [
        ...snapshot.images.map((image) => {
            const imageAsset = image.data && image.mimeType
                ? {
                    path: `images/image-${image.imageId}.png`,
                    data: image.data,
                    mimeType: image.mimeType,
                }
                : null;

            return {
                type: "image" as const,
                id: image.imageId,
                content: imageAsset ? `./${imageAsset.path}` : image.url,
                label: image.label,
                x: image.x, y: image.y, z: image.z, width: image.width, height: image.height,
                imageAsset,
            };
        }),
        ...snapshot.mermaids.map((mermaid) => ({
            type: "mermaid" as const, id: mermaid.id, content: mermaid.source, label: null,
            x: mermaid.x, y: mermaid.y, z: mermaid.z, width: mermaid.width, height: mermaid.height,
            imageAsset: null,
        })),
        ...snapshot.tables.map((table) => ({
            type: "table" as const, id: table.id, content: JSON.stringify(table.source), label: null,
            x: table.x, y: table.y, z: table.z, width: table.width, height: table.height,
            imageAsset: null,
        })),
    ];
    const markdownParts: string[] = [];
    const imageAssets: BoardMarkdownImageAsset[] = [];

    const renderedCards = new Set<string>();

    sortMemosByOrder(snapshot.memos).forEach((memo) => {
        const memoMarkdown = turndown.turndown(memo.content).trim();
        if (memoMarkdown) {
            markdownParts.push(memoMarkdown);
        }

        const corners = [
            [memo.x, memo.y],
            [memo.x + memo.width, memo.y],
            [memo.x, memo.y + memo.height],
            [memo.x + memo.width, memo.y + memo.height],
        ];

        corners.forEach(([cornerX, cornerY]) => {
            const card = cards
                .filter((candidate) => isCardWithinCornerRadius(candidate, cornerX, cornerY))
                .sort((left, right) =>
                    right.z - left.z
                    || cardTypeOrder[left.type] - cardTypeOrder[right.type]
                    || left.id - right.id)[0];
            if (!card) {
                return;
            }

            const key = `${card.type}:${card.id}`;
            if (renderedCards.has(key)) {
                return;
            }
            renderedCards.add(key);
            markdownParts.push(renderCard(card));
            if (card.imageAsset) {
                imageAssets.push(card.imageAsset);
            }
        });
    });

    return {
        markdown: markdownParts.filter(Boolean).join("\n\n"),
        imageAssets,
    };
}
````

---

### 3.11 `packages/ui/styles/globals.css` (Mermaid 관련 CSS 발췌)

````css
/* 204~209줄: Mermaid 카드 및 미리보기 SVG 반응형 크기 */
.mermaid-rendered svg {
  display: block;
  height: 100% !important;
  max-width: none !important;
  width: 100% !important;
}

/* 348~351줄: 컴파일된 Markdown 미리보기 내 Mermaid 컨테이너 */
.board-markdown-content .mermaid-rendered {
  min-height: 20rem;
  margin: 1rem 0;
}
````