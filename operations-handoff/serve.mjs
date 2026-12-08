#!/usr/bin/env node
/**
 * Local entry point: serves the demo's static files on the loopback interface.
 *
 * There is no build step. The browser loads the same ES modules the tests
 * import. This server only exists because browsers refuse to load ES modules
 * from file:// URLs.
 *
 * It is read-only by construction: GET and HEAD only, an explicit allowlist of
 * paths, bound to 127.0.0.1.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;

const SERVED = /^\/(?:index\.html|styles\.css|src\/[a-z-]+\.js)$/;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

export const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

const BASE_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function reply(response, status, message, extra = {}) {
  response.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra });
  response.end(`${message}\n`);
}

export function createAppServer() {
  return createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      reply(response, 405, 'Method not allowed. This demo is read-only.', { Allow: 'GET, HEAD' });
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, `http://${HOST}`).pathname);
    } catch {
      reply(response, 400, 'Bad request.');
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    if (!SERVED.test(pathname)) {
      reply(response, 404, 'Not found.');
      return;
    }

    try {
      const body = await readFile(path.join(ROOT, pathname));
      response.writeHead(200, {
        ...BASE_HEADERS,
        'Content-Type': CONTENT_TYPES[path.extname(pathname)],
        'Content-Length': body.length,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      reply(response, 404, 'Not found.');
    }
  });
}

function startedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedDirectly()) {
  const port = process.env.PORT === undefined ? DEFAULT_PORT : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`PORT must be a whole number from 0 to 65535, got "${process.env.PORT}".`);
    process.exit(1);
  }

  const server = createAppServer();
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Try another one: PORT=4180 npm start`);
    } else {
      console.error(`Could not start the demo server: ${error.message}`);
    }
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    console.log(`Operations handoff demo: http://${HOST}:${server.address().port}/`);
    console.log('Synthetic data only. Read-only, loopback-only. Press Ctrl+C to stop.');
  });
}
