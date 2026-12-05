/**
 * @summary Test utilities for mocking HTTP requests against the Holodeck mock server, which records responses as
 * fixtures and replays them in later runs.
 * @module
 * @mergeModuleWith <project>
 */
import { SHOULD_RECORD } from '@warp-drive/core/build-config/env';
import type { Handler, NextFn } from '@warp-drive/core/request';
import type { HTTPMethod, RequestContext, RequestInfo, StructuredDataDocument } from '@warp-drive/core/types/request';
import type { MinimumAdapterInterface } from '@warp-drive/legacy/compat';
import type { Store } from '@warp-drive/legacy/store';

import { config, recordFixture, TEST_IDS, type TestEntry, urlKey, usage } from './-private/state';
import type { LazyScaffold, Scaffold, ScaffoldGenerator } from './mock';

/**
 * @summary Sets the host url of the Holodeck mock server that recordings are sent to.
 * @public
 */

export function setConfig({ host }: { host: string }): void {
  config.host = host.endsWith('/') ? host : `${host}/`;
}

/**
 * @summary Assigns a test context its Holodeck test id before a test, or clears it after, reporting an error for any
 * mock the test never requested.
 * @public
 */

export function setTestId(context: object, str: string | null): void {
  if (str && TEST_IDS.has(context)) {
    throw new Error(`MockServerHandler is already configured with a testId.`);
  }
  if (str) {
    TEST_IDS.set(context, {
      id: str,
      mock: {
        GET: {},
        PUT: {},
        PATCH: {},
        DELETE: {},
        POST: {},
        QUERY: {},
        OPTIONS: {},
        HEAD: {},
        CONNECT: {},
        TRACE: {},
      },
      request: {
        GET: {},
        PUT: {},
        PATCH: {},
        DELETE: {},
        POST: {},
        QUERY: {},
        OPTIONS: {},
        HEAD: {},
        CONNECT: {},
        TRACE: {},
      },
      served: {},
      program: null,
    });
  } else {
    const test = TEST_IDS.get(context);
    TEST_IDS.delete(context);

    if (test) {
      reportUnrequestedMocks(test);
    }
  }
}

/**
 * A mock the test never requested proves nothing: the test passes whether or
 * not the code under test would have made that request. Nothing compared the
 * two counters holodeck already keeps, so report the difference here, from the
 * `afterEach` every suite runs, which fails the test that leaked.
 *
 * The original assertions are not masked by this: a framework reports an
 * `afterEach` throw alongside the results the test body already recorded
 * rather than in place of them.
 */
function reportUnrequestedMocks(test: TestEntry): void {
  const unrequested: string[] = [];

  for (const method of Object.keys(test.mock)) {
    const mocked = test.mock[method];
    const requested = test.request[method] ?? {};

    for (const url of Object.keys(mocked)) {
      // The program takes one fixture and one request for each request that it serves.
      // The report counts only the mocks of the test and the requests that reached them.
      const served = test.served[method]?.[url] ?? 0;
      const mockCount = mocked[url] - served;
      const requestCount = (requested[url] ?? 0) - served;

      if (mockCount > requestCount) {
        unrequested.push(`\t${method} ${url} (mocked ${mockCount}, requested ${requestCount})`);
      }
    }
  }

  if (unrequested.length) {
    throw new Error(
      `Holodeck: this test declared mocks it never requested.\n\n${unrequested.join('\n')}\n\n` +
        `A mock that is never requested proves nothing. Remove it, or make the request it describes.`
    );
  }
}

const shouldRecord = SHOULD_RECORD ? true : false;
let IS_RECORDING: boolean | null = null;

/**
 * @summary Overrides at runtime whether Holodeck mocks are recorded to fixtures, in place of the build-time
 * `SHOULD_RECORD` flag.
 * @public
 */
export function setIsRecording(value: boolean): void {
  IS_RECORDING = value === null ? value : Boolean(value);
}

/**
 * @summary Reports whether Holodeck mocks are recorded to fixtures, using the `setIsRecording` override when set or the
 * build-time `SHOULD_RECORD` flag otherwise.
 * @public
 */
export function getIsRecording(): boolean {
  return IS_RECORDING === null ? shouldRecord : IS_RECORDING;
}

/**
 * A request handler that intercepts requests and routes them through
 * the Holodeck mock server.
 *
 * This handler modifies the request URL to include test identifiers
 * and manages request counts for accurate mocking.
 *
 * Requires that the test context be configured with a testId using `setTestId`.
 *
 * @summary RequestManager handler that routes requests to the Holodeck mock server by tagging each url with the test id
 * and request count.
 * @param owner - the test context object used to retrieve the test ID.
 */
export class MockServerHandler implements Handler {
  declare owner: object;
  constructor(owner: object) {
    this.owner = owner;
  }
  async request<T>(context: RequestContext, next: NextFn<T>): Promise<StructuredDataDocument<T>> {
    const { request, queryForTest, served, program, started } = setupHolodeckFetch(
      this.owner,
      Object.assign({}, context.request)
    );

    // While the suite records, the program answers the request and writes its
    // fixture before the request leaves the browser. The request then reads
    // that fixture from the mock server, as it does in replay.
    const settled = served ? await served : undefined;

    let result: StructuredDataDocument<T>;
    try {
      const future = next(request);
      context.setStream(future.getStream());
      result = await future;
    } catch (e) {
      if (settled) {
        // The error of the request is the one that the test sees.
        await settled().catch(() => {});
      }
      if (e instanceof Error && !(e instanceof DOMException)) {
        const explanation = getHolodeckExplanation(e);
        if (explanation) {
          e.message = `${e.message}\n\n${explanation}`;
        }
        if (program && isMissingFixture(e)) {
          e.message =
            program === 'a relay'
              ? `${e.message}\n\nThis test started a relay. A relay runs only while the suite records and the server ` +
                `has a \`relay\`. Otherwise each request it answers needs a committed fixture. Launch the server ` +
                `with \`relay\`, run the test locally to record it, then commit .mock-cache.`
              : `${e.message}\n\nThis test started program ${JSON.stringify(program)}. Programs do not run in replay, ` +
                `so every request the program serves needs a committed fixture. Run the test locally to record it, ` +
                `then commit .mock-cache.`;
        }
        if (!started && usage.programs && getIsRecording() && isMissingFixture(e)) {
          e.message =
            `${e.message}\n\nThis test did not start a program before this request. If a program answers the request, ` +
            `call startProgram(this, program) before the first request of the test.`;
        }
        e.message = e.message
          .split(queryForTest)
          .join('')
          .replace(/&__xTestWaited=\d+/g, '');
      }
      throw e;
    }
    // An `after` behavior that throws fails the request. It runs one time.
    if (settled) {
      await settled();
    }
    return result;
  }
}

const HOLODECK_ERROR_CODES = new Set([
  'MOCK_NOT_FOUND',
  'MISSING_X_TEST_ID_HEADER',
  'MISSING_X_TEST_REQUEST_NUMBER_HEADER',
]);

/**
 * The mock server explains itself in the response body, which the thrown
 * error only carries as data. Lift that explanation into the message so it
 * reaches a terminal and a CI log.
 */
function getHolodeckExplanation(e: Error): string | null {
  const { content } = e as Error & { content?: unknown };
  if (!content || typeof content !== 'object') {
    return null;
  }
  const { errors } = content as { errors?: unknown };
  if (!Array.isArray(errors)) {
    return null;
  }

  return (
    errors
      .filter((error): error is { code: string; detail?: string } => {
        return (
          !!error && typeof error === 'object' && HOLODECK_ERROR_CODES.has((error as { code?: unknown }).code as string)
        );
      })
      .map((error) => error.detail)
      .filter((detail): detail is string => typeof detail === 'string')
      .join('\n\n') || null
  );
}

function isMissingFixture(e: Error): boolean {
  const { content } = e as Error & { content?: { errors?: { code?: string }[] } };
  return Array.isArray(content?.errors) && content.errors.some((error) => error?.code === 'MOCK_NOT_FOUND');
}

interface HolodeckFetch {
  request: RequestInfo;
  queryForTest: string;
  /** Settles when the program has written the fixture for this request. `null` when no program serves it. */
  served: Promise<(() => Promise<void>) | void> | null;
  /** The name of the program that owns this request, or `null` when a mock owns it. */
  program: string | null;
  /** If the test started a program. */
  started: boolean;
}

function setupHolodeckFetch(owner: object, request: RequestInfo): HolodeckFetch {
  const test = TEST_IDS.get(owner);
  if (!test) {
    throw new Error(`MockServerHandler is not configured with a testId. Use setTestId to set the testId for each test`);
  }

  const url = request.url!;
  const firstChar = url.includes('?') ? '&' : '?';
  const method = (request.method?.toUpperCase() ?? 'GET') as HTTPMethod;

  // enable custom methods
  if (!test.request[method]) {
    // oxlint-disable-next-line no-console
    console.log(`⚠️ Using custom HTTP method ${method} for response to request ${url}`);

    test.request[method] = {};
  }
  const key = urlKey(url);
  if (!(key in test.request[method])) {
    test.request[method][key] = 0;
  }
  const requestNumber = test.request[method][key]++;

  // A mock owns request `n` when the test declared at least `n + 1` mocks for
  // this method and URL. The program owns every other request, and takes the
  // slot so that a mock declared later lands on the next request. This runs
  // in both modes, before anything waits, so record and replay give each
  // request the same owner.
  let served: Promise<(() => Promise<void>) | void> | null = null;
  let program: string | null = null;
  if (test.program) {
    const mocks = (test.mock[method] ??= {});
    if ((mocks[key] ?? 0) <= requestNumber) {
      mocks[key] = requestNumber + 1;
      const servedCounts = (test.served[method] ??= {});
      servedCounts[key] = (servedCounts[key] ?? 0) + 1;
      program = test.program.label ?? test.program.name ?? '(unnamed)';
      if (getIsRecording()) {
        served = test.program
          .serve({ method, key, number: requestNumber, request: Object.assign({}, request) })
          .then(({ after, waited }) => {
            // The browser waited for the `requestDelay` of this request. The
            // mock server then waits only for the rest of the fixture delay,
            // so a record run and a replay run take the same time.
            if (waited > 0) {
              request.url += `&__xTestWaited=${waited}`;
            }
            return after;
          });
      }
    }
  }

  const queryForTest = `${firstChar}__xTestId=${test.id}&__xTestRequestNumber=${requestNumber}`;
  request.url = url + queryForTest;
  request.method = method;

  request.mode = 'cors';
  request.credentials = 'omit';
  request.referrerPolicy = '';
  // A PATCH and a GET of one path can have the same request number, and then
  // the same URL. The HTTP cache of the browser holds a request until an
  // earlier request for the same URL has its response headers, so a delayed
  // response would hold the other request. The mock server sends `no-store`
  // for each response, so the cache has no use here.
  request.cache = 'no-store';

  // since holodeck currently runs on a separate port
  // and we don't want to trigger cors pre-flight
  // we convert PUT to POST to keep the request in the
  // "simple" cors category.
  // if (request.method === 'PUT') {
  //   request.method = 'POST';
  // }

  const headers = new Headers(request.headers);
  if (headers.has('Content-Type')) {
    // under the rules of simple-cors, content-type can only be
    // one of three things, none of which are what folks typically
    // set this to. Since holodeck always expects body to be JSON
    // this "just works".
    headers.set('Content-Type', 'text/plain');
    request.headers = headers;
  }

  return { request, queryForTest, served, program, started: Boolean(test.program) };
}

interface HasAdapterForFn {
  adapterFor(this: Store, modelName: string): MinimumAdapterInterface;
  adapterFor(this: Store, modelName: string, _allowMissing?: true): MinimumAdapterInterface | undefined;
}

/*
  _fetchRequest(options: FetchRequestInit): Promise<Response> {
    const fetchFunction = fetch();

    return fetchFunction(options.url, options);
  }
*/
interface PrivateAdapter {
  _fetchRequest(options: RequestInfo): Promise<Response>;
  hasOverriddenFetch: boolean;
  useFetch: boolean;
}

function upgradeAdapter(adapter: unknown): asserts adapter is PrivateAdapter {}
function upgradeStore(store: Store): asserts store is Store & { adapterFor: HasAdapterForFn['adapterFor'] } {
  if (typeof store.adapterFor !== 'function') {
    throw new Error('Store is not compatible with Holodeck. Missing adapterFor method.');
  }
}

/**
 * Creates an adapterFor function that wraps the provided adapterFor function
 * to override the adapter's _fetchRequest method to route requests through
 * the Holodeck mock server.
 *
 * @summary Patches a legacy store so its adapters send `_fetchRequest` calls through the Holodeck mock server for the
 * given test context.
 * @param owner - The test context object used to retrieve the test ID.
 */
export function installAdapterFor(owner: object, store: Store): void {
  upgradeStore(store);
  const fn = store.adapterFor;
  function holodeckAdapterFor(
    this: Store,
    modelName: string,
    _allowMissing?: true
  ): MinimumAdapterInterface | undefined {
    const adapter = fn.call(this, modelName, _allowMissing);

    if (adapter) {
      upgradeAdapter(adapter);

      if (!adapter.hasOverriddenFetch) {
        adapter.hasOverriddenFetch = true;
        adapter.useFetch = true;
        const originalFetch = adapter._fetchRequest?.bind(adapter);

        adapter._fetchRequest = function (options: RequestInfo) {
          if (!originalFetch) {
            throw new Error(`Adapter ${String(modelName)} does not implement _fetchRequest`);
          }
          const { request, served } = setupHolodeckFetch(owner, options);

          if (!served) {
            return originalFetch(request);
          }
          return served.then((settled) => {
            const response = originalFetch(request);
            return settled ? response.finally(settled) : response;
          });
        };
      }
    }

    return adapter;
  }
  store.adapterFor = holodeckAdapterFor as HasAdapterForFn['adapterFor'];
}

/**
 * Mock a request by sending the scaffold to the mock server.
 *
 * @summary Registers a mock response with the Holodeck server for the current test, recording it as a fixture when
 * recording and only counting it when replaying.
 * @public
 */
export async function mock(
  owner: object,
  generate: ScaffoldGenerator | LazyScaffold,
  isRecording?: boolean
): Promise<void> {
  const test = TEST_IDS.get(owner);
  if (!test) {
    throw new Error(`Cannot call "mock" before configuring a testId. Use setTestId to set the testId for each test`);
  }

  // A LazyScaffold carries its identity, so its body is built only when
  // recording. A bare generator is the only source of its own identity, so it
  // has to run either way; the helpers in ./mock never pass one.
  let method: string;
  let mockUrl: string;
  let buildScaffold: () => Scaffold;
  if (typeof generate === 'function') {
    const scaffold = generate();
    ({ method, url: mockUrl } = scaffold);
    buildScaffold = () => scaffold;
  } else {
    ({ method, url: mockUrl } = generate);
    buildScaffold = generate.scaffold;
  }
  if (!mockUrl || !method) {
    throw new Error(`MockError: Cannot mock a request without providing a URL and Method`);
  }
  const mockMethod = (method.toUpperCase() ?? 'GET') as HTTPMethod;

  // enable custom methods
  if (!test.mock[mockMethod]) {
    // oxlint-disable-next-line no-console
    console.log(`⚠️ Using custom HTTP method ${mockMethod} for response to request ${mockUrl}`);
    test.mock[mockMethod] = {};
  }
  const key = urlKey(mockUrl);
  if (!(key in test.mock[mockMethod])) {
    test.mock[mockMethod][key] = 0;
  }
  // counted whether or not we are recording, so that a mock the test never
  // requests is reported in replay runs too, not only while recording.
  const testMockNum = test.mock[mockMethod][key]++;

  // `isRecording` is the per-request RECORD override, which records even when
  // the suite as a whole is replaying.
  if (!getIsRecording() && !isRecording) {
    return;
  }

  await recordFixture(test, testMockNum, buildScaffold());
}
