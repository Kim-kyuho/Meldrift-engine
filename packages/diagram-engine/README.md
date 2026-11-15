# Meldrift Diagram Engine

Meldrift 다이어그램(Mermaid) 카드에서 쓰는 편집기와 렌더러입니다. React 없이 TypeScript로 만든 ESM 패키지이며, 다이어그램은 [Mermaid](https://mermaid.js.org) 12, 편집기는 CodeMirror 6을 씁니다(멜드리프트와 같은 라이브러리와 버전).

- 34종 다이어그램의 템플릿, 종류 감지, 문맥 자동완성 (멜드리프트 `mermaid-language`와 같은 동작)
- 그래프형 다이어그램의 노드 드래그: 연결선이 직각 경로로 따라오고, 위치는 소스 안 주석으로 저장
- Flowchart·Swimlanes는 그림에서 바로 편집: 원을 끌어 화살표 연결, 노드 이름·화살표 주석 입력, 화살표 종류 변경, 삭제
- 렌더러 아래 도형 팔레트 (34종 전부): 누르면 그 요소 하나만 에디터의 커서 다음 줄에 들어감
- 다이어그램 종류 선택, 손그림 스타일 토글
- 에디터와 렌더러를 따로 붙이거나, 크기 조절되는 분할 화면으로 함께 사용

## 설치

```sh
npm install @meldrift/diagram-engine
```

```ts
import '@meldrift/diagram-engine/style.css';
```

## 사용법

### 한 번에 (분할 화면)

```ts
import { createDiagram } from '@meldrift/diagram-engine';

const diagram = createDiagram(document.querySelector('#diagram')!, {
  source: 'flowchart LR\n    A --> B',
  direction: 'horizontal',               // 'vertical'이면 에디터가 위
  onChange: (source) => save(source),    // 입력, 툴바·팔레트, 노드 이동 모두
});

diagram.getSource();
diagram.setSource(source);               // onChange는 부르지 않음
diagram.split.setDirection('vertical');
diagram.destroy();
```

### 따로 (원하는 위치에 배치)

```ts
import { createDiagramEditor, createDiagramRenderer } from '@meldrift/diagram-engine';

const renderer = createDiagramRenderer(previewElement, {
  source,
  onShapeSelect: (item) => editor.insertPaletteItem(item),
  onLayoutChange: (next) => { editor.setValue(next); save(next); },
});
const editor = createDiagramEditor(editorElement, {
  value: source,
  onChange: (next) => { renderer.setSource(next); save(next); },
});
```

| 부품 | 옵션 | 메서드 |
| --- | --- | --- |
| `createDiagramEditor` | `value`, `onChange`, `onCursorChange`, `toolbar`(종류 선택·손그림, 기본 표시), `labels` | `getValue`, `setValue`, `insertPaletteItem`, `focus`, `destroy`, `view`(CodeMirror) |
| `createDiagramRenderer` | `source`, `palette`(기본 표시), `draggable`(기본 켜짐), `editable`(그림에서 편집, 기본 켜짐), `onShapeSelect`, `onLayoutChange`, `onSourceChange`, `onExpand`(노드가 컨테이너 밖으로 나갈 때), `emptyText` | `setSource`, `getSource`, `setCursor`(에디터 커서 위치, 팔레트 활성 판단용), `getSvg`, `getError`, `destroy` |
| `createSplitView` | `direction`, `ratio`, `minSize`, `onResize` | `first`, `second`, `setDirection`, `setRatio`, `destroy` |

## 노드 위치

손그림 스타일에서도 수동 배치·노드 드래그·연결선 갱신을 지원합니다. 일반·손그림 스타일을 전환해도 저장된 노드 offset은 유지됩니다.

노드를 끌어 옮기면 소스 끝에 주석 한 줄로 저장됩니다. Mermaid는 주석을 무시하므로 다른 Mermaid 도구에서도 그대로 그려집니다.

```
flowchart LR
    A --> B
%% meldrift-layout: {"B":[64,85]}
```

- 값은 Mermaid가 놓은 자리에서 옮긴 거리입니다. 처음 배치는 Mermaid 기본 배치를 따릅니다.
- 드래그는 연결선이 있는 그래프형에서만 됩니다: Flowchart, Swimlanes, State, Class, ER, Requirement.
- 위치만 바뀔 때는 다시 그리지 않고 노드와 선만 옮깁니다.
- `readLayout(source)`, `writeLayout(source, offsets, view?)`로 직접 읽고 쓸 수 있습니다.
- 컨테이너가 CSS `transform: scale()`로 확대·축소돼 있어도(줌된 보드 등) 선택 표시·연결 원·입력칸이 노드 위에 맞게 놓입니다.

### 컨테이너 밖으로 옮긴 노드 (`onExpand`)

`onExpand`가 없으면 컨테이너 밖으로 옮긴 노드는 잘립니다. `onExpand`를 주면 그림을 넓혀 그 노드를 담고, 그림 크기를 그대로 두려면 컨테이너가 각 방향으로 몇 CSS px 더 커져야 하는지 알려 줍니다.

```ts
createDiagramRenderer(element, {
  onExpand: ({ left, top, right, bottom }) => {
    // 같은 이벤트 안에서 바로 키워야 드래그 중 그림이 튀지 않습니다(React는 flushSync).
    card.x -= left; card.y -= top;
    card.width += left + right; card.height += top + bottom;
  },
});
```

- 컨테이너에 보이는 영역(viewBox 둘레 여백 포함)을 벗어날 때만 요청합니다. 여백 안에서 옮기면 화면은 그대로입니다.
- 드래그 중에는 넓히기만 하고 좁히지 않습니다. 노드를 되돌려도 그림 크기가 바뀌지 않습니다.
- 공간을 만들지 않으면 그림이 작아지고, 끄는 노드는 계속 포인터를 따라갑니다.
- 넓힌 viewBox는 위치 주석에 함께 저장되어 다시 그려도(새로고침, 읽기 전용 렌더러) 같은 모습입니다. Mermaid id에는 `@`가 들어갈 수 없어 겹치지 않습니다.

```
%% meldrift-layout: {"B":[277,-181],"@view":[3.1,-177.1,638,344.3]}
```

## 그림에서 편집 (Flowchart·Swimlanes)

| 동작 | 방법 |
| --- | --- |
| 선택 | 노드나 화살표를 클릭. 빈 곳을 클릭하거나 Esc로 해제 |
| 화살표 연결 | 노드에 마우스를 올리거나 선택하면 상하좌우에 원이 나옴. 원을 끌면 대상 노드에도 원이 나오고, 그 원이나 노드 위에 놓으면 `A --> B` 추가 |
| 중복 연결 | 같은 방향의 화살표는 두 번 만들 수 없음 (A→B가 있으면 A→B는 불가, 되돌아가는 B→A는 가능). 막힐 때는 대상이 빨갛게 표시됨 |
| 노드 이름 | 더블클릭, 또는 선택 후 Enter. 입력칸에서 Enter 완료, Esc 취소 |
| 화살표 주석 | 화살표를 더블클릭, 또는 선택 후 Enter (`A -->\|주석\| B`) |
| 화살표 종류 | 화살표를 선택하면 아래 팔레트에 화살표 종류만 나옴. 누르면 바뀜 (주석은 유지) |
| 삭제 | 선택 후 Delete / Backspace, 또는 선택 옆에 나오는 × 버튼(터치). 화살표를 지우면 양쪽 노드는 남고, 노드를 지우면 연결된 화살표와 `style`·`class`·`click` 줄, 저장된 위치도 지워짐 |

- 평소 팔레트에는 도형만 나오고, 화살표는 원을 끌어서 만듭니다.
- 노드를 옮기면 그 노드의 화살표는 엑셀 꺾인 연결선처럼 마주 보는 변 사이를 직각으로 잇습니다. 옮기지 않은 노드끼리의 화살표는 Mermaid 경로를 그대로 쓰며, 장애물을 피해 돌아가지는 않습니다.
- 소스 수정 함수는 DOM 없이도 쓸 수 있습니다: `renameFlowchartNode`, `addFlowchartEdge`, `setFlowchartEdgeLabel`, `setFlowchartEdgeType`, `deleteFlowchartEdge`, `deleteFlowchartNode`, `hasFlowchartEdge`(한 방향), `hasFlowchartEdgeBetween`(양방향).

## 도형 팔레트

렌더러 아래에 현재 다이어그램 종류의 도형과 문법 요소가 나옵니다. 누르면 에디터의 커서 위치에 들어갑니다: 커서가 빈 줄에 있으면 그 줄에, 글자가 있는 줄이면 그 다음 줄에, 첫 줄(선언)이면 바로 다음 줄에 넣습니다. 위치 주석 줄은 항상 맨 끝에 남습니다.

- 버튼은 **누른 요소 하나만** 넣습니다. 기존 요소에 연결하거나 다른 요소를 함께 만들지 않습니다(예: State의 Start는 `[*]`, Subgraph·Loop·복합 상태는 빈 블록).
- 화살표(관계) 버튼은 **이미 있는 요소 두 개**(소스에 처음 나오는 두 요소)를 잇는 한 줄만 넣습니다(예: `A->>B: Text`). 새 요소는 만들지 않으며, 이을 요소가 두 개 미만이면 버튼이 비활성화됩니다. Flowchart·Swimlanes의 화살표는 노드의 원을 끌어 만듭니다.
- State는 Transition 버튼이 없고 Start(`[*]`)와 End(`마지막 상태 --> [*]`)가 있습니다. 다이어그램 최상위와 각 복합 상태(`state X { }`)마다 Start·End를 한 쌍씩 넣을 수 있고, 커서가 있는 범위 기준으로 판단합니다: Start가 없으면 End는 비활성, 그 범위에 Start와 End가 모두 있으면 둘 다 비활성. End는 그 범위의 마지막 상태에서 잇습니다.
- 다른 요소에 붙는 메모(Sequence·State의 Note, Wardley의 Evolve)와 Git의 Merge·Checkout은 팔레트에 없습니다. 에디터에서 입력합니다(자동완성 지원).
- 새 요소에는 겹치지 않는 id를 붙입니다(예: `N1["Text"]`).
- 넣은 뒤 `Text`가 선택되어 바로 고칠 수 있습니다.
- `getMermaidPalette(type)`, `canInsertPaletteItem(source, item)`, `planPaletteInsert(source, cursor, item)`으로 직접 쓸 수 있습니다.

## 언어 함수 (DOM 없이)

```ts
import { detectMermaidDiagramType, getMermaidCompletions, getMermaidTemplate, toggleMermaidHandDrawnLook } from '@meldrift/diagram-engine/language';
```

멜드리프트 `@meldrift/core/mermaid-language`와 같은 함수입니다. Requirement 템플릿만 Mermaid 12에서 그려지도록 `text: "Requirement"`로 고쳤습니다.

## 스타일

클래스는 `meldrift-diagram`으로 시작하고, 색과 글자 크기는 CSS 변수로 바꿀 수 있습니다(`style.css` 맨 위 참고). 자동완성 목록은 카드의 `overflow: hidden`에 잘리지 않도록 `body`의 고정 위치 요소 안에 뜹니다.

## 개발

```sh
npm test            # 빌드 후 언어·위치·팔레트 테스트 (node --test)
npm run playground  # http://127.0.0.1:4175
PLAYWRIGHT_CORE=/path/to/playwright-core node tests/browser/check.mjs  # Chromium·WebKit 확인
```

## 라이선스

MIT
