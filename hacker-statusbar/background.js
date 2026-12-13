// Hacker Statusbar background worker.
// Tells each tab's top frame when the tab starts navigating away (so the page
// still on screen can show "Waiting for ..."), when that is over, and relays
// links hovered inside iframes up to the top frame, which draws the bar.

const toTop = (tabId, message) => {
  if (tabId >= 0) chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => {});
};

const isMainFrame = (details) =>
  details.frameId === 0 && details.documentLifecycle !== 'prerender';

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (isMainFrame(details)) toTop(details.tabId, { hsb: 'waiting', url: details.url });
});

// Aborted (download, 204 response, Stop button) or failed before a new page took over.
chrome.webNavigation.onErrorOccurred.addListener((details) => {
  if (isMainFrame(details)) toTop(details.tabId, { hsb: 'idle', url: details.url });
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== 'complete') return;
  // Check again: a waking worker can get this late, after a new navigation started.
  chrome.tabs.get(tabId).then(
    (tab) => {
      if (tab.status === 'complete') toTop(tabId, { hsb: 'idle' });
    },
    () => {},
  );
});

chrome.tabs.onZoomChange.addListener(({ tabId, newZoomFactor }) => {
  toTop(tabId, { hsb: 'zoom', zoom: newZoomFactor });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  if (message?.hsb === 'hover' && sender.frameId !== 0) {
    const url = typeof message.url === 'string' ? message.url : null;
    toTop(tabId, { hsb: 'frameHover', url });
  } else if (message?.hsb === 'getZoom') {
    chrome.tabs.getZoom(tabId).then(sendResponse, () => sendResponse(1));
    return true; // responds asynchronously
  }
});
