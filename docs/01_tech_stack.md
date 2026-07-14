# 01. 技術選定

評価の観点はすべて「**個人開発（1人・学業と並行）で出荷できるか**」を最優先とし、
次にランニングコスト、最後にスケーラビリティの順で重み付けしている。

---

## 1. 技術スタック サマリ

| 領域 | 採用技術 | 備考 |
|---|---|---|
| 言語 / UI | Swift 6 / SwiftUI (iOS 17+) | 全画面SwiftUI。UIKitはカメラプレビュー等の`UIViewRepresentable`のみ |
| リアルタイム映像 | **LiveKit Cloud**（推奨。§2で比較） | `MomentRTC`で抽象化し差し替え可能にする |
| 認証 | Firebase Auth | Sign in with Apple + 匿名認証（App Clip用）→アカウントリンク |
| DB | Cloud Firestore | スキーマは `02_data_model.md` |
| 画像保存 | Cloud Storage for Firebase | cross-service rulesでFirestoreの公開範囲と連動 |
| サーバーロジック | Cloud Functions (2nd gen, TypeScript) | 公開確定 / 招待トークン / RTCトークン / 通知 |
| プッシュ通知 | FCM（APNsはFCM経由） | ランダム通知は Cloud Scheduler + Functions |
| Universal Links / AASA | Firebase Hosting | `public/.well-known/apple-app-site-association`。**MVPは `<project-id>.web.app` ドメインで運用**（決定済み）。独自ドメインは検証後に移行 |
| 撮影 | AVFoundation（`MomentCapture`） | ローカル高解像度撮影。§3参照 |
| 課金（後フェーズ） | StoreKit 2 | サーバー検証は App Store Server Notifications + Functions |
| 広告（後フェーズ） | Google AdMob | ネイティブ広告（フィード内カード） |
| 依存管理 | Swift Package Manager のみ | CocoaPods禁止 |
| 開発補助 | Firebase Emulator Suite / TestFlight | |

---

## 2. リアルタイム映像同期の技術比較（本アプリ最大の選定ポイント）

### 2.1 要件の整理

- 1:1の双方向映像+音声（将来3人以上に拡張 = 課金機能のグループMoment）。
- 遅延は「相手と同じ瞬間にシャッターを切れる」レベル（〜300ms程度）が必要。
- **App Clipにも同じ映像機能が必要**（未インストールユーザーが参加する）→ SDKバイナリサイズが制約になる。
- 映像そのものは記録しない（最終成果物は各端末のローカル撮影写真。§3）。
  → 映像品質より接続成功率と実装容易性を優先してよい。

### 2.2 比較

| 案 | 実装難易度 | 月額コスト目安 | 3人以上への拡張 | App Clipサイズ | リスク・備考 |
|---|---|---|---|---|---|
| **A. LiveKit Cloud**（推奨） | 低〜中。Swift SDKとサンプルが充実。ルーム作成+トークン発行のみ自前 | 無料枠あり。従量課金は分単位で1:1利用なら初期はほぼ無料圏（※最新の無料枠は公式で要確認） | ◎ SFUなのでルーム人数を増やすだけ | WebRTCベースで数十MB級。**Clipの50MB枠に対する実測が必須** | OSSなので将来セルフホストで料金逃げ道あり。運営は米国スタートアップ |
| B. Agora | 低。ドキュメント・日本語情報が最多 | 無料枠 10,000分/月（音声換算。映像は消費が速い） | ◎ | 同じく大きい。要実測 | 超過後の従量課金がやや高い。SDKはクローズド |
| C. 自前WebRTC（libWebRTC + Firestoreシグナリング） | **高**。P2P確立・再接続・TURN運用を全部自前 | STUNのみなら無料だが、実用にはTURNが必須（Cloudflare/Twilio等で従量課金） | △ P2Pメッシュは3人が実質上限。SFU自作は非現実的 | libWebRTC同梱で大きい | 個人開発では接続トラブル対応に工数が溶ける。**非推奨** |
| D. Firebaseのみ（映像なし疑似同期） | 最低。Firestoreで状態同期し、同時カウントダウン→各自ローカル撮影→撮影後に相手の写真を受信して合成 | ほぼ無料 | ◎ | 最小 | **コア体験「相手の映像を見ながら撮る」を失う**。ただしRTC障害時のフォールバック・超軽量App Clip案として価値あり |

### 2.3 推奨と根拠

**LiveKit Cloud を第一候補**とする。

1. SFU方式のため、無料版の1:1も課金機能のグループ（3人以上）も同じ実装で済む。
   案Cのように「グループ対応で作り直し」が発生しない。
2. ルーム管理・TURN・再接続などWebRTCの困難な部分をすべてサービス側が持つ。
   自前実装はルームトークン発行のCloud Function 1本だけ。
3. OSSであり、料金やサービス継続性に問題が出たらセルフホストに移行できる。
4. Swift SDK（swift package対応）とSwiftUIサンプルが公式提供されている。

**次点は Agora**。LiveKitのApp Clipサイズ実測やiOSでの安定性に問題が出た場合の
乗り換え先とする。このために `MomentRTC` モジュールは以下のprotocolで抽象化し、
ViewModel以上の層にLiveKitの型を一切漏らさないこと:

```swift
public protocol RTCServiceProtocol: Sendable {
    func join(room: RTCRoomDescriptor) async throws   // トークンはFunctionsから取得済み
    func leave() async
    var localVideoTrack: RTCVideoTrack? { get }
    var remoteVideoTracks: AsyncStream<[RTCVideoTrack]> { get }  // 参加者増減に対応
    var connectionState: AsyncStream<RTCConnectionState> { get }
    func setMicEnabled(_ enabled: Bool) async
}
```

**案D（Firebaseのみ疑似同期）はフォールバックとして正式に設計に残す。**
撮影フローのステートマシンは「相手のプレビュー映像が無い」状態でも
カウントダウン→撮影→交換が成立するように作る（`02_data_model.md` の
`captureSessions` はRTCと独立に状態を持つ）。これにより、
RTC接続失敗時の劣化体験と、万一のサービス乗り換え期間の営業継続が可能になる。

### 2.4 実装フェーズ冒頭で必ず確認すること（要実測・要最新情報）

- [ ] LiveKit Swift SDKをリンクしたApp Clipの実サイズ（App Thinning後）が50MB以内か
- [ ] LiveKit Cloudの現行無料枠と従量単価
- [ ] App ClipからのカメラとマイクのPermission挙動（App Clipはユーザー許可のスコープが特殊）

---

## 3. 「一緒に撮った1枚」の撮影・合成パイプライン

RTC映像のフレームをそのまま保存**しない**。理由: 通信状態で画質が劣化し、
「思い出として残す1枚」の品質が運任せになるため。

```
カウントダウン0秒の瞬間（サーバー時刻基準で同期）
  ├── 端末A: AVCapturePhotoOutputでローカル高解像度撮影 → Storageへアップロード
  └── 端末B: 同上
             ↓ 両方のアップロード完了をFirestore(captureSessions)が検知
       各端末が2枚をダウンロードし上下合成してプレビュー表示
             ↓ 双方が「投稿」
       Cloud Functionsが公開確定（合成はクライアント表示時に行い、
       Storageには上下2枚の元画像を保存する。合成画像の事前生成はしない）
```

- シャッター同期はFirestoreの `captureAt`（サーバータイムスタンプ + 3秒）を両端末が読み、
  各自のローカルクロックとのオフセットを補正して同時刻に撮影する。
  RTCのデータチャネルは使わない（案Dフォールバックと実装を共通化するため）。
- 上下合成はSwiftUIレイアウト（表示時合成）で行う。書き出し（保存・共有）時のみ
  `UIGraphicsImageRenderer` で1枚のJPEGに合成する。
- 音声はMomentに記録しない（撮影中の通話用のみ）。

---

## 4. 認証設計

| ユーザー | 方式 |
|---|---|
| メインアプリ新規登録 | Sign in with Apple（必須実装）。将来Google追加可 |
| App Clip参加者 | Firebase匿名認証 + 招待トークン。本アプリDL後に `link(with:)` でAppleアカウントへ昇格 |

- ユーザー名（`@handle`）はFirebase Authと別にFirestoreで一意性を管理（`02_data_model.md` §usernames）。
- 匿名ユーザーが撮ったMomentは匿名UIDに紐づくため、アカウントリンクで自動的に引き継がれる。

---

## 5. 通知設計

- FCMを採用（APNs直叩きより、Functionsからの送信・トピック管理が楽）。
- 種別:
  1. 招待通知（「○○さんがMomentに招待しています」）— 最重要。即時性が必要
  2. 承認待ち通知(相手が投稿ボタンを押した)
  3. ランダム通知(「○○さんが今オンラインです」等)— Cloud Scheduler(毎時) + Functionsで
     10〜19時のランダムなタイミングに抽選送信。オンライン判定はFirestoreの `presence`
     (最終アクティブ時刻)を使用
- 招待通知はサイレント通知にせず、`interruption-level: time-sensitive` を検討
  (承認が必要。まずは通常通知で実装)。

---

## 6. 課金・広告（後フェーズ、設計だけ先に固定）

- StoreKit 2 の `Product` / `Transaction` を直接使用（RevenueCat等は入れない。
  ただし実装が重ければ導入を再検討してよい）。
- エンタイトルメント（プレミアム状態）は App Store Server Notifications V2 を
  Cloud Functionsで受けてFirestoreの `users/{uid}.premium` に反映。
  クライアント判定だけに依存しない（グループMoment参加可否をrulesで見るため）。
- 広告はAdMobネイティブ広告をフィードに挿入。**MVPには含めない**。

---

## 7. 選定しなかったもの（再検討防止のため明記）

| 不採用 | 理由 |
|---|---|
| TCA / VIPER等 | 個人開発での学習・維持コスト過大。MVVMで十分 |
| CocoaPods | SPMで全依存が賄える |
| 自前バックエンド(Node/Go) | Firebase + Functionsで全要件充足。運用負荷を持たない |
| GraphQL | Firestore直読みで十分 |
| CallKit連動 | Momentは「通話」ではなく撮影セッション。着信UI連動は過剰 |
| 映像の録画保存 | 仕様外。ストレージコストとプライバシーリスクを避ける |
