/**
 * Moment Cloud Functions エントリポイント。
 *
 * 設計の正: docs/02_data_model.md §6（関数一覧と責務）
 * 実装順序: docs/06_implementation_roadmap.md（各タスクで下記exportを有効化する）
 *
 * 命名・分割方針:
 *   users.ts    … registerHandle, deleteAccount            (T-11, T-30)
 *   friends.ts  … respondFollowRequest trigger             (T-13)
 *   sessions.ts … createInvite, redeemInvite, startCountdown,
 *                 onSessionUploadComplete                  (T-16)
 *   rtc.ts      … issueRTCToken                            (T-20)
 *   moments.ts  … onMomentApprovalWritten, onMomentHiddenWritten,
 *                 expirePendingMoments                     (T-24)
 *   notifications.ts … 招待/承認通知, sendRandomNotifications(Phase 3) (T-28)
 */
import { setGlobalOptions } from "firebase-functions/v2";
import { initializeApp } from "firebase-admin/app";

initializeApp();

// 東京リージョン。クライアントのFunctions呼び出しも同リージョンを指定すること
setGlobalOptions({ region: "asia-northeast1", maxInstances: 10 });

// ---- T-11 ----
// export { registerHandle } from "./users";
// ---- T-13 ----
// export { respondFollowRequest } from "./friends";
// ---- T-16 ----
// export { createInvite, redeemInvite, startCountdown, onSessionUploadComplete } from "./sessions";
// ---- T-20 ----
// export { issueRTCToken } from "./rtc";
// ---- T-24 ----
// export { onMomentApprovalWritten, onMomentHiddenWritten, expirePendingMoments } from "./moments";
// ---- T-28 ----
// export { onApprovalNotify } from "./notifications";
// ---- T-30 ----
// export { deleteAccount } from "./users";
