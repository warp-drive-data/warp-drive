import { recordIdentifierFor, useRecommendedStore } from '@warp-drive/core';
import { DEBUG } from '@warp-drive/core/build-config/env';
import type { Transformation } from '@warp-drive/core/reactive';
import { checkout, withDefaults } from '@warp-drive/core/reactive';
import { Type } from '@warp-drive/core/types/symbols';
import { module, setupTest, test } from '@warp-drive/diagnostic/ember';
import { JSONAPICache } from '@warp-drive/json-api';

const Store = useRecommendedStore({
  cache: JSONAPICache,
});

interface Country {
  isoCode: string;
}
interface Address {
  postalCode?: string;
  city?: string;
  since?: Date | null;
  country?: Country | null;
  previous?: Address[] | null;
  readonly label?: string;
}
interface Contact {
  type: string;
  emailAddress?: string;
  phoneNumber?: string;
}
interface EditableUser {
  readonly id: string;
  address: Address | null;
  others: Address[] | null;
  contact: Contact | null;
  [Type]: 'user';
}

const DateTransform: Transformation<string | null, Date | null> = {
  serialize(value) {
    return value ? value.toISOString() : null;
  },
  hydrate(value) {
    return value ? new Date(value) : null;
  },
  [Type]: 'date',
};

function addressLabel(record: unknown): string {
  const address = record as Address;
  return `${address.postalCode} ${address.city}`;
}
addressLabel[Type] = 'address-label';

function setupStore() {
  const store = new Store();
  const { schema } = store;
  schema.registerTransformation(DateTransform);
  schema.registerDerivation(addressLabel);
  schema.registerResources([
    {
      type: 'country',
      identity: null,
      fields: [{ kind: 'field', name: 'isoCode', sourceKey: 'iso-code' }],
    },
    {
      type: 'address',
      identity: null,
      fields: [
        { kind: 'field', name: 'postalCode', sourceKey: 'postal-code' },
        { kind: 'field', name: 'city' },
        { kind: 'field', name: 'since', type: 'date' },
        { kind: 'schema-object', name: 'country', sourceKey: 'country-info', type: 'country' },
        { kind: 'schema-array', name: 'previous', sourceKey: 'previous-addresses', type: 'address' },
        { kind: 'derived', name: 'label', type: 'address-label' },
      ],
    },
    {
      type: 'email',
      identity: null,
      fields: [{ kind: 'field', name: 'emailAddress', sourceKey: 'email-address' }],
    },
    {
      type: 'phone',
      identity: null,
      fields: [{ kind: 'field', name: 'phoneNumber', sourceKey: 'phone-number' }],
    },
    withDefaults({
      type: 'user',
      fields: [
        { kind: 'schema-object', name: 'address', type: 'address' },
        { kind: 'schema-array', name: 'others', type: 'address' },
        { kind: 'schema-object', name: 'contact', options: { polymorphic: true } },
      ],
    }),
  ]);
  return store;
}

async function setupUser(store: InstanceType<typeof Store>, id = '1') {
  const user = store.push<EditableUser>({
    data: {
      type: 'user',
      id,
      attributes: {
        address: { 'postal-code': '9000', city: 'Ghent', since: '2020-01-01T00:00:00.000Z' },
        others: [{ 'postal-code': '9000', city: 'Ghent' }],
        contact: { type: 'email', 'email-address': 'user@example.com' },
      },
    },
  });
  const editable = await checkout<EditableUser>(user);
  const cached = (field: string) => store.cache.peek(recordIdentifierFor(user))?.attributes?.[field];
  return { editable, cached };
}

module('Writes | assigning whole objects to schema-object and schema-array fields', function (hooks) {
  setupTest(hooks);

  test('a schema-object is stored by sourceKey', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.address = { postalCode: '75001', city: 'Paris' };

    assert.equal(editable.address.postalCode, '75001');
    assert.equal(editable.address.city, 'Paris');
    assert.deepEqual(cached('address'), { 'postal-code': '75001', city: 'Paris' });
  });

  test('a schema-object is stored with Transformations applied', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.address = { city: 'Paris', since: new Date(0) };

    assert.equal(editable.address.since?.getTime(), 0);
    assert.deepEqual(cached('address'), { city: 'Paris', since: '1970-01-01T00:00:00.000Z' });
  });

  test('nested schema-objects and schema-arrays are converted too', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.address = {
      postalCode: '75001',
      country: { isoCode: 'FR' },
      previous: [{ postalCode: '1000', since: new Date(0), country: null }],
    };

    assert.equal(editable.address.country?.isoCode, 'FR');
    assert.equal(editable.address.previous?.[0].postalCode, '1000');
    assert.deepEqual(cached('address'), {
      'postal-code': '75001',
      'country-info': { 'iso-code': 'FR' },
      'previous-addresses': [{ 'postal-code': '1000', since: '1970-01-01T00:00:00.000Z', 'country-info': null }],
    });
  });

  test('an existing schema-object can be assigned to another record', async function (assert) {
    const store = setupStore();
    const { editable: first } = await setupUser(store, '1');
    const { editable: second, cached } = await setupUser(store, '2');

    first.address!.postalCode = '1000';
    second.address = first.address;

    assert.equal(second.address?.postalCode, '1000');
    assert.equal(second.address?.label, '1000 Ghent');
    const value = cached('address') as Record<string, unknown>;
    assert.equal(value['postal-code'], '1000');
    assert.equal(value.since, '2020-01-01T00:00:00.000Z', 'the serialized value is stored');
    assert.false('label' in value, 'derived fields do not enter the cache');
    assert.false('postalCode' in value, 'field names do not enter the cache');
  });

  test('a polymorphic schema-object uses the schema of its concrete type', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.contact = { type: 'phone', phoneNumber: '555-0100' };

    assert.equal(editable.contact.phoneNumber, '555-0100');
    assert.deepEqual(cached('contact'), { type: 'phone', 'phone-number': '555-0100' });
  });

  test('a schema-array is stored by sourceKey with Transformations applied', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.others = [{ postalCode: '75001', city: 'Paris', since: new Date(0) }];

    assert.equal(editable.others[0].postalCode, '75001');
    assert.equal(editable.others[0].since?.getTime(), 0);
    assert.deepEqual(cached('others'), [
      { 'postal-code': '75001', city: 'Paris', since: '1970-01-01T00:00:00.000Z' },
    ]);
  });

  test('objects added to a schema-array in place are converted', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.others![0] = { postalCode: '75001', city: 'Paris' };
    editable.others!.push({ postalCode: '1000', since: new Date(0) });

    assert.equal(editable.others![0].postalCode, '75001');
    assert.equal(editable.others![1].postalCode, '1000');
    assert.deepEqual(cached('others'), [
      { 'postal-code': '75001', city: 'Paris' },
      { 'postal-code': '1000', since: '1970-01-01T00:00:00.000Z' },
    ]);
  });

  test('a schema-array can be assigned a filtered copy of itself', async function (assert) {
    const { editable, cached } = await setupUser(setupStore());

    editable.others = [{ postalCode: '75001' }, { postalCode: '1000' }];
    editable.others = editable.others.filter((address) => address.postalCode === '1000');

    assert.equal(editable.others.length, 1);
    assert.equal(editable.others[0].postalCode, '1000');
    assert.equal((cached('others') as Record<string, unknown>[])[0]['postal-code'], '1000');
  });

  test('assigning a schema-array element with an unknown field throws', async function (assert) {
    const { editable } = await setupUser(setupStore());

    assert.throws(
      () => {
        // @ts-expect-error notAField is not part of the type
        editable.others = [{ postalCode: '75001', notAField: true }];
      },
      DEBUG
        ? /Field notAField does not exist on schema object address/
        : /'set' on proxy: trap returned falsish for property 'others'/
    );
  });
});
