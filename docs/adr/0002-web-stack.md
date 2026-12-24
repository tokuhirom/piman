# 0002 TypeScript、Preact、Viteで作り、pnpmで管理する

- 状態: 採用
- 日付: 2026-12-25

## 背景

同じHTMLのUIを、GitHub Pagesとアプリ版の両方で使う。

## 決定

- 言語はTypeScript、UIはPreact、ビルドはVite、パッケージ管理はpnpmとする。
- 単体テストはVitest、ブラウザでのテストはPlaywrightとする。
- アウトライナーとMarkdownの読み書きは、既存の部品を使わずに作る。
- GitHub ActionsからGitHub Pagesに公開する。

## 影響

- 実行時の依存はPreactだけになり、出力は静的ファイルだけで済む。
- アプリの包み方（Tauri、httpdなど）はまだ決めていない。どれを選んでも、このUIをそのまま使える。
