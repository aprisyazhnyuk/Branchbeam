import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const chromeBinary = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'google-chrome');

function connect(chrome) {
  let sequence = 0;
  let buffer = '';
  const pending = new Map();
  const input = chrome.stdio[3];
  const output = chrome.stdio[4].setEncoding('utf8');

  function disconnect(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  chrome.on('error', disconnect);
  input.on('error', disconnect);
  chrome.on('exit', (code, signal) => {
    disconnect(new Error(`Chrome exited (${signal || code}).`));
  });
  output.on('data', chunk => {
    buffer += chunk;
    let boundary;
    while ((boundary = buffer.indexOf('\0')) !== -1) {
      const message = JSON.parse(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 1);
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });

  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

export async function openLocalPage(send, downloads, url) {
  const { browserContextId } = await send('Target.createBrowserContext');
  await send('Browser.setDownloadBehavior', {
    behavior: 'allow', downloadPath: downloads, browserContextId,
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page('Network.enable');
  await page('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  const { errorText } = await page('Page.navigate', { url: url.href });
  assert.equal(errorText, undefined);

  async function evaluate(expression) {
    const { result, exceptionDetails } = await page('Runtime.evaluate', {
      expression, returnByValue: true,
    });
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }

  assert.deepEqual(await evaluate('[location.protocol, navigator.onLine]'), ['file:', false]);
  return { page, evaluate, browserContextId };
}

export async function waitFor(check, description) {
  const deadline = Date.now() + 65_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  assert.fail(`Timed out waiting for ${description}.`);
}

export async function setFiles(page, selector, files) {
  const { root } = await page('DOM.getDocument');
  const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector });
  await page('DOM.setFileInputFiles', { nodeId, files });
}

export async function chooseOption(evaluate, id, value) {
  await evaluate(`(() => {
    const select = document.getElementById(${JSON.stringify(id)});
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

export const click = (evaluate, id) => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);

export async function withChrome(run) {
  const directory = await mkdtemp(join(tmpdir(), 'sql-atlas-test-'));
  const chrome = spawn(chromeBinary, [
    '--headless',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--remote-debugging-pipe',
    `--user-data-dir=${join(directory, 'profile')}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const closed = new Promise(resolve => chrome.once('close', resolve));
  const watchdog = setTimeout(() => chrome.kill('SIGKILL'), 150_000);
  const send = connect(chrome);
  try {
    await run(send, directory);
  } finally {
    chrome.kill();
    await closed;
    clearTimeout(watchdog);
    await rm(directory, { recursive: true, force: true });
  }
}
