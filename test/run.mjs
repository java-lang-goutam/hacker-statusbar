// Loads the extension into a throwaway Chrome for Testing (headless, temp
// profile), drives it over the DevTools protocol and checks the bar and loader.
// Usage: node run.mjs <chrome binary> <extension dir> <port> <screenshot dir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [chromePath, extDir, port, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const base = `http://localhost:${port}`;
const other = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- Launch Chrome ----

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hsb-profile-'));
const chrome = spawn(
  chromePath,
  [
    '--headless',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    `--load-extension=${extDir}`,
    `--disable-extensions-except=${extDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,800',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
// If the script dies part way, don't leave Chrome running.
process.on('exit', () => chrome.kill());

const wsUrl = await new Promise((resolve, reject) => {
  let log = '';
  chrome.stderr.on('data', (chunk) => {
    log += chunk;
    const match = log.match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) resolve(match[1]);
  });
  chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code})\n${log}`)));
  setTimeout(() => reject(new Error(`No DevTools URL\n${log}`)), 20000);
});

// ---- Minimal DevTools protocol client ----

const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
let lastId = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id != null) {
    const call = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
    else call.resolve(message.result);
  } else {
    for (const listener of listeners) listener(message);
  }
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++lastId;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
  });
// A cold Chrome for Testing launch can take ~20 s before its first page loads.
const waitFor = (method, sessionId, timeout = 60000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), timeout);
    const listener = (message) => {
      if (message.method !== method || message.sessionId !== sessionId) return;
      listeners.delete(listener);
      clearTimeout(timer);
      resolve(message.params);
    };
    listeners.add(listener);
  });

// Exceptions and console errors from the page, its iframes, content scripts and
// the extension's service worker.
const errors = [];
listeners.add((message) => {
  if (message.method === 'Runtime.exceptionThrown') {
    const details = message.params.exceptionDetails;
    errors.push(details.exception?.description ?? details.text);
  } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
  } else if (message.method === 'Target.attachedToTarget') {
    send('Runtime.enable', {}, message.params.sessionId).catch(() => {});
  }
});

// ---- Attach to the extension worker and the page ----

// Chrome for Testing also runs built-in extensions, so find ours by manifest name.
const expectedName = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8')).name;
let worker;
let workerSession;
for (let i = 0; i < 50 && !worker; i++) {
  const { targetInfos } = await send('Target.getTargets');
  for (const target of targetInfos) {
    if (target.type !== 'service_worker' || !target.url.startsWith('chrome-extension://')) continue;
    const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const { result } = await send(
      'Runtime.evaluate',
      { expression: 'chrome.runtime.getManifest().name', returnByValue: true },
      sessionId,
    );
    if (result.value === expectedName) {
      worker = target;
      workerSession = sessionId;
      break;
    }
    await send('Target.detachFromTarget', { sessionId });
  }
  if (!worker) await sleep(200);
}
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
};
check('extension loads and its service worker starts', !!worker, worker?.url);
if (!worker) process.exit(1);
await send('Runtime.enable', {}, workerSession);

const { targetInfos } = await send('Target.getTargets');
const pageTarget = targetInfos.find((target) => target.type === 'page');
const { sessionId: page } = await send('Target.attachToTarget', {
  targetId: pageTarget.targetId,
  flatten: true,
});
await send('Page.enable', {}, page);
await send('Runtime.enable', {}, page);
await send('DOM.enable', {}, page);
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, page);

// ---- Helpers ----

async function goto(url) {
  await Promise.all([waitFor('Page.loadEventFired', page), send('Page.navigate', { url }, page)]);
  await sleep(300);
}

// Starts a navigation without waiting for it (Page.navigate resolves on commit).
const startNavigation = (url) => send('Page.navigate', { url }, page).catch(() => {});

async function callOn(nodeId, functionDeclaration) {
  const { object } = await send('DOM.resolveNode', { nodeId }, page);
  const { result } = await send(
    'Runtime.callFunctionOn',
    { objectId: object.objectId, functionDeclaration, returnByValue: true },
    page,
  );
  return result.value;
}

// What the extension is showing right now. DevTools can see into the closed shadow root.
async function ui() {
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true }, page);
  const html = root.children.find((node) => node.localName === 'html');
  const order = html.children.map((node) => node.localName);
  const hostNode = html.children.find((node) => node.localName === 'hacker-statusbar');
  if (!hostNode) return { order, text: null, spin: false };
  const [loaderNode, barNode] = hostNode.shadowRoots[0].children;
  const labelNode = barNode.children[0];
  const barHidden = await callOn(barNode.nodeId, 'function () { return this.hidden; }');
  const spin = !(await callOn(loaderNode.nodeId, 'function () { return this.hidden; }'));
  const text = barHidden ? null : await callOn(labelNode.nodeId, 'function () { return this.textContent; }');
  const style = await callOn(
    labelNode.nodeId,
    `function () {
      const s = getComputedStyle(this);
      return { color: s.color, background: s.backgroundColor, fontSize: s.fontSize, font: s.fontFamily };
    }`,
  );
  return { order, text, spin, style };
}

async function rect(expression) {
  const { result } = await send(
    'Runtime.evaluate',
    {
      expression: `(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
      returnByValue: true,
    },
    page,
  );
  return result.value;
}

const mouse = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page);
const away = () => mouse(1100, 650); // empty part of the page

async function hover(expression, dx = 5, dy) {
  const r = await rect(expression);
  await mouse(r.x + dx, r.y + (dy ?? r.h / 2));
}

async function key(code, keyCode) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: code, code, windowsVirtualKeyCode: keyCode }, page);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: code, code, windowsVirtualKeyCode: keyCode }, page);
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, page);
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
}

// What the top frame's content script last drew, asked through the extension.
// Works while a navigation is pending, when DevTools commands for the page wait.
async function state() {
  const { result } = await send(
    'Runtime.evaluate',
    {
      expression:
        "chrome.tabs.query({}).then(([tab]) => chrome.tabs.sendMessage(tab.id, { hsb: 'state' }, { frameId: 0 }))",
      awaitPromise: true,
      returnByValue: true,
    },
    workerSession,
  );
  return result.value;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const idle = (s) => s.text === null && !s.spin;

// ---- Tests ----

await goto(`${base}/`);
let s = await ui();
check('nothing shown once the page has loaded', idle(s), s);
check('element sits after <head> and <body>', same(s.order, ['head', 'body', 'hacker-statusbar']), s.order);

await hover(`document.getElementById('slow')`);
await sleep(150);
s = await ui();
check('hovering a link shows its URL', s.text === `${base}/slow?ms=2500`, s.text);
check(
  'bar uses the Firefox look (green Monaco on black)',
  s.style.color === 'rgb(0, 253, 63)' && s.style.background === 'rgb(0, 0, 0)' && s.style.font.startsWith('Monaco'),
  s.style,
);
await shot('1-hover');

await hover(`document.getElementById('long')`);
await sleep(150);
s = await ui();
check(
  'long URL is decoded for reading',
  s.text?.includes('query=hello world') && s.text.includes('name=\u65e5\u672c'),
  s.text,
);
await shot('2-long-url');

await hover(`document.getElementById('svglink')`, 20);
await sleep(150);
s = await ui();
check('SVG link shows its URL', s.text === `${base}/svg-target`, s.text);

await hover(`document.getElementById('nohref')`);
await sleep(150);
s = await ui();
check('anchor without href shows nothing', s.text === null, s.text);

await hover(`document.getElementById('slow')`);
await sleep(100);
await away();
await sleep(150);
s = await ui();
check('moving off the link hides the bar', idle(s), s);

await hover(`document.getElementById('same')`, 22, 22);
await sleep(400);
s = await ui();
check('link in a same-origin iframe shows in the top bar', s.text === `${base}/inside-frame?from=iframe`, s.text);

await hover(`document.getElementById('cross')`, 22, 22);
await sleep(400);
s = await ui();
check('link in a cross-origin iframe shows in the top bar', s.text === `${other}/inside-frame?from=iframe`, s.text);
await shot('3-iframe-hover');

await away();
await sleep(400);
s = await ui();
check('leaving the iframe hides the bar', idle(s), s);

await key('Tab', 9);
await sleep(150);
s = await ui();
check('tabbing to a link shows its URL', s.text === `${base}/slow?ms=2500`, s.text);
await send('Runtime.evaluate', { expression: 'document.activeElement.blur()' }, page);
await sleep(150);
s = await ui();
check('blurring the link hides it again', idle(s), s);

// Address-bar style navigation to a page whose server takes 2.5 s to answer.
// While a navigation is pending, Chrome holds back DevTools commands for the
// page, so ask the content script through the extension instead.
startNavigation(`${base}/slow?ms=2500&img=2000`);
await sleep(800);
await shot('4-waiting');
let st = await state();
check('old page shows "Waiting for ..." and the loader', st?.text === `Waiting for localhost:${port}...` && st.spin, st);

await sleep(2300); // committed at ~2.5 s, its image finishes at ~4.5 s
await shot('5-loading');
st = await state();
check('new page shows its load status and the loader', st?.spin && /^(Transferring data from|Read) /.test(st.text ?? ''), st);

await sleep(2500);
s = await ui();
check('loader and bar go away when the page finishes', idle(s), s);

await goto(`${base}/`);
await send('Browser.setDownloadBehavior', { behavior: 'deny' });
startNavigation(`${base}/download?ms=1200`);
await sleep(600);
st = await state();
check('download: waiting state shows first', st?.spin && st.text?.startsWith('Waiting for'), st);
await sleep(2000);
st = await state();
check('download: waiting state clears when it turns into a download', st && idle(st), st);

startNavigation(`${base}/nocontent?ms=1200`);
await sleep(600);
st = await state();
check('204 response: waiting state shows first', st?.spin && st.text?.startsWith('Waiting for'), st);
await sleep(2000);
st = await state();
check('204 response: waiting state clears', st && idle(st), st);

await goto(`${base}/plain`);
await send('Runtime.evaluate', { expression: 'history.back()' }, page);
await sleep(1500);
s = await ui();
check('back button: restored page has nothing stuck on it', idle(s), s);

await goto(`${base}/csp`);
await hover(`document.getElementById('csplink')`);
await sleep(150);
s = await ui();
check(
  'strict CSP + Trusted Types page: bar still styled',
  s.text === `${base}/csp-target` && s.style.background === 'rgb(0, 0, 0)',
  s,
);
await away();

// Browser zoom 200%: the bar should keep its on-screen size (13px / 2 in CSS px).
await goto(`${base}/`);
await send(
  'Runtime.evaluate',
  {
    expression: 'chrome.tabs.query({}).then((tabs) => Promise.all(tabs.map((t) => chrome.tabs.setZoom(t.id, 2))))',
    awaitPromise: true,
  },
  workerSession,
);
await sleep(400);
await key('Tab', 9);
await sleep(200);
s = await ui();
check('at 200% zoom the bar keeps its size', s.text !== null && s.style.fontSize === '6.5px', s);
await shot('6-zoom-200');

await sleep(300);
check('no errors from the page, content scripts or the worker', errors.length === 0, errors);

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
ws.close();
await new Promise((resolve) => {
  chrome.once('exit', resolve);
  chrome.kill();
});
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed ? 1 : 0);
