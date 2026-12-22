import { assert } from '@warp-drive/build-config/macros';

import { ARRAY_SIGNAL, peekInternalSignal } from '../../../signals/-private';
import type { Value } from '../../../types/json/raw';
import type { SchemaArrayField } from '../../../types/schema/fields';
import type { KindContext } from '../default-mode';
import type { ManagedArray } from '../fields/managed-array.ts';
import { serializeSchemaArray } from '../fields/serialize-schema-object.ts';

export { getArrayField as getSchemaArrayField } from './array-field';

export function setSchemaArrayField(context: KindContext<SchemaArrayField>): boolean {
  const { value } = context;
  const arrayValue = Array.isArray(value)
    ? serializeSchemaArray(context.store, context.field, value, context.record)
    : (value as Value);
  if (arrayValue === false) return false;

  const fieldSignal = peekInternalSignal(context.signals, context.path.at(-1)!);
  const peeked = fieldSignal?.value as ManagedArray | undefined | null;

  context.store.cache.setAttr(context.resourceKey, context.path, arrayValue);
  if (peeked) {
    assert(`Expected the peekManagedArray for ${context.field.kind} to return a ManagedArray`, ARRAY_SIGNAL in peeked);
    const arrSignal = peeked[ARRAY_SIGNAL];
    arrSignal.isStale = true;

    if (!Array.isArray(arrayValue)) {
      fieldSignal!.value = null;
    }
  }

  return true;
}
