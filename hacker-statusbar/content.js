// Hacker Statusbar: a Chrome port of two tweaks from firefox-styles:
//   - chrome/custom_status_bar.css: link URLs and load status in green Monaco
//     text on a black bar along the bottom of the page
//   - the rotating gear loader in userChrome.css, shown while a page loads
// Chrome has no userChrome.css and extensions can't restyle Chrome's own status
// bubble, so this draws the same bar and loader inside each page instead.

(() => {
  'use strict';

  if (globalThis.__hackerStatusbar) return;
  globalThis.__hackerStatusbar = true;

  // Values copied from the Firefox CSS. Edit here, then reload the extension.
  // --k undoes Chrome's page zoom so the bar stays the same size on zoomed sites.
  const STYLE = `
    :host { all: initial; --k: 1; }
    [hidden] { display: none !important; }

    /* custom_status_bar.css: #statuspanel */
    .bar {
      position: fixed;
      left: 0;
      bottom: 0;
      width: calc(100% - 5px);
      display: flex;
      pointer-events: none;
    }

    /* custom_status_bar.css: #statuspanel-label */
    .label {
      flex: 1;
      min-width: 0;
      margin: 0 1em 0 0;
      padding: calc(2px * var(--k)) calc(4px * var(--k)) calc(3px * var(--k));
      border: 1px solid #000;
      border-top-right-radius: 0.3em;
      background: #000;
      color: #00fd3f;
      opacity: 0.9;
      font: calc(13px * var(--k)) Monaco, Menlo, monospace;
      text-align: center;
      white-space: pre;
      overflow: hidden;
      text-overflow: ellipsis;
      direction: ltr;
    }

    /* userChrome.css: #statuspanel[type="status"]::after */
    .loader {
      position: fixed;
      top: calc(40vh - 100px * var(--k));
      left: calc(50% - 100px * var(--k));
      width: calc(200px * var(--k));
      height: calc(200px * var(--k));
      border-radius: 50%;
      box-shadow: 0 0 calc(40px * var(--k)) grey;
      background: rgba(127, 127, 127, 0.4);
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      animation: hsb-spin 2s linear infinite;
    }
    .loader svg {
      width: 70%;
      height: 70%;
      fill: rgb(20, 20, 50);
      fill-rule: evenodd;
    }
    @keyframes hsb-spin {
      to { transform: rotate(360deg); }
    }

    @media print {
      .bar, .loader { display: none !important; }
    }
  `;

  // If a page still hasn't finished loading this long after its DOM is ready
  // (a hung ad or a never-ending request), stop covering it with the loader.
  const LOADER_MAX_MS = 10000;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';

  // Absolute URL of the link an event happened in, or null.
  function linkUrl(event) {
    for (const node of event.composedPath()) {
      if (node.localName !== 'a' && node.localName !== 'area') continue;
      const href = node.getAttribute('href') ?? node.getAttributeNS(XLINK_NS, 'href');
      if (href == null) continue;
      try {
        return new URL(href, node.baseURI).href;
      } catch {
        return href;
      }
    }
    return null;
  }

  // Calls onChange(url or null) whenever the link under the mouse changes.
  function watchHover(onChange) {
    let current = null;
    const set = (url) => {
      if (url === current) return;
      current = url;
      onChange(url);
    };
    window.addEventListener('mouseover', (event) => set(linkUrl(event)), true);
    window.addEventListener(
      'mouseout',
      (event) => {
        if (!event.relatedTarget) set(null); // left the window or this iframe
      },
      true,
    );
    window.addEventListener('pagehide', () => set(null));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) set(null);
    });
  }

  if (window !== window.top) {
    // Iframes only report hovered links. The top frame draws the bar.
    watchHover((url) => {
      try {
        chrome.runtime.sendMessage({ hsb: 'hover', url }).catch(() => {});
      } catch {
        // The extension was reloaded or removed.
      }
    });
    return;
  }

  // ---- Top frame: state ----

  let hoverUrl = null; // link under the mouse in this page
  let frameUrl = null; // link under the mouse in an iframe, relayed by background.js
  let focusUrl = null; // link focused with the keyboard
  let waitingFor = null; // where this tab is navigating to, until that page takes over
  let loadStatus = null; // this page's own status while it loads
  let zoom = 1;

  const hostOf = (url) => {
    try {
      return new URL(url).host || url;
    } catch {
      return url;
    }
  };

  const readable = (url) => {
    try {
      return decodeURI(url);
    } catch {
      return url;
    }
  };

  // ---- Top frame: drawing ----

  let host = null;
  let bar;
  let label;
  let loader;
  let shown = { text: null, spin: false };

  function render() {
    const link = hoverUrl ?? frameUrl ?? focusUrl;
    let text = loadStatus;
    if (link != null) text = readable(link);
    else if (waitingFor != null) text = `Waiting for ${hostOf(waitingFor)}...`;
    const spin = waitingFor != null || loadStatus != null;
    const visible = text != null || spin;

    if (text === shown.text && spin === shown.spin && (!visible || host?.isConnected)) return;
    shown = { text, spin };
    if (!visible && !host?.isConnected) return;
    if (!mount()) return;
    label.textContent = text ?? '';
    bar.hidden = text == null;
    loader.hidden = !spin;
  }

  function mount() {
    const root = document.documentElement;
    if (!(root instanceof HTMLElement)) return false; // SVG or XML document
    if (!host) {
      host = document.createElement('hacker-statusbar');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = [
        'all: initial',
        'display: block',
        'position: fixed',
        'top: 0',
        'left: 0',
        'width: 0',
        'height: 0',
        'overflow: visible',
        'pointer-events: none',
        'z-index: 2147483647',
      ]
        .map((rule) => `${rule} !important;`)
        .join(' ');
      host.style.setProperty('--k', String(1 / zoom));

      // Closed shadow root and a constructed stylesheet: page CSS can't reach
      // in, and a strict Content-Security-Policy can't block the styles.
      const shadow = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLE);
      shadow.adoptedStyleSheets = [sheet];

      loader = part('loader');
      loader.append(gear());
      bar = part('bar');
      label = part('label');
      label.hidden = false;
      bar.append(label);
      shadow.append(loader, bar);
    }
    if (!host.isConnected) root.append(host);
    return true;
  }

  function part(className) {
    const element = document.createElement('div');
    element.className = className;
    element.hidden = true;
    return element;
  }

  function gear() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', globalThis.HSB_GEAR.viewBox);
    for (const d of globalThis.HSB_GEAR.paths) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  function setZoom(value) {
    zoom = value > 0 ? value : 1;
    host?.style.setProperty('--k', String(1 / zoom));
  }

  // ---- Top frame: this page's own load ----

  let resources = null;

  function finishLoading() {
    resources?.disconnect();
    resources = null;
    if (loadStatus == null) return;
    loadStatus = null;
    render();
  }

  // We mount before the parser has created <head> and <body>. Move behind them as
  // they appear: frameworks that hydrate the whole document (React) expect them
  // to come first in <html>.
  function moveBehindHeadAndBody() {
    if (!host?.isConnected) return;
    const follows = (element) =>
      element && host.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (follows(document.head) || follows(document.body)) host.parentNode.append(host);
  }
  const keepLast = new MutationObserver(moveBehindHeadAndBody);

  function onDomReady() {
    // A page parsed in one go gets here before the observer's callback has run.
    keepLast.disconnect();
    moveBehindHeadAndBody();
    if (loadStatus == null) return;
    // Like Firefox, name each host the page finishes reading from until it loads.
    resources = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      if (loadStatus == null || !entries.length) return;
      loadStatus = `Read ${hostOf(entries[entries.length - 1].name)}`;
      render();
    });
    resources.observe({ type: 'resource' });
    setTimeout(finishLoading, LOADER_MAX_MS);
  }

  if (document.readyState !== 'complete') {
    const here = location.host || location.protocol.replace(/:$/, '');
    loadStatus = `Transferring data from ${here}...`;
    window.addEventListener('load', finishLoading, { once: true });
    if (document.readyState === 'loading') {
      if (document.documentElement) keepLast.observe(document.documentElement, { childList: true });
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    } else {
      onDomReady();
    }
  }

  // ---- Top frame: events ----

  watchHover((url) => {
    hoverUrl = url;
    render();
  });

  // Keyboard focus on a link shows its URL too (not mouse clicks, which also focus).
  window.addEventListener(
    'focusin',
    (event) => {
      const target = event.composedPath()[0];
      const url =
        target instanceof Element && target.matches(':focus-visible') ? linkUrl(event) : null;
      if (url === focusUrl) return;
      focusUrl = url;
      render();
    },
    true,
  );
  window.addEventListener(
    'focusout',
    () => {
      if (focusUrl == null) return;
      focusUrl = null;
      render();
    },
    true,
  );

  // Leaving, or going into the back/forward cache: a restored page starts clean.
  window.addEventListener('pagehide', () => {
    hoverUrl = frameUrl = focusUrl = waitingFor = null;
    finishLoading();
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || frameUrl == null) return;
    frameUrl = null;
    render();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message?.hsb) {
      case 'waiting': // the tab started navigating away from this page
        waitingFor = message.url;
        break;
      case 'idle': // that navigation was aborted, or the tab finished loading
        if (message.url && message.url !== waitingFor) return;
        waitingFor = null;
        if (!message.url) finishLoading();
        break;
      case 'frameHover':
        frameUrl = message.url ?? null;
        break;
      case 'zoom':
        setZoom(message.zoom);
        return;
      case 'state': // what is on screen, for the tests
        sendResponse(shown);
        return;
      default:
        return;
    }
    render();
  });

  try {
    chrome.runtime.sendMessage({ hsb: 'getZoom' }).then(setZoom, () => {});
  } catch {
    // The extension was reloaded or removed.
  }

  render();
})();
