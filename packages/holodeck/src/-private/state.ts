import type { RequestInfo } from '@warp-drive/core/types/request';

/**
 * A request that a test issued and that no mock owns. The program that the
 * test started answers it while the suite records.
 */
/**
 * What a program gives back for one request, after it wrote the fixture.
 */
export interface ProgramServed {
  /** Runs the `after` behavior of the request. The caller calls it when the response reaches the application. */
  after?: () => Promise<void>;
  /** Milliseconds that the browser already waited for the `requestDelay` of the request. */
  waited: number;
}

export interface ProgramSlot {
  method: string;
  /** The fixture key for the URL, as {@link urlKey} builds it. */
  key: string;
  /** The request number for this method and key. */
  number: number;
  request: RequestInfo;
}

/**
 * The part of a started program that the request path calls. The program
 * module supplies the object, so a suite that starts no program loads none of
 * that module.
 */
export interface StartedProgram {
  readonly name: string | null;
  /** What the missing-fixture hint calls it, when it is not a program. A relay sets "a relay". */
  readonly label?: string;
  /**
   * Answers the request and writes its fixture. Runs only while recording.
   * Resolves with a function to call when the forwarded request settles, if
   * the program has work to do at that time.
   */
  serve(slot: ProgramSlot): Promise<ProgramServed>;
}

export type CountsByMethod = Record<string, Record<string, number>>;

export interface TestEntry {
  id: string;
  /** Per method and URL key: the count of fixtures that mocks and the program own. */
  mock: CountsByMethod;
  /** Per method and URL key: the count of requests the test issued. */
  request: CountsByMethod;
  /** Per method and URL key: the count of requests that the program served. */
  served: CountsByMethod;
  program: StartedProgram | null;
}

export const TEST_IDS: WeakMap<object, TestEntry> = new WeakMap<object, TestEntry>();

export const config: { host: string } = { host: '/' };

/** Set when the suite creates a program, so that an error can mention programs only where they are in use. */
export const usage: { programs: boolean } = { programs: false };

/**
 * A mock names its URL relative to the mock server (`users/1`). A request
 * carries the absolute URL the application built. The mock server keys a
 * replayed fixture on the path and the re-serialized query of the request,
 * without the leading slash. This function builds the same key in the browser,
 * so that the mock count, the request count, and a program fixture agree with
 * the lookup that replay does.
 */
export function urlKey(url: string): string {
  const parsed = new URL(url, 'https://holodeck.invalid/');
  parsed.searchParams.delete('__xTestId');
  parsed.searchParams.delete('__xTestRequestNumber');
  parsed.searchParams.delete('__xTestWaited');
  const query = parsed.searchParams.toString();
  return (parsed.pathname + (query ? `?${query}` : '')).slice(1);
}

/**
 * The shape the record endpoint accepts.
 */
export interface FixturePayload {
  status: number;
  statusText?: string;
  headers: Record<string, string>;
  body: Record<string, string> | string | null;
  method: string;
  url: string;
  response: unknown;
  /** The name of the program that answered the request. Absent for a mock. */
  program?: string;
  /** Set when the response holds data from the upstream of a relay. */
  source?: 'relay';
  /** Milliseconds the mock server waits before it sends the fixture. Absent for no wait. */
  delay?: number;
}

/**
 * Sends one fixture to the record endpoint and fails when the server refuses it.
 */
export async function recordFixture(test: TestEntry, number: number, payload: FixturePayload): Promise<void> {
  const url = `${config.host}__record?__xTestId=${test.id}&__xTestRequestNumber=${number}`;
  const response = await fetch(url, {
    method: 'POST',
    body: JSON.stringify(payload),
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: '',
  });

  if (!response.ok) {
    // The server refuses a fixture with status 422 when it holds a relay credential, which can be
    // in the query. The browser does not know the credential, so the message prints the path only.
    const shown = response.status === 422 ? payload.url.split('?')[0] : payload.url;
    throw new Error(
      `MockError: Holodeck failed to record ${payload.method} ${shown} (${response.status} ${response.statusText}). ${await getRecordFailureDetail(response)}`
    );
  }
}

/**
 * A failed recording is otherwise invisible until the next replay run fails
 * with a missing fixture, so report what the server said at the point of
 * failure.
 */
async function getRecordFailureDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { errors?: { detail?: string }[] };
    const detail = body.errors?.[0]?.detail;
    return detail ?? 'The mock server gave no explanation.';
  } catch {
    return 'The mock server gave no explanation.';
  }
}
