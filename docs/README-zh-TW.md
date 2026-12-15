# OnePixelOkGoGo

[English](../README.md) · **繁體中文** · [日本語](README-ja.md) · [Français](README-fr.md)

## 按鈕是不是低了 2px？

把 Figma 匯出的設計稿或截圖疊在 Chrome 裡的實際網頁上。先調淡圖層、對齊邊緣，量出差距再改 CSS。

**[從 Chrome 線上應用程式商店安裝](https://chromewebstore.google.com/detail/onepixelokgogo/mgojihpngfjnhidaeoeedjbkcegddcdc)** · [看操作示範](screenshots/quickstart.gif)

![兩條水平輔助線量出按鈕上方的 24px 間距，垂直線用來檢查左緣對齊。](screenshots/measure.png)

## 在同一個分頁完成驗稿

1. 把網頁調到設計稿的寬度，點工具列的 **OnePixelOkGoGo**。在 **Layers** 把圖片拖進面板，也可以用 **Upload** 上傳或 **Paste** 貼上。
2. 將 **Opacity** 調到 50%。如果設計稿是以 2 倍尺寸匯出，先把 **Scale** 設為 `0.5`。對齊兩張卡片的左上角，再鎖定圖層。
3. 切換圖層顯示，看按鈕有沒有跳動。到 **Guides** 點兩次 **+ Horizontal**，把線拖到要比較的兩個邊緣。相鄰的平行線會自動顯示間距。

> 圖中的水平線位於 536px 和 560px。假設設計稿標的是 22px，回報時就能寫清楚「**按鈕上方實測 24px，多了 2px**」。

## 換版型、換尺寸，接著比

- **Layers** — 最多可放 50 個圖層，各自顯示、鎖定或反相。可先靠齊視窗邊緣或置中，再拖曳微調，面板上的 X、Y 座標會即時更新。
- **Guides** — 面板擋到畫面就拖開，縮小視窗後仍能操作。輔助線的顏色、粗細和線型都能調整。
- **本機儲存** — 每個分頁的圖片和輔助線各自存在瀏覽器本機。重新整理會保留，關閉分頁時會觸發清除。儲存失敗時，點警示訊息即可重試。

## 快捷鍵

在 **Layers** 選取可見且未鎖定的圖層。鎖定後會停用拖曳、方向鍵微調、定位和縮放。網頁輸入欄位保留原本的鍵盤操作。

| macOS | Windows / Linux | 操作 |
| --- | --- | --- |
| ↑ ↓ ← → / ⇧ + ↑ ↓ ← → | ↑ ↓ ← → / Shift + ↑ ↓ ← → | 移動 1px，按住 Shift 移動 10px |
| ⌥ S / ⌥ C | Alt+S / Alt+C | 切換所選圖層的顯示／鎖定 |
| ⌥ I | Alt+I | 切換圖層反相 |
| ⌥⌘ S / ⌥⌘ C | Ctrl+Alt+S / Ctrl+Alt+C | 在 Guides 切換輔助線的顯示／鎖定 |

## 使用 GitHub 最新版

複製儲存庫或解壓縮 ZIP，開啟 `chrome://extensions`，啟用「開發人員模式」，點「載入未封裝項目」，選取含有 `manifest.json` 的資料夾。更新後先重新載入擴充功能，再重新整理網頁。商店版可能與原始碼版本不同。

開發驗證需安裝 Node.js、Playwright 與對應的 Chromium。共用安裝時，將 `NODE_PATH` 指向該 `node_modules`。測試會載入未封裝的擴充功能，使用暫存瀏覽器設定檔與本機測試頁，結束後清除。涵蓋拖曳、即時座標、慢速儲存、失敗重試、快捷鍵、視窗縮放、重複注入與分頁狀態。

```sh
node --check content.js
node tests/interaction.cjs
```

---

[隱私權說明](../PRIVACY.md) · [回報問題](https://github.com/smallma/one-pixel-ok-gogo/issues)

用它抓到跑版了嗎？可以在 GitHub 點顆星，或分享給一起驗稿的同事。
