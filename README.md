# Meldrift Engine

Meldrift에서 쓰는 편집 엔진을 모은 저장소입니다. 패키지마다 따로 설치하고 따로 배포합니다.

| 패키지 | 폴더 | 설명 |
| --- | --- | --- |
| [`@meldrift/markdown-engine`](packages/markdown-engine) | `packages/markdown-engine` | Typora 방식의 Markdown 편집기와 Markdown → HTML 컴파일러 |
| [`@meldrift/table-engine`](packages/table-engine) | `packages/table-engine` | 스프레드시트 방식의 표 편집기 (테이블 카드) |
| [`@meldrift/diagram-engine`](packages/diagram-engine) | `packages/diagram-engine` | Mermaid 다이어그램 편집기와 렌더러 (다이어그램 카드) |

```sh
npm install @meldrift/markdown-engine
npm install @meldrift/table-engine
npm install @meldrift/diagram-engine
```

## 개발

```sh
npm install   # 루트에서 한 번 (npm workspaces)
npm test      # 두 패키지 모두 빌드하고 테스트
npm test -w @meldrift/table-engine
npm run playground   # http://127.0.0.1:4170 (탭으로 두 엔진 확인)
```

## 배포

루트에서 패키지를 지정해 따로 배포합니다. `prepublishOnly`가 그 패키지의 테스트를 먼저 돌립니다.

```sh
npm publish -w @meldrift/markdown-engine
npm publish -w @meldrift/table-engine
npm publish -w @meldrift/diagram-engine
```

## 라이선스

MIT
