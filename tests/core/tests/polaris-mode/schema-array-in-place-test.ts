import { recordIdentifierFor, useRecommendedStore } from '@warp-drive/core';
import { checkout, withDefaults } from '@warp-drive/core/reactive';
import type { Type } from '@warp-drive/core/types/symbols';
import { module, setupTest, test } from '@warp-drive/diagnostic/ember';
import { JSONAPICache } from '@warp-drive/json-api';

const Store = useRecommendedStore({
  cache: JSONAPICache,
});

interface Address {
  postalCode: string;
  city: string;
}
interface EditableUser {
  readonly id: string;
  addresses: Address[];
  [Type]: 'user';
}

const GHENT = { 'postal-code': '9000', city: 'Ghent' };
const PARIS = { 'postal-code': '75001', city: 'Paris' };
const BRUSSELS = { 'postal-code': '1000', city: 'Brussels' };

async function setupAddresses() {
  const store = new Store();
  store.schema.registerResources([
    {
      type: 'address',
      identity: null,
      fields: [
        { kind: 'field', name: 'postalCode', sourceKey: 'postal-code' },
        { kind: 'field', name: 'city' },
      ],
    },
    withDefaults({
      type: 'user',
      fields: [{ kind: 'schema-array', name: 'addresses', type: 'address' }],
    }),
  ]);
  const user = store.push<EditableUser>({
    data: {
      type: 'user',
      id: '1',
      attributes: { addresses: [{ ...GHENT }, { ...PARIS }, { ...BRUSSELS }] },
    },
  });
  const { addresses } = await checkout<EditableUser>(user);
  const key = recordIdentifierFor(user);
  return {
    addresses,
    cities: () => addresses.map((address) => address.city),
    postalCodes: () => addresses.map((address) => address.postalCode),
    // cloning throws when anything other than plain data entered the cache
    cached: () => structuredClone(store.cache.getAttr(key, 'addresses')),
  };
}

module('Writes | moving schema-array elements in place', function (hooks) {
  setupTest(hooks);

  test('shift', async function (assert) {
    const { addresses, cities, postalCodes, cached } = await setupAddresses();
    addresses.shift();
    assert.deepEqual(cities(), ['Paris', 'Brussels']);
    assert.deepEqual(postalCodes(), ['75001', '1000']);
    assert.deepEqual(cached(), [PARIS, BRUSSELS]);
  });

  test('unshift', async function (assert) {
    const { addresses, cities, cached } = await setupAddresses();
    // cast: whole objects are not yet mapped to their sourceKey when assigned
    addresses.unshift({ 'postal-code': '2000', city: 'Antwerp' } as unknown as Address);
    assert.deepEqual(cities(), ['Antwerp', 'Ghent', 'Paris', 'Brussels']);
    assert.deepEqual(cached(), [{ 'postal-code': '2000', city: 'Antwerp' }, GHENT, PARIS, BRUSSELS]);
  });

  test('splice', async function (assert) {
    const { addresses, cities, postalCodes, cached } = await setupAddresses();
    addresses.splice(0, 1);
    assert.deepEqual(cities(), ['Paris', 'Brussels']);
    assert.deepEqual(postalCodes(), ['75001', '1000']);
    assert.deepEqual(cached(), [PARIS, BRUSSELS]);
  });

  test('sort', async function (assert) {
    const { addresses, cities, postalCodes, cached } = await setupAddresses();
    addresses.sort((a, b) => a.city.localeCompare(b.city));
    assert.deepEqual(cities(), ['Brussels', 'Ghent', 'Paris']);
    assert.deepEqual(postalCodes(), ['1000', '9000', '75001']);
    assert.deepEqual(cached(), [BRUSSELS, GHENT, PARIS]);
  });

  test('reverse', async function (assert) {
    const { addresses, cities, postalCodes, cached } = await setupAddresses();
    addresses.reverse();
    assert.deepEqual(cities(), ['Brussels', 'Paris', 'Ghent']);
    assert.deepEqual(postalCodes(), ['1000', '75001', '9000']);
    assert.deepEqual(cached(), [BRUSSELS, PARIS, GHENT]);
  });

  test('an element can be taken out and inserted elsewhere', async function (assert) {
    const { addresses, cities, cached } = await setupAddresses();
    const [ghent] = addresses.splice(0, 1);
    addresses.splice(1, 0, ghent);
    assert.deepEqual(cities(), ['Paris', 'Ghent', 'Brussels']);
    assert.equal(ghent.city, 'Ghent');
    assert.deepEqual(cached(), [PARIS, GHENT, BRUSSELS]);
  });

  test('elements can be swapped by index', async function (assert) {
    const { addresses, cities, cached } = await setupAddresses();
    [addresses[0], addresses[1]] = [addresses[1], addresses[0]];
    assert.deepEqual(cities(), ['Paris', 'Ghent', 'Brussels']);
    assert.deepEqual(cached(), [PARIS, GHENT, BRUSSELS]);
  });

  test('moved elements keep their record instance', async function (assert) {
    const { addresses } = await setupAddresses();
    const paris = addresses[1];
    addresses.shift();
    // before the array is read again
    assert.equal(paris.city, 'Paris');
    assert.true(addresses[0] === paris, 'the instance is stable');
  });

  test('a removed element does not present the value of another element', async function (assert) {
    const { addresses } = await setupAddresses();
    const removed = addresses.shift()!;
    assert.equal(removed.city, undefined);
  });

  test('elements can be edited after a move', async function (assert) {
    const { addresses, cached } = await setupAddresses();
    addresses.shift();
    addresses[0].postalCode = '75002';
    assert.equal(addresses[0].postalCode, '75002');
    assert.deepEqual(cached(), [{ ...PARIS, 'postal-code': '75002' }, BRUSSELS]);
  });

  test('edits made before a move are kept', async function (assert) {
    const { addresses, cached } = await setupAddresses();
    addresses[1].postalCode = '75002';
    addresses.shift();
    assert.deepEqual(cached(), [{ ...PARIS, 'postal-code': '75002' }, BRUSSELS]);
  });

  test('edits made before a swap by index are kept', async function (assert) {
    const { addresses, cached } = await setupAddresses();
    const [ghent, paris] = addresses;
    ghent.postalCode = '9050';
    addresses[0] = paris;
    addresses[1] = ghent;
    assert.deepEqual(cached(), [PARIS, { ...GHENT, 'postal-code': '9050' }, BRUSSELS]);
  });
});
