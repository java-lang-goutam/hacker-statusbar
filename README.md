# Hacker Statusbar

A Chrome extension that puts a terminal-style status bar at the bottom of every
page.

- Hover a link and its full URL shows in green Monaco text on a black bar.
  Links inside iframes, SVG links and keyboard-focused links work too.
- While a page loads, the bar shows "Waiting for host...", "Transferring data
  from host..." and the hosts the page reads from, and a gear spins over the
  page.
- The bar keeps its size when you zoom a page.

It started as a port of a Firefox `userChrome.css` setup (a custom status panel
plus a rotating loading indicator). Chrome can't be restyled with CSS, so the
extension draws the same bar and loader inside each page instead.

![Hovering a link](store/screenshot-1-link.png)

![Waiting for the next page](store/screenshot-2-loading.png)

## Install from source

1. Clone this repo somewhere permanent. Chrome reads an unpacked extension from
   its folder every time it starts.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the `hacker-statusbar` folder.
4. Reload any tabs that were already open.

## Change the look

Edit `STYLE` at the top of [`hacker-statusbar/content.js`](hacker-statusbar/content.js)
(colors, font, sizes, the gear color `rgb(20, 20, 50)`), then click the reload
arrow on the extension's card in `chrome://extensions`.

## Limits

- Chrome's own small URL bubble still appears at the bottom-left when you hover
  a link. Extensions can't hide or restyle it.
- It can't draw on `chrome://` pages, the new tab page or the Chrome Web Store.
  For `file://` pages, turn on "Allow access to file URLs" in the extension's
  details.
- Fullscreen video and modal dialogs cover it.
- If a page keeps loading for more than 10 s after its content is ready, the
  gear goes away (`LOADER_MAX_MS` in `content.js`).

## How it works

- `hacker-statusbar/content.js` runs in every frame. The top frame draws the bar
  and loader in a closed shadow root with a constructed stylesheet, so page CSS
  and strict Content-Security-Policy headers don't affect it. Iframes only
  report the link under the mouse.
- `hacker-statusbar/background.js` tells the page when its tab starts
  navigating away (for "Waiting for host..."), when that navigation is
  cancelled or turns into a download, and relays iframe link hovers to the top
  frame.

## Privacy

The extension collects nothing and makes no network requests. See
[PRIVACY.md](PRIVACY.md).

## Development

`test/run.mjs` loads the extension into a headless
[Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/)
(branded Chrome ignores `--load-extension`) and checks the bar and loader
against the local pages served by `test/server.py`:

```bash
python3 test/server.py 8765 &
node test/run.mjs "/path/to/Google Chrome for Testing" "$PWD/hacker-statusbar" 8765 test/out
```

`tools/store-assets.mjs` redraws the icons and store screenshots, and
[`store/STORE.md`](store/STORE.md) has the Chrome Web Store listing text and
privacy answers.

## Credits

- The gear in `hacker-statusbar/gear.js` is Firefox's settings icon, under the
  Mozilla Public License 2.0.
- The loader's look comes from `loading_indicator_rotating_image.css` in
  MrOtherGuy's firefox-csshacks (MPL 2.0).
