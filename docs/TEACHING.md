# 教學者指南：帶別人建一套點餐小幫手

這份是給「教別人做」的人看的。學員本人照 [SETUP.md](../SETUP.md) 一步一步做就好。

## 要給學員的東西

只要給這兩個連結，不用另外傳檔案：

| 給什麼 | 連結 | 用途 |
|---|---|---|
| 設定教學 | <https://github.com/lunch-helper/lunch-order/blob/main/SETUP.md> | 從頭到尾的步驟 |
| 記事本範本 | <https://github.com/lunch-helper/lunch-order/blob/main/docs/notes-template.txt> | 記下過程中拿到的 key 和網址（右上「Download raw file」可以下載） |

學員會用到的程式檔案，教學裡都附了連結，不用另外準備：

| 檔案 | 學員怎麼用 | 在哪一步 |
|---|---|---|
| `apps-script/Code.gs` | 複製貼到 Apps Script | 步驟 4 |
| `apps-script/Core.gs` | 複製貼到 Apps Script | 步驟 4 |
| `apps-script/appsscript.json` | （選做）複製貼到 Apps Script | 步驟 4 |
| `liff/config.js` | Fork 之後在 GitHub 上改兩個值 | 步驟 8-2 |
| 其他檔案 | 不用動，Fork 時會一起複製 | 步驟 8-1 |

## 上課前請學員先準備

可以提前一天傳給學員：

```
上課前請先準備好：
1. 電腦（用 Chrome 瀏覽器）和有 LINE 的手機
2. 個人的 Google 帳號（Gmail），公司帳號可能會被擋
3. GitHub 帳號：https://github.com/signup 免費註冊（要收 email 驗證碼，先註冊好）
4. 確認能登入 LINE Developers：https://developers.line.biz/console/ （用自己的 LINE 帳號登入）
大約需要 1～1.5 小時。
```

## 建議的上課節奏

| 時間 | 內容 | 對應步驟 |
|---|---|---|
| 0:00 | 先示範一次成品：發布菜單、同事點餐、統計、付款 | — |
| 0:10 | LINE 機器人和 LIFF | 步驟 1、2 |
| 0:35 | Gemini key、試算表、貼程式、填屬性 | 步驟 3、4、5 |
| 0:55 | 部署、接 Webhook、設管理員 | 步驟 6、7 |
| 1:10 | GitHub Fork、改 config.js、發布 | 步驟 8 |
| 1:25 | 拉進群組實際點一次餐，照「完成檢查表」逐項確認 | 步驟 9 |

## 學員最常卡住的地方

| 狀況 | 原因 | 怎麼處理 |
|---|---|---|
| 同事打不開點餐頁、一直跳登入 | LINE Login channel 還是 Developing | 步驟 2-3：改成 **Published** |
| 管理員看不到「管理」分頁 | 機器人和 LINE Login 不在同一個 Provider，或 userId 填錯 | 步驟 1-4、步驟 7 |
| 機器人在群組不回話 | Webhook 沒開、自動回應沒關、Webhook 網址少了 `?key=` | 步驟 1-7、步驟 6 |
| Apps Script 授權時出現「Google 尚未驗證」 | 正常現象 | 按「進階」→「前往…（不安全）」 |
| Apps Script 執行說語法錯誤 | 程式只複製到一半 | 用 GitHub 的「Copy raw file」按鈕重新複製 |
| 部署後網址變了 | 按到「新增部署作業」 | 以後都用「管理部署作業」→ 鉛筆 →「新版本」 |
| 點餐頁顯示「後端回應不是 JSON」 | `API_URL` 不是 `/exec` 結尾，或部署時沒選「所有人」 | 步驟 6、步驟 8-2 |
| 點餐頁連到別人的後端 | Fork 後沒改 `config.js` | 步驟 8-2 |
| Actions 沒有動作 | Fork 的 repo 要手動啟用 workflow | 步驟 8-3 第 2 點 |
| AI 辨識出現 429 | Gemini 免費額度用完 | 等一下再試，或把 `GEMINI_MODEL` 設成 Flash-Lite |

## 要提醒學員的事

- **密碼不要給你看**：Channel access token、Channel secret、Gemini API key、WEBHOOK_KEY 都是密碼。協助時請學員遮住，不要截圖給你，也不要貼到群組。
- **推播要省著用**：輕用量方案每月 200 則，推播到群組是「人數 × 次數」。平常用「分享到群組」或在群組打「今日菜單」，都不算額度。
- **以後怎麼更新**：原作者出新版時，學員按「Sync fork」更新網頁；如果新版改了後端，還要把 `Code.gs`、`Core.gs` 重新貼到 Apps Script 並部署新版本（SETUP.md「以後怎麼更新」）。
- **Sync fork 衝突時不要按 Discard**：會把學員自己的 `config.js` 換回原作者的設定。
