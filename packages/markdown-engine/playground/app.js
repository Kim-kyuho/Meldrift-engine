import { createEditor } from '../dist/index.js';

const element = document.querySelector('#editor');
const count = document.querySelector('#character-count');
const status = document.querySelector('#status');
const example = `# 새로운 생각

이곳에 글을 써보세요. 마크다운을 입력하면 같은 자리에서 서식이 적용됩니다.

## 쓰는 데 집중하기

문장에 **강조**를 더하거나, *기울여* 표현할 수 있습니다. ~~지운 내용~~도 남길 수 있어요.

- 줄 앞에 하이픈과 공백을 입력하면 목록이 됩니다.
- 제목은 #과 공백으로 시작해 보세요.

> 생각이 이어지는 공간.

마음에 드는 문장을 지우고 바로 글을 시작해 보세요.
`;

function updateCount() {
  const markers = [...element.querySelectorAll('[data-meldrift-escape-caret]')]
    .filter(marker => marker.textContent.includes('\u200b')).length;
  const delimiterLength = [...element.querySelectorAll('[data-meldrift-delimiter]')]
    .reduce((total, delimiter) => total + delimiter.textContent.length, 0);
  const length = (element.innerText ?? element.textContent ?? '').length - markers - delimiterLength;
  count.textContent = `${length.toLocaleString('ko-KR')}자`;
}

const editor = createEditor(element, {
  content: example,
  onChange() {
    updateCount();
    status.textContent = '편집 중';
  },
});
updateCount();

document.querySelector('#reset-example').addEventListener('click', () => {
  editor.setMarkdown(example);
  updateCount();
  status.textContent = '예제를 불러왔습니다';
  element.focus();
});

document.querySelector('#copy-html').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(editor.getHTML());
    status.textContent = 'HTML을 복사했습니다';
  } catch {
    status.textContent = 'HTML을 복사하지 못했습니다';
  }
});

document.querySelectorAll('[data-command]').forEach((button) => {
  // Preserve the document selection while interacting with the toolbar.
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    const command = button.dataset.command;
    let value;
    if (command === 'link') {
      value = window.prompt('링크 주소를 입력하세요', 'https://');
      if (value === null) return;
    }
    if (!editor.exec(command, value)) status.textContent = '적용할 텍스트나 위치를 선택해 주세요';
  });
});
