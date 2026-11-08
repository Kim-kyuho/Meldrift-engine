# Meldrift Table Engine

Meldrift 테이블 카드에서 쓰는 표 편집 엔진입니다. React·Vue·TanStack Table 없이 TypeScript와 브라우저 표준 API만으로 동작하는 ESM 패키지이고, 런타임 의존성이 없습니다. 화면 편집기는 브라우저 DOM이 필요하며, 데이터 모델(Core)은 DOM 없이 Node.js에서도 쓸 수 있습니다.

- 셀 선택(클릭, 드래그, Shift+클릭)과 스프레드시트식 편집. 열 이름 행도 셀처럼 선택·복사·붙여넣기
- 행·열 추가, 삭제, 드래그 이동
- 열 너비·행 높이 드래그 조절과 저장
- Excel·Google Sheets와 복사·붙여넣기 (TSV, HTML 표)
- 한국어·일본어 IME 입력
- 한 페이지에 여러 표, `destroy()`로 정리

## 설치

```sh
npm install @meldrift/table-engine
```

```ts
import '@meldrift/table-engine/style.css';
```

## 사용법

```ts
import { createTable } from '@meldrift/table-engine';

const table = createTable(document.querySelector('#table')!, {
  source: savedSource,                      // 없으면 2×2 빈 표
  onChange: (source) => save(source),       // 표 안에서 바뀔 때마다
});

table.getSource();          // 현재 표 데이터 (저장용)
table.setSource(source);    // 밖에서 바꾼 데이터 넣기 (onChange는 부르지 않음)
table.setEditable(false);   // 읽기 전용
table.focus();              // 선택한 셀(없으면 첫 셀)에 포커스
table.destroy();            // 요소와 이벤트 핸들러 제거
```

표는 컨테이너의 높이를 채우고, 넘치면 그 안에서 스크롤됩니다. 컨테이너에 높이를 지정하세요.

### 옵션

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `source` | 2×2 빈 표 | 표 데이터 |
| `editable` | `true` | `false`면 값만 보여 줌 (Meldrift의 편집 모드가 아닐 때) |
| `layout` | `'fill'` | `fill`: 열 너비 비율로 컨테이너 너비를 나눔 (Meldrift 카드), `fixed`: 너비를 px로 사용 |
| `toolbar` | `true` | 위쪽의 Row·Column 버튼 표시 |
| `minColumnWidth` / `maxColumnWidth` | `80` / 없음 | 열 너비 범위 |
| `minRowHeight` | `37` | 행 최소 높이 |
| `labels` | 영어 | 버튼과 접근성 이름 (`addRow`, `addColumn`, `columnName`(열 이름을 편집할 때 입력칸 이름), `newColumn(n)` 등) |
| `buttonClassName` | | 툴바 버튼에 더할 클래스 |
| `onChange(source, change)` | | 저장할 데이터가 바뀔 때. `change.type`은 `cells`, `structure`, `column-name`, `column-width`, `row-height` |
| `onSelectionChange(selection)` | | 셀 선택이 바뀔 때 |

## 데이터 형식

기존 Meldrift 테이블 카드의 데이터를 그대로 씁니다. 행 높이(`height`)만 새로 추가됐고, 생략할 수 있습니다.

```ts
interface TableSource {
  columns: { id: string; name: string; width?: number }[];
  rows: { id: string; cells: Record<string, string>; height?: number }[];
}
```

- 행과 열의 순서는 배열 순서입니다. 셀은 열 `id`로 찾으므로 행·열을 옮겨도 값이 섞이지 않습니다.
- 바뀔 때마다 새 객체를 만들고, 바뀌지 않은 행은 그대로 둡니다. 객체가 같은지 비교해 변경 여부를 알 수 있습니다.
- 선택한 셀과 체크한 행은 저장하지 않는 화면 상태입니다.

함께 쓰는 함수:

```ts
import { parseTableSource, tableSourceToMarkdown, tableSourceToHTML, createDefaultTableSource } from '@meldrift/table-engine';

parseTableSource(JSON.parse(saved)); // 검사한 복사본, 잘못된 데이터면 null
tableSourceToMarkdown(source);       // GFM 표 (| 이스케이프, 셀 안 줄바꿈은 <br>)
tableSourceToHTML(source);           // 셀 글자를 이스케이프한 HTML 표
```

## 조작

| 동작 | 방법 |
| --- | --- |
| 셀 선택 | 클릭, 방향키, Tab / Shift+Tab, Home / End, Ctrl(⌘)+방향키 (끝으로) |
| 범위 선택 | 드래그, Shift+클릭, Shift+방향키, Ctrl(⌘)+A (열 이름 행 포함) |
| 열 이름 | 데이터 셀과 똑같이 다룸: 클릭으로 선택, 드래그·Shift+클릭으로 셀과 함께 범위 선택, 바로 입력·Enter·더블클릭으로 편집(한 줄), Delete로 지우기 |
| 편집 시작 | 바로 입력(값을 바꿈), Enter, F2, 더블클릭, 선택한 셀을 다시 클릭(터치에서는 다시 탭) |
| 편집 중 | Enter: 완료 후 아래로 · Tab: 완료 후 오른쪽으로 · Esc: 취소 · Shift+Enter / Alt+Enter: 셀 안 줄바꿈 |
| 지우기 | Delete / Backspace (선택 범위 전체) |
| 복사·잘라내기·붙여넣기 | Ctrl(⌘)+C / X / V |
| 열 이동 | 열 이름 왼쪽의 ⋮ 손잡이를 끌기 |
| 행 이동 | 체크박스 왼쪽의 ⋮ 손잡이(또는 체크박스 칸)를 끌기 |
| 열 너비 | 열 머리글 오른쪽 경계를 끌기. `fill`에서는 옆 열과 너비를 나눠 경계가 포인터를 따라감 |
| 행 높이 | 행 왼쪽 칸의 아래 경계를 끌기 |
| 행 삭제 | 체크박스로 고른 뒤 휴지통 버튼 (마지막 1행은 남음) |
| 열 삭제 | 열 이름 옆 × (마지막 1열은 남음) |

클릭과 드래그는 4px 이상 움직였는지로 구분하고, Pointer Events로 마우스와 터치를 함께 처리합니다. 보드처럼 표가 `transform: scale()`로 확대·축소돼 있어도 포인터 이동 거리를 맞춰 계산합니다. 터치에서는 셀을 끌면 스크롤되고, 탭하면 선택됩니다.

### 클립보드

- 복사하면 `text/plain`에 TSV, `text/html`에 HTML 표를 함께 넣습니다. 탭·줄바꿈·따옴표가 있는 값은 Excel 방식으로 따옴표로 감쌉니다.
- 붙여넣기는 HTML 표가 있으면 그것을, 없으면 TSV를 읽습니다. 표 범위를 넘으면 행과 열을 추가합니다. 값 하나를 붙여넣으면 선택한 범위 전체를 채웁니다. 전체 붙여넣기가 한 번의 변경으로 처리됩니다.
- 열 이름 행을 포함해 선택하면 열 이름도 함께 복사됩니다. 열 이름 셀에서 붙여넣으면 첫 줄이 열 이름이 되고, 나머지 줄이 아래 행을 채웁니다. 엑셀의 머리글 있는 표를 그대로 옮길 때 씁니다.
- 수식 계산과 서식은 옮기지 않고 셀 값만 옮깁니다.

### IME

한 개의 숨은 입력칸이 선택한 셀 위에서 기다리므로, 한국어·일본어 조합도 첫 글자부터 셀 안에서 이어집니다. 조합 중인 Enter·Esc와, Safari가 조합이 끝난 뒤에 보내는 일본어 확정 Enter(keyCode 229)로는 편집이 끝나거나 취소되지 않습니다.

## Core만 쓰기 (DOM 없이)

```ts
import { createTableModel, parseTSV, toTSV } from '@meldrift/table-engine/core';

const model = createTableModel(source);
model.subscribe((event) => console.log(event.type));
model.moveRow('row-3', 0);
model.paste({ row: 0, column: 0 }, parseTSV('a\tb\nc\td'));
model.getSource();
```

행·열 추가와 삭제, 이동, 크기 변경, 셀 값 변경, 붙여넣기, 선택을 모두 Core가 처리합니다. 열 이름 행은 행 번호 `-1`, 셀 참조에서는 행 id `TABLE_HEADER_ROW_ID`(빈 문자열)로 나타냅니다. 화면 편집기도 이 모델 위에서 동작하며 `table.model`로 접근할 수 있습니다.

## 스타일

모양은 Meldrift 테이블 카드를 따릅니다. 클래스는 모두 `meldrift-table`로 시작하고, 색과 크기는 CSS 변수로 바꿀 수 있습니다.

```css
:root {
  --meldrift-table-border: #e5e5e5;
  --meldrift-table-header: #f5f5f5;
  --meldrift-table-active: #0ea5e9;
  --meldrift-table-font-size: 14px;
}
```

변수 목록은 `style.css` 맨 위에 있습니다.

## React에서 쓰기

별도 어댑터 없이 쓸 수 있습니다.

```tsx
function TableGrid({ source, isEditing, onChange }) {
  const ref = useRef<HTMLDivElement>(null);
  const table = useRef<Table | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    table.current = createTable(ref.current!, { source, editable: isEditing, onChange: (next) => change.current(next) });
    return () => table.current?.destroy();
  }, []);
  useEffect(() => { table.current?.setEditable(isEditing); }, [isEditing]);
  useEffect(() => { table.current?.setSource(source); }, [source]); // 같은 객체면 무시

  return <div ref={ref} className="h-full" />;
}
```

## 개발

```sh
npm test            # 빌드 후 단위·DOM 테스트 (node --test, jsdom)
npm run playground  # http://127.0.0.1:4174
PLAYWRIGHT_CORE=/path/to/playwright-core node tests/browser/check.mjs  # Chromium·WebKit 확인
```

## 라이선스

MIT
