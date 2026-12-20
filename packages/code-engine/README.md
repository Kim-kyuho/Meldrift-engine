# Meldrift Code Engine

코드 파일을 카드 캔버스로 보여 주는 엔진입니다. Meldrift Code(VS Code 확장)의 분석기와 캔버스를 브라우저용으로 옮긴 것으로, React 없이 TypeScript로 만든 ESM 패키지이며 편집기는 CodeMirror 6을 씁니다.

- TypeScript·JavaScript(TypeScript 컴파일러 API), Java·C#·Python(tree-sitter WASM) 분석. 언어 분석기는 그 언어 파일을 처음 열 때 불러옴
- 한 파일의 import / 내부 / export 영역, 함수 안 객체를 담는 프레임, 호출·읽기·쓰기·타입·트리거 관계선
- import 카드에서 그 파일로 이동, 그 파일을 import하는 파일 카드(importer)에서 되돌아가기. `tsconfig`의 `paths`·`baseUrl`, Python 패키지 경로를 따름
- 소스 편집기와 캔버스가 서로 따라감: 카드를 고르면 소스 범위가 표시되고, 커서를 옮기면 그 위치의 카드가 선택됨
- 캔버스는 왼쪽, 소스 편집기는 오른쪽. 둘 중 한쪽을 숨길 수 있고, 한쪽은 항상 남음
- 편집하면 바로 다시 분석하고, 바뀐 카드에 표시. 이름을 바꾼 함수는 자리를 유지
- 카드·프레임·영역 드래그(프레임과 영역은 안의 카드를 함께 옮김), 휠 스크롤, Ctrl/⌘ + 휠과 핀치 확대, 다시 배치

파일 시스템에 직접 접근하지 않습니다. 파일은 `CodeProject`에 넣어 주고, 바뀐 내용은 `onDidChange`로 받아 저장합니다.

## 설치

```sh
npm install @meldrift/code-engine
```

```ts
import '@meldrift/code-engine/style.css';
```

tree-sitter WASM 파일(`grammars/`)은 패키지에 들어 있습니다. 앱에서 제공하는 경로를 알려 줍니다.

```ts
import { configureTreeSitter } from '@meldrift/code-engine';

configureTreeSitter((file) => `/grammars/${file}`);   // web-tree-sitter.wasm, tree-sitter-java.wasm, ...
```

## 사용법

### 한 번에 (캔버스 + 소스 분할 화면)

```ts
import { CodeProject, createCodeWorkspace } from '@meldrift/code-engine';

const project = new CodeProject([
  { path: '/app/tsconfig.json', text: tsconfig },
  { path: '/app/src/App.tsx', text: app },
]);

const workspace = createCodeWorkspace(document.querySelector('#code')!, {
  project,
  direction: 'horizontal',                       // 'vertical'이면 캔버스가 위
  layoutOf: (path) => load(path),
  onLayoutChange: (path, layout) => save(path, layout),
});

await workspace.open('/app/src/App.tsx');

project.onDidChange((changes) => {             // 편집기 입력도 project.writeFile로 들어옴
  for (const { path, kind } of changes) {
    if (kind === 'change') {
      write(path, project.readFile(path));
    }
  }
});
```

| 옵션 | 설명 |
| --- | --- |
| `project` | 열 파일과 import를 찾을 파일 전체 |
| `direction`, `ratio` | 분할 방향과 캔버스 쪽 비율(기본 0.6) |
| `hiddenPane` | 처음에 숨길 쪽: `'canvas'`, `'source'`, `null`(기본) |
| `layoutOf`, `onLayoutChange` | 파일별 카드 위치와 확대·스크롤 저장 |
| `onOpenFile` | import·importer 카드가 다른 파일을 열 때. 없으면 같은 작업 공간에서 엶 |
| `pickPath` | import가 여러 파일로 풀릴 때 고르기. 없으면 첫 파일 |
| `confirmRearrange` | 다시 배치 전 확인. 없으면 `window.confirm` |
| `onMessage` | 찾을 수 없는 import 같은 짧은 알림 |

메서드: `open(path, focus?)`, `getPath`, `getDocument`, `getHiddenPane`, `setHiddenPane(pane)`, `destroy`, 그리고 부품 `split`, `editor`, `canvas`.

`setHiddenPane('source')`는 편집기를 숨기고 캔버스가 전체를 채웁니다. 숨길 쪽은 하나만 받으므로 두 쪽이 함께 숨지 않습니다. 숨김 버튼은 호스트 화면에 둡니다(플레이그라운드 참고).

### 따로 (원하는 위치에 배치)

```ts
import { CodeDocument, createCodeCanvas, createSourceEditor } from '@meldrift/code-engine';

const document = await CodeDocument.open(project, '/app/src/App.tsx');
const canvas = createCodeCanvas(canvasElement, {
  onSelect: (key) => { /* 카드의 소스 범위 표시 */ },
  onOpen: (key) => { const target = document.linkTarget(key); /* target.paths로 이동 */ },
});
canvas.load(document.snapshot(), savedLayout);
document.onDidChange((snapshot) => canvas.update(snapshot));
```

| 부품 | 옵션 | 메서드 |
| --- | --- | --- |
| `CodeProject` | 생성자에 `{ path, text }` 목록 | `paths`, `readFile`, `writeFile`, `deleteFile`, `fileExists`, `directoryExists`, `onDidChange`, `dispose` |
| `CodeDocument` | `CodeDocument.open(project, path)` | `snapshot`(`model`, `importers`, `indexing`, `dirtyKeys`), `markSaved`, `linkTarget`, `resolveFocusKey`, `onDidChange`, `languageSupported`, `dispose` |
| `createCodeCanvas` | `onSelect`, `onOpen`, `onLayoutChange`, `confirmRearrange` | `load`, `update`, `focus`(`onSelect` 없이 선택), `getSelectedKey`, `getLayout`, `rearrange`, `destroy` |
| `createSourceEditor` | `value`, `fileName`(색 구분), `onChange`, `onCursorChange` | `getValue`, `setValue`, `setHighlight`, `reveal`, `cursorOffset`, `focus`, `destroy`, `view`(CodeMirror) |
| `createSplitView` | `direction`, `ratio`, `minSize`, `onResize` | `first`, `second`, `setDirection`, `setRatio`, `getHiddenPane`, `setHiddenPane`(`'first'`, `'second'`, `null`), `destroy` |

## 경로

경로는 `/`로 시작하는 POSIX 형식입니다(`/app/src/App.tsx`). `node_modules`, `dist`, `.git`, `target`, `bin`, `obj`, `.venv` 같은 폴더의 파일은 import 색인에서 빠집니다. `node_modules`의 패키지 import는 외부 import로 표시되고 열리지 않습니다.

## 스타일

클래스는 `meldrift-code`로 시작하고, 색과 글자 크기는 CSS 변수로 바꿀 수 있습니다(`style.css` 맨 위 참고).

## 개발

```sh
npm test            # 빌드 후 분석기·위치·프로젝트·캔버스 테스트 (node --test)
npm run playground  # http://127.0.0.1:4176
```

플레이그라운드는 엔진 레포 루트의 `npm run playground`에서 "코드 엔진" 탭으로도 열 수 있습니다. 폴더 열기, 파일 열기, 예제 프로젝트로 로컬 파일을 바로 확인합니다(파일은 브라우저 안에서만 바뀌고 디스크에 저장하지 않음).

## 라이선스

MIT
