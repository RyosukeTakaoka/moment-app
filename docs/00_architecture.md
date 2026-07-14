# 00. 全体アーキテクチャ

対象読者: このドキュメント群を読んで実装を進める実装者（AIモデルを含む）。
本書は「どこに何を書くか」を迷わないための最上位の取り決めを定義する。
個別の技術選定は `01_tech_stack.md`、データ構造は `02_data_model.md` を参照。

---

## 1. プロダクト要点（設計に効く事実だけ）

- 離れた2人が上下2分割のリアルタイム映像を見ながら、同じ瞬間に撮影した「共同Moment（1枚）」を残すSNS。
- 投稿は個人ではなく「A × B」のペア単位。**双方が投稿ボタンを押して初めて公開**される。
- 公開範囲は3段階: 2人だけ / フォロワー / 全体。
- App Clipにより、未インストールの相手も招待リンクから即参加できる。
- 後続フェーズ: ランダム通知、グループMoment（3人以上・課金）、プロプラン、広告。

この仕様から導かれる設計上の最重要制約:

| 制約 | 設計への影響 |
|---|---|
| リアルタイム映像（1:1、将来3+人） | RTC層を抽象化し、SFUベースのサービスを採用（01参照） |
| 「1枚」は両者の映像の合成 | 映像ストリームのスクショではなく、**各端末がローカルで高解像度撮影→アップロード→合成**する設計にする |
| 双方承認で公開 | クライアントを信用しない。承認状態の集約と公開確定はCloud Functionsで行う（02参照） |
| App Clipで参加 | 共有コードをSwift Packageに分離し、App Clipは必要最小限のみリンク（サイズ制限対策） |
| 未インストールユーザーの参加 | Firebase匿名認証 + 招待トークンで参加し、本アプリ移行時にアカウントリンク |

---

## 2. 全体アーキテクチャ図

```
┌─────────────────────────────── iOS ────────────────────────────────┐
│                                                                     │
│  ┌──────────────── Moment (メインアプリ) ────────────────┐           │
│  │  View (SwiftUI)                                       │           │
│  │    ↕ 観測 (@Observable)                                │           │
│  │  ViewModel (@MainActor)                               │           │
│  │    ↕ async/await ・ AsyncStream                        │           │
│  └───────────────────────┬───────────────────────────────┘           │
│  ┌────────── MomentClip (App Clip) ──────────┐                       │
│  │  Clip用View / ViewModel（撮影参加に特化）    │                       │
│  └───────────────────────┬───────────────────┘                       │
│                          │ 両ターゲットが共通利用                       │
│  ┌───────────────────────▼───────────────────────────────┐           │
│  │  MomentKit (ローカルSwift Package = 共有コード)          │           │
│  │                                                        │           │
│  │  MomentCore     … ドメインモデル・純ロジック（依存ゼロ）    │           │
│  │  MomentData     … リポジトリ実装(Firestore/Storage/Auth) │           │
│  │  MomentRTC      … 映像接続の抽象化 + LiveKit実装          │           │
│  │  MomentCapture  … AVFoundation撮影・カウントダウン・合成   │           │
│  │  MomentUI       … 共有UIコンポーネント（分割プレビュー等）   │           │
│  └───────┬───────────────────────┬───────────────────────┘           │
└──────────┼───────────────────────┼───────────────────────────────────┘
           │                       │
   ┌───────▼────────┐      ┌───────▼────────┐
   │ Firebase       │      │ RTCサービス     │
   │  Auth          │      │ (LiveKit Cloud │
   │  Firestore     │      │  ※01で比較)    │
   │  Storage       │      └────────────────┘
   │  Functions     │
   │  Messaging     │
   │  Hosting(AASA) │
   └────────────────┘
```

サーバーサイドはFirebaseに集約する。自前サーバーは持たない。
Cloud Functionsが担う責務: 公開確定（双方承認の判定）、招待トークン発行/検証、
RTCルームのアクセストークン発行、通知送信（ランダム通知含む）、フィードのファンアウト。

---

## 3. 採用パターン: MVVM + Repository

### 3.1 レイヤー構成と責務

| レイヤー | 置き場所 | 責務 | してはいけないこと |
|---|---|---|---|
| View | 各ターゲットの `Features/` | 表示とユーザー入力のViewModelへの委譲 | Firebase/RTC SDKのimport、業務ロジック |
| ViewModel | 各ターゲットの `Features/` | 画面状態の保持、Repositoryの呼び出し、表示用の変換 | SDK型（`DocumentSnapshot`等）を公開プロパティに出すこと |
| Repository / Service | `MomentData` / `MomentRTC` | Firebase・RTCへのアクセス。ドメインモデルへの変換 | 画面遷移やUI状態の知識 |
| ドメインモデル | `MomentCore` | `Moment` `UserProfile` 等の値型と純粋ロジック | いかなるSDKへの依存 |

### 3.2 なぜMVVMか

- SwiftUIの `@Observable`（iOS 17+）と自然に噛み合い、ボイラープレートが最少。
- 個人開発でTCA等のフレームワーク学習・保守コストを払う理由がない。
- Repositoryをprotocolにすることで、Firebase Emulator/モックに差し替えたテストが可能。
- App Clipとメインアプリで**ViewModelより下の層をすべて共有**でき、Clip側の実装量が最小になる。

### 3.3 規約（実装者はこれに従うこと）

- ViewModelは `@MainActor @Observable final class XxxViewModel` とする。
- 非同期処理はすべて `async/await`。コールバック・Combineは新規に導入しない。
- Firestoreのリアルタイム監視は、Repositoryが `AsyncStream<T>`（またはAsyncSequence）に変換して返す。
- Swift 6の strict concurrency を有効にする。`MomentCore` のモデルはすべて `Sendable` な `struct`。
- Repositoryはprotocol定義（`MomentCore` または `MomentData` 内）+ 実装クラスのペアで作る。
  例: `protocol MomentRepositoryProtocol` / `final class FirestoreMomentRepository`。

### 3.4 依存性注入（DI）

DIライブラリは使わない。以下の単純な方式で統一する。

```swift
// MomentData
@MainActor
final class AppContainer {
    let authService: AuthServiceProtocol
    let userRepository: UserRepositoryProtocol
    let momentRepository: MomentRepositoryProtocol
    let sessionRepository: CaptureSessionRepositoryProtocol
    let rtcService: RTCServiceProtocol
    // init()で本番実装を組み立てる。テスト/プレビュー用のinitも用意する。
}
```

- アプリ起動時に `AppContainer` を1つ生成し、SwiftUIの `Environment` で配布する。
- ViewModelはViewの `init` で必要なRepositoryを受け取る（ContainerごとViewModelに渡さない）。

### 3.5 ナビゲーション

- ルートは `TabView`（ホーム / 撮影 / プロフィール）。
- 各タブ内は `NavigationStack(path:)` + 画面を表す `enum Route`（`Hashable`）で管理。
- 撮影フロー（相手選択→待機→接続→撮影→確認）は1つの `fullScreenCover` 内の
  ステートマシン（`CaptureFlowViewModel` が `enum Phase` を持つ）として実装する。
  ※ 撮影中の遷移はプッシュ遷移ではなく状態の差し替えで表現する。詳細は `03_screens.md`。

---

## 4. ターゲット分割と共有コード方針

### 4.1 ターゲット構成

| ターゲット | Bundle ID（案） | 役割 |
|---|---|---|
| Moment | `com.<org>.moment` | メインアプリ |
| MomentClip | `com.<org>.moment.Clip` | App Clip。招待リンクからの参加体験のみ |
| MomentTests / MomentKitTests | – | ユニットテスト |

共有コードはフレームワークターゲットではなく**リポジトリ内ローカルSwift Package（`MomentKit/`）**にする。
理由: (1) ターゲット設定より依存関係が明示的、(2) App Clipに必要なライブラリだけを
選択的にリンクでき、サイズ制限（デジタル呼び出しで50MB / iOS 17+）を守りやすい、
(3) テストがパッケージ単体で高速に回る。

### 4.2 MomentKit内のライブラリ分割と依存方向

```
MomentCore ←── MomentData      (Firebase依存はここだけ)
    ↑     ←── MomentRTC       (LiveKit依存はここだけ)
    ↑     ←── MomentCapture   (AVFoundation)
    ↑     ←── MomentUI        (SwiftUIコンポーネント)
```

- `MomentCore` は他のどのモジュールにも依存しない（Foundationのみ）。
- メインアプリは全モジュールをリンク。**App Clipがリンクするのは
  `MomentCore` / `MomentRTC` / `MomentCapture` / `MomentUI` と、
  `MomentData` のうちClipに必要な最小限**（詳細は `04_appclip.md`）。
- App ClipでのFirestore SDK同梱はサイズ次第で見直す。代替として
  Cloud Functions（HTTPS callable）経由でのアクセスに寄せる選択肢を残す。
  この判断は実装フェーズ最初のサイズ計測タスクで確定する（`06_implementation_roadmap.md`）。

### 4.3 App Clipとメインアプリの共有データ

- App Group（`group.com.<org>.moment`）を両ターゲットに設定。
- App Clipで作成した匿名認証情報・撮影済みMoment IDをApp Group経由で本アプリに引き継ぐ
  （`ASAuthorizationController`によるアカウント作成後にFirebase Authのアカウントリンクを実行）。

---

## 5. リポジトリ構成（確定案）

```
Moment/                          ← リポジトリルート（= このフォルダ）
├── docs/                        ← 設計ドキュメント（本ドキュメント群）
├── Moment.xcodeproj
├── Moment/                      ← メインアプリターゲット
│   ├── App/                     ← @main、AppContainer組み立て、AppDelegate(通知)
│   ├── Features/
│   │   ├── Auth/                ← サインイン、ユーザー名登録
│   │   ├── Home/                ← 友達フィード / 発見フィード
│   │   ├── Capture/             ← 撮影フロー一式（相手選択/待機/接続/確認）
│   │   ├── MomentDetail/        ← Moment詳細・公開範囲変更・削除
│   │   ├── Profile/             ← プロフィール、アルバム、設定
│   │   └── Friends/             ← 友達検索、QR、クイック招待管理
│   ├── Resources/               ← Assets.xcassets、Localizable
│   └── Supporting/              ← Info.plist、Moment.entitlements
├── MomentClip/                  ← App Clipターゲット
│   ├── App/
│   ├── Features/
│   │   ├── ClipJoin/            ← 招待確認・参加
│   │   └── ClipCapture/         ← 簡易撮影（Capture流用の薄いラッパ）
│   └── Supporting/
├── MomentKit/                   ← ローカルSwift Package（共有コード）
│   ├── Package.swift
│   ├── Sources/
│   │   ├── MomentCore/          ← Models/ Errors/ Validation/
│   │   ├── MomentData/          ← Repositories/ Services/ Firebase/
│   │   ├── MomentRTC/           ← RTCServiceProtocol + LiveKitRTCService
│   │   ├── MomentCapture/       ← CameraController/ CountdownSync/ Compositor
│   │   └── MomentUI/            ← SplitPreviewView 等の共有View
│   └── Tests/
├── functions/                   ← Cloud Functions (TypeScript)
│   └── src/                     ← publishMoment / issueInvite / rtcToken / notify
├── firestore.rules
├── firestore.indexes.json
├── storage.rules
├── firebase.json                ← Hosting(AASA配信) / Emulator設定含む
├── public/                      ← Firebase Hosting: .well-known/apple-app-site-association
├── .gitignore
└── README.md
```

命名規約: View は `XxxView`、ViewModel は `XxxViewModel`、Repositoryは `XxxRepository(Protocol)`。
1ファイル1型を原則とし、ファイル名 = 型名。

---

## 6. 横断的な方針

### 6.1 エラーハンドリング

- `MomentCore` に `enum AppError: LocalizedError` を定義し、Repository層でSDKエラーを必ず変換する。
  分類: `.network` / `.permissionDenied` / `.notFound` / `.sessionExpired` / `.rtcFailed(reason:)` / `.unknown`。
- ViewModelは `AppError` を受けて「リトライ可能か」「ユーザー向け文言」を決める。
  Viewには文言化済みの状態だけを渡す。
- 撮影セッション中のRTC切断は致命エラーにせず、`Phase.reconnecting` として3回まで自動再接続する。

### 6.2 ログ・計測

- `os.Logger` をカテゴリ別（`capture` / `rtc` / `data` / `clip`）に使用。printは禁止。
- Firebase Crashlytics + Analytics はメインアプリのみ導入（App Clipには入れない）。

### 6.3 テスト方針（最小限）

- 必須: `MomentCore` のロジック（承認状態の判定、公開範囲の判定、バリデーション）のユニットテスト。
- Repositoryは Firebase Emulator Suite でのローカル結合テストを推奨（CIには載せなくてよい）。
- UIテストはMVPでは書かない。

### 6.4 最低ターゲット

- iOS 17.0（`@Observable` 使用、App Clipの50MB枠のため）。Swift 6 / Xcode 16以降。

---

## 7. 決定事項ログ（2026-07-14 企画者確認済み）

| # | 論点 | 決定 |
|---|---|---|
| 1 | 友達とフォロワーの関係 | 相互フォロー成立=友達。**撮影に誘えるのは友達のみ**（クローズド性の担保） |
| 2 | フォロワー公開の範囲 | 参加者どちらかのフォロワーなら閲覧可（和集合） |
| 3 | 公開範囲の希望が食い違った場合 | 最も狭い方を採用（pair > followers > public）。安全側に死守 |
| 4 | 削除の扱い | 物理削除ではなく**各自の非表示フラグ**（`hidden.{uid}`）。全員が非表示にしたらarchive（`02_data_model.md` §2.6.1） |
| 5 | 承認タイムアウト | 24時間で自動的に2人のアルバム行き（private） |
| 6 | ドメイン | MVPはFirebase Hostingの `*.web.app` でUniversal Links/AASAを運用。独自ドメインは検証後に移行 |
| 7 | 未成年保護（MVP） | 発見タブは閲覧のみ・撮影招待は友達のみ、で担保 |

上記が本ドキュメント群の前提。変更する場合はこの表を更新すること。
