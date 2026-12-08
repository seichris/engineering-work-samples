import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Starts the real `npm start` target on a free port and resolves with its URL. */
async function startEntryPoint(t) {
  const { scripts } = JSON.parse(await readFile(path.join(APP_ROOT, 'package.json'), 'utf8'));
  assert.equal(scripts.start, 'node serve.mjs', 'this test runs what `npm start` runs');

  const child = spawn(process.execPath, ['serve.mjs'], {
    cwd: APP_ROOT,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());

  let output = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start. Output: ${output}`)), 5000);
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`server exited early with code ${code}. Output: ${output}`)));
  });
}

test('the npm start entry point serves the page, its stylesheet and every module the page imports', async (t) => {
  const origin = await startEntryPoint(t);

  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  const markup = await page.text();
  assert.match(markup, /<h1>Vendor onboarding handoff<\/h1>/);

  const stylesheet = markup.match(/<link rel="stylesheet" href="([^"]+)">/)[1];
  const styles = await fetch(new URL(stylesheet, origin));
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get('content-type'), /^text\/css/);

  // Walk the module graph from the page's entry script, the way a browser would.
  const entry = markup.match(/<script type="module" src="([^"]+)">/)[1];
  const pending = [new URL(entry, origin).href];
  const loaded = new Set();
  while (pending.length > 0) {
    const url = pending.pop();
    if (loaded.has(url)) continue;
    loaded.add(url);
    const response = await fetch(url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('content-type'), /^text\/javascript/, url);
    const source = await response.text();
    for (const [, specifier] of source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"];?$/gm)) {
      assert.match(specifier, /^\.\//, `${url} imports ${specifier}: only local modules are allowed`);
      pending.push(new URL(specifier, url).href);
    }
  }

  const served = [...loaded].map((url) => new URL(url).pathname).sort();
  const onDisk = (await readdir(path.join(APP_ROOT, 'src'))).map((name) => `/src/${name}`).sort();
  assert.deepEqual(served, onDisk, 'every source module is reachable from the page, and nothing else is loaded');
});

test('the server is read-only, loopback-only and serves nothing outside its allowlist', async (t) => {
  const origin = await startEntryPoint(t);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:/);

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await fetch(origin, { method, body: method === 'DELETE' ? undefined : 'x' });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  }

  for (const blocked of [
    'package.json',
    'serve.mjs',
    'README.md',
    'test/approval.test.js',
    'src/',
    'src/../package.json',
    'src/%2e%2e/package.json',
    '..%2f..%2fREADME.md',
    'src/missing.js',
  ]) {
    const response = await fetch(origin + blocked);
    assert.equal(response.status, 404, blocked);
  }

  const head = await fetch(origin, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('the page forbids outbound connections and form posts, in its own markup and in the response header', async (t) => {
  const origin = await startEntryPoint(t);
  const response = await fetch(origin);
  const markup = await response.text();

  const meta = markup.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  for (const policy of [meta, response.headers.get('content-security-policy')]) {
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /connect-src 'none'/);
    assert.match(policy, /form-action 'none'/);
    assert.match(policy, /script-src 'self'(;|$)/);
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|https?:|\*/);
  }
  assert.doesNotMatch(markup, /<form\b|<iframe\b|\son[a-z]+=|https?:\/\//i, 'no forms, frames, inline handlers or remote URLs');
});

test('the browser source uses no network, storage, clipboard or navigation API', async () => {
  const forbidden =
    /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|document\.cookie|navigator\.|window\.open|location\.(?:href|assign|replace)|\bimport\s*\(|\beval\s*\(|new Function/;
  const files = (await readdir(path.join(APP_ROOT, 'src'))).filter((name) => name.endsWith('.js'));
  assert.ok(files.includes('main.js'));
  for (const name of files) {
    const source = await readFile(path.join(APP_ROOT, 'src', name), 'utf8');
    const hit = source.match(forbidden);
    assert.equal(hit, null, `${name} uses ${hit?.[0]}`);
  }
});
