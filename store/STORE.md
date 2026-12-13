# Publishing Hacker Statusbar to the Chrome Web Store

Everything the dashboard asks for is ready in this folder:

| Asset | File |
|---|---|
| Package to upload | `hacker-statusbar-1.0.0.zip` (not in git, build it with the command under "Updating later") |
| Store icon (128x128 PNG, inside the zip too) | `../hacker-statusbar/icons/icon-128.png` |
| Screenshots (1280x800, at least 1 required) | `screenshot-1-link.png`, `screenshot-2-loading.png` |
| Promo tiles (440x280, 1400x560) | optional, not made |

## 1. One-time account setup

1. Turn on 2-Step Verification for the Google account you'll publish with. The
   store requires it to publish or update.
2. Open the Developer Dashboard (https://chrome.google.com/webstore/devconsole),
   accept the developer agreement and pay the one-time US$5 fee. The account
   email can't be changed later.
3. On the Account page, add and verify a contact email.
4. Declare trader or non-trader. A free personal extension is normally
   non-trader. Traders have to show their legal name, phone and address on the
   listing.

## 2. Upload

Dashboard > **Add new item** > choose `hacker-statusbar-1.0.0.zip` > **Upload**.

## 3. Store listing tab

- **Description**:

  > Hacker Statusbar puts a terminal-style status bar at the bottom of every page.
  >
  > - Hover a link to see its full URL in green Monaco text on black.
  > - Links inside frames, SVG links and keyboard-focused links work too.
  > - While a page loads, the bar shows "Waiting for host...", "Transferring
  >   data from host..." and the hosts the page reads from, and a gear spins
  >   over the page.
  > - It stays the same size when you zoom a page.
  >
  > Everything happens inside the page. The extension collects nothing and sends
  > nothing anywhere.

- **Category**: Make Chrome Yours > Functionality & UI (or Tools).
- **Language**: English.
- **Store icon**: `icon-128.png`. **Screenshots**: the two PNGs in this folder.
- Leave "Firefox" out of the name and text. It is another browser's trademark.

## 4. Privacy tab

- **Single purpose**: Shows where links go and what a page is loading in a
  status bar at the bottom of the page, with a spinning loader while pages load.
- **Permission justification**:
  - `webNavigation`: Detects when the current tab starts navigating to a new
    page, and when that navigation is cancelled or turns into a download, so the
    page still on screen can show "Waiting for host..." with the loader and then
    hide it again.
  - Host permission (content script on all sites): The status bar and loader
    are drawn inside every page the user visits, and need to see which link the
    mouse is over. Nothing is stored or sent anywhere.
- **Remote code**: No, I am not using remote code.
- **Data usage**: tick none of the data types. Tick the three certifications.
- **Privacy policy URL**:
  https://github.com/java-lang-goutam/hacker-statusbar/blob/main/PRIVACY.md

## 5. Distribution tab

- Free, all regions.
- Visibility: **Public** (listed in the store), **Unlisted** (anyone with the
  link can install, not searchable) or **Private** (only trusted testers or a
  Google Group you manage).

## 6. Submit

Click **Submit for review**. Untick "publish automatically" if you want to
publish by hand after approval (you then have 30 days). Most reviews finish in
a few days but can take a few weeks. All-sites access gets extra scrutiny, so
expect the longer end. New publishers can have at most 2 published extensions.

Once the store version is installed, remove the unpacked copy from
`chrome://extensions`, or every page will get two bars.

## Updating later

1. Raise `"version"` in `hacker-statusbar/manifest.json` (every upload needs a
   higher number).
2. Rebuild the zip from the `hacker-statusbar` folder:

   ```bash
   zip -r -X ../store/hacker-statusbar-1.0.1.zip manifest.json background.js content.js gear.js icons -x '*.DS_Store'
   ```

3. Dashboard > your item > **Package** > **Upload new package**, then submit.

To redraw the icons or screenshots, edit `tools/icon.svg` or `tools/demo.html`
and run `node tools/store-assets.mjs <path to Chrome for Testing>`.
