// Renders the extension icons (from tools/icon.svg) and two 1280x800 Chrome Web
// Store screenshots, using a throwaway headless Chrome for Testing.
// Usage: node tools/store-assets.mjs <chrome binary>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'hacker-statusbar');
const storeDir = path.join(root, 'store');
const [chromePath] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(path.join(extDir, 'icons'), { recursive: true });
fs.mkdirSync(storeDir, { recursive: true });

// Serve the demo page over http (content scripts don't run on data: URLs).
const demo = fs.readFileSync(path.join(root, 'tools/demo.html'));
const server = http.createServer((req, res) => res.end(demo)).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const demoUrl = `http://127.0.0.1:${server.address().port}/`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hsb-assets-'));
const chrome = spawn(
  chromePath,
  [
    '--headless',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    `--load-extension=${extDir}`,
    `--disable-extensions-except=${extDir}`,
    '--no-first-run',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
process.on('exit', () => chrome.kill());
const wsUrl = await new Promise((resolve, reject) => {
  let log = '';
  chrome.stderr.on('data', (chunk) => {
    log += chunk;
    const match = log.match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) resolve(match[1]);
  });
  setTimeout(() => reject(new Error(`No DevTools URL\n${log}`)), 30000);
});

const ws = new WebSocket(wsUrl);
await new Promise((resolve) => (ws.onopen = resolve));
let lastId = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id == null) return listeners.forEach((listener) => listener(message));
  const call = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
  else call.resolve(message.result);
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++lastId;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
  });

// The extension's worker (Chrome for Testing also runs built-in extensions).
const name = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8')).name;
let worker;
while (!worker) {
  for (const target of (await send('Target.getTargets')).targetInfos) {
    if (target.type !== 'service_worker' || !target.url.startsWith('chrome-extension://')) continue;
    const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const { result } = await send(
      'Runtime.evaluate',
      { expression: 'chrome.runtime.getManifest().name', returnByValue: true },
      sessionId,
    );
    if (result.value === name) worker = sessionId;
    else await send('Target.detachFromTarget', { sessionId });
  }
  if (!worker) await sleep(200);
}

const pageTarget = (await send('Target.getTargets')).targetInfos.find((target) => target.type === 'page');
const { sessionId: page } = await send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true });
await send('Page.enable', {}, page);

async function goto(url) {
  const loaded = new Promise((resolve) => {
    const listener = (message) => {
      if (message.method !== 'Page.loadEventFired' || message.sessionId !== page) return;
      listeners.delete(listener);
      resolve();
    };
    listeners.add(listener);
  });
  await Promise.all([loaded, send('Page.navigate', { url }, page)]);
  await sleep(300);
}

async function png(file, width, height) {
  const { data } = await send(
    'Page.captureScreenshot',
    { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } },
    page,
  );
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  console.log('wrote', path.relative(root, file));
}

// ---- Icons ----

const svg = fs.readFileSync(path.join(root, 'tools/icon.svg'), 'utf8');
await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, page);
for (const size of [16, 32, 48, 128]) {
  // 128 keeps the store's transparent padding. Smaller sizes are toolbar icons,
  // so crop most of it away and let the artwork fill the slot.
  const viewBox = size === 128 ? '0 0 128 128' : '14 14 100 100';
  const markup = svg
    .replace(/viewBox="[^"]*"/, `viewBox="${viewBox}"`)
    .replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
  const html = `<!doctype html><body style="margin:0"><div style="display:flex">${markup}</div>`;
  await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false }, page);
  await goto(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await png(path.join(extDir, 'icons', `icon-${size}.png`), size, size);
}
await send('Emulation.setDefaultBackgroundColorOverride', {}, page);

// ---- Store screenshots (1280x800) ----

await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, page);
await goto(demoUrl);

const { result } = await send(
  'Runtime.evaluate',
  {
    expression: `(() => { const r = document.getElementById('hover-me').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`,
    returnByValue: true,
  },
  page,
);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...result.value }, page);
await sleep(300);
await png(path.join(storeDir, 'screenshot-1-link.png'), 1280, 800);

await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1200, y: 400 }, page);
const toPage = (message) =>
  send(
    'Runtime.evaluate',
    {
      expression: `chrome.tabs.query({}).then(([tab]) => chrome.tabs.sendMessage(tab.id, ${JSON.stringify(message)}, { frameId: 0 }))`,
      awaitPromise: true,
    },
    worker,
  );
// Same message background.js sends when the tab starts navigating away.
await toPage({ hsb: 'waiting', url: 'https://example.com/docs/getting-started/configure' });
await sleep(700);
await png(path.join(storeDir, 'screenshot-2-loading.png'), 1280, 800);
await toPage({ hsb: 'idle' });

ws.close();
server.close();
await new Promise((resolve) => {
  chrome.once('exit', resolve);
  chrome.kill();
});
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(0);
