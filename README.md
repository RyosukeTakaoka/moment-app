# Moment

離れた2人が上下2分割のリアルタイム映像で「一緒に撮った1枚」を残す共同SNS（iOS / SwiftUI）。

## ドキュメント

設計ドキュメントは [docs/](docs/) 配下。実装前に必ず番号順に読むこと。

| ファイル | 内容 | 状態 |
|---|---|---|
| [00_architecture.md](docs/00_architecture.md) | 全体アーキテクチャ・MVVM・ターゲット分割・決定事項ログ | 確定 |
| [01_tech_stack.md](docs/01_tech_stack.md) | 技術選定(リアルタイム映像の比較・推奨含む) | 確定 |
| [02_data_model.md](docs/02_data_model.md) | Firestore/Storage設計・セキュリティルール方針 | 確定 |
| [03_screens.md](docs/03_screens.md) | 画面一覧・遷移・ViewModel責務 | 確定 |
| [04_appclip.md](docs/04_appclip.md) | App Clip構成・AASA・URL設計 | 確定 |
| [05_features_phasing.md](docs/05_features_phasing.md) | MVP定義とフェーズ分け | 確定 |
| [06_implementation_roadmap.md](docs/06_implementation_roadmap.md) | 実装タスクの番号付きリスト(T-01〜T-31) | 確定 |
| [99_product_spec.md](docs/99_product_spec.md) | 元の企画仕様書(原文) | 確定 |

実装は [06_implementation_roadmap.md](docs/06_implementation_roadmap.md) のタスクを番号順に進めること。
Firebase側の雛形(`firebase.json` / `firestore.rules` / `storage.rules` / `functions/` / `public/`)は
配備済み。`.firebaserc` のプロジェクトIDと AASA の `TEAMID.com.example.*` はT-01/T-02で実値に置換する。

## 開発環境

- Xcode 16+ / Swift 6 / iOS 17.0+
- 依存管理は Swift Package Manager のみ
- バックエンド: Firebase（Auth / Firestore / Storage / Functions / Hosting / Messaging）
