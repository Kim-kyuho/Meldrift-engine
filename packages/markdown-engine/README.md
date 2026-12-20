# Meldrift Markdown Engine

Meldrift에서 사용할 수 있는 독립적인 편집 엔진과 Markdown → HTML 컴파일러입니다. Tiptap이나 런타임 라이브러리에 의존하지 않는 ESM 패키지입니다. 편집기는 브라우저 DOM이 필요하며, 컴파일러는 브라우저와 Node.js에서 사용할 수 있습니다.

## 설치

```sh
npm install @meldrift/markdown-engine
```

## 스타일

```ts
import '@meldrift/markdown-engine/style.css';
```

편집기 요소와 컴파일된 HTML을 보여주는 요소에 `meldrift-markdown` 클래스를 붙이면 Typora GitHub 테마 기준의 문서 스타일(제목, 문단 간격, 목록, 인용문, 코드, 형광펜, 알림 블록, 목차, 각주)과 편집 표시(서식 기호 색, Shift+Enter 줄, 코드 언어 입력칸)가 적용됩니다. 페이지 너비·여백과 글꼴 크기는 정하지 않으므로 쓰는 쪽에서 지정합니다. 글꼴 파일은 포함하지 않으며, Open Sans가 없으면 Helvetica Neue 등으로 표시됩니다.

색과 글꼴은 `:root` 또는 `.meldrift-markdown`에서 CSS 변수로 바꿀 수 있습니다. 코드 언어 입력칸은 `document.body`에 있으므로 그 모양에 쓰이는 변수는 `:root`에서 지정합니다.

```css
:root {
  --meldrift-font-family: "Pretendard", sans-serif;
  --meldrift-monospace: "JetBrains Mono", monospace;
  --meldrift-text-color: #222;
  --meldrift-syntax-color: #bbb;
}
```

변수 목록은 `style.css` 맨 위에 있습니다.

## 편집기

```ts
import { createEditor } from '@meldrift/markdown-engine';

const editor = createEditor(document.querySelector('#editor')!, {
  content: '# 안녕하세요',
  onChange: (html) => console.log(html),
});

editor.getHTML();                 // 현재 편집된 HTML (저장용)
editor.setMarkdown('## 새 문서'); // Markdown을 편집 가능한 문서로 불러오기
editor.getMarkdown();             // 현재 편집된 Markdown (저장용)
editor.setHTML(savedHTML);        // 저장해 둔 HTML을 다시 편집하기
editor.exec('bold');              // 단축키와 같은 서식 명령 (아래 표의 명령 이름)
editor.destroy();                 // 이벤트 핸들러 제거
```

### 단축키

Typora와 같은 단축키이고, 맥의 취소선, 제목 단계, 블록(인용문·목록·코드 블록) 단축키만 Control 조합입니다. 맥(아이패드 포함)과 그 밖의 환경에서 키가 다르며, 입력 언어와 상관없이 키 위치로 인식합니다(한글 입력 중에도 ⌘B). 서식 단축키는 한 번 더 누르면 서식이 꺼집니다. 선택한 글자가 없으면 커서가 있는 단어에 적용하고, 단어도 없으면 빈 서식을 만들어 기호(`** **`)를 보여 주고 입력을 기다립니다.

| 기능 | 맥 | Windows·Linux | `exec` 명령 |
| --- | --- | --- | --- |
| 굵게 | ⌘B | Ctrl+B | `bold` |
| 기울임 | ⌘I | Ctrl+I | `italic` |
| 밑줄 | ⌘U | Ctrl+U | `underline` |
| 취소선 | ⌃T | Alt+Shift+5 | `strikeThrough` |
| 인라인 코드 | ⌃\` 또는 ⌘⇧\` | Ctrl+Shift+\` | `code` |
| 형광펜 (Typora에 없음) | ⌘⇧H | Ctrl+Shift+H | `highlight` |
| 링크 | ⌘K | Ctrl+K | `link` |
| 서식 지우기 | ⌘\ | Ctrl+\ | `clearFormat` |
| 제목 1~6 / 문단 | ⌃1~6 / ⌃0 (또는 ⌘⌥1~6, ⌘1~6) | Ctrl+Alt+1~6 / Ctrl+Alt+0 (또는 Ctrl+1~6) | `h1`~`h6` / `p` |
| 제목 한 단계 크게 / 작게 | ⌃W / ⌃E | Ctrl+= / Ctrl+- | `headingUp` / `headingDown` |
| 인용문 | ⌃Q | Ctrl+Shift+Q | `blockquote` |
| 번호 목록 | ⌃O | Ctrl+Shift+[ | `insertOrderedList` |
| 글머리 목록 | ⌃U | Ctrl+Shift+] | `insertUnorderedList` |
| 할 일 목록 | ⌃X | Ctrl+Shift+X | `taskList` |
| 코드 블록 | ⌃C | Ctrl+Shift+K | `codeBlock` |
| 구분선 | ⌘⌥- | Ctrl+Shift+- | `hr` |
| 목록 들여쓰기 / 내어쓰기 | ⌘] / ⌘[ (목록에서 Tab / Shift+Tab) | Ctrl+] / Ctrl+[ | `indent` / `outdent` |
| 되돌리기 / 다시 실행 | ⌘Z / ⌘⇧Z | Ctrl+Z / Ctrl+Shift+Z | |

- 같은 제목 단축키를 다시 누르면 문단이 되고, 목록·인용문·코드 블록 단축키도 다시 누르면 풀립니다.
- 링크 단축키는 선택한 글자(또는 단어)를 `[글자](`로 감싸고 커서를 주소 자리에 둡니다. 주소와 `)`를 입력하면 링크가 됩니다. 링크 안에서 누르면 링크를 풉니다.
- 코드 블록 안에서는 글자 서식 단축키가 동작하지 않습니다.
- 브라우저가 먼저 가져가는 단축키는 쓸 수 없습니다. Chrome·Safari는 ⌘1~9(Windows는 Ctrl+1~9)로 탭을 바꾸므로 제목은 맥에서 ⌃1~6, Windows에서 Ctrl+Alt+1~6을 쓰세요. macOS에서 "데스크톱 N으로 전환"(⌃숫자) 단축키를 켜 두었다면 ⌘⌥1~6을 쓰세요. ⌘1~6은 키가 페이지에 전달되는 환경(데스크톱 앱으로 감싼 경우 등)에서만 동작합니다. Windows Chrome의 Ctrl+Shift+Q(브라우저 종료)도 브라우저가 먼저 처리합니다.

### Markdown·HTML로 저장하고 다시 불러오기

Markdown과 HTML 모두로 불러오고 저장할 수 있습니다. 불러오기는 `setMarkdown(markdown)`·`setHTML(html)`(또는 `content`·`html` 옵션), 저장은 `getMarkdown()`·`getHTML()`입니다.

`getMarkdown()`은 각 서식을 입력한 문법 그대로 씁니다. `__굵게__`, `***둘다***`, `<https://…>`처럼 쓴 서식은 그 문법으로 저장되고, `setMarkdown`으로 다시 불러와도 커서를 두면 같은 문법이 회색으로 보입니다. 본문의 `*`, `#`처럼 Markdown 기호로 해석될 글자는 `\*`처럼 이스케이프합니다. Shift+Enter 줄바꿈은 줄 끝의 `\`로, 내용 없는 문단과 문단 끝의 빈 줄은 `<br>`로 씁니다. 참조 링크는 일반 링크로, 각주는 등장 순서의 번호로 저장됩니다.

직접 입력할 수 있는 HTML은 Markdown에 문법이 없는 서식(`<u>`, `<span style>`, `<small>`, `<sup>`, `<sub>`, `<kbd>`, `<ruby>`, `<br>`)뿐입니다. `<strong>`처럼 Markdown 문법이 있는 서식의 태그는 글자로 남습니다.

`getHTML()`의 결과를 저장해 두었다가 `setHTML(html)` 또는 `createEditor(element, { html })`로 다시 불러와 편집할 수 있습니다. 불러온 서식에 커서를 두면 `<strong>` 대신 `**`처럼 Markdown 기호가 표시됩니다. Markdown에 대응 문법이 없는 `<u>`, `<span style>`, `<kbd>` 등은 HTML 태그로 표시됩니다. `content` 옵션은 Markdown이며, `html`을 함께 주면 `html`을 사용합니다.

불러오는 HTML은 편집기가 만드는 요소와 속성만 남깁니다. 모르는 태그는 글자만 남기고, `<script>`·`<style>`·`<img>`·`<iframe>` 등은 내용째 지우며, 이벤트 속성과 `javascript:` 링크도 지웁니다. 다른 편집기에서 저장한 HTML도 불러올 수 있도록 다음처럼 맞춥니다.

- Tiptap 형식: `<li><p>글</p></li>`는 `<li>글</li>`로, 한 항목 안의 여러 문단은 줄바꿈으로 바꿉니다. 링크의 `target`·`rel`과 형광펜의 색 속성은 지웁니다. 형광펜 색은 CSS 변수 `--meldrift-highlight`로 지정합니다.
- `<b>`·`<i>`·`<s>`·`<strike>`는 `<strong>`·`<em>`·`<del>`로, `<div>`는 문단으로, 블록 밖의 글자는 문단으로 감쌉니다. 빈 문단은 커서를 둘 수 있는 빈 줄이 됩니다.
- 코드 블록은 구문 강조용 태그를 지우고 글자와 `language-*` 클래스만 남깁니다.

`getHTML()`은 편집용 표시(서식 기호, Shift+Enter 줄의 보조 요소, `contenteditable` 속성)를 뺀 HTML을 반환하며, Shift+Enter 줄은 일반 `<br>`로 저장됩니다.

편집기에서 줄의 시작에 `#`, `>`, `-`, `1.`과 공백을 입력하면 제목, 인용문 또는 목록으로 바뀝니다. 제목의 맨 앞에 `##`처럼 다른 개수의 `#`과 공백을 입력하면 제목 단계가 바뀝니다. 목록 항목에서 `[ ]`와 공백으로 작업 목록을 만들 수 있습니다. 굵게·기울임·취소선·하이라이트·인라인 코드·첨자·링크, 지원되는 이모지와 HTML 텍스트 서식은 닫는 기호를 입력하면 변환됩니다. `[toc]`를 입력하면 목차가 생성되고 제목 수정에 따라 갱신됩니다. 인용문에서 `[!NOTE]` 등 알림 종류를 입력하고 Enter를 누르면 알림 블록이 됩니다. 줄에서 ` ``` ` 또는 `---`을 입력하고 Enter를 누르면 코드 블록이나 구분선이 됩니다. 이 블록 규칙들은 Shift+Enter로 바꾼 줄에서도 동작하며, 그 줄만 블록이 되고 앞뒤 줄은 각각 문단으로 남습니다. 한글 조합 중에는 변환을 보류합니다. 마지막 글자를 조합하던 중 Enter를 눌러 브라우저가 조합 종료를 알리지 않아도, 다음 입력부터 변환이 다시 동작합니다. Safari(WebKit)는 조합 중인 글자를 지우고 다시 넣을 때 블록의 글자가 모두 지워지면 제목·인용문·목록 항목을 일반 문단으로 바꾸고 `<b>`로 굵기를 남기므로, 빈 블록에서 조합을 시작하면 보이지 않는 보호 문자를 앞에 두었다가 조합이 끝나면 지웁니다. 붙여넣기는 편집기가 표시하는 서식(문단, 제목, 목록, 굵게, 링크 등)이 든 HTML이면 `setHTML`과 같은 정리를 거쳐 서식으로 넣고, 그 밖에는 일반 텍스트로 넣습니다. `getHTML()` 결과처럼 HTML 소스를 글자로 복사한 경우도 서식으로 넣습니다. 코드 블록 안과, 색깔 `<span>`만 있는 다른 편집기의 코드 복사는 일반 텍스트로 넣습니다.

글자 서식 안에서 `Esc`를 누르면 현재 위치부터 일반 글자를 입력할 수 있습니다. 커서 뒤에 있던 글자의 서식은 유지하며, 제목과 같은 문단 서식은 바뀌지 않습니다.

서식이 적용된 글자 안이나 앞뒤 끝에 커서가 있으면 해당 Markdown 기호를 회색으로 표시하고, 커서가 기호의 바깥 끝을 벗어나면 숨깁니다. 예를 들어 `==안녕==`을 입력하면 형광펜과 `==`가 함께 보이고, 화살표로 이동할 때 `==`의 각 글자 위치를 건너뛰지 않습니다. 기호의 안쪽 끝에서 입력한 글자는 서식 안에, 바깥 끝에서 입력한 글자는 서식 밖에 들어가며 한글 조합 입력도 같습니다. 기호 중간을 수정하거나 기호 바로 옆에서 Backspace·Delete로 기호를 지우면 서식이 풀리고 원문 텍스트가 됩니다. 인용문, 알림 블록과 코드 블록에서는 기호를 표시하지 않습니다. 표시용 기호는 내보낸 HTML에 포함되지 않습니다. 입력 중 변환한 서식은 실제로 입력한 기호(`__굵게__`의 `__` 등)를 보여주고, 불러온 문서에서는 대표 문법(`**`)을 보여줍니다. 기호 표시는 `[data-meldrift-delimiter]` 요소이며, 기본 스타일에 색이 정해져 있습니다.

일반 문단에서 `Enter`는 새 문단을 만들고, `Shift+Enter`는 같은 문단 안에서 줄을 바꿉니다. 브라우저가 새 문단을 `div`로 만들면 `p`로 바꾸며, 서식 바로 뒤에서 Enter로 만든 빈 문단은 서식 없이 시작합니다. Backspace·Delete로 문단을 합치거나 입력할 때 브라우저가 이전 모양을 유지하려고 새로 붙이는 `<span style>`, `<font>`, `<b>`, `<i>`, `<u>`, `<strike>`와 `style` 속성은 제거합니다. 서식 안에서 Enter로 나눌 때 생기는 같은 서식의 복사본은 유지합니다. 문서에 이미 있던 스타일은 유지합니다. 인용구와 코드 블록에서는 `Enter` 또는 `Shift+Enter`로 같은 블록 안에 줄을 추가합니다. 목록 항목에서 `Shift+Enter`는 새 항목을 만들지 않고 같은 항목의 본문 열에서 줄을 바꿉니다. 목록 항목 맨 앞의 Backspace는 Typora와 같습니다. 앞 항목이 비어 있으면 그 항목을 지우고, 아니면 항목의 글을 앞 항목(중첩 목록의 첫 항목이면 부모 항목) 끝의 새 줄로 옮겨 번호·글머리표 없이 본문 열에 둡니다. 그 줄 맨 앞에서 다시 누르면 앞 글에 이어 붙습니다. 맨 바깥 목록의 첫 항목은 문단이 됩니다. 일본어 등 입력기의 변환을 확정하는 Enter는 줄을 추가하지 않습니다. Safari는 이 Enter를 조합 종료 뒤에 보내므로, 입력기가 처리한 키(`keyCode` 229)와 조합 종료 직후의 Enter는 편집 명령으로 처리하지 않습니다. `Esc`를 누르거나 마지막 줄에서 아래쪽 화살표를 누르면 블록을 그대로 두고 그 아래 일반 문단으로 이동합니다.

코드 블록 안에 커서가 있으면 블록 오른쪽 아래에 언어 입력칸이 나타납니다. 입력하면 언어 목록을 걸러 보여주며, 화살표와 Enter 또는 클릭으로 고르고 `Esc`로 취소합니다. 목록에 없는 이름도 그대로 쓸 수 있고, 비우면 언어를 지웁니다. 고른 언어는 `<code class="language-이름">`으로 저장되어 Markdown의 ` ```이름 `과 같습니다. 입력칸은 편집 영역 밖(`document.body`)에 떠 있으므로 내보낸 HTML에 포함되지 않으며, 모양은 기본 스타일에 있으며, 바꾸려면 `[data-meldrift-code-language]`와 `[data-meldrift-code-language-list]`에 CSS를 지정합니다. 제안 목록은 `createEditor(element, { codeLanguages: [...] })`로 바꿀 수 있고, 기본 목록은 `codeLanguages`로 가져올 수 있습니다. 구문 강조는 하지 않습니다.

이 편집기는 초기 버전입니다. 모든 Markdown 문법을 입력 즉시 변환하지 않으며, 복잡한 중첩 편집과 실행 취소의 브라우저별 동작은 아직 추가 검증이 필요합니다. Tiptap의 모든 편집 기능은 포함하지 않습니다.

## 컴파일러

```ts
import { compileMarkdown } from '@meldrift/markdown-engine';

const html = compileMarkdown('# 안녕하세요\n\n**Meldrift**입니다.');
// <h1 id="안녕하세요">안녕하세요</h1>\n<p><strong>Meldrift</strong>입니다.</p>
```

표 셀처럼 한 줄 안의 서식만 필요하면 `compileInlineMarkdown`을 씁니다. 굵게·링크·인라인 코드 등 인라인 문법만 HTML로 바꾸고, 제목·목록 같은 블록 문법은 글자로 남기며, 문단(`<p>`)으로 감싸지 않습니다. HTML 이스케이프와 링크 주소 검사는 `compileMarkdown`과 같습니다.

```ts
import { compileInlineMarkdown } from '@meldrift/markdown-engine';

compileInlineMarkdown('# **굵게** `코드`');
// # <strong>굵게</strong> <code>코드</code>
```

## 개발

```sh
npm install
npm test
npm run build
```

빌드 결과와 TypeScript 선언 파일은 `dist/`에 생성됩니다. `compileMarkdown(markdown: string): string`은 HTML 문서 전체가 아닌 HTML 조각을 반환합니다.

### 테스트 페이지

```sh
npm run playground
```

터미널에 표시되는 `http://127.0.0.1:4173`에서 문서를 직접 편집하고 입력 중 서식 변환을 시험할 수 있습니다. 이 명령은 시작할 때 엔진을 빌드합니다. 엔진 소스 수정 후에는 명령을 다시 실행해 주세요. 다른 포트를 사용하려면 `PORT=포트번호 npm run playground`를 실행하세요.

테스트 페이지의 문서 영역은 Typora의 GitHub 테마와 Typora 기본 스타일을 따릅니다. 본문 줄 높이는 `1.6`이고, Enter로 나눈 문단 사이에는 `0.8em` 여백이 있으며, Shift+Enter로 바꾼 줄에는 추가 여백이 없습니다. 영문 글꼴인 Open Sans는 `playground/github/`에 포함되어 있습니다. 편집 중에는 Shift+Enter 줄에 `data-meldrift-soft-break`, `data-meldrift-soft-gap`, `data-meldrift-soft-caret` 속성을 표시하며, `getHTML()` 결과에서는 일반 `<br>`로 바뀝니다. 기본 스타일은 `[data-meldrift-soft-gap]`을 숨겨 Shift+Enter 줄에 추가 여백이 없게 합니다.

## 컴파일러 지원 범위

- ATX 및 setext 제목, 문단, 구분선, 인용문
- 순서 있는 목록과 없는 목록, 중첩 목록, 작업 목록
- 펜스 및 들여쓰기 코드 블록, 인라인 코드
- 굵게, 기울임, 굵게와 기울임, 취소선, `==하이라이트==`, `~아래 첨자~`, `^위 첨자^`, 백슬래시 이스케이프
- 인라인 링크와 제목, 자동 링크, 참조 링크, 제목 앵커 및 `[toc]` 목차
- 각주와 반복 참조에 대한 역링크, NOTE·TIP·IMPORTANT·WARNING·CAUTION 알림 블록
- 공백 두 개 또는 백슬래시를 이용한 줄바꿈과 `<br>`
- `:smile:`, `:heart:`, `:+1:` 등 약 40개의 이모지 단축 코드. 알 수 없는 코드는 원문으로 유지
- `<u>`, `<small>`, `<sup>`, `<sub>`, `<kbd>`, `<ruby>`, `<rt>` 및 제한된 스타일의 `<span>`

표와 이미지는 별도 카드용으로 남겨두며, 머메이드는 실행하지 않습니다. 이 버전은 CommonMark나 GFM 전체를 구현하지 않습니다. HTML 엔티티 해석과 일부 복잡한 중첩 강조는 지원하지 않습니다. 위에 명시된 HTML 태그만 허용하며, `<span>`에는 검증된 색상·배경색·글자 크기만 허용합니다. 그 외의 HTML은 텍스트로 이스케이프됩니다. 링크에는 상대 주소와 `http`, `https`, `mailto`, `tel` 스킴만 허용합니다.

참조 링크와 각주는 `compileMarkdown` 또는 편집기의 `setMarkdown`으로 문서를 불러올 때 변환됩니다. 편집 중 이 두 문법의 자동 갱신은 아직 지원하지 않습니다.

