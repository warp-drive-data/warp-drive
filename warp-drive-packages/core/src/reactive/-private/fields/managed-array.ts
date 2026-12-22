import { DEPRECATE_COMPUTED_CHAINS } from '@warp-drive/build-config/deprecations';
import { DEBUG } from '@warp-drive/build-config/env';
import { assert } from '@warp-drive/core/build-config/macros';

import type { Store } from '../../../index.ts';
import type { WarpDriveSignal } from '../../../signals/-private.ts';
import { ARRAY_SIGNAL, consumeInternalSignal, entangleSignal, withSignalStore } from '../../../signals/-private.ts';
import { fieldValueIdentity } from '../../../store/-private/managers/cache-key-manager.ts';
import type { ResourceKey } from '../../../types/identifier.ts';
import type { ArrayValue, ObjectValue, Value } from '../../../types/json/raw.ts';
import type { OpaqueRecordInstance } from '../../../types/record.ts';
import type { ArrayField, SchemaArrayField } from '../../../types/schema/fields.ts';
import type { KindContext, ObjectContext } from '../default-mode.ts';
import { ReactiveResource } from '../record.ts';
import type { SchemaService } from '../schema.ts';
import { Context, Destroy, SOURCE } from '../symbols.ts';
import type { ProxiedMethod } from './extension.ts';
import { isExtensionProp, performArrayExtensionGet, performExtensionSet } from './extension.ts';

type KeyType = string | symbol | number;
const ARRAY_GETTER_METHODS = new Set<KeyType>([
  Symbol.iterator,
  'concat',
  'entries',
  'every',
  'fill',
  'filter',
  'find',
  'findIndex',
  'flat',
  'flatMap',
  'forEach',
  'includes',
  'indexOf',
  'join',
  'keys',
  'lastIndexOf',
  'map',
  'reduce',
  'reduceRight',
  'slice',
  'some',
  'values',
]);
// const ARRAY_SETTER_METHODS = new Set<KeyType>(['push', 'pop', 'unshift', 'shift', 'splice', 'sort']);
const SYNC_PROPS = new Set<KeyType>(['[]', 'length']);
function isArrayGetter<T>(prop: KeyType): prop is keyof Array<T> {
  return ARRAY_GETTER_METHODS.has(prop);
}
const ARRAY_SETTER_METHODS = new Set<KeyType>(['push', 'pop', 'unshift', 'shift', 'splice', 'sort', 'reverse']);

function isArraySetter<T>(prop: KeyType): prop is keyof Array<T> {
  return ARRAY_SETTER_METHODS.has(prop);
}

// function isSelfProp<T extends object>(self: T, prop: KeyType): prop is keyof T {
//   return prop in self;
// }

function convertToInt(prop: KeyType): number | null {
  if (typeof prop === 'symbol') return null;

  const num = Number(prop);

  if (isNaN(num)) return null;

  return num % 1 === 0 ? num : null;
}

type ForEachCB = (record: OpaqueRecordInstance, index: number, context: typeof Proxy<unknown[]>) => void;
function safeForEach(
  instance: typeof Proxy<unknown[]>,
  arr: unknown[],
  store: Store,
  callback: ForEachCB,
  target: unknown
) {
  if (target === undefined) {
    target = null;
  }
  // clone to prevent mutation
  arr = arr.slice();
  assert('`forEach` expects a function as first argument.', typeof callback === 'function');

  // because we retrieveLatest above we need not worry if array is mutated during iteration
  // by unloadRecord/rollbackAttributes
  // push/add/removeObject may still be problematic
  // but this is a more traditionally expected forEach bug.
  const length = arr.length; // we need to access length to ensure we are consumed

  for (let index = 0; index < length; index++) {
    callback.call(target, arr[index], index, instance);
  }

  return instance;
}

type MemoizedSchemaObject = {
  type: string;
  identity: number | string | object;
  index: number;
  context: ObjectContext;
  value: WeakRef<ReactiveResource>;
};

export interface ManagedArray extends Omit<Array<unknown>, '[]'> {
  [SOURCE]: unknown[];
  identifier: ResourceKey;
  path: string | string[];
  owner: ReactiveResource;
  [ARRAY_SIGNAL]: WarpDriveSignal;
  [Context]: KindContext<SchemaArrayField | ArrayField>;
}

// oxlint-disable-next-line typescript/no-extraneous-class
export class ManagedArray {
  constructor(context: KindContext<SchemaArrayField | ArrayField>, owner: ReactiveResource, data: unknown[]) {
    // oxlint-disable-next-line typescript/no-this-alias
    const self = this;
    this[SOURCE] = data?.slice();
    const IS_EDITABLE = context.editable ?? false;
    this[Context] = context;
    const schema = context.store.schema as SchemaService;
    const cache = context.store.cache;
    const { field } = context;

    const signals = withSignalStore(this);
    let _SIGNAL: WarpDriveSignal = null as unknown as WarpDriveSignal;
    const boundFns = new Map<KeyType, ProxiedMethod>();
    this.identifier = context.resourceKey;
    this.path = context.path;
    this.owner = owner;
    let transaction = false;
    type StorageKlass = typeof WeakMap<object, MemoizedSchemaObject>;
    const KeyMode = (field as SchemaArrayField).options?.key ?? '@identity';
    // listener.
    const RefStorage: StorageKlass =
      KeyMode === '@identity'
        ? WeakMap
        : // CAUTION CAUTION CAUTION
          // this is a pile of lies
          // the Map is Map<string, WeakRef<ReactiveResource>>
          // but TS does not understand how to juggle modes like this
          // internal to a method like ours without us duplicating the code
          // into two separate methods.
          Map<object, MemoizedSchemaObject>;
    const ManagedRecordRefs = field.kind === 'schema-array' ? new RefStorage() : null;
    // Array methods read elements as ReactiveResources and write those same instances back to
    // their new index. The cache must only ever hold raw values, so we track which raw value
    // each instance was created for in order to move that instead.
    const RawValues = field.kind === 'schema-array' ? new WeakMap<object, unknown>() : null;
    // the reverse, used to keep the path of instances the app holds onto correct after a move
    const RefsByRawValue =
      field.kind === 'schema-array' && KeyMode !== '@index' ? new WeakMap<object, MemoizedSchemaObject>() : null;

    const track = (ref: MemoizedSchemaObject, record: ReactiveResource, rawValue: unknown) => {
      RawValues!.set(record, rawValue);
      RefsByRawValue?.set(rawValue as object, ref);
    };
    const setIndex = (ref: MemoizedSchemaObject, index: number) => {
      if (ref.index !== index) {
        ref.index = index;
        ref.context.path[ref.context.path.length - 1] = index as unknown as string;
      }
    };
    const updateIndexes = (previous: unknown[]) => {
      // a removed element has no value in the cache anymore, it must not
      // present the value of the element which took its place.
      for (const rawValue of previous) {
        const ref = RefsByRawValue!.get(rawValue as object);
        if (ref) setIndex(ref, -1);
      }
      self[SOURCE].forEach((rawValue, index) => {
        const ref = RefsByRawValue!.get(rawValue as object);
        if (ref) setIndex(ref, index);
      });
    };
    const syncSource = () => {
      _SIGNAL.isStale = false;
      const newData = cache.getAttr(context.resourceKey, context.path) as ArrayValue | null | undefined;
      const source = self[SOURCE];
      if (newData && newData !== source) {
        // The first edit within an element replaces the raw values with clones. An instance reads
        // the cache by index, so the value now at its index is the one it represents.
        if (RefsByRawValue) {
          source.forEach((rawValue, index) => {
            const record = RefsByRawValue.get(rawValue as object)?.value.deref();
            if (record && index < newData.length) RawValues!.set(record, newData[index]);
          });
        }
        source.length = 0;
        source.push(...newData);
      }
    };
    const extensions = context.legacy ? schema.CAUTION_MEGA_DANGER_ZONE_arrayExtensions(field) : null;
    const proxy = new Proxy(this[SOURCE], {
      get<R extends typeof Proxy<unknown[]>>(target: unknown[], prop: keyof R, receiver: R) {
        if (prop === ARRAY_SIGNAL) {
          return _SIGNAL;
        }
        if (prop === 'identifier') {
          return self.identifier;
        }
        if (prop === 'owner') {
          return self.owner;
        }
        if (prop === Context) {
          return self[Context];
        }

        const index = convertToInt(prop);
        if (_SIGNAL.isStale && (index !== null || SYNC_PROPS.has(prop) || isArrayGetter(prop))) {
          syncSource();
        }

        if (prop === 'length') {
          return (consumeInternalSignal(_SIGNAL), target.length);
        }
        if (prop === '[]') return (consumeInternalSignal(_SIGNAL), receiver);

        if (index !== null) {
          if (!transaction) {
            consumeInternalSignal(_SIGNAL);
          }
          const rawValue = target[index];

          if (field.kind === 'array') {
            if (field.type) {
              const transform = schema.transformation(field);
              return transform.hydrate(rawValue as Value, field.options ?? null, self.owner);
            }
            return rawValue;
          }

          // schema-object identity is only required to be unique by type, so a polymorphic array
          // resolves the concrete type first
          const identity = fieldValueIdentity(schema, field, rawValue);
          assert(`Expected a schema-array element to resolve to a schema-object identity`, identity !== null);
          const { type: objectType, hash } = identity;

          /**
           * When KeyMode=@hash the ReactiveResource is keyed into
           * ManagedRecordRefs by the return value of @hash on the rawValue.
           *
           * This means that we could find a way to only recompute the identity
           * when ARRAY_SIGNAL is dirty if hash performance becomes a bottleneck.
           */
          let schemaObjectKeyValue: string | number | object;
          if (KeyMode === '@hash') {
            assert(`Expected the '${objectType}' schema to declare an identity hash for key: '@hash'`, hash !== null);
            schemaObjectKeyValue = hash;
          } else {
            // if mode is not @identity or @index, then access the key path.
            // we should assert that `mode` is a string
            // it should read directly from the cache value for that field (e.g. no derivation, no transformation)
            // and, we likely should lookup the associated field and throw an error IF
            // the given field does not exist OR
            // the field is anything other than a GenericField or LegacyAttributeField.
            if (DEBUG) {
              const isPathKeyMode = KeyMode !== '@identity' && KeyMode !== '@index';
              if (isPathKeyMode) {
                assert('mode must be a string', typeof KeyMode === 'string' && KeyMode !== '');
                const modeField = schema.fields({ type: objectType }).get(KeyMode);
                assert('field must exist in schema', modeField);
                assert(
                  'field must be a GenericField or LegacyAttributeField',
                  modeField.kind === 'field' || modeField.kind === 'attribute'
                );
              }
            }
            schemaObjectKeyValue =
              KeyMode === '@identity'
                ? (rawValue as object)
                : KeyMode === '@index'
                  ? index
                  : ((rawValue as ObjectValue)[KeyMode] as string | number | object);
          }

          if (!schemaObjectKeyValue && schemaObjectKeyValue !== 0) {
            assert(`Unexpected out of bounds access on SchemaArray`);
            return undefined;
          }

          const recordRef = ManagedRecordRefs!.get(schemaObjectKeyValue as object);
          const record = recordRef?.value.deref();

          // confirm the type and key still match
          if (record && recordRef!.type === objectType && recordRef!.identity === schemaObjectKeyValue) {
            setIndex(recordRef!, index);
            track(recordRef!, record, rawValue);
            return record;
          } else if (record) {
            // TODO schedule idle once we can
            void Promise.resolve().then(() => {
              record[Destroy]();
            });
          }

          const recordPath = context.path.slice();
          // this is a dirty lie since path is string[] but really we
          // should change the types for paths to `Array<string | number>`
          recordPath.push(index as unknown as string);

          const objectContext = {
            store: context.store,
            resourceKey: context.resourceKey,
            modeName: context.modeName,
            legacy: context.legacy,
            editable: context.editable,
            path: recordPath,
            field: field,
            value: objectType,
          };
          const schemaObject = new ReactiveResource(objectContext);

          const newRef: MemoizedSchemaObject = {
            type: objectType,
            identity: schemaObjectKeyValue,
            index,
            context: objectContext,
            value: new WeakRef(schemaObject),
          };
          ManagedRecordRefs!.set(schemaObjectKeyValue as object, newRef);
          track(newRef, schemaObject, rawValue);

          return schemaObject;
        }

        if (isArrayGetter(prop)) {
          let fn = boundFns.get(prop);

          if (fn === undefined) {
            if (prop === 'forEach') {
              fn = function () {
                consumeInternalSignal(_SIGNAL);
                transaction = true;
                const result = safeForEach(receiver, target, context.store, arguments[0] as ForEachCB, arguments[1]);
                transaction = false;
                return result;
              };
            } else {
              fn = function () {
                consumeInternalSignal(_SIGNAL);
                // array functions must run through Reflect to work properly
                // binding via other means will not work.
                transaction = true;
                const result = Reflect.apply(target[prop] as ProxiedMethod, receiver, arguments) as unknown;
                transaction = false;
                return result;
              };
            }
            boundFns.set(prop, fn);
          }
          return fn;
        }

        if (isArraySetter(prop)) {
          let fn = boundFns.get(prop);

          if (fn === undefined) {
            fn = function () {
              if (!IS_EDITABLE) {
                throw new Error(
                  `Mutating this array via ${String(prop)} is not allowed because the ReactiveResource is not editable`
                );
              }
              consumeInternalSignal(_SIGNAL);
              if (RawValues && _SIGNAL.isStale) syncSource();
              // appending moves nothing
              const previous = RefsByRawValue && prop !== 'push' ? self[SOURCE].slice() : null;
              transaction = true;
              const result = Reflect.apply(target[prop] as ProxiedMethod, receiver, arguments) as unknown;
              transaction = false;
              if (previous) updateIndexes(previous);
              return result;
            };
            boundFns.set(prop, fn);
          }
          return fn;
        }

        if (isExtensionProp(extensions, prop)) {
          return performArrayExtensionGet(
            receiver,
            extensions!,
            signals,
            prop,
            _SIGNAL,
            boundFns,
            (v: boolean) => void (transaction = v)
          );
        }

        return Reflect.get(target, prop, receiver);
      },
      set(target, prop: KeyType, value: unknown, receiver: object) {
        if (!IS_EDITABLE) {
          let errorPath = context.resourceKey.type;
          if (context.path) {
            errorPath = context.path[context.path.length - 1];
          }
          assert(`Cannot set ${String(prop)} on ${errorPath} because the ReactiveResource is not editable`);
          return false;
        }
        if (prop === 'identifier') {
          self.identifier = value as ResourceKey;
          return true;
        }
        if (prop === 'owner') {
          self.owner = value as ReactiveResource;
          return true;
        }

        if (isExtensionProp(extensions, prop)) {
          return performExtensionSet(receiver, extensions!, signals, prop, value);
        }

        // we are about to write the whole array, which must include any edits made within its elements
        if (RawValues && _SIGNAL.isStale) syncSource();

        if (RawValues?.has(value as object)) {
          value = RawValues.get(value as object);
        }

        const reflect = Reflect.set(target, prop, value, receiver);

        if (reflect) {
          if (!field.type) {
            cache.setAttr(context.resourceKey, context.path, self[SOURCE] as Value);
            _SIGNAL.isStale = true;
            return true;
          }

          let rawValue = self[SOURCE] as ArrayValue;
          if (field.kind !== 'schema-array') {
            const transform = schema.transformation(field);
            if (!transform) {
              throw new Error(
                `No '${field.type}' transform defined for use by ${context.resourceKey.type}.${String(prop)}`
              );
            }
            rawValue = (self[SOURCE] as ArrayValue).map((item) =>
              transform.serialize(item, field.options ?? null, self.owner)
            );
          }
          cache.setAttr(context.resourceKey, context.path, rawValue);
          _SIGNAL.isStale = true;
        }
        return reflect;
      },
      has(target, prop) {
        if (prop === 'identifier' || prop === 'owner' || prop === ARRAY_SIGNAL) {
          return true;
        }
        return Reflect.has(target, prop);
      },
    }) as ManagedArray;

    // we entangle the signal on the returned proxy since that is
    // the object that other code will be interfacing with.
    _SIGNAL = entangleSignal(signals, proxy, ARRAY_SIGNAL, undefined);

    return proxy;
  }
}

// this will error if someone tries to call
// A(identifierArray) since it is not configurable
// which is preferable to the `meta` override we used
// before which required importing all of Ember
const desc = {
  enumerable: true,
  configurable: false,
  get: function () {
    // here to support computed chains
    // and {{#each}}
    if (DEPRECATE_COMPUTED_CHAINS) {
      return this;
    }
  },
};
// compat(desc);
Object.defineProperty(ManagedArray.prototype, '[]', desc);
