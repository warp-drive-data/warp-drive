/**
 * One user document schema, written in three libraries and in the variants
 * each library offers for keys the schema does not list.
 */
import { type } from 'arktype';
import * as v from 'valibot';
import * as z from 'zod';

export const SCHEMAS = [
  {
    name: 'Valibot `object`',
    library: 'valibot',
    schema: v.object({
      data: v.object({
        type: v.literal('user'),
        id: v.string(),
        attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
      }),
    }),
  },
  {
    name: 'Zod `object`',
    library: 'zod',
    schema: z.object({
      data: z.object({
        type: z.literal('user'),
        id: z.string(),
        attributes: z.object({ firstName: z.string(), lastName: z.string(), email: z.string() }),
      }),
    }),
  },
  {
    name: 'ArkType `type`',
    library: 'arktype',
    schema: type({
      data: { type: "'user'", id: 'string', attributes: { firstName: 'string', lastName: 'string', email: 'string' } },
    }),
  },
  {
    name: 'ArkType `type` with `"+": "delete"`',
    library: 'arktype',
    schema: type({
      '+': 'delete',
      data: {
        '+': 'delete',
        type: "'user'",
        id: 'string',
        attributes: { '+': 'delete', firstName: 'string', lastName: 'string', email: 'string' },
      },
    }),
  },
  {
    name: 'Valibot `strictObject`',
    library: 'valibot',
    schema: v.strictObject({
      data: v.strictObject({
        type: v.literal('user'),
        id: v.string(),
        attributes: v.strictObject({ firstName: v.string(), lastName: v.string(), email: v.string() }),
      }),
    }),
  },
  {
    name: 'Zod `strictObject`',
    library: 'zod',
    schema: z.strictObject({
      data: z.strictObject({
        type: z.literal('user'),
        id: z.string(),
        attributes: z.strictObject({ firstName: z.string(), lastName: z.string(), email: z.string() }),
      }),
    }),
  },
  {
    name: 'Valibot `object` with a `transform` on `email`',
    library: 'valibot',
    schema: v.object({
      data: v.object({
        type: v.literal('user'),
        id: v.string(),
        attributes: v.object({
          firstName: v.string(),
          lastName: v.string(),
          email: v.pipe(
            v.string(),
            v.transform(() => 'user@example.com')
          ),
        }),
      }),
    }),
  },
  {
    name: 'Zod `object` with a `transform` on `email`',
    library: 'zod',
    schema: z.object({
      data: z.object({
        type: z.literal('user'),
        id: z.string(),
        attributes: z.object({
          firstName: z.string(),
          lastName: z.string(),
          email: z.string().transform(() => 'user@example.com'),
        }),
      }),
    }),
  },
];
