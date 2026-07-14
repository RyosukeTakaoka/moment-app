# 06. 実装ロードマップ（Phase 1 = MVP）

実装者への指示: **タスクは番号順に実行する。** 各タスクは「対象ファイル」「完了条件」を持つ。
完了条件を満たしたらコミットする（1タスク=1コミット以上。メッセージは `[T-xx] 内容`）。
設計判断に迷ったら `00`〜`04` を参照し、docsに無い判断は勝手に確定せず質問として残すこと。
`【手動】` の付くタスクはXcode GUIや外部サービス登録が必要で、開発者本人の操作を要する。

---

## M0. 前提準備（すべて【手動】）

- **T-01** Firebaseプロジェクト作成（Auth: Apple/匿名を有効化、Firestore、Storage、
  Functions=Blazeプラン、Hosting）。
  完了条件: `GoogleService-Info.plist` を取得しローカルに保持（コミットしない）。
- **T-02** Apple Developer: App ID `com.<org>.moment` / `com.<org>.moment.Clip` 登録、
  Sign in with Apple・App Groups・Associated Domains を有効化。
  完了条件: XcodeでAutomatic signingが通る状態。
- **T-03** LiveKit Cloudアカウント作成、プロジェクト作成、API Key/Secret取得。
  完了条件: Key/SecretをFunctionsのシークレット（`firebase functions:secrets:set`）に登録。

## M1. リポジトリ骨格

- **T-04**【手動】Xcodeプロジェクト作成。iOS App「Moment」（SwiftUI/Swift 6/iOS 17.0、
  Bundle ID `com.<org>.moment`）をリポジトリルートに作成し、`00` §5のフォルダ構成に合わせる。
  完了条件: 空アプリが実機でビルド・起動する。
- **T-05** ローカルSwift Package `MomentKit/` 作成。5ライブラリ（MomentCore/MomentData/
  MomentRTC/MomentCapture/MomentUI）を空実装で定義し、依存方向を `00` §4.2どおりに設定。
  対象: `MomentKit/Package.swift`、各 `Sources/*/Placeholder.swift`。
  完了条件: `swift build` が通り、MomentアプリからMomentKit全モジュールをimportできる。
- **T-06** Firebase環境ファイル一式を配置（既にリポジトリにある場合は内容を確認・更新）。
  対象: `firebase.json` / `.firebaserc` / `firestore.rules` / `firestore.indexes.json` /
  `storage.rules` / `public/.well-known/apple-app-site-association` / `functions/`雛形。
  完了条件: `firebase emulators:start` でAuth/Firestore/Storage/Functionsが起動する。

## M2. ドメインモデルとコア層（MomentCore）

- **T-07** モデル定義: `UserProfile` `Friend` `FollowRequest` `CaptureSession`（state enum含む）
  `Invite` `Moment`（status/visibility/approvals/hidden）`FeedItem` `AppError` `LoadState`。
  すべて `Sendable struct` + `Codable`。Firestoreのフィールド名は `02` に完全一致させる。
  対象: `MomentKit/Sources/MomentCore/Models/*.swift`。
  完了条件: ユニットテストでencode/decodeのラウンドトリップが通る。
- **T-08** 純ロジック実装: `HandleValidator`、`PairKey.make(uid,uid)`（ソート連結）、
  `VisibilityResolver.resolve([approvals])`（**最も狭い方**を返す）、`ClockSync`
  （サーバー時刻オフセット補正で `captureAt` までの残り時間を返す）。
  対象: `MomentCore/Logic/*.swift` + テスト。
  完了条件: 「狭い方優先」「pairKeyの順序不変性」「オフセット補正」のテストがすべてグリーン。

## M3. Firebase接続と認証

- **T-09** Firebase SDK導入（SPM: firebase-ios-sdk。Auth/Firestore/Storage/Functions/Messaging）。
  `MomentData` に `FirebaseBootstrap.configure()` と、Emulator接続切替
  （環境変数 `USE_FIREBASE_EMULATOR`）を実装。
  完了条件: アプリ起動時にEmulatorへ接続できる（ログで確認）。
- **T-10** `AuthService`（protocol+実装）: Sign in with Apple、匿名認証、アカウントリンク、
  サインアウト、`AsyncStream<AuthState>`。
  対象: `MomentData/Services/AuthService.swift`。
  完了条件: Emulatorでサインイン→再起動後もセッション維持を確認。
- **T-11** `UserRepository`: `users` CRUD、presence更新（60秒スロットル）、FCMトークン保存。
  callable `registerHandle` のFunctions実装（トランザクションで `usernames` 予約）。
  対象: `MomentData/Repositories/UserRepository.swift`、`functions/src/users.ts`。
  完了条件: Emulatorテストで同名handle二重登録が失敗する。
- **T-12** 認証UI: A1 SignIn / A2 Handle登録 / A3 プロフィール設定、`AppContainer` と
  ルーティング（認証状態でA1/T0を出し分け）。
  対象: `Moment/App/*`、`Moment/Features/Auth/*`。
  完了条件: 新規登録→タブ画面到達、既存ユーザーは直接タブ画面。

## M4. 友達関係

- **T-13** `FriendRepository`: followRequest作成/応答、friends/followers/quickInvites購読。
  Functionsトリガ `respondFollowRequest`（承認→followers/following両側書き込み、
  相互成立→friends作成、counters更新）。
  対象: `MomentData/Repositories/FriendRepository.swift`、`functions/src/friends.ts`。
  完了条件: Emulatorテストで「A→B承認、B→A承認の順でfriendsが両側にできる」が通る。
- **T-14** 友達UI: F1友達管理 / F2検索 / F3リクエスト / F4クイック招待管理。
  対象: `Moment/Features/Friends/*`。
  完了条件: 2アカウント間でフォロー→承認→友達一覧に相互表示。クイック招待の登録が
  相手のアプリのどこにも現れないことを確認。

## M5. 撮影セッション基盤（映像なしで先に成立させる）

> 方針: RTCを繋ぐ前に、Firestoreセッション+同期撮影+交換（=案Dフォールバック）を完成させる。
> これがMVP完了条件4のフォールバック実体になる。

- **T-15** `CaptureSessionRepository`: セッション作成/購読/state更新/uploads書き込み。
  対象: `MomentData/Repositories/CaptureSessionRepository.swift`。
  完了条件: Emulatorで2クライアント購読の状態同期テストが通る。
- **T-16** Functions: `createInvite` / `redeemInvite` / `startCountdown`（`captureAt =
  serverTime+3s`）/ `onSessionUploadComplete`（uploads全員分→moments(pending)作成→review）。
  対象: `functions/src/sessions.ts`。
  完了条件: Emulatorで「招待→参加→countdown→2つのuploads→momentsが作られる」の
  結合テストが通る。
- **T-17** `MomentCapture`: `CameraController`（AVCaptureSession、前面カメラ、
  `AVCapturePhotoOutput` 高解像度撮影）、`CameraPreviewView`（UIViewRepresentable）。
  対象: `MomentKit/Sources/MomentCapture/*`。
  完了条件: 実機でプレビュー表示と静止画撮影ができるデモViewが動く。
- **T-18** `CaptureFlowViewModel` の状態機械（`03` §C1のPhase enum）を、RTC部分を
  スタブ（常にlive扱い）にして実装。ローカル撮影→Storageアップロード→uploads書き込み。
  対象: `Moment/Features/Capture/CaptureFlowViewModel.swift`。
  完了条件: 状態遷移のユニットテスト（正常系+キャンセル+タイムアウト）が通る。
- **T-19** 撮影UI: C2相手選択 / C3待機 / C4ライブ（この時点では下半分に「接続なし」
  プレースホルダ）/ カウントダウン演出。
  対象: `Moment/Features/Capture/*`、`MomentUI/SplitPreviewView.swift` ほか。
  完了条件: 実機2台で映像なし同期撮影→両端末に相手の写真が届き合成表示される。

## M6. リアルタイム映像（LiveKit）

- **T-20** Functions `issueRTCToken`（セッション参加者にのみLiveKitトークン発行）。
  対象: `functions/src/rtc.ts`。
  完了条件: 非参加者のリクエストが拒否されるテストが通る。
- **T-21** `MomentRTC`: `RTCServiceProtocol`（`01` §2.3）+ `LiveKitRTCService` 実装
  （join/leave/映像トラック/接続状態/マイクトグル/再接続3回）。
  対象: `MomentKit/Sources/MomentRTC/*`。
  完了条件: 2台実機でルーム接続し相互に映像が見える検証Viewが動く。
- **T-22** CaptureFlowへのRTC統合: T-18のスタブを差し替え、connecting/live/reconnecting遷移、
  RTC失敗時の**映像なしモードへの自動フォールバック**（ダイアログで告知して続行）。
  完了条件: 実機2台で「上=自分、下=相手のライブ映像」で同期撮影が成功する。
  機内モードで片側を切断→フォールバック動作を確認。

## M7. 承認・公開・フィード

- **T-23** `MomentRepository`: approvals書き込み、hidden書き込み、moment購読、
  pairKey/participantsクエリ、feed購読。
  対象: `MomentData/Repositories/MomentRepository.swift`。
- **T-24** Functions: `onMomentApprovalWritten`（全員承認→`VisibilityResolver`と同一の
  狭い方ロジック→published→ファンアウト）/ `onMomentHiddenWritten`（全員hidden→archived+
  feed掃除）/ `expirePendingMoments`（1h毎、24h超のpending→private）。
  対象: `functions/src/moments.ts`。
  完了条件: 3関数のEmulator結合テスト（食い違いvisibilityが狭い方に確定する事例を含む）。
- **T-25** C5レビューUI（公開範囲ピッカー、相手待ち表示、確定visibilityの明示）。
  完了条件: 実機2台で「片方followers・片方pair→pairで公開」を画面上で確認。
- **T-26** フィードUI: H1/H2/H3 + `MomentCardView`。ページング・pull-to-refresh・空状態。
  完了条件: 公開したMomentが友達のH2に出る。第三者アカウントのH3に
  publicのみ出る（followers/pairは出ない）。
- **T-27** H4詳細 / P1プロフィールグリッド / P2アルバム / 非表示フロー（hidden+feed削除、
  hiddenのクライアント除外）。
  完了条件: 片方が非表示→本人の全一覧から消え、相手とフォロワーには残る。
  双方非表示→archivedになり誰からも見えない（Emulatorテスト）。

## M8. 通知・ルール仕上げ・配布

- **T-28** FCM統合（APNs証明書/キー設定は【手動】）: 招待通知（`createInvite`内）、
  承認通知（相手がapprovalを書いた時）。通知タップ→参加モードでC1起動（AppRouter）。
  対象: `Moment/App/AppDelegate.swift`、`functions/src/notifications.ts`。
  完了条件: 実機でアプリkill状態から通知タップ→待機画面に入れる。
- **T-29** `firestore.rules` / `storage.rules` の本実装と網羅テスト
  （`@firebase/rules-unit-testing`）。`02` §5の擬似コードを正とし、
  少なくとも: 非参加者のpending読取拒否 / 非フォロワーのfollowers読取拒否 /
  approvals他人分の書込拒否 / hidden他人分の書込拒否 / quickInvitesの他人読取拒否。
  対象: `firestore.rules`、`functions/test/rules.test.ts`。
  完了条件: 全ルールテストがグリーン。`firebase deploy --only firestore:rules,storage` 成功。
- **T-30** 設定画面P3（通知トグル/サインアウト/アカウント削除=Functions `deleteAccount`:
  Auth削除+users匿名化。Momentは相手の思い出のため保持し `participantInfo` を「退会したユーザー」に置換）。
  完了条件: 削除後、相手側でMomentが壊れず表示される。
- **T-31**【手動】本番Firebaseへデプロイ、TestFlight内部テスト配布。
  完了条件: `05` §MVP完了条件1〜4をすべて実機で確認しチェックリスト化してdocsに記録。

## Phase 2 先行タスク（App Clip。C系）

- **C-01** AASAをHostingに配備（`04` §3。Phase 1のT-06に含めてよい）+
  `/i/*` の静的フォールバックページ。
  完了条件: AppleのCDNエンドポイントでAASAが取得できる。
- **C-02**【一部手動】`MomentClip` ターゲット作成、MomentKit必要モジュールのみリンク、
  **App Thinning後サイズの実測**。50MB超過ならFirestore SDK除去+callableポーリング方式
  （`04` §6）を採用。
  完了条件: サイズレポートと採用方式の決定をdocs/04に追記。
- **C-03** Clip用フロー実装（ClipJoin/ClipCapture、redeemInvite、SKOverlay、App Group引き継ぎ、
  アカウントリンク）。
  完了条件: 未インストール相当のテスト（Local Experience）で招待→撮影→投稿→
  本アプリ誘導→アカウントリンク後に同じMomentがプロフィールに出る。

---

## 実装上の全体注意

1. **Functionsのシークレット・`GoogleService-Info.plist`・LiveKitキーは絶対にコミットしない**
   （.gitignore済みだが変更しないこと）。
2. Firestoreのフィールド名は `02_data_model.md` が唯一の正。コード側の `CodingKeys` を合わせる。
3. UIの体裁づくりに時間を使いすぎない。MVPは機能の通しが最優先（デザインはPhase 3で磨く）。
4. 各マイルストーン完了時に `git push` し、docsとの乖離が出たらdocsを先に直す。
