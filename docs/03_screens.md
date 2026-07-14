# 03. 画面設計（一覧・遷移・View構成・ViewModel責務）

対象はメインアプリ。App Clipの画面は `04_appclip.md` を参照。
命名・レイヤー規約は `00_architecture.md` §3 に従う。

---

## 1. 画面一覧

| ID | 画面 | View | ViewModel | フェーズ |
|---|---|---|---|---|
| A1 | サインイン | `SignInView` | `SignInViewModel` | MVP |
| A2 | ユーザー名登録 | `HandleRegistrationView` | `HandleRegistrationViewModel` | MVP |
| A3 | プロフィール初期設定 | `ProfileSetupView` | `ProfileSetupViewModel` | MVP |
| T0 | ルートタブ | `MainTabView` | –（Containerのみ） | MVP |
| H1 | ホーム（友達/発見切替） | `HomeView` | `HomeViewModel` | MVP |
| H2 | 友達フィード | `FriendsFeedView` | `FriendsFeedViewModel` | MVP |
| H3 | 発見フィード | `DiscoverFeedView` | `DiscoverFeedViewModel` | MVP |
| H4 | Moment詳細 | `MomentDetailView` | `MomentDetailViewModel` | MVP |
| C1 | 撮影フロー（コンテナ） | `CaptureFlowView` | `CaptureFlowViewModel` | MVP |
| C2 | 相手選択 | `PartnerSelectView` | （C1のVMを共有） | MVP |
| C3 | 待機画面 | `WaitingRoomView` | 〃 | MVP |
| C4 | ライブセッション | `LiveSessionView` | 〃 | MVP |
| C5 | 投稿確認（レビュー） | `MomentReviewView` | 〃 | MVP |
| P1 | プロフィール | `ProfileView` | `ProfileViewModel` | MVP |
| P2 | 2人のアルバム | `PairAlbumView` | `PairAlbumViewModel` | MVP |
| P3 | 設定 | `SettingsView` | `SettingsViewModel` | MVP |
| F1 | 友達管理 | `FriendsView` | `FriendsViewModel` | MVP |
| F2 | ユーザー検索 | `UserSearchView` | `UserSearchViewModel` | MVP |
| F3 | フォローリクエスト一覧 | `FollowRequestsView` | `FollowRequestsViewModel` | MVP |
| F4 | クイック招待管理 | `QuickInvitesView` | `QuickInvitesViewModel` | MVP |
| F5 | QRコード表示/読取 | `QRCodeView` | `QRCodeViewModel` | Phase 2 |
| P4 | お気に入り / ストリーク / カレンダー | – | – | Phase 3 |

---

## 2. 画面遷移図

```
アプリ起動
 ├─ 未認証 ──────────────► A1 SignIn ─► A2 Handle登録 ─► A3 プロフィール設定 ─► T0
 └─ 認証済み ─► T0 MainTabView
                ├─ タブ1: H1 Home ─┬─ セグメント[友達] H2 ─► H4 Moment詳細
                │                  └─ セグメント[発見] H3 ─► H4 Moment詳細
                ├─ タブ2: 撮影ボタン ─► C1 CaptureFlow (fullScreenCover)
                │        C1内部はPhaseで切替（プッシュ遷移しない）:
                │        C2 相手選択 → C3 待機 → C4 ライブ(接続/カウントダウン/撮影)
                │          → C5 レビュー → 完了(閉じる) ／ 任意時点でキャンセル(閉じる)
                └─ タブ3: P1 Profile ─┬─► H4（自分のMoment詳細）
                                      ├─► P2 2人のアルバム（友達を選んで）
                                      ├─► F1 友達管理 ─► F2 検索 / F3 リクエスト / F4 クイック招待
                                      └─► P3 設定

被招待側: プッシュ通知タップ ─► C1 を「参加モード」で直接起動（C3相当から開始）
```

- タブ2は通常のタブではなく中央の撮影ボタン。タップで `fullScreenCover` を提示する。
- ディープリンク（通知・Universal Link）は `AppRouter`（`@Observable`、Environment配布）が
  受けて「参加モードでC1を開く」「H4を開く」を指示する。

---

## 3. 各画面の詳細

### A1 SignInView

- 構成: ロゴ + `SignInWithAppleButton`。
- VM責務: `AuthService.signInWithApple()` 呼び出し → 新規なら A2 へ、登録済みなら T0 へ。
- エラー: キャンセルは無反応、失敗はインラインメッセージ。

### A2 HandleRegistrationView

- 構成: `@handle` 入力 + 使用可否のリアルタイム表示 + 決定ボタン。
- VM責務: 入力のローカルバリデーション（`MomentCore.HandleValidator`、`^[a-z0-9_]{3,20}$`）、
  300msデバウンスで `usernames/{handle}` の存在チェック、決定で callable `registerHandle`。

### A3 ProfileSetupView

- 構成: アバター選択（PhotosPicker）+ 表示名入力 + 完了。
- VM責務: Storageへのアバターアップロード、`users/{uid}` 更新。スキップ可。

### H1 HomeView / H2 FriendsFeedView / H3 DiscoverFeedView

- H1はセグメントコントロール（友達/発見）で H2/H3 を切替表示するだけの薄いコンテナ。
- H2 VM責務:
  - `users/{me}/feed` を `publishedAt` 降順で購読（AsyncStream）。ページング（30件ずつ）。
  - 各アイテムは `MomentCardView`（MomentUI）で表示: 上下合成プレビュー +「A × B」表記 + 時刻。
  - Pull-to-refresh。空状態（友達がいない→F1への導線）。
- H3 VM責務:
  - `moments` を `visibility==public && status==published` で `publishedAt` 降順クエリ。ページング。
  - **閲覧専用**（MVPの未成年保護方針）。カードタップでH4へ。プロフィールタップでフォロー申請は可。
- 禁止事項: H2とH3のデータソースを混ぜない（仕様「完全分離」）。

### H4 MomentDetailView

- 構成: 上下合成画像（ピンチズーム）、参加者2人の名前/アバター、公開範囲バッジ、日時、
  メニュー（自分が参加者の場合のみ: 非表示にする / 保存＝合成JPEG書き出し）。
- VM責務:
  - `moments/{id}` の単発取得 + 画像2枚のダウンロード（`MomentUI.CompositeRenderer` で合成）。
  - 「非表示にする」→ `hidden.{me} = true` 更新 + 自分の `feed/{momentId}` 削除 + 前画面へ戻る。
    確認ダイアログ文言:「あなたの一覧から非表示にします。相手には残ります」。
  - 保存 → `UIGraphicsImageRenderer` で1枚に合成し写真ライブラリへ（権限要求）。

### C1 CaptureFlowView（撮影フローの心臓部）

`CaptureFlowViewModel` が唯一の状態機械を持つ。RTC接続とFirestoreセッション購読を統合する。

```swift
enum Phase {
    case selectingPartner                 // C2
    case creatingSession                  // spinner
    case waiting(session: CaptureSession) // C3 相手の参加待ち
    case connecting                       // C4 RTC接続中「○○さんと接続中…」
    case live                             // C4 上下分割ライブ。シャッター可能
    case countdown(remaining: Int)        // C4 3,2,1 オーバーレイ
    case capturing                        // C4 ローカル撮影実行
    case exchanging                       // C4 アップロード/相手待ち
    case review(moment: Moment)           // C5 双方承認待ち
    case published(moment: Moment)        // C5 完了表示 → 閉じる
    case savedPrivate                     // C5 相手が投稿しなかった等
    case failed(AppError, retryable: Bool)
    case reconnecting(attempt: Int)       // RTC切断時（最大3回）
}
```

- VM責務:
  - `captureSessions/{id}` の購読と `Phase` への写像（**Firestoreの`state`が真実**。RTCの
    接続状態は`connecting/live/reconnecting`の判定にのみ使う）。
  - callable呼び出し: `createInvite` / `startCountdown` / `issueRTCToken`。
  - `MomentCapture.CameraController` の起動/停止、`captureAt` 時刻での撮影トリガ
    （サーバー時刻オフセット補正は `MomentCore.ClockSync` に実装）。
  - 撮影画像のStorageアップロードと `uploads.{me}` への書き込み。
  - 離脱処理: どのPhaseでもキャンセル可。`state: "cancelled"` を書き、RTCをleave、相手に通知。
- 画面が閉じられる/バックグラウンド移行した場合もキャンセル扱い（MVPでは復帰対応しない）。

### C2 PartnerSelectView

- 構成: 上段=クイック招待（横スクロールのアバター列）、中段=友達一覧、上部に検索バー。
- 表示データ: `users/{me}/quickInvites` と `users/{me}/friends`（表示情報は各`users/{uid}`から取得しキャッシュ）。
- 選択→「招待を送る」で `Phase.creatingSession` へ。**友達以外は一覧に出さない**（クローズド性）。
- MVPは単一選択のみ（複数選択UIは作るがdisabled。グループMomentはPhase 4）。

### C3 WaitingRoomView

- 構成: 上半分=自分のカメラプレビュー（`MomentCapture.CameraPreviewView`）、
  下半分=「○○さんを待っています…」+ アバター + パルスアニメーション。
  下部に「他の友達を招待」ボタン（MVPではdisabled表示のみ）とキャンセル。
- 相手の`participantUids`入りをVMが検知したら自動で `connecting` へ。

### C4 LiveSessionView

- 構成: `MomentUI.SplitPreviewView`（上=自分ローカルプレビュー、下=相手のRTC映像）、
  マイクON/OFFトグル、シャッターボタン、接続品質インジケータ。
  countdown中は全面に数字オーバーレイ、capturing中はフラッシュ演出。
- シャッターは**どちらが押してもよい**: 押した側が callable `startCountdown` を呼び、
  両端末は `captureAt` を購読して同時にカウントダウン表示を開始する。

### C5 MomentReviewView

- 構成: 撮れた1枚（上下合成）のプレビュー、公開範囲ピッカー（2人だけ/フォロワー/全体）、
  「投稿する」ボタン、相手の状態表示（「○○さんの投稿を待っています…」/「○○さんが投稿しました」）。
- VM責務: `approvals.{me}` の書き込み、`moments/{id}` 購読で `published` への遷移を検知。
  相手と公開範囲が食い違った場合の確定値はFunctionsが決める（狭い方）ため、
  publishedへ遷移したら**確定した公開範囲を明示表示**する（「フォロワー公開になりました」）。
- 「投稿しない」を選ぶと自分は承認せず閉じられる（24hでアルバム行き。その旨を表示）。

### P1 ProfileView

- 構成: ヘッダ（アバター/表示名/@handle/友達数）、自分のMomentグリッド（3列、合成サムネイル）、
  メニュー（友達管理F1 / アルバムP2 / 設定P3）。
- VM責務: `moments` を `participants array-contains me && status in [published, private]`、
  `capturedAt` 降順で取得。**`hidden.{me} == true` はクライアントで除外**。ページング。

### P2 PairAlbumView

- 構成: 友達を1人選ぶ → その相手との全Moment（公開/非公開問わず）を時系列グリッド表示。
- VM責務: `moments` を `pairKey == pairKey(me, friend)` で `capturedAt` 降順取得。hidden除外は同上。

### P3 SettingsView

- 項目（MVP）: 通知ON/OFF（`notificationsEnabled`）、アカウント情報表示、サインアウト、
  アカウント削除（Apple審査要件。Functions `deleteAccount` を呼ぶ。中身はPhase 1最後に実装）、
  利用規約/プライバシーポリシーへのリンク。

### F1〜F4 友達管理

- F1: 友達一覧 + 未処理リクエストバッジ + 検索/QR/クイック招待への導線。
- F2 VM: handle前方一致検索（`usernames` を `>= query && < query+` でクエリ）→
  結果からプロフィール表示 → 「フォローする」= `followRequests` 作成。
- F3 VM: 自分宛 `followRequests(status==pending)` 購読、承認/拒否で `status` 更新
  （以降の整合性はFunctionsが処理）。
- F4 VM: `users/{me}/quickInvites` のCRUD。説明文言「登録は相手に通知されません」。

---

## 4. 共有UIコンポーネント（MomentUI）

| コンポーネント | 用途 |
|---|---|
| `SplitPreviewView` | 上下2分割表示。上下いずれかにローカルプレビュー/RTC映像/静止画を差し込める |
| `MomentCardView` | フィード用カード（合成プレビュー、A × B、時刻、公開範囲バッジ） |
| `CompositeRenderer` | 2枚の画像から表示用/書き出し用の合成を生成 |
| `CountdownOverlay` | 3,2,1表示（App Clipと共通） |
| `AvatarView` / `PairAvatarView` | 単独/2人重ねアバター |
| `EmptyStateView` | 空状態の共通表現 |

---

## 5. 状態・エラー表示の共通規約

- 一覧系Viewは `enum LoadState<T> { loading, loaded(T), empty, error(AppError) }` を使う（MomentCoreに定義）。
- 破壊的でない失敗（フィード読込等）はインラインの再試行表示。撮影フロー中の失敗は
  `Phase.failed` に集約し、リトライ可否をVMが判定する。
- ローカライズはMVPでは日本語のみ（`String(localized:)` は最初から使い、キーを整備しておく）。
