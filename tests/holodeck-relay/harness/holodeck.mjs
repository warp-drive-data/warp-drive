/**
 * Runs the real holodeck server and the built holodeck client in one Node
 * process. Node's `fetch` stands in for the browser's.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';

import * as client from '../../../packages/holodeck/dist/index.js';
import * as server from '../../../packages/holodeck/server/node.js';

export { client };
export * as mock from '../../../packages/holodeck/dist/mock.js';
export * as relay from '../../../packages/holodeck/dist/relay.js';

// each launch adds its own signal listeners, and the suite launches many servers
process.setMaxListeners(100);

export const PROJECT_ROOT = process.cwd();
export const CACHE_ROOT = path.join(PROJECT_ROOT, '.mock-cache');

async function getFreePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Launches a holodeck server the way a `diagnostic.js` does, in a worker, and
 * returns its origin and the text it printed while it launched.
 */
export async function launchHolodeck(options = {}) {
  const printed = [];
  const log = console.log;
  console.log = (...args) => printed.push(args.join(' '));
  try {
    const port = await getFreePort();
    const { config, endProgram } = await server.launchProgram({ port, useWorker: true, ...options });
    return { origin: config.location, endProgram, banner: printed.join('\n') };
  } finally {
    console.log = log;
  }
}

/**
 * What a test framework gives each test: a context object with a test id.
 * `request` sends one request through `MockServerHandler`, the way a
 * `RequestManager` with `[new MockServerHandler(this), Fetch]` does.
 */
export function createTest(holodeck, testId, { recording = true } = {}) {
  const context = {};
  client.setConfig({ host: holodeck.origin });
  client.setIsRecording(recording);
  client.setTestId(context, testId);
  const handler = new client.MockServerHandler(context);

  return {
    context,
    async request({ url, method = 'GET', headers, body }) {
      client.setConfig({ host: holodeck.origin });
      client.setIsRecording(recording);
      const info = { url: `${holodeck.origin}${url}`, method, headers, body };
      const result = await handler.request({ request: info, setStream() {} }, next);
      return result;
    },
    end() {
      client.setTestId(context, null);
    },
  };
}

/** A minimal `Fetch` handler. */
function next(request) {
  const promise = (async () => {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body ?? undefined,
    });
    const text = await response.text();
    const content = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const error = new Error(`[${response.status}] ${request.method} ${request.url}`);
      error.status = response.status;
      error.content = content;
      throw error;
    }
    return { request, response, content };
  })();
  promise.getStream = () => Promise.resolve(null);
  return promise;
}

/**
 * Reads every fixture of a test from disk: the directory name, the raw text
 * of `meta.json`, its parsed form, and the decompressed body.
 */
export function readFixtures(testId) {
  const testDir = path.join(CACHE_ROOT, testId);
  if (!fs.existsSync(testDir)) {
    return [];
  }
  const fixtures = [];
  for (const dir of fs.readdirSync(testDir).sort()) {
    const files = fs.readdirSync(path.join(testDir, dir)).sort();
    for (const file of files.filter((name) => name.endsWith('.meta.json'))) {
      const metaText = fs.readFileSync(path.join(testDir, dir, file), 'utf8');
      const bodyFile = file.replace('.meta.json', '.body.br');
      const bodyText = zlib.brotliDecompressSync(fs.readFileSync(path.join(testDir, dir, bodyFile))).toString('utf8');
      fixtures.push({ dir, file, metaText, meta: JSON.parse(metaText), bodyText, body: JSON.parse(bodyText) });
    }
  }
  return fixtures;
}

/**
 * Every byte a commit of `.mock-cache/<testId>` would add to git, as text:
 * directory names, file names, `meta.json` files, and decompressed bodies.
 */
export function readCommittedText(testId) {
  return readFixtures(testId)
    .map((fixture) => [fixture.dir, fixture.file, fixture.metaText, fixture.bodyText].join('\n'))
    .join('\n');
}

export function removeFixtures(testId) {
  fs.rmSync(path.join(CACHE_ROOT, testId), { recursive: true, force: true });
}
export * as program from '../../../packages/holodeck/dist/program.js';
