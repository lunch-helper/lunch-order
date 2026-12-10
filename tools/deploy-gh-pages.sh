#!/usr/bin/env bash
# 把 liff/ 推到你自己的 GitHub repo（給會用 git 的人；不會用就照 SETUP.md 步驟 8 用網頁上傳）
# 用法：tools/deploy-gh-pages.sh https://github.com/你的帳號/line-lunch.git
# 需要你自己的 git 登入（例如 Git Credential Manager 或 gh auth login）。這個腳本不會存任何密碼。
set -euo pipefail
REPO="${1:?請給 repo 網址，例如 https://github.com/你的帳號/line-lunch.git}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
grep -q "LIFF_ID: ''" "$ROOT/liff/config.js" && { echo "liff/config.js 的 LIFF_ID 還沒填"; exit 1; }
TMP="$(mktemp -d)"
cp "$ROOT"/liff/*.html "$ROOT"/liff/*.js "$ROOT"/liff/*.css "$TMP"/
touch "$TMP/.nojekyll"
cd "$TMP"
git init -q -b main
git add -A
git commit -qm "deploy $(date '+%Y-%m-%d %H:%M')"
git push -f "$REPO" main
echo "完成。到 repo 的 Settings → Pages 選 main / (root)，1～2 分鐘後生效。"
