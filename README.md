# Workflow Radar

Workflow Radar 是一個 Local-first 的流程診斷工具，採用本機 SQLite 儲存案例與設定。

這個 repository 是公開分享版本，適合同學 fork、clone 後在自己的電腦上使用。請不要把真實訪談紀錄、SQLite database、備份資料、`.env` 或 API key commit 進 repository。

## 安裝與啟動

```bash
pnpm install
pnpm dev
```

啟動後可用以下指令直接啟動同一套 runtime：

```bash
pnpm workflow-radar
pnpm wfr
```

## 安裝全域 `wfr` 指令

如果你希望在任何終端機位置都能直接輸入 `wfr` 啟動 Workflow Radar，先在 repo 根目錄執行：

```bash
bash scripts/install-wfr.sh
```

安裝後可直接啟動：

```bash
wfr
```

或使用完整指令：

```bash
workflow-radar
```

安裝腳本會建立：

- `~/.local/bin/wfr`
- `~/.local/bin/workflow-radar`

如果終端機找不到 `wfr`，請確認 `~/.local/bin` 在 PATH 內：

```bash
export PATH="$HOME/.local/bin:$PATH"
```

解除安裝：

```bash
rm ~/.local/bin/wfr ~/.local/bin/workflow-radar
```

預設 API 與前端位址：

- API：`http://127.0.0.1:8787`
- Web：`http://127.0.0.1:5173`

## 本機資料路徑

- 預設根目錄：`~/.workflow-radar`
- 資料庫：`~/.workflow-radar/data/workflow-radar.db`
- 設定：`~/.workflow-radar/data/settings.json`
- 秘密：`~/.workflow-radar/data/secrets.enc.json`
- 備份根目錄：`~/.workflow-radar/backups`

可透過 `WORKFLOW_RADAR_DATA_ROOT` 覆寫：

```bash
WORKFLOW_RADAR_DATA_ROOT=/tmp/workflow-radar pnpm dev
```

## 備份行為

- 手動備份：呼叫 `POST /api/backups/run`，預設建立 `manual` 批次。
- 日排程備份：API 伺服器啟動時會每天在設定時間（預設 03:00）建立 `scheduled` 批次。
- 每個批次會保留：
  - `workflow-radar.db`
  - `cases.json`
  - `cases.md`
  - `settings.json`
  - `manifest.json`
- 每種類型保留最近 7 筆（超過時移除最舊）
- 備份不會包含加密過的 `secrets.enc.json`

## 本機 Ollama

LLM 比對可直接設定本機 Ollama：

1. 前往「設定」頁面的 **LLM Provider**。
2. 選擇 `ollama`。
3. 設定 `baseUrl` 與 `model`。

## 驗證指令

```bash
pnpm test
pnpm --dir apps/api test
pnpm --dir apps/web test
pnpm lint
```
