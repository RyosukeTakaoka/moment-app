# 04. App Clip設計

目的: **アプリ未インストールの相手が、招待リンクをタップして数十秒でMoment撮影に参加できる**こと。
App ClipはPhase 2の実装（`05_features_phasing.md`）だが、URL・AASA・ターゲット分割は
Phase 1から本設計に従って準備する（後から変えると招待リンクの互換性が壊れるため）。

---

## 1. ターゲット構成

| 項目 | 値 |
|---|---|
| ターゲット名 | `MomentClip` |
| Bundle ID | `com.<org>.moment.Clip`（親アプリ `com.<org>.moment` の子であること必須） |
| 最低iOS | 17.0（親アプリと同じ） |
| リンクするMomentKitモジュール | `MomentCore` / `MomentRTC` / `MomentCapture` / `MomentUI` |
| Firebase | **Auth（匿名認証）+ Storage + Functions(callable) のみ**。Firestore SDKは入れない方針（§6） |
| App Group | `group.com.<org>.moment`（本アプリへの引き継ぎ用） |

Capabilities / entitlements:

- `MomentClip.entitlements`:
  - `com.apple.developer.associated-domains`: `appclips:<project-id>.web.app`
  - `com.apple.developer.parent-application-identifiers`: `$(AppIdentifierPrefix)com.<org>.moment`
  - App Groups: `group.com.<org>.moment`
- 親アプリ `Moment.entitlements`:
  - `com.apple.developer.associated-domains`: `applinks:<project-id>.web.app`
  - App Groups: 同上
- `Info.plist`（Clip）: `NSCameraUsageDescription` / `NSMicrophoneUsageDescription` を親と同文で設定。

---

## 2. URL設計

ドメインはMVPでは Firebase Hosting の `https://<project-id>.web.app`（決定事項。
独自ドメイン移行時もパス構造は不変とする）。

| URL | 用途 | 起動先 |
|---|---|---|
| `/i/{token}` | 撮影セッションへの招待リンク | 未インストール→App Clip / インストール済→本アプリ |
| `/m/{momentId}` | 公開Momentの共有リンク（Phase 3） | 本アプリ（未インストールはWebのOGPページ） |
| `/u/{handle}` | プロフィール共有（Phase 3） | 同上 |

- `token` は `invites/{inviteId}.token`（128bitランダム、`02_data_model.md` §2.5）。
  URLに個人情報・uidを含めない。
- Hostingの `/i/*` にはOGP付きの静的フォールバックページを置く
  （Androidや古いiOSでリンクを開いた人向け:「iPhoneでMomentを開いてください」+ ストアリンク）。

---

## 3. apple-app-site-association（AASA）

配置: `public/.well-known/apple-app-site-association`（拡張子なし）。
Firebase Hostingで `Content-Type: application/json` を返すよう `firebase.json` にheaders設定を入れる。

```jsonc
{
  "applinks": {
    "apps": [],
    "details": [
      {
        "appIDs": ["<TEAM_ID>.com.<org>.moment"],
        "components": [
          { "/": "/i/*", "comment": "invite links" },
          { "/": "/m/*", "comment": "moment share" },
          { "/": "/u/*", "comment": "profile share" }
        ]
      }
    ]
  },
  "appclips": {
    "apps": ["<TEAM_ID>.com.<org>.moment.Clip"]
  }
}
```

注意:

- AASAはCDN（Apple側）に最大数時間〜1日キャッシュされる。**Phase 1の時点で配信を開始**し、
  実機検証を早める。
- 検証には `https://app-site-association.cdn-apple.com/a/v1/<project-id>.web.app` で
  Appleのキャッシュ内容を確認できる。

---

## 4. App Clip Experience（App Store Connect設定手順）

1. App Store Connect → 対象アプリ → App Clip → 「App Clip体験」を追加。
2. **Advanced App Clip Experience** を作成:
   - URLプレフィックス: `https://<project-id>.web.app/i/`
   - タイトル: 「友達とMomentを撮る」（招待者名はカードに動的表示されないため一般文言にする）
   - サブタイトル: 「離れていても、一緒に撮れる」
   - 画像: 3000x2000px、App Clipカード用（文字焼き込み不可のガイドライン注意）
   - アクション動詞: 「開く」
3. デフォルト体験（URLなし起動）は設定しない。招待リンク経由のみとする。
4. TestFlight配布時は「App Clipのテスト」からテスター招待URLを設定できる。

ローカル開発時の起動方法（App Store Connect不要）:

- Xcode: `MomentClip` スキームの環境変数 `_XCAppClipURL` に
  `https://<project-id>.web.app/i/TESTTOKEN` を設定して実行。
- 実機: 設定 → デベロッパ → Local Experiences に同URLを登録するとカード起動を再現できる。

---

## 5. App Clip内のユーザーフロー

```
リンクタップ → App Clipカード表示 → 「開く」
  → ① ClipJoinView: 招待情報の表示
        - 起動URLから token を取得（NSUserActivity / onContinueUserActivity）
        - Firebase匿名認証（サイレント）
        - callable redeemInvite(token) → { sessionId, hostの表示名, rtcToken }
        - 「○○さんがMomentに招待しています」+ 参加ボタン
        - 失敗時: 期限切れ/定員超過の文言 + App Storeボタン
  → ② カメラ/マイク許可の要求
  → ③ ClipCaptureView: 本アプリのC3〜C5と同じフロー
        - WaitingRoom → Live → Countdown → 撮影 → アップロード → Review
        - CaptureFlowViewModel・MomentCapture・MomentRTC・MomentUIをそのまま再利用する。
          Clip専用の分岐は「Firestore購読の代替（§6）」と「文言」のみ
  → ④ 投稿確認: 匿名uidのまま approvals を書ける（サーバー側は匿名を区別しない）
  → ⑤ 完了画面: 合成プレビュー + 「アプリを入れてもっと思い出を残す」
        - SKOverlay（SKOverlay.AppClipConfiguration）でApp Storeカードを表示
        - 匿名認証情報はFirebase SDKがキーチェーンで維持。App Groupには
          直近の momentId / sessionId を書き、本アプリ初回起動時の導線に使う
```

本アプリインストール後:

1. 初回起動時にApp Groupから `momentId` を検出 →「さっきのMomentを引き継ぎますか？」
2. Sign in with Appleでサインアップ → `Auth.auth().currentUser.link(with:)` で匿名UIDを昇格
   （**uidは変わらない**ため、撮影済みMoment・approvalsはそのまま本人に紐づく）。
3. リンク失敗（既存アカウントに紐づけたい等）のケースはMVPでは扱わない（新規作成のみ案内）。

---

## 6. App ClipのFirestoreアクセス方針（サイズ対策）

App Clipのサイズ上限は **50MB（iOS 17+のデジタル呼び出し、App Thinning後）**。
LiveKit（WebRTC）が大きいため、FirebaseはAuth以外を極力削る:

- 読み取り: セッション状態の購読が必要 → 第一案は「FirestoreSDKを入れず、
  callable `pollSession` を2秒間隔でポーリング」。撮影フローは数十秒で終わるため許容。
  カウントダウン同期は `redeemInvite`/`startCountdown` が返す `captureAt`（epoch ms）で成立する。
- 書き込み: `uploads` / `approvals` 相当はすべてcallable（`submitUpload` / `submitApproval`）経由。
  → Functions側はメインアプリと同一のトリガが動くため、サーバーロジックは共通。
- **実装フェーズ最初のタスクでLiveKit+Firebase Auth入りClipのサイズを実測し**、
  50MBに余裕があればFirestore SDKを入れてメインアプリと完全共通化してよい
  （その場合 `pollSession` 等は実装しない）。判断はロードマップTask C-2（`06`参照）。

セキュリティ上の注意:

- 匿名UIDは `redeemInvite` が招待token検証を通過した時のみ `participantUids` に追加される。
  tokenを知らない第三者はセッションに触れない。
- App Clipには発見タブ・プロフィール等のSNS機能を**一切入れない**（仕様 §17）。

---

## 7. 制限事項（実装者向けメモ）

- App Clipはプッシュ通知が原則使えない（8時間の一時許可のみ）。招待の再通知はしない。
- App Clipからの写真ライブラリ保存は可能だが、MVPでは本アプリ誘導を優先し**保存ボタンを置かない**。
- `UserDefaults` 標準ドメインはClipと本アプリで別。共有は必ずApp Group経由。
- App Clipの利用データは30日で自動削除される前提で設計する（永続はサーバー側にある）。
