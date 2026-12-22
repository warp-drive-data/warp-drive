import { assert } from '@warp-drive/build-config/macros';

import type { Store } from '../../../index.ts';
import { fieldValueType } from '../../../store/-private/managers/cache-key-manager.ts';
import type { ArrayValue, ObjectValue, Value } from '../../../types/json/raw.ts';
import type { FieldSchema, ObjectSchema, SchemaArrayField, SchemaObjectField } from '../../../types/schema/fields.ts';
import type { PrivateReactiveResource, ReactiveResource } from '../record.ts';
import { Context } from '../symbols.ts';
import { getFieldCacheKey, isInvalidKind } from './get-field-key.ts';

/**
 * Converts an object assigned to a `schema-object` field, or to one element of a
 * `schema-array`, from the shape the app sees into the shape the cache stores:
 * keyed by `sourceKey`, with Transformations applied, at every depth.
 *
 * `value` may be a plain object or an embedded ReactiveResource. Fields that have no
 * cache value of their own (`derived`, `@local`, `@hash`) are skipped, since copying or
 * spreading an existing schema-object enumerates them.
 *
 * Returns `false` (after asserting in dev) when `value` has a key the schema does not define.
 */
export function serializeSchemaObject(
  store: Store,
  field: SchemaObjectField | SchemaArrayField,
  value: object,
  record: ReactiveResource
): ObjectValue | false {
  const { schema } = store;
  const source = value as Record<string, unknown>;
  const embeddedType = (value as Partial<PrivateReactiveResource>)[Context]?.value;
  const typePath = field.options?.polymorphic ? (field.options.type ?? 'type') : null;
  const type = typePath && embeddedType ? embeddedType : fieldValueType(schema, field, value);
  const fields = schema.fields({ type });
  const identityName = (schema.resource({ type }) as ObjectSchema).identity?.name;
  const result: ObjectValue = {};

  for (const key of Object.keys(source)) {
    const maybeField = fields.get(key);
    if (!maybeField) {
      // neither is required to be declared as a field
      if (key === identityName || key === typePath) continue;
      assert(`Field ${key} does not exist on schema object ${type}`);
      return false;
    }

    const schemaField = (maybeField.kind === 'alias' ? maybeField.options : maybeField) as FieldSchema;
    if (isInvalidKind(schemaField.kind)) continue;

    const fieldValue = source[key];
    // `undefined` is not a JSON value, an absent key is its equivalent
    if (fieldValue === undefined) continue;

    const rawValue = serializeFieldValue(store, schemaField, fieldValue, record);
    if (rawValue === false && fieldValue !== false && isSchemaKind(schemaField)) return false;
    result[getFieldCacheKey(schemaField) as string] = rawValue;
  }

  // the cache value must keep its discriminator for the type to be resolved on read
  if (typePath && typePath !== '@hash' && !(typePath in result)) {
    result[typePath] = type;
  }

  return result;
}

/**
 * Applies {@link serializeSchemaObject} to every element of an array assigned to a
 * `schema-array` field.
 */
export function serializeSchemaArray(
  store: Store,
  field: SchemaArrayField,
  value: unknown[],
  record: ReactiveResource
): ArrayValue | false {
  const result: ArrayValue = [];
  // index access, as `value` may be a ManagedArray
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!item || typeof item !== 'object') {
      result.push(item as Value);
      continue;
    }
    const rawItem = serializeSchemaObject(store, field, item, record);
    if (rawItem === false) return false;
    result.push(rawItem);
  }
  return result;
}

function isSchemaKind(field: FieldSchema): field is SchemaObjectField | SchemaArrayField {
  return field.kind === 'schema-object' || field.kind === 'schema-array';
}

function serializeFieldValue(store: Store, field: FieldSchema, value: unknown, record: ReactiveResource): Value {
  const { schema } = store;

  switch (field.kind) {
    case 'field':
      return field.type
        ? schema.transformation(field).serialize(value, field.options ?? null, record)
        : (value as Value);
    case 'object': {
      if (value === null) return null;
      const copy = { ...(value as ObjectValue) };
      return field.type
        ? schema.transformation(field).serialize(copy, (field.options as ObjectValue) ?? null, record)
        : copy;
    }
    case 'array': {
      if (value === null) return null;
      if (!field.type) return (value as ArrayValue).slice();
      const transform = schema.transformation(field);
      return (value as unknown[]).map((item) =>
        transform.serialize(item, (field.options as ObjectValue) ?? null, record)
      );
    }
    case 'schema-object':
      if (value === null) return null;
      assert(`Expected the value of ${field.name} to be an object`, typeof value === 'object');
      return serializeSchemaObject(store, field, value as object, record);
    case 'schema-array':
      if (value === null) return null;
      assert(`Expected the value of ${field.name} to be an array`, Array.isArray(value));
      return serializeSchemaArray(store, field, value as unknown[], record);
    default:
      return value as Value;
  }
}
