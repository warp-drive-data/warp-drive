/**
 * Type-level proof for the copied Standard Schema v1 interface and for the
 * inference of the `sanitize` parameter. `pnpm check:types` compiles this
 * file. It never runs.
 */
import type { StandardSchemaV1 as Spec } from '@standard-schema/spec';
import type { RouteHandler } from '@warp-drive/holodeck/program';
import type { InferOutput, SafetyProtocols, StandardSchemaV1 } from '@warp-drive/holodeck/relay';
import { protocol } from '@warp-drive/holodeck/relay';
import { type } from 'arktype';
import * as v from 'valibot';
import * as z from 'zod';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function expect<T extends true>(): T {
  return true as T;
}

interface UserDocument {
  data: { type: 'user'; id: string; attributes: { firstName: string; email: string } };
}

const valibotUser = v.object({
  data: v.object({
    type: v.literal('user'),
    id: v.string(),
    attributes: v.object({ firstName: v.string(), email: v.string() }),
  }),
});
const zodUser = z.object({
  data: z.object({
    type: z.literal('user'),
    id: z.string(),
    attributes: z.object({ firstName: z.string(), email: z.string() }),
  }),
});
const arktypeUser = type({
  data: { type: "'user'", id: 'string', attributes: { firstName: 'string', email: 'string' } },
});

// 1. Each library's schema is assignable to holodeck's copy of the interface.
export const schemas: StandardSchemaV1[] = [valibotUser, zodUser, arktypeUser];

// 2. Holodeck's copy and the published interface accept each other.
declare const published: Spec<unknown, UserDocument>;
declare const copied: StandardSchemaV1<unknown, UserDocument>;
export const copyAcceptsPublished: StandardSchemaV1<unknown, UserDocument> = published;
export const publishedAcceptsCopy: Spec<unknown, UserDocument> = copied;

// 3. The output type of each library's schema is the document type.
expect<Equal<InferOutput<typeof valibotUser>, UserDocument>>();
expect<Equal<InferOutput<typeof zodUser>, UserDocument>>();
expect<Equal<InferOutput<typeof arktypeUser>, UserDocument>>();

// 4. `protocol()` infers the `sanitize` parameter from the `response` schema,
//    for each library, with no annotation and no cast.
export const fromValibot = protocol({
  response: valibotUser,
  sanitize(body) {
    expect<Equal<typeof body, UserDocument>>();
    body.data.attributes.email = `user-${body.data.id}@example.com`;
    // @ts-expect-error the schema has no such attribute
    body.data.attributes.passwordHash = '';
    return body;
  },
});
export const fromZod = protocol({
  response: zodUser,
  sanitize(body) {
    expect<Equal<typeof body, UserDocument>>();
    return body;
  },
});
export const fromArktype = protocol({
  response: arktypeUser,
  sanitize(body) {
    expect<Equal<typeof body, UserDocument>>();
    return body;
  },
});

// 5. The result goes into a handler as it is.
export const GET: RouteHandler = { protocols: fromValibot };
export const named: RouteHandler = {
  protocols: { found: fromZod, missing: protocol({ response: z.object({ errors: z.array(z.unknown()) }) }) },
  responseProtocol: (_request, response) => (response.status === 404 ? 'missing' : 'found'),
};

// 6. Without `protocol()`, an object literal typed by `RouteHandler` gives
//    `sanitize` a parameter of type `any`. It compiles, and it checks nothing.
export const untyped: RouteHandler = {
  protocols: {
    response: valibotUser,
    sanitize(body) {
      expect<Equal<typeof body, any>>();
      return body;
    },
  },
};

// 7. A `sanitize` that does not fit its schema is a type error.
export const mismatch: SafetyProtocols<UserDocument> = {
  response: valibotUser,
  // @ts-expect-error the parameter is a user document, not a string
  sanitize: (body: string) => ({ body }),
};
