import type { ObjectValue } from '@warp-drive/core/types/json/raw';

// ---------------------------------------------------------------------------
// Standard Schema v1, copied from https://standardschema.dev as the spec
// invites. Holodeck adds no dependency.
// ---------------------------------------------------------------------------

/**
 * @public
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardSchemaV1Props<Input, Output>;
}

/**
 * @public
 */
export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
  readonly types?: { readonly input: Input; readonly output: Output } | undefined;
}

/**
 * @public
 */
export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

/**
 * @public
 */
export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

/**
 * The output type of a schema.
 *
 * @public
 */
export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<Schema['~standard']['types']>['output'];

// ---------------------------------------------------------------------------
// Safety protocols
// ---------------------------------------------------------------------------

/**
 * @public
 */
export interface SafetyProtocols<Body = unknown> {
  request?: StandardSchemaV1;
  response?: StandardSchemaV1<unknown, Body>;
  sanitize?: (body: Body, request: Request) => ObjectValue | Promise<ObjectValue>;
}

/**
 * Returns its argument. It exists so that TypeScript infers the type of the
 * `sanitize` parameter from the `response` schema.
 *
 * @public
 */
export function protocol<Body>(protocols: SafetyProtocols<Body>): SafetyProtocols<Body> {
  return protocols;
}

/**
 * What `responseProtocol` receives.
 *
 * @public
 */
export interface ProtocolResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

/**
 * The three members of a route handler that the HoloPrograms RFC reserves.
 *
 * @public
 */
export interface ProtocolMembers {
  // `any` lets a handler hold protocols with different body types
  // oxlint-disable-next-line no-explicit-any
  protocols?: SafetyProtocols<any> | Record<string, SafetyProtocols<any>>;
  requestProtocol?: (request: Request) => string;
  responseProtocol?: (request: Request, response: ProtocolResponse) => string;
}

/**
 * A schema library puts the value it received in an issue. Holodeck prints
 * the path keys and the message only.
 */
export function formatIssues(issues: ReadonlyArray<StandardIssue>, body?: unknown): string {
  return issues
    .map((issue) => {
      const keys = (issue.path ?? []).map((segment) => (typeof segment === 'object' ? segment.key : segment));
      // A key of a record is data of the body, such as an email. A plain name is a member of the schema.
      const dataKeys = keys.filter((key): key is string => typeof key === 'string' && !PLAIN_KEY.test(key));
      const path = keys.map((key) => (dataKeys.includes(key as string) ? '<key>' : String(key))).join('.');
      const subjects = [...subjectsAt(body, keys), ...dataKeys];
      return `  ${path ? `${path}: ` : ''}${withoutData(issue.message, subjects)}`;
    })
    .join('\n');
}

const PLAIN_KEY = /^[A-Za-z_$][\w$-]{0,63}$/;
const MIN_QUOTED = 3;

/**
 * The value at the path of an issue, and the nearest string on the way to it. A library reports a
 * value after its transforms: a trim, or the parse of a JSON string. Both start from that string.
 */
function subjectsAt(body: unknown, keys: PropertyKey[]): string[] {
  let value = body;
  let nearestString: string | null = null;
  for (const key of keys) {
    if (typeof value === 'string') {
      nearestString = value;
    }
    if (typeof value !== 'object' || value === null) {
      value = undefined;
      break;
    }
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  const subjects: string[] = [];
  if (typeof value === 'string' || typeof value === 'number') {
    subjects.push(String(value));
  }
  if (nearestString !== null) {
    subjects.push(nearestString);
  }
  return subjects;
}

/**
 * Some schema libraries put the value that they received in the message, or a part of it, as
 * `endsWith` does. For a real response that value is production data, or a credential that the
 * upstream echoes. The message keeps its words and loses each quoted or bare form of the subject,
 * and each quoted text that is a part of it.
 */
function withoutData(message: string, subjects: string[]): string {
  for (const subject of subjects) {
    for (const form of [JSON.stringify(subject), subject]) {
      if (form.length >= 4) {
        message = message.split(form).join('<value>');
      }
    }
  }
  return message.replace(/"([^"]*)"/g, (quoted, inner: string) =>
    inner.length >= MIN_QUOTED && subjects.some((subject) => subject.includes(inner)) ? '<value>' : quoted
  );
}

const PROTOCOL_MEMBERS = ['request', 'response', 'sanitize'];

export function isSingleProtocol(protocols: NonNullable<ProtocolMembers['protocols']>): protocols is SafetyProtocols {
  return PROTOCOL_MEMBERS.some((member) => {
    const value = (protocols as Record<string, unknown>)[member];
    return typeof value === 'function' || (typeof value === 'object' && value !== null && '~standard' in value);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkMembers(protocols: SafetyProtocols, which: string, routeLabel: string): void {
  for (const member of ['request', 'response'] as const) {
    const schema = protocols[member] as unknown;
    if (schema === undefined) {
      continue;
    }
    const standard = (typeof schema === 'object' || typeof schema === 'function') && schema !== null ? (schema as Record<string, unknown>)['~standard'] : null;
    if (!isRecord(standard) || typeof standard.validate !== 'function') {
      throw new Error(
        `Holodeck: the \`${member}\` of ${which} of the route handler for ${routeLabel} is not a Standard Schema. A schema has a \`~standard\` member with a \`validate\` function.`
      );
    }
  }
  if (protocols.sanitize !== undefined && typeof protocols.sanitize !== 'function') {
    throw new Error(
      `Holodeck: the \`sanitize\` of ${which} of the route handler for ${routeLabel} is not a function.`
    );
  }
}

/**
 * Checks the protocols of a handler once, when a request first matches its route.
 */
export function checkProtocols(handler: ProtocolMembers, routeLabel: string): void {
  const { protocols } = handler;
  const selectors = (['requestProtocol', 'responseProtocol'] as const).filter((name) => handler[name] !== undefined);
  for (const selector of selectors) {
    if (typeof handler[selector] !== 'function') {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} has a \`${selector}\` that is not a function. \`${selector}\` returns the name of one of the named protocols.`
      );
    }
  }
  if (protocols === undefined) {
    if (selectors.length) {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} declares \`${selectors[0]}\` without named protocols. It returns the name of one of \`protocols\`. Give \`protocols\` a record of names, or remove \`${selectors[0]}\`.`
      );
    }
    return;
  }
  if (!isRecord(protocols as unknown)) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares \`protocols\` that is not an object. Use \`protocol({ response: schema })\`, or a record of such protocols.`
    );
  }
  if (isSingleProtocol(protocols)) {
    checkMembers(protocols, 'the protocol', routeLabel);
    if (selectors.length) {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} declares \`${selectors[0]}\` with one protocol, so it never runs. Give \`protocols\` a record of names, or remove \`${selectors[0]}\`.`
      );
    }
    return;
  }
  const names = Object.keys(protocols);
  const named = Object.values(protocols);
  if (!names.length) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares \`protocols\` with no member. A protocol has \`request\`, \`response\`, or \`sanitize\`.`
    );
  }
  for (const name of names) {
    if (PROTOCOL_MEMBERS.includes(name)) {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} names a protocol "${name}". The names request, response, and sanitize belong to a protocol. Use another name.`
      );
    }
    if (!isRecord(protocols[name] as unknown)) {
      throw new Error(
        `Holodeck: the protocol "${name}" of the route handler for ${routeLabel} is not an object. Use \`protocol({ response: schema })\`.`
      );
    }
    checkMembers(protocols[name], `the protocol "${name}"`, routeLabel);
  }
  if (!handler.responseProtocol) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares named protocols without \`responseProtocol\`. Add \`responseProtocol(request, response)\` and return the name of the protocol for that response.`
    );
  }
  if (!handler.requestProtocol && named.some((p) => p.request)) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares named protocols with a \`request\` schema, but no \`requestProtocol\`. Add \`requestProtocol(request)\` and return the name of the protocol for that request.`
    );
  }
}

function pickProtocol(
  handler: ProtocolMembers | null,
  routeLabel: string,
  selector: 'requestProtocol' | 'responseProtocol',
  pick: () => string | undefined
): SafetyProtocols | null {
  const protocols = handler?.protocols;
  if (!protocols) {
    return null;
  }
  if (isSingleProtocol(protocols)) {
    return protocols;
  }
  // A selector with no handler function has nothing to pick: `checkProtocols` allows that only
  // for `requestProtocol`, when no protocol has a `request` schema.
  if (!handler?.[selector]) {
    return null;
  }
  const name: unknown = pick();
  if (typeof name !== 'string' || !Object.hasOwn(protocols, name)) {
    throw new Error(
      `Holodeck: \`${selector}\` of the route handler for ${routeLabel} returned ${JSON.stringify(name) ?? 'undefined'}, which is not one of its protocols: ${Object.keys(protocols).join(', ')}.`
    );
  }
  return protocols[name];
}

/**
 * True when a response of this handler can have a `response` schema.
 */
export function canGuard(handler: ProtocolMembers | null): boolean {
  const protocols = handler?.protocols;
  if (!protocols) {
    return false;
  }
  if (isSingleProtocol(protocols)) {
    return Boolean(protocols.response);
  }
  // The selector reads the answer, so it runs after the upstream. A request is
  // guarded before the upstream only if each protocol it can select has a schema.
  const named = Object.values(protocols);
  return named.length > 0 && named.every((entry) => Boolean(entry.response));
}

/**
 * Validates the body of a request against the `request` schema of its
 * protocol. The schema checks the request and does not change it: a fixture
 * matches on the text that the test sent.
 */
export async function validateRequest(
  handler: ProtocolMembers | null,
  routeLabel: string,
  request: Request,
  text: string | null,
  failure: string
): Promise<void> {
  const protocols = pickProtocol(handler, routeLabel, 'requestProtocol', () => handler?.requestProtocol?.(request));
  if (!protocols?.request) {
    return;
  }
  let body: unknown = null;
  // an empty body is `null` for a schema
  if (text !== null && text.trim() !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`${failure}\n  The body is not valid JSON.`);
    }
  }
  const result = await protocols.request['~standard'].validate(body);
  if (result.issues) {
    throw new Error(`${failure}\n${formatIssues(result.issues, body)}`);
  }
}

/**
 * Selects the protocol for a response.
 */
export function responseProtocols(
  handler: ProtocolMembers | null,
  routeLabel: string,
  request: Request,
  response: ProtocolResponse
): SafetyProtocols | null {
  return pickProtocol(handler, routeLabel, 'responseProtocol', () => handler?.responseProtocol?.(request, response));
}
