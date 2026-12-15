# OnePixelOkGoGo

**English** · [繁體中文](docs/README-zh-TW.md) · [日本語](docs/README-ja.md) · [Français](docs/README-fr.md)

## Is that button 2 px too low?

Overlay a Figma export or screenshot on your live page in Chrome. Fade it in, line up the edges, and measure the gap before you touch the CSS.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/onepixelokgogo/mgojihpngfjnhidaeoeedjbkcegddcdc)** · [See it in action](docs/screenshots/quickstart.gif)

![Two horizontal guides mark a 24 px gap above the button. A vertical guide checks the left edge.](docs/screenshots/measure.png)

## Check a layout in one tab

1. Open the page at the design width and click the **OnePixelOkGoGo** toolbar icon. In **Layers**, drop an image onto the panel or choose **Upload** or **Paste**.
2. Set **Opacity** to 50%. For a 2× export, start with **Scale** at `0.5`. Align the card’s top-left corner with the reference, then lock the layer.
3. Toggle the layer to spot a shift. In **Guides**, add two **+ Horizontal** lines and drag them to the edges you want to compare. Adjacent parallel guides show the distance automatically.

> In the example, the guides sit at 536 and 560 px. If the spec calls for 22 px, you can report **“24 px above the button, 2 px too much.”**

## Tools for the next review

- **Layers** — Compare up to 50 layers. Show, lock or invert each one independently. Align to the viewport edges or center, then fine-tune X and Y as you drag.
- **Guides** — Move the panel out of the way. It stays within reach when you resize the window. Change guide color, width and line style to suit the page.
- **Local storage** — Each tab keeps its own images and guides in local browser storage. Reload to keep working. Closing the tab triggers cleanup. If a save fails, click the warning to retry.

## Keyboard shortcuts

In **Layers**, select a visible, unlocked layer. Locking prevents dragging, nudging, alignment and scaling. Text fields keep their usual keys.

| macOS | Windows / Linux | Action |
| --- | --- | --- |
| ↑ ↓ ← → / ⇧ + ↑ ↓ ← → | ↑ ↓ ← → / Shift + ↑ ↓ ← → | Move 1 px / 10 px with Shift |
| ⌥ S / ⌥ C | Alt+S / Alt+C | Show or hide / lock or unlock the selected layer |
| ⌥ I | Alt+I | Invert layer colors |
| ⌥⌘ S / ⌥⌘ C | Ctrl+Alt+S / Ctrl+Alt+C | In Guides, show or hide / lock or unlock guides |

## Try the latest source

Clone the repository or extract the ZIP. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. After updates, reload the extension and refresh the page. Store releases may differ.

Run the interaction tests with Node.js, Playwright and its Chromium installed. Set `NODE_PATH` to the shared `node_modules` directory if needed. The tests use a temporary browser profile and a local page.

```sh
node --check content.js
node tests/interaction.cjs
```

---

[Privacy](PRIVACY.md) · [Report an issue](https://github.com/smallma/one-pixel-ok-gogo/issues)

If this helped you catch a layout bug, star the project or share it with your team.
