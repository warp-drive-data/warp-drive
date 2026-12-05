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
export function formatIssues(issues: ReadonlyArray<StandardIssue>): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? [])
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.');
      return `  ${path ? `${path}: ` : ''}${issue.message}`;
    })
    .join('\n');
}

const PROTOCOL_MEMBERS = ['request', 'response', 'sanitize'];

export function isSingleProtocol(protocols: NonNullable<ProtocolMembers['protocols']>): protocols is SafetyProtocols {
  return PROTOCOL_MEMBERS.some((member) => {
    const value = (protocols as Record<string, unknown>)[member];
    return typeof value === 'function' || (typeof value === 'object' && value !== null && '~standard' in value);
  });
}

/**
 * Checks the protocols of a handler once, when a request first matches its route.
 */
export function checkProtocols(handler: ProtocolMembers, routeLabel: string): void {
  const { protocols } = handler;
  if (!protocols || isSingleProtocol(protocols)) {
    return;
  }
  const named = Object.values(protocols);
  for (const name of Object.keys(protocols)) {
    if (PROTOCOL_MEMBERS.includes(name)) {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} names a protocol "${name}". The names request, response, and sanitize belong to a protocol. Use another name.`
      );
    }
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
  const name = pick();
  if (name === undefined) {
    return null;
  }
  const picked = protocols[name];
  if (!picked) {
    throw new Error(
      `Holodeck: \`${selector}\` of the route handler for ${routeLabel} returned "${name}", which is not one of its protocols: ${Object.keys(protocols).join(', ')}.`
    );
  }
  return picked;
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
  if (text !== null) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`${failure}\n  The body is not valid JSON.`);
    }
  }
  const result = await protocols.request['~standard'].validate(body);
  if (result.issues) {
    throw new Error(`${failure}\n${formatIssues(result.issues)}`);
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
