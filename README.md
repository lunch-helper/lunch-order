# LINE 午餐點餐機器人

拍紙本菜單 → AI 辨識成品項 → 群組裡的同事用自己的 LINE 點餐 → 自動統計份數、備註、每人金額和收款。

點餐頁網址：https://lunch-helper.github.io/lunch-order/

## 想自己建一套？

不用會寫程式，全部在網頁上操作，大約 1～1.5 小時。

| 文件 | 給誰看 | 內容 |
|---|---|---|
| [SETUP.md](SETUP.md) | 要建置的人 | 從零開始的設定教學、功能說明、常見問題 |
| [docs/notes-template.txt](docs/notes-template.txt) | 要建置的人 | 記事本範本，記下過程中拿到的 key 和網址 |
| [docs/TEACHING.md](docs/TEACHING.md) | 教別人做的人 | 要給學員什麼、上課前準備、上課節奏、常卡關的地方 |

以下是給開發者看的技術說明。

## 流程

1. 管理員在點餐頁的「管理」分頁拍菜單，Gemini 辨識出品名、價格、分類、規格（大小份/加價）。
2. 管理員核對、修改，填店名、電話、截止時間，按發布。
3. 用「分享到群組」或在群組輸入「今日菜單」，機器人回覆點餐按鈕（都不吃推播額度）；也可選擇推播。
   發布時可以選「只限某個群組的成員」：後端用 LINE 的群組成員查詢（`/v2/bot/group/{groupId}/member/{userId}`，不吃推播額度）確認身分，不是成員就看不到、點不了、看不到收款資訊；在別的群組或 1 對 1 聊天輸入「今日菜單」也不會出現。管理員一律看得到全部。
4. 同事在 LIFF 頁選品項、份數、備註（少飯、不要香菜…），截止前可以修改或取消，也可以在購物車直接改規格、甜度冰塊、加料。快截止還沒送出會提醒。管理員可以延長截止，或一鍵打開 LINE 分享「快截止」「餐到了」的通知（不吃推播額度）。
5. 截止或管理員按「結單」後，統計頁顯示：每個品項的份數（相同備註合併）、誰點了什麼、每人金額、總金額、打電話用的文字，以及每人付款狀態（未付／自稱已付／已確認）。同事送出訂單後會看到金額與收款碼並可按「我付了」，管理員一鍵確認收款、分享未付名單；「欠款總表」列出每個人跨菜單還欠多少，可以一次全部確認（見 SETUP.md「收款與付款追蹤」）。

## 自動更新

GitHub Pages 會讓瀏覽器暫存網頁 10 分鐘，LINE 內建瀏覽器有時更久。發布時 `.github/workflows/pages.yml` 會從 `liff/app.js` 的 `APP_BUILD` 產生 `version.txt`；點餐頁打開時不經快取讀它，比手上的版本新就用 `https://liff.line.me/…&_v=版本` 重開一次（同一版本 10 分鐘內只重開一次）。改版時記得改 `APP_BUILD` 和 `index.html` 裡的 `?v=`。

## 架構

```
同事手機 LINE ──► LIFF 點餐頁（GitHub Pages，純 HTML/JS）
                     │  POST text/plain + LINE access token
                     ▼
              Google Apps Script 網頁應用程式 ◄── LINE Webhook（?key=密語）
                     │                 │
              Google 試算表        LINE Messaging API（reply / push）
              (Menus/Orders/Payments…)  Gemini API（讀菜單照片）
```

## 檔案

| 檔案 | 說明 |
|---|---|
| `apps-script/Code.gs` | 後端：Webhook、API、LINE/Gemini 呼叫、試算表存取、`setupSheets` / `generateWebhookKey` / `checkConfig` 小工具 |
| `apps-script/Core.gs` | 純邏輯：菜單整理、訂單驗證與計價、統計彙整、叫餐文字、時間處理 |
| `apps-script/appsscript.json` | Apps Script 設定（時區、最小權限） |
| `liff/index.html` `app.js` `style.css` | 點餐頁 + 管理頁 |
| `liff/config.js` | **要填** LIFF_ID 和 API_URL |
| `liff/core.js` | `Core.gs` 的複本（`npm run sync` 產生） |
| `liff/mock.js` | 模擬模式（網址加 `?mock=1`，不用 LINE 和後端就能看畫面） |
| `tests/` | Node 單元測試，含 Apps Script 服務的模擬 |
| `tools/preview.js` | 用無頭 Chrome 開模擬模式、自動操作並截圖 |
| `tools/deploy-gh-pages.sh` | （選用）用 git 推到自己的 GitHub Pages（這個 repo 改用下面的 GitHub Actions，不需要） |
| `.github/workflows/pages.yml` | 推到 main 時自動跑測試，通過才把 `liff/` 發布到 GitHub Pages |
| `screenshots-preview/` | 模擬模式截圖 |
| `SETUP.md` `docs/` | 建置教學、記事本範本、教學者指南 |

## 開發

```bash
npm test            # 單元測試（Node 22+）
npm run sync        # 改了 Core.gs 後同步到 liff/core.js
npm run preview     # 截圖到 screenshots-preview/（需要 Chrome）
```

本機看畫面：在 `liff/` 開一個靜態伺服器（例如 `python -m http.server`），打開 `http://localhost:8000/?mock=1`。
`?mock=1&view=admin-summary` 直接看統計頁。

## 更新流程

- **網頁（`liff/`）**：推到 `main` 就好，GitHub Actions 跑完測試後自動發布，約 1～2 分鐘。
- **後端（`apps-script/`）**：推到 `main` 只是存版本。還要把 `Code.gs`、`Core.gs` 貼到 Apps Script → 儲存 →「部署」→「管理部署作業」→ 鉛筆 → 版本選「新版本」→「部署」（不要按「新增部署作業」）。
- 改了 `Core.gs` 要執行 `npm run sync`，`liff/core.js` 才會一致（測試會檢查）。

## 限制

- Apps Script 讀不到 HTTP header，無法驗證 LINE 簽章，改用 Webhook 網址密語 + 只用 reply 回應（詳見 SETUP.md「安全說明」）。
- 每次操作約 1～3 秒（Apps Script 速度）。
- 菜單發布後不能修改品項；要改就重新發布一份（舊的訂單不會帶過去）。
- 「時價」品項以 $0 計算，統計頁會提醒。
