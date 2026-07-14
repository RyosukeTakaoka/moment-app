# 02. データモデル（Firestore / Storage）

## 0. 設計原則

1. **クライアントを信用しない。** 「双方承認で公開」「公開範囲」はセキュリティルールと
   Cloud Functionsで強制する。UIの制御は補助にすぎない。
2. **ルールで検査できる形にデータを置く。** Firestoreルールはループも集計もできないため、
   「フォロワーか？」は `exists()` 1回で判定できるパス（サブコレクション）に置く。
3. 読み取り優先の非正規化。表示に必要な相手の `displayName` / `photoURL` は
   Momentドキュメントへスナップショットとして埋め込む（プロフィール変更時の追従はしない。MVP割り切り）。
4. 書き込みの整合性が必要な処理（公開確定、ユーザー名の一意性、フィード配信）は
   Cloud Functions（Admin SDK = ルールをバイパス）に集約する。

---

## 1. コレクション一覧

| パス | 役割 | 書き込み主体 |
|---|---|---|
| `users/{uid}` | プロフィール・購読状態・presence | 本人 + Functions(premium等) |
| `usernames/{handle}` | @ユーザー名の一意性予約 | Functions のみ |
| `users/{uid}/followers/{followerUid}` | 承認済みフォロワー（公開範囲判定用） | Functions のみ |
| `users/{uid}/following/{targetUid}` | フォロー中一覧 | Functions のみ |
| `users/{uid}/friends/{friendUid}` | 相互フォロー=友達（撮影相手の候補） | Functions のみ |
| `users/{uid}/quickInvites/{friendUid}` | クイック招待登録（本人のみ可視） | 本人のみ |
| `users/{uid}/feed/{momentId}` | 友達フィード（ファンアウト先） | Functions のみ |
| `users/{uid}/favorites/{momentId}` | お気に入り | 本人のみ |
| `followRequests/{requestId}` | フォロー申請 | 申請者(作成)・受信者(承認/拒否) |
| `captureSessions/{sessionId}` | 撮影セッション（RTCとは独立の状態機械） | 参加者 + Functions |
| `invites/{inviteId}` | 招待（アプリ内・App Clipリンク共通） | Functions のみ |
| `moments/{momentId}` | 共同Moment本体 | 参加者(承認のみ) + Functions |

---

## 2. 各ドキュメント定義

### 2.1 `users/{uid}`

```jsonc
{
  "handle": "ryosuke",            // usernames/ と二重管理（表示用）
  "displayName": "りょうすけ",
  "photoURL": "https://...",
  "bio": "",
  "isPro": false,                  // プロプラン（後フェーズ）
  "premium": { "active": false, "expiresAt": null },  // Functionsのみ書き込み
  "isAnonymous": false,            // App Clip発の匿名ユーザー
  "fcmToken": "…",
  "notificationsEnabled": true,
  "lastActiveAt": "<timestamp>",   // presence。フォアグラウンド中に60秒毎更新
  "counters": { "friends": 0, "followers": 0, "moments": 0 },  // Functions更新
  "createdAt": "<timestamp>"
}
```

### 2.2 `usernames/{handle}`（一意性の予約台帳）

```jsonc
{ "uid": "abc123" }
```

- 作成はFunctions `registerHandle`（トランザクションで存在チェック→予約→users更新）。
- handleは小文字englishのみ・3〜20文字・正規表現 `^[a-z0-9_]{3,20}$`（`MomentCore`のValidationにも同一実装）。

### 2.3 フォロー / 友達

- クライアントは `followRequests` を作るだけ。承認されたら Functions が
  `followers` / `following` を両側に書き、**相互フォローが成立した時点で
  `friends` を両側に作成**する。
- 「友達」= 相互フォロー。撮影に誘えるのは `friends` のみ（プロを除く。後フェーズ）。
- `quickInvites` は `friends` のサブセットを本人が手動登録。
  **相手には一切見えない**（ルールで本人以外read不可。§5）。

```jsonc
// followRequests/{requestId}   requestId = `${fromUid}_${toUid}`
{
  "from": "uidA", "to": "uidB",
  "status": "pending",           // pending → accepted / declined
  "createdAt": "<timestamp>"
}
```

### 2.4 `captureSessions/{sessionId}`（撮影セッション）

RTC（LiveKit）の接続状態とは独立に、撮影フローの真実の状態を持つ。
案D（映像なしフォールバック）でもこのドキュメントだけでフローが成立する。

```jsonc
{
  "hostUid": "uidA",
  "participantUids": ["uidA"],        // 参加確定順に追加。無料は最大2
  "maxParticipants": 2,               // グループMoment(課金)で3+
  "state": "waiting",
  // waiting(相手待ち) → connecting(全員join済) → countdown → capturing
  //   → exchanging(アップロード待ち) → review(双方承認待ち) → closed
  //   ／ どこからでも cancelled
  "rtcRoomName": "session_xxx",       // LiveKitルーム名
  "captureAt": null,                  // countdown開始時にFunctionsが serverTimestamp+3s を書く
  "uploads": {                        // uid → Storageパス。全員分揃ったら exchanging→review
    "uidA": "sessions/xxx/uidA.jpg"
  },
  "momentId": null,                   // review移行時にFunctionsがmomentsを作成しIDを書く
  "createdAt": "<timestamp>",
  "expiresAt": "<timestamp>"          // 作成+30分。Firestore TTLで自動削除
}
```

状態遷移の書き込み権限:

- `waiting→connecting` 、`uploads` への自分のパス追加: 参加者本人。
- `countdown` 開始（`captureAt` の確定）と `review` 以降: **Functionsのみ**
  （callable `startCountdown` / Storageアップロード完了トリガ）。
- シャッター同期: 各端末は `captureAt`（サーバー時刻）と自端末クロックの
  オフセットを補正して同時撮影する（`01_tech_stack.md` §3）。

### 2.5 `invites/{inviteId}`

アプリ内招待もApp Clipリンク招待も同じドキュメントを使う。

```jsonc
{
  "sessionId": "session_xxx",
  "from": "uidA",
  "to": "uidB",                 // リンク招待(App Clip)の場合は null
  "token": "8Yk3…",             // URL用ランダムトークン(128bit)。リンク招待のみ
  "status": "pending",          // pending → accepted / expired / revoked
  "createdAt": "<timestamp>",
  "expiresAt": "<timestamp>"    // 作成+30分。TTL削除
}
```

- 発行はFunctions `createInvite`（招待者が友達か・セッション定員内かを検証）。
- App Clip側はURLの `token` を callable `redeemInvite` に渡す。Functionsが
  トークン検証→匿名UIDを `participantUids` に追加→セッション情報を返す。
  **App ClipにはFirestoreの直接読み取り権限を極力与えない**（サイズ・権限の両面で有利）。

### 2.6 `moments/{momentId}` — 共同Momentの核心

```jsonc
{
  "participants": ["uidA", "uidB"],       // 必ずソート済み。array-contains用
  "pairKey": "uidA_uidB",                 // ソート済みuidを_連結。2人のアルバム検索用
  "participantInfo": {                    // 表示用スナップショット
    "uidA": { "displayName": "A", "photoURL": "…", "slot": "top" },
    "uidB": { "displayName": "B", "photoURL": "…", "slot": "bottom" }
  },
  "media": {
    "uidA": { "path": "moments/xxx/uidA.jpg", "width": 1080, "height": 1920 },
    "uidB": { "path": "moments/xxx/uidB.jpg", "width": 1080, "height": 1920 }
  },
  "status": "pending",
  //  pending   : 撮影済み・双方承認待ち（当人のみ閲覧可）
  //  published : 公開済み（visibilityに従い閲覧可）
  //  private   : 公開しないが2人のアルバムに保存（当人のみ閲覧可）
  //  archived  : 全参加者が非表示にした。誰からも見えない（物理削除はしない）
  "visibility": "pair",                   // pair / followers / public
  "approvals": {
    "uidA": { "approved": true,  "visibility": "followers", "at": "<ts>" },
    "uidB": { "approved": false, "visibility": null,        "at": null }
  },
  "hidden": { "uidA": false, "uidB": false },  // 各自の「自分側非表示」フラグ（§2.6.1）
  "capturedAt": "<timestamp>",
  "publishedAt": null,                    // Functionsが公開確定時に設定
  "createdAt": "<timestamp>"
}
```

**双方承認 → 公開の仕組み:**

1. `review` 状態でFunctionsが `status: "pending"` のMomentを作成。
2. 各参加者は `approvals.{自分のuid}` **だけ**を更新できる（ルールで強制。§5）。
   投稿ボタン = `approved: true` + 希望する `visibility`。
3. Firestoreトリガ `onMomentApprovalWritten` が全員の `approved == true` を検知したら:
   - `visibility` を確定（**参加者の希望が異なる場合は最も狭い方**: pair > followers > public の順で優先）
   - `status: "published"`、`publishedAt` を設定
   - フィードへファンアウト（§6）
4. 一定時間（24h）承認が揃わない場合、スケジュールFunctionが `status: "private"` に落とす
   （= 「投稿されない場合は2人のアルバムへ」の実装）。【決定済み】

**2.6.1 削除ではなく「自分側の非表示」（決定事項）**

思い出の所有権は双方にあるため、クライアントによる物理削除は行わない。

- 各参加者は `hidden.{自分のuid}` **だけ**を true/false に更新できる（ルールで強制）。
- 自分が hidden にしたMomentは、自分のフィード・プロフィール・アルバムに表示しない
  （参加者自身の閲覧はクライアント側フィルタで除外。同時に自分の
  `users/{uid}/feed/{momentId}` は本人が削除してよい）。
- 相手側の表示、およびフォロワー/全体への公開状態は**変わらない**
  （published のまま。片方の非表示は他者の閲覧に影響しない）。
- **全参加者が hidden にした時点**で、Firestoreトリガ `onMomentHiddenWritten` が
  `status: "archived"` に変更し、全フォロワーの feed からエントリを削除する。
  archived は参加者を含む誰のクエリにも出さない（復元・完全削除のポリシーは後フェーズで決定。
  当面はデータ・画像とも保持する）。

### 2.7 `users/{uid}/feed/{momentId}`（友達フィード）

```jsonc
{
  "momentId": "xxx",
  "participants": ["uidA", "uidB"],
  "participantInfo": { /* momentsからコピー */ },
  "previewPath": "moments/xxx/uidA.jpg",
  "publishedAt": "<timestamp>"
}
```

- 公開確定時にFunctionsが配信先を計算して書き込む:
  - `visibility: "pair"` → 参加者2人のfeedのみ
  - `visibility: "followers"` → 両参加者のfollowers全員 + 参加者本人
  - `visibility: "public"` → followersと同じ配信 +「発見」はfeedを使わず `moments` を直接クエリ
- フォロワー1万人超のような規模はプロプラン導入時に再設計（MVPでは考えない）。

---

## 3. 「発見」タブのクエリ

ファンアウトせず `moments` を直接クエリする:

```
moments
  .where("visibility", "==", "public")
  .where("status", "==", "published")
  .order(by: "publishedAt", descending: true)
  .limit(30)
```

人気順・おすすめは後フェーズ（`popularityScore` フィールドをFunctionsで日次計算する設計を予約）。

---

## 4. Storage構成

```
sessions/{sessionId}/{uid}.jpg   ← 撮影直後の一時アップロード（公開前）
moments/{momentId}/{uid}.jpg     ← 公開/保存が確定した本画像（Functionsがコピー）
users/{uid}/avatar.jpg
```

- `sessions/` は本人のみ書き込み可・セッション参加者のみ読み取り可。
  期限切れセッションの残骸はライフサイクルルール（7日）で自動削除。
- `moments/` の読み取りは **cross-service rules**（Storageルール内の
  `firestore.get()`）でFirestoreの `moments/{momentId}` の可視性判定と完全に一致させる。
  書き込みはFunctions（Admin SDK）のみ。

---

## 5. セキュリティルール方針（擬似コード）

実ファイルは `firestore.rules`。ここでは意図を固定する。

```js
function signedIn() { return request.auth != null; }
function isMe(uid)  { return signedIn() && request.auth.uid == uid; }

// ---- users ----
match /users/{uid} {
  allow read: if signedIn();                       // プロフィールは登録者全員に公開
  allow create, update: if isMe(uid)
      && !request.resource.data.diff(resource.data)
            .affectedKeys().hasAny(["premium", "isPro", "counters"]); // Functions専用フィールド保護
  match /quickInvites/{friendUid} {
    allow read, write: if isMe(uid);               // ★本人以外は存在も見えない
  }
  match /followers/{f}  { allow read: if signedIn(); allow write: if false; }
  match /following/{f}  { allow read: if isMe(uid); allow write: if false; }
  match /friends/{f}    { allow read: if isMe(uid); allow write: if false; }
  match /feed/{id}      { allow read, delete: if isMe(uid); allow create, update: if false; }
                          // deleteは「自分側の非表示」時に本人が自分のfeedから消すため
  match /favorites/{id} { allow read, write: if isMe(uid); }
}

// ---- moments ----
match /moments/{momentId} {
  function isParticipant() {
    return signedIn() && request.auth.uid in resource.data.participants;
  }
  function isFollowerOfAnyParticipant() {
    // ルールはループ不可のため添字で判定（2人Moment前提。グループ対応は§8）
    return exists(/databases/$(database)/documents/users/$(resource.data.participants[0])/followers/$(request.auth.uid))
        || exists(/databases/$(database)/documents/users/$(resource.data.participants[1])/followers/$(request.auth.uid));
  }

  allow read: if isParticipant()
      || (resource.data.status == "published" && (
            resource.data.visibility == "public"
         || (resource.data.visibility == "followers" && isFollowerOfAnyParticipant())
      ));

  allow create: if false;                          // 作成はFunctionsのみ
  allow delete: if false;                          // 物理削除は誰もできない（非表示方式。§2.6.1）

  // 参加者ができる更新は次の2種のみ:
  //   (a) pending中に自分のapprovalsを書く（投稿ボタン）
  //   (b) いつでも自分のhiddenフラグを書く（自分側の非表示/再表示）
  allow update: if isParticipant() && (
      (  resource.data.status == "pending"
      && request.resource.data.diff(resource.data).affectedKeys()
           .hasOnly(["approvals"])
      && request.resource.data.approvals.diff(resource.data.approvals)
           .affectedKeys().hasOnly([request.auth.uid]) )
   || (  request.resource.data.diff(resource.data).affectedKeys()
           .hasOnly(["hidden"])
      && request.resource.data.hidden.diff(resource.data.hidden)
           .affectedKeys().hasOnly([request.auth.uid]) )
  );
}

// ---- captureSessions ----
match /captureSessions/{sessionId} {
  allow read: if signedIn() && request.auth.uid in resource.data.participantUids;
  allow create: if signedIn() && request.resource.data.hostUid == request.auth.uid
      && request.resource.data.state == "waiting";
  allow update: if signedIn() && request.auth.uid in resource.data.participantUids
      && request.resource.data.diff(resource.data).affectedKeys()
           .hasOnly(["state", "uploads"]);          // captureAt等はFunctionsのみ
  // 遷移の妥当性(waiting→connecting等)は簡易チェックに留め、最終防衛はFunctions側
}

// ---- invites / usernames / followRequests ----
match /invites/{id}      { allow read, write: if false; }   // Functions専用(redeemはcallable経由)
match /usernames/{h}     { allow read: if signedIn(); allow write: if false; }
match /followRequests/{id} {
  allow create: if signedIn() && request.resource.data.from == request.auth.uid
      && request.resource.data.status == "pending";
  allow read: if signedIn()
      && (resource.data.from == request.auth.uid || resource.data.to == request.auth.uid);
  allow update: if signedIn() && resource.data.to == request.auth.uid
      && request.resource.data.diff(resource.data).affectedKeys().hasOnly(["status"]);
}
```

**公開範囲3段階の強制ポイントまとめ:**

| 範囲 | 強制手段 |
|---|---|
| 2人だけ | `moments` read: `isParticipant()` のみ通過。Storageもcross-serviceで同判定 |
| フォロワー | `users/{参加者}/followers/{閲覧者}` の `exists()`。followersはFunctionsしか書けないので偽装不可 |
| 全体 | `status == published` 必須。pending/privateは何があっても第三者に見えない |

---

## 6. Cloud Functions 一覧（データモデルに関わるもの）

| 関数 | 種別 | 役割 |
|---|---|---|
| `registerHandle` | callable | ユーザー名の一意予約 |
| `respondFollowRequest` トリガ | Firestore trigger | 承認時にfollowers/following/friendsを整備、counters更新 |
| `createInvite` | callable | 招待作成+トークン発行+招待通知送信 |
| `redeemInvite` | callable | トークン検証、participantUidsへ追加（App Clip匿名UID含む） |
| `startCountdown` | callable | 全員join確認後 `captureAt = serverTime + 3s` を設定 |
| `onSessionUploadComplete` | Firestore trigger | uploads全員分完了→`moments`(pending)作成→state=review |
| `onMomentApprovalWritten` | Firestore trigger | 全員承認→visibility確定→published→ファンアウト |
| `onMomentHiddenWritten` | Firestore trigger | 全参加者がhidden→`status: "archived"`+全feedから削除 |
| `expirePendingMoments` | scheduled (1h毎) | 24h未承認のpendingをprivateへ |
| `issueRTCToken` | callable | セッション参加者にLiveKitルームトークンを発行 |
| `sendRandomNotifications` | scheduled | 10〜19時のランダム通知（後フェーズ） |

---

## 7. インデックス / TTL

- 複合インデックス:
  - `moments`: (`visibility` ASC, `status` ASC, `publishedAt` DESC) — 発見タブ
  - `moments`: (`pairKey` ASC, `capturedAt` DESC) — 2人のアルバム
  - `moments`: (`participants` array-contains, `status` ASC, `capturedAt` DESC) — プロフィール一覧
- TTLポリシー: `captureSessions.expiresAt` / `invites.expiresAt`

---

## 8. 将来拡張への備え（実装はしないが壊さない）

- **グループMoment(3+)**: `participants` は既に配列。ルールの `isFollowerOfAnyParticipant()` は
  添字0/1固定のため、グループ対応時は「followers可視のグループMomentはFunctionsが
  `audienceUids` を事前計算して埋め込む」方式に切り替える（ルールの制約回避）。
- **プロプラン**: `users.isPro` + 片方向フォロー許可フラグ。発見タブのクエリは変更不要。
- **ストリーク/思い出カレンダー**: `pairKey` ごとの集計を `pairs/{pairKey}` コレクションに
  Functionsで積む設計を予約（MVP対象外）。
