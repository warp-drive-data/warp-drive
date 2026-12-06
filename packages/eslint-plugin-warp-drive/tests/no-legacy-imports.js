// @ts-nocheck
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Linter, RuleTester } = require('eslint');

const mapping = require('../src/legacy-import-mapping/index.js');
const rule = require('../src/rules/no-legacy-imports');

const FIXTURE = path.join(__dirname, 'fixtures', 'legacy-import-mapping');
const SHIPPED = path.join(__dirname, '..', 'src', 'legacy-import-mapping');

const REWRITE = 'warp-drive.no-legacy-imports';
const MESSAGE_IDS = {
  rewrite: REWRITE,
  'private-target': `${REWRITE}.private-target`,
  removed: `${REWRITE}.removed`,
  unresolved: `${REWRITE}.unresolved`,
  untracked: `${REWRITE}.untracked`,
  'type-only-target': `${REWRITE}.type-only-target`,
  'side-effect': `${REWRITE}.side-effect`,
  'not-installed': `${REWRITE}.not-installed`,
};

/**
 * Points the rule at `dataDir` for the tests of the enclosing `describe`. The rule calls
 * `mapping.loadMap`, so wrapping it is enough.
 */
function useDataDir(dataDir) {
  const { loadMap } = mapping;
  before(() => {
    mapping.loadMap = (options) => loadMap({ ...options, dataDir });
  });
  after(() => {
    mapping.loadMap = loadMap;
  });
  useEveryPackage();
}

/**
 * Runs the tests of the enclosing `describe` as a project that has every package installed. The
 * packages this repository installs for the plugin must not decide what a test reports.
 */
function useEveryPackage() {
  const { isMissingPackage } = mapping;
  before(() => {
    mapping.isMissingPackage = () => false;
  });
  after(() => {
    mapping.isMissingPackage = isMissingPackage;
  });
}

const tsParser = { parser: require('@typescript-eslint/parser'), ecmaVersion: 'latest', sourceType: 'module' };
const babelParser = {
  parser: require('@babel/eslint-parser'),
  ecmaVersion: 'latest',
  sourceType: 'module',
  parserOptions: {
    requireConfigFile: false,
    babelOptions: {
      babelrc: false,
      configFile: false,
      plugins: [[require.resolve('@babel/plugin-proposal-decorators'), { legacy: true }]],
    },
  },
};

/*
 * The decision table: [from, to, source, output after one pass of fixes (null: no fix), reports].
 * The fixture data (tests/fixtures/legacy-import-mapping, kept by hand; the mapping spec of
 * scripts/__tests__ reads it too) has the releases 4.12.8, 5.0.1, 5.6.0, 5.9.1 and head, and a
 * judged decision for three declarations of 4.12.8.
 * `@warp-drive/core-types/request` holds its export in 5.0.1 of the fixture, as it does in the real
 * 5.4.1. So it is a shim in 5.6.0, and not a module that only ever re-exports.
 */
const TABLE = [
  // default import of a class that became a named export
  ['4.12', '5.9', `import Store from '@ember-data/store';`, `import { Store } from '@warp-drive/core';`, ['rewrite']],
  [
    '4.12',
    '5.9',
    `import { recordIdentifierFor, storeFor } from '@ember-data/store';`,
    `import { recordIdentifierFor, storeFor } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import Store, { recordIdentifierFor } from '@ember-data/store';`,
    `import { Store, recordIdentifierFor } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  // a judged decision gives the home of a declaration the diffs could not follow
  [
    '4.12',
    '5.9',
    `import { CacheHandler } from '@ember-data/store';`,
    `import { CacheHandler } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  // nothing continues it and nobody judged it: unresolved
  ['4.12', '5.9', `import { normalizeModelName } from '@ember-data/store';`, null, ['unresolved']],
  // one import split between the names that stay and the names that move
  [
    '4.12',
    '5.9',
    `import { normalizeModelName, storeFor } from '@ember-data/store';`,
    `import { normalizeModelName } from '@ember-data/store';\nimport { storeFor } from '@warp-drive/core';`,
    ['rewrite', 'unresolved'],
  ],
  ['4.12', '5.9', `import { Unknown } from '@ember-data/store';`, null, ['untracked']],
  // a name that no release from `from` to `to` exports is not moved, also when the module is a shim in `to`
  ['4.12', '5.9', `import { Unknown } from '@ember-data/store/-private';`, null, ['untracked']],
  ['4.12', '5.9', `import Unknown from '@ember-data/store/-private';`, null, ['untracked']],
  // an import source is any text
  ['4.12', '5.9', `import x from 'constructor';`, null, []],
  ['4.12', '5.9', `import * as p from '__proto__';`, null, []],
  ['4.12', '5.9', `import 'hasOwnProperty';`, null, []],
  // the judged choice is in a private module
  [
    '4.12',
    '5.9',
    `import { IdentifierArray } from '@ember-data/store/-private';`,
    `import { LiveArray as IdentifierArray } from '@warp-drive/core/store/-private';`,
    ['private-target'],
  ],
  [
    '4.12',
    '5.9',
    `import { coerceId, Store } from '@ember-data/store/-private';`,
    `import { coerceId } from '@warp-drive/core/store/-private';\nimport { Store } from '@warp-drive/core';`,
    ['rewrite', 'private-target'],
  ],
  [
    '4.12',
    '5.9',
    `import Model, { attr, belongsTo } from '@ember-data/model';`,
    `import Model, { attr, belongsTo } from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  // merged into an existing import of the target module
  [
    '4.12',
    '5.9',
    `import { hasMany } from '@ember-data/model';\nimport { Model } from '@warp-drive/legacy/model';`,
    `import { Model, hasMany } from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import Model from '@ember-data/model';\nimport { attr } from '@warp-drive/legacy/model';`,
    `import Model, { attr } from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  // a value that is only a type in `to`
  ['4.12', '5.9', `import { ManyArray } from '@ember-data/model/-private';`, null, ['type-only-target']],
  [
    '4.12',
    '5.9',
    `import type { ManyArray } from '@ember-data/model/-private';`,
    `import type { ManyArray } from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import { type ManyArray, PromiseManyArray } from '@ember-data/model/-private';`,
    `import { type ManyArray, AsyncHasMany as PromiseManyArray } from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import type Store from '@ember-data/store';`,
    `import type { Store } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import { type StoreRequestInput } from '@ember-data/store';`,
    `import type { StoreRequestInput } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import { type StoreRequestInput, storeFor } from '@ember-data/store';`,
    `import { type StoreRequestInput, storeFor } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import JSONAPIAdapter from '@ember-data/adapter/json-api';`,
    `import { JSONAPIAdapter } from '@warp-drive/legacy/adapter/json-api';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import Adapter from 'ember-data/adapters/json-api';`,
    `import { JSONAPIAdapter as Adapter } from '@warp-drive/legacy/adapter/json-api';`,
    ['rewrite'],
  ],
  // removed: a judged decision says nothing continues it
  ['4.12', '5.9', `import { errorsArrayToHash } from '@ember-data/adapter/error';`, null, ['removed']],
  [
    '4.12',
    '5.9',
    `import AdapterError, { InvalidError } from '@ember-data/adapter/error';`,
    `import AdapterError, { InvalidError } from '@warp-drive/legacy/adapter/error';`,
    ['rewrite'],
  ],
  // modules preferences.json reports as a whole
  ['4.12', '5.9', `import Store from 'ember-data/store';`, null, ['side-effect']],
  ['4.12', '5.9', `import DS from 'ember-data';`, null, ['side-effect']],
  ['4.12', '5.9', `import 'ember-data';`, null, ['side-effect']],
  // namespace imports follow a forward, or a move of every export to one module
  [
    '4.12',
    '5.9',
    `import * as compat from '@ember-data/legacy-compat';`,
    `import * as compat from '@warp-drive/legacy/compat';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import * as model from '@ember-data/model';`,
    `import * as model from '@warp-drive/legacy/model';`,
    ['rewrite'],
  ],
  ['4.12', '5.9', `import * as store from '@ember-data/store';`, null, []],
  [
    '4.12',
    '5.9',
    `import * as internals from '@ember-data/store/-private';`,
    `import * as internals from '@warp-drive/core/store/-private';`,
    ['private-target'],
  ],
  // a namespace or bare import of a module that is gone at `to` stays as written
  ['4.12', '5.9', `import * as adapter from 'ember-data/adapters/json-api';`, null, ['removed']],
  ['4.12', '5.9', `import 'ember-data/adapters/json-api';`, null, ['removed']],
  // a side-effect import of a module that forwards follows the forward
  ['4.12', '5.9', `import '@ember-data/legacy-compat';`, `import '@warp-drive/legacy/compat';`, ['rewrite']],
  // an export renamed in place: the deprecated alias loses to the canonical name
  [
    '4.12',
    '5.9',
    `import { CachePolicy } from '@ember-data/request-utils';`,
    `import { DefaultCachePolicy as CachePolicy } from '@warp-drive/core/store';`,
    ['rewrite'],
  ],
  [
    '4.12',
    '5.9',
    `import RequestManager, { createDeferred } from '@ember-data/request';`,
    `import { RequestManager } from '@warp-drive/core';\nimport { createDeferred } from '@warp-drive/core/request';`,
    ['rewrite'],
  ],
  // modules the from release did not have
  ['4.12', '5.9', `import { something } from 'lodash';`, null, []],
  ['4.12', '5.9', `import { Store } from '@warp-drive/core';`, null, []],
  ['4.12', '5.9', `export { attr } from '@ember-data/model';`, null, []],
  // quotes and semicolons follow the source
  [
    '4.12',
    '5.9',
    `import { storeFor } from "@ember-data/store"`,
    `import { storeFor } from "@warp-drive/core"`,
    ['rewrite'],
  ],
  // to 5.0: old-contract homes, a named import that becomes a default import
  [
    '4.12',
    '5.0',
    `import { AdapterError, InvalidError } from 'ember-data/adapters/errors';`,
    `import AdapterError, { InvalidError } from '@ember-data/adapter/error';`,
    ['rewrite'],
  ],
  ['4.12', '5.0', `import Store from '@ember-data/store';`, null, []],
  [
    '4.12',
    '5.0',
    `import { Store } from '@ember-data/store/-private';\nimport { storeFor } from '@ember-data/store';`,
    `import Store, { storeFor } from '@ember-data/store';`,
    ['rewrite'],
  ],
  // a decision judged against 5.9.1 maps back to 5.6.0 and forward to head
  [
    '4.12',
    '5.6',
    `import { CacheHandler } from '@ember-data/store';`,
    `import { CacheHandler } from '@warp-drive/core';`,
    ['rewrite'],
  ],
  [
    '4.12',
    'head',
    `import { IdentifierArray } from '@ember-data/store/-private';`,
    `import { ReactiveResourceArray as IdentifierArray } from '@warp-drive/core/store/-private';`,
    ['private-target'],
  ],
  // a backport 5.0.1 lacks and 5.6.0 declares again under the same id: unresolved in 5.0, kept in
  // 5.6, and moved with the declaration in 5.9
  ['4.12', '5.0', `import { setBuildURLConfig } from '@ember-data/request-utils';`, null, ['unresolved']],
  ['4.12', '5.6', `import { setBuildURLConfig } from '@ember-data/request-utils';`, null, []],
  [
    '4.12',
    '5.9',
    `import { setBuildURLConfig } from '@ember-data/request-utils';`,
    `import { setBuildURLConfig } from '@warp-drive/utilities';`,
    ['rewrite'],
  ],
  // between two modern homes of the same declaration, preferences.tieBreak picks @warp-drive/ember
  [
    '5.6',
    '5.9',
    `import { getRequestState } from '@warp-drive/core/store/-private';`,
    `import { getRequestState } from '@warp-drive/ember';`,
    ['rewrite'],
  ],
  ['5.6', '5.9', `import { LiveArray } from '@warp-drive/core/store/-private';`, null, []],
  [
    '5.9',
    '5.9',
    `import { CachePolicy } from '@warp-drive/core/store';`,
    `import { DefaultCachePolicy as CachePolicy } from '@warp-drive/core/store';`,
    ['rewrite'],
  ],
  ['5.9', '5.9', `import { DefaultCachePolicy } from '@warp-drive/core/store';`, null, []],
  // rule 0: a home ranks before a shim that only re-exports it, though the shim has fewer segments
  [
    '4.12',
    '5.9',
    `import type { RequestInfo } from '@ember-data/request';`,
    `import type { RequestInfo } from '@warp-drive/core/types/request';`,
    ['rewrite'],
  ],
  [
    '5.6',
    '5.9',
    `import type { RequestInfo } from '@warp-drive/core-types/request';`,
    `import type { RequestInfo } from '@warp-drive/core/types/request';`,
    ['rewrite'],
  ],
  ['5.6', '5.9', `import { Unknown } from '@warp-drive/core-types/request';`, null, ['untracked']],
  ['5.6', '5.9', `import { Unknown } from '@warp-drive/core/types/request';`, null, ['untracked']],
  // the source token stays when only the tie break or the alphabet would move it
  ['5.9', '5.9', `import { getRequestState } from '@warp-drive/react';`, null, []],
  // a value that became a type in place: type-only is checked before keep
  ['5.6', '5.9', `import { ConfiguredStore } from '@warp-drive/core';`, null, ['type-only-target']],
  ['5.6', '5.9', `import type { ConfiguredStore } from '@warp-drive/core';`, null, []],
  // preferences.tieBreak names a package: any module of it wins the tie
  [
    '5.6',
    '5.9',
    `import { getPromiseState } from '@warp-drive/core/store/-private';`,
    `import { getPromiseState } from '@warp-drive/ember/reactive';`,
    ['rewrite'],
  ],
  // preferences.ignorePackages: imports from those packages are never touched
  ['5.6', '5.9', `import { UmbrellaOnly, Store } from 'warp-drive/core';`, null, []],
  // a module of an ignored package is never a rewrite target: the real home wins, and without one
  // the export has no known replacement
  ['4.12', '5.9', `import { setIdentifierGenerationMethod } from '@ember-data/store';`, null, []],
  ['4.12', '5.9', `import { setIdentifierUpdateMethod } from '@ember-data/store';`, null, ['unresolved']],
  // 5.3 is not a listed release: it means 5.0.1, which no longer had normalizeModelName
  ['5.3', '5.9', `import { normalizeModelName } from '@ember-data/store';`, null, ['untracked']],
];

/**
 * @param {Array} row
 */
function testCase([from, to, code, output, reports]) {
  const test = { name: `${from} -> ${to}: ${code.replace(/\n/g, ' / ')}`, code, options: [{ from, to }] };
  if (!reports.length) return { valid: true, test };
  return {
    valid: false,
    test: { ...test, output, errors: reports.map((report) => ({ messageId: MESSAGE_IDS[report] })) },
  };
}

const cases = TABLE.map(testCase);

describe('no-legacy-imports', () => {
  useDataDir(FIXTURE);

  new RuleTester({ languageOptions: tsParser }).run('decision table', rule, {
    valid: cases.filter((c) => c.valid).map((c) => c.test),
    invalid: cases.filter((c) => !c.valid).map((c) => c.test),
  });

  // The rule only reads the ESTree import nodes; a JavaScript parser that leaves `importKind`
  // unset works the same.
  new RuleTester({ languageOptions: babelParser }).run('JavaScript parser', rule, {
    valid: [{ code: `import { something } from 'lodash';`, options: [{ from: '4.12', to: '5.9' }] }],
    invalid: [
      {
        code: `import Adapter from 'ember-data/adapters/json-api';\nimport Model, { attr } from '@ember-data/model';`,
        output: `import { JSONAPIAdapter as Adapter } from '@warp-drive/legacy/adapter/json-api';\nimport Model, { attr } from '@warp-drive/legacy/model';`,
        options: [{ from: '4.12', to: '5.9' }],
        errors: [{ messageId: REWRITE }, { messageId: REWRITE }],
      },
    ],
  });

  describe('fixes across declarations', () => {
    const config = (options) => ({
      languageOptions: tsParser,
      plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
      rules: { 'warp-drive/no-legacy-imports': ['error', options] },
    });
    const fixAll = (code, options = { from: '4.12', to: '5.9' }) => new Linter().verifyAndFix(code, config(options));

    it('merges two declarations that move to one new module, over two passes', () => {
      const code = `import Store from '@ember-data/store';\nimport { recordIdentifierFor } from '@ember-data/store/-private';\n`;
      const result = fixAll(code);
      assert.deepStrictEqual(result.messages, []);
      assert.strictEqual(result.output, `import { Store, recordIdentifierFor } from '@warp-drive/core';\n`);
    });

    it('merges two declarations into the same existing import', () => {
      const code = [
        `import { Store } from '@warp-drive/core';`,
        `import { storeFor } from '@ember-data/store';`,
        `import { recordIdentifierFor } from '@ember-data/store/-private';`,
        '',
      ].join('\n');
      const result = fixAll(code);
      assert.deepStrictEqual(result.messages, []);
      assert.strictEqual(result.output, `import { Store, storeFor, recordIdentifierFor } from '@warp-drive/core';\n`);
    });

    it('adds to a multi-line import one specifier per line', () => {
      const code = `import {\n  Store,\n} from '@warp-drive/core';\nimport { storeFor } from '@ember-data/store';\n`;
      assert.strictEqual(fixAll(code).output, `import {\n  Store,\n  storeFor,\n} from '@warp-drive/core';\n`);
    });

    it('adds type-only names to a value import with an inline type', () => {
      const code = `import { storeFor } from '@warp-drive/core';\nimport type { StoreRequestInput } from '@ember-data/store';\n`;
      assert.strictEqual(fixAll(code).output, `import { storeFor, type StoreRequestInput } from '@warp-drive/core';\n`);
    });

    it('does not add value names to an import type declaration', () => {
      const code = `import type { StoreRequestInput } from '@warp-drive/core';\nimport { storeFor } from '@ember-data/store';\n`;
      assert.strictEqual(
        fixAll(code).output,
        `import type { StoreRequestInput } from '@warp-drive/core';\nimport { storeFor } from '@warp-drive/core';\n`
      );
    });

    it('leaves a declaration the user disabled the rule for alone', () => {
      const code = [
        '// eslint-disable-next-line warp-drive/no-legacy-imports',
        `import Store from '@ember-data/store';`,
        `import { recordIdentifierFor } from '@ember-data/store/-private';`,
        '',
      ].join('\n');
      const result = fixAll(code);
      assert.deepStrictEqual(result.messages, []);
      assert.strictEqual(
        result.output,
        [
          '// eslint-disable-next-line warp-drive/no-legacy-imports',
          `import Store from '@ember-data/store';`,
          `import { recordIdentifierFor } from '@warp-drive/core';`,
          '',
        ].join('\n')
      );
    });
  });

  describe('messages', () => {
    const message = (report) => report.message;
    const messagesFor = (code, options = { from: '4.12', to: '5.9' }) =>
      new Linter().verify(code, {
        languageOptions: tsParser,
        plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
        rules: { 'warp-drive/no-legacy-imports': ['error', options] },
      });

    it('names every moved import', () => {
      const [message] = messagesFor(`import Store, { storeFor } from '@ember-data/store';`);
      assert.strictEqual(
        message.message,
        'Imports from "@ember-data/store" moved in 5.9.1: default to Store in "@warp-drive/core", storeFor to "@warp-drive/core".'
      );
    });

    // The rule leaves the import as written for every report below: the fix changes nothing.
    const leftAsWritten = (code, options = { from: '4.12', to: '5.9' }) => {
      const result = new Linter().verifyAndFix(code, {
        languageOptions: tsParser,
        plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
        rules: { 'warp-drive/no-legacy-imports': ['error', options] },
      });
      assert.strictEqual(result.fixed, false);
      assert.strictEqual(result.output, code);
    };

    it('prints the removing PR, the explanation and the links of a judged removal, and no shim', () => {
      const code = `import { errorsArrayToHash } from '@ember-data/adapter/error';`;
      const messages = messagesFor(code);
      assert.strictEqual(messages.length, 1);
      assert.strictEqual(messages[0].messageId, MESSAGE_IDS.removed);
      assert.strictEqual(
        messages[0].message,
        '"errorsArrayToHash" from "@ember-data/adapter/error" has no replacement in 5.9.1. ' +
          'It was removed in https://github.com/warp-drive-data/warp-drive/pull/8550. ' +
          'Deleted with the 4.x deprecations in #8550; nothing took its place. ' +
          'The import is left as written: change the code that uses it. ' +
          'See: 4.x to 5.x migration guide (https://warp-drive.io/upgrading/v5/), API docs (https://warp-drive.io/api/).'
      );
      assert.ok(!message(messages[0]).includes('shim'));
      leftAsWritten(code);
    });

    it('prints where an unresolved export ended, and what to read', () => {
      const code = `import { normalizeModelName } from '@ember-data/store';`;
      const messages = messagesFor(code);
      assert.strictEqual(messages.length, 1);
      assert.strictEqual(messages[0].messageId, MESSAGE_IDS.unresolved);
      assert.strictEqual(
        messages[0].message,
        '"normalizeModelName" from "@ember-data/store" has no known replacement in 5.9.1. ' +
          '4.12.8 exports it and 5.0.1 does not. The import is left as written. ' +
          'Read the changelog for the releases after 4.12.8 up to 5.0.1: ' +
          'if it names a replacement, import that; if it names none, change the code that uses it. ' +
          'See: Changelog (https://github.com/warp-drive-data/warp-drive/blob/main/CHANGELOG.md), API docs (https://warp-drive.io/api/).'
      );
      leftAsWritten(code);
    });

    it('reports a namespace import and a bare import of a module that is gone, each with its own next step', () => {
      // a bare import uses no name of the module, so it has no name to import one by one
      for (const [code, next] of [
        [
          `import * as adapter from 'ember-data/adapters/json-api';`,
          'import the names you use one by one, and the rule then decides each name',
        ],
        [`import 'ember-data/adapters/json-api';`, 'remove the import if nothing needs the module to load'],
      ]) {
        const messages = messagesFor(code);
        assert.strictEqual(messages.length, 1, code);
        assert.strictEqual(messages[0].messageId, MESSAGE_IDS.removed);
        assert.strictEqual(
          messages[0].message,
          '"ember-data/adapters/json-api" has no replacement in 5.9.1. ' +
            `The import is left as written: ${next}. ` +
            'See: 4.x to 5.x migration guide (https://warp-drive.io/upgrading/v5/), API docs (https://warp-drive.io/api/).'
        );
        leftAsWritten(code);
      }
    });

    it('does not tell a named import of a removed export to import names one by one', () => {
      const [report] = messagesFor(`import { errorsArrayToHash } from '@ember-data/adapter/error';`);
      assert.doesNotMatch(report.message, /one by one/);
    });

    it('points a side-effect import at the hint and the links of its module', () => {
      const code = `import Store from 'ember-data/store';`;
      const messages = messagesFor(code);
      assert.strictEqual(messages.length, 1);
      assert.strictEqual(messages[0].messageId, MESSAGE_IDS['side-effect']);
      assert.strictEqual(messages[0].line, 1);
      assert.strictEqual(
        messages[0].message,
        'No other module replaces "ember-data/store", so the import is left as written. ' +
          'Make your store service a class that extends Store from "@warp-drive/core". ' +
          'See: Configure the Store (https://warp-drive.io/upgrading/v5/#step-4-configure-the-store).'
      );
      leftAsWritten(code);
    });

    it('reports a side-effect import of a module with no hint with the default sentence', () => {
      const [message] = messagesFor(`import DS from 'ember-data';`);
      assert.strictEqual(
        message.message,
        'No other module replaces "ember-data", so the import is left as written. ' +
          'Importing it also sets things up as a side effect; set up what it provided by hand. ' +
          'See: 4.x to 5.x migration guide (https://warp-drive.io/upgrading/v5/).'
      );
    });

    it('prints every message of a report on one line', () => {
      for (const code of [
        `import { errorsArrayToHash } from '@ember-data/adapter/error';`,
        `import { normalizeModelName } from '@ember-data/store';`,
        `import * as adapter from 'ember-data/adapters/json-api';`,
        `import Store from 'ember-data/store';`,
        `import DS from 'ember-data';`,
        `import { ManyArray } from '@ember-data/model/-private';`,
        `import { Unknown } from '@ember-data/store';`,
      ]) {
        for (const report of messagesFor(code)) assert.doesNotMatch(report.message, /\n/, code);
      }
    });

    it('names the type a value moved onto', () => {
      const [message] = messagesFor(`import { ManyArray } from '@ember-data/model/-private';`);
      assert.match(message.message, /only has a type for it: ManyArray in "@warp-drive\/legacy\/model"\./);
      assert.match(message.message, /Use `import type` if it is only used as a type, and the rule then rewrites it;/);
    });

    it('does not tell a JavaScript file to use import type', () => {
      const [message] = new Linter().verify(
        `import { ManyArray } from '@ember-data/model/-private';`,
        {
          plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
          rules: { 'warp-drive/no-legacy-imports': ['error', { from: '4.12', to: '5.9' }] },
        },
        { filename: 'app/models/user.js' }
      );
      assert.strictEqual(
        message.message,
        '"ManyArray" from "@ember-data/model/-private" is a value, but 5.9.1 only has a type for it: ManyArray in ' +
          '"@warp-drive/legacy/model". The import is left as written. This file is JavaScript, so it needs the ' +
          'value: change the code that uses it.'
      );
    });

    it('promises no rewrite for a value that became a type in place', () => {
      const [message] = messagesFor(`import { ConfiguredStore } from '@warp-drive/core';`, { from: '5.6', to: '5.9' });
      assert.match(message.message, /only has a type for it: ConfiguredStore in "@warp-drive\/core"\./);
      assert.match(
        message.message,
        /Use `import type` if it is only used as a type; otherwise it needs manual migration\.$/
      );
    });

    it('names the release an untracked name was looked up in', () => {
      const [message] = messagesFor(`import { Unknown } from '@ember-data/store';`);
      assert.match(
        message.message,
        /^"@ember-data\/store" did not export "Unknown" in a release from 4\.12\.8 to 5\.9\.1, so there is no record/
      );
      const [same] = new Linter().verify(`import { Unknown } from '@ember-data/store';`, {
        languageOptions: tsParser,
        plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
        rules: { 'warp-drive/no-legacy-imports': ['error', { from: '5.9', to: '5.9' }] },
      });
      assert.match(same.message, /^"@ember-data\/store" did not export "Unknown" in 5\.9\.1, so there is no record/);
    });

    it('names head by the plugin version', () => {
      const [message] = messagesFor(`import Store from '@ember-data/store';`, { from: '4.12', to: 'head' });
      assert.match(message.message, new RegExp(`moved in ${mapping.HEAD_VERSION.replace(/\./g, '\\.')}:`));
    });
  });

  describe('options', () => {
    const lint = (options) =>
      new Linter().verify(`import Store from '@ember-data/store';`, {
        plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
        rules: { 'warp-drive/no-legacy-imports': ['error', options] },
      });

    it('rejects options other than from and to', () => {
      assert.throws(() => lint({ from: '4.12', until: '5.9' }), /should NOT have additional properties/);
    });

    it('rejects a from that is not a string', () => {
      assert.throws(() => lint({ from: 4.12 }), /should be string/);
    });

    it('names the versions the data covers when from is not one of them', () => {
      assert.throws(() => lint({ from: '4.6' }), /no-legacy-imports: no data for 4\.6; known: 4\.12, 5\.0, 5\.6, 5\.9/);
    });

    it('rejects a from newer than to', () => {
      assert.throws(() => lint({ from: '5.9', to: '5.6' }), /from 5\.9\.1 is newer than to 5\.6\.0/);
    });
  });
});

describe('no-legacy-imports with a module that preferences.json reports', () => {
  // the fixture, with @warp-drive/core reported: @ember-data/store has no other home to move to
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-legacy-imports-reported-'));
  before(() => {
    fs.cpSync(FIXTURE, dir, { recursive: true });
    const file = path.join(dir, 'preferences.json');
    const preferences = JSON.parse(fs.readFileSync(file, 'utf8'));
    preferences.report['@warp-drive/core'] = 'side-effect';
    fs.writeFileSync(file, JSON.stringify(preferences));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  useDataDir(dir);

  const run = (code) => {
    const config = {
      languageOptions: tsParser,
      plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
      rules: { 'warp-drive/no-legacy-imports': ['error', { from: '4.12', to: '5.9' }] },
    };
    return { messages: new Linter().verify(code, config), fixed: new Linter().verifyAndFix(code, config) };
  };

  it('reports each name that would land in a reported module on its own', () => {
    const code = `import Store, { storeFor } from '@ember-data/store';`;
    const { messages, fixed } = run(code);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.column]),
      [
        [MESSAGE_IDS['side-effect'], 8],
        [MESSAGE_IDS['side-effect'], 17],
      ]
    );
    assert.ok(messages[0].message.startsWith('The default export of "@ember-data/store" has no import to move to'));
    assert.ok(messages[1].message.startsWith('"storeFor" from "@ember-data/store" has no import to move to'));
    assert.strictEqual(fixed.fixed, false);
    assert.strictEqual(fixed.output, code);
  });

  it('still moves an import that lands elsewhere, next to a name that cannot move', () => {
    const { messages, fixed } = run(
      `import { storeFor } from '@ember-data/store';\nimport Model from '@ember-data/model';`
    );
    assert.strictEqual(messages.length, 2);
    assert.strictEqual(messages[0].messageId, MESSAGE_IDS['side-effect']);
    assert.strictEqual(messages[1].messageId, REWRITE);
    assert.strictEqual(
      fixed.output,
      `import { storeFor } from '@ember-data/store';\nimport Model from '@warp-drive/legacy/model';`
    );
  });
});

describe('no-legacy-imports with the data this plugin ships', () => {
  useDataDir(SHIPPED);

  const readHints = () => JSON.parse(fs.readFileSync(path.join(SHIPPED, 'messages.json'), 'utf8')).hints;
  const run = (code, options) => {
    const config = {
      languageOptions: tsParser,
      plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
      rules: { 'warp-drive/no-legacy-imports': ['error', options] },
    };
    return { messages: new Linter().verify(code, config), fixed: new Linter().verifyAndFix(code, config) };
  };
  const STORE_LINK = 'See: Configure the Store (https://warp-drive.io/upgrading/v5/#step-4-configure-the-store).';
  const GUIDE_LINK = 'See: 4.x to 5.x migration guide (https://warp-drive.io/upgrading/v5/).';
  const OPTIONS = { from: '4.12', to: '5.9' };

  it('reports a declaration with a comment inside it and does not fix it', () => {
    const code = [
      `import {`,
      `  attr, // the owner id`,
      `  // @ts-expect-error legacy typing`,
      `  hasMany,`,
      `} from '@ember-data/model';`,
    ].join('\n');
    const { messages, fixed } = run(code, OPTIONS);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.message, Boolean(report.fix)]),
      [
        [
          REWRITE,
          'Imports from "@ember-data/model" moved in 5.9.1: attr to "@warp-drive/legacy/model", hasMany to ' +
            '"@warp-drive/legacy/model". The rule does not fix this declaration, because it has a comment inside ' +
            'it. Move the comment out and run the fix again, or change the import by hand.',
          false,
        ],
      ]
    );
    assert.strictEqual(fixed.output, code);

    // a comment before or after the declaration does not stop the fix, and stays
    const outside = `// models\nimport { attr } from '@ember-data/model'; // attributes`;
    assert.strictEqual(
      run(outside, OPTIONS).fixed.output,
      `// models\nimport { attr } from '@warp-drive/legacy/model'; // attributes`
    );
  });

  it('reports a declaration with import attributes and does not fix it', () => {
    const code = `import { attr } from '@ember-data/model' with { type: 'x' };`;
    const { messages, fixed } = run(code, OPTIONS);
    assert.strictEqual(messages.length, 1);
    assert.match(messages[0].message, /does not fix this declaration, because it has import attributes\. Change/);
    assert.strictEqual(messages[0].fix, undefined);
    assert.strictEqual(fixed.output, code);
  });

  it('splits a declaration with the line ending of the file', () => {
    const code = `import Model, { attr, Unknown } from '@ember-data/model';\r\nfoo();\r\n`;
    assert.strictEqual(
      run(code, OPTIONS).fixed.output,
      `import Model, { attr } from '@warp-drive/legacy/model';\r\nimport { Unknown } from '@ember-data/model';\r\nfoo();\r\n`
    );
  });

  it('does what the rule docs say about an import that from lacks', () => {
    // a shim of a @warp-drive package is not a home: its imports move
    assert.strictEqual(
      run(`import { Type } from '@warp-drive/core-types/symbols';`, OPTIONS).fixed.output,
      `import { Type } from '@warp-drive/core/types/symbols';`
    );
    // a name that no release has: no report in a modern module that is newer than from
    const unknown = `import { Nope } from '@warp-drive/core';`;
    assert.deepStrictEqual(run(unknown, OPTIONS).messages, []);
    assert.deepStrictEqual(
      run(unknown, { from: '5.6', to: '5.9' }).messages.map((report) => report.messageId),
      [MESSAGE_IDS.untracked]
    );
    // a module that only a release before from has is no module of the range: keep
    const gone = `import setup from '@ember-data/debug/setup';`;
    assert.deepStrictEqual(run(gone, { from: '5.9', to: '5.9' }).messages, []);
    assert.deepStrictEqual(
      run(gone, OPTIONS).messages.map((report) => report.messageId),
      [MESSAGE_IDS.removed]
    );
  });

  it('keeps an import of a module that its package offers as an entry point to another package', () => {
    // @warp-drive/core/build-config/* re-exports @warp-drive/build-config/* since its first release.
    // It never held the exports, so it is a facade and not a shim. A project can lack
    // @warp-drive/build-config as a dependency of its own, so a move would not resolve.
    const named = `import { ENABLE_LEGACY_REQUEST_METHODS } from '@warp-drive/core/build-config/deprecations';`;
    const namespace = `import * as flags from '@warp-drive/core/build-config/debugging';`;
    const bare = `import '@warp-drive/core/build-config/canary-features';`;
    for (const options of [
      { from: '4.12', to: '5.9' },
      { from: '4.12', to: 'head' },
      { from: '5.6', to: '5.9' },
      { from: '5.9', to: 'head' },
      { from: 'head', to: 'head' },
    ]) {
      for (const code of [named, namespace, bare]) {
        assert.deepStrictEqual(run(code, options).messages, [], `${options.from} to ${options.to}: ${code}`);
      }
    }
    // a name that no release has is still a finding when from has the module, and nothing moves it
    const unknown = run(`import { Nope } from '@warp-drive/core/build-config/deprecations';`, {
      from: '5.6',
      to: '5.9',
    });
    assert.deepStrictEqual(
      unknown.messages.map((report) => report.messageId),
      [MESSAGE_IDS.untracked]
    );
    assert.strictEqual(unknown.fixed.fixed, false);
    // a module that held its exports in an earlier release is a shim: its imports move
    assert.strictEqual(
      run(`import type { RequestInfo } from '@warp-drive/core-types/request';`, { from: '5.6', to: '5.9' }).fixed
        .output,
      `import type { RequestInfo } from '@warp-drive/core/types/request';`
    );
  });

  it('reports nothing for the test packages that left the released packages in 5.5', () => {
    // 5.4.1 has @warp-drive/diagnostic and @warp-drive/holodeck as public packages. Later releases
    // mark them private, so their surfaces lack them. The modules did not go away.
    const diagnostic = `import { module, setupTest, test } from '@warp-drive/diagnostic/ember';`;
    const holodeck = `import { GET } from '@warp-drive/holodeck/mock';\nimport { setConfig } from '@warp-drive/holodeck';`;
    for (const from of ['4.12', '5.4', '5.5', '5.9']) {
      for (const to of ['5.9', 'head']) {
        for (const code of [diagnostic, holodeck]) {
          assert.deepStrictEqual(run(code, { from, to }).messages, [], `${from} to ${to}: ${code}`);
        }
      }
    }
  });

  it('moves a type import from a private module to the public module that has the type', () => {
    // RelatedCollection is a class in 5.6 and a type name for LegacyManyArray in later releases
    assert.strictEqual(
      run(`import type { RelatedCollection } from '@warp-drive/core/store/-private';`, { from: '4.12', to: 'head' })
        .fixed.output,
      `import type { LegacyManyArray as RelatedCollection } from '@warp-drive/core/reactive';`
    );
  });

  it('adds a name to a multi-line import with the line ending of the file', () => {
    const code = `import { attr } from '@ember-data/model';\r\nimport {\r\n  hasMany,\r\n  belongsTo,\r\n} from '@warp-drive/legacy/model';\r\n`;
    assert.strictEqual(
      run(code, OPTIONS).fixed.output,
      `import {\r\n  hasMany,\r\n  belongsTo,\r\n  attr,\r\n} from '@warp-drive/legacy/model';\r\n`
    );
  });

  it('moves the type import that the type-only report tells the developer to write, for each from', () => {
    // LiveArray of this module is a class in 5.6 and only a type in 5.9; 4.12 does not have the module
    const value = `import { LiveArray } from '@warp-drive/core/store/-private';`;
    const type = `import type { LiveArray } from '@warp-drive/core/store/-private';`;
    for (const from of ['4.12', '5.6']) {
      const [report] = run(value, { from, to: '5.9' }).messages;
      assert.strictEqual(report.messageId, MESSAGE_IDS['type-only-target'], from);
      assert.match(
        report.message,
        /Use `import type` if it is only used as a type, and the rule then rewrites it;/,
        from
      );
      assert.strictEqual(
        run(type, { from, to: '5.9' }).fixed.output,
        `import type { LegacyLiveArray as LiveArray } from '@warp-drive/core/reactive';`,
        from
      );
    }
  });

  it('keeps an import that is already at a home, although a tie-break rule prefers another one', () => {
    // the example of the rule docs
    const code = `import type { PaginationState } from '@warp-drive/experiments/pagination';`;
    const { messages, fixed } = run(code, { from: '5.9', to: '5.9' });
    assert.deepStrictEqual(messages, []);
    assert.strictEqual(fixed.output, code);
    // the same type from a private module does move, and rule 7 selects the ember package
    assert.strictEqual(
      run(`import type { PaginationState } from '@warp-drive/core/signals/-leaked';`, { from: '5.9', to: '5.9' }).fixed
        .output,
      `import type { PaginationState } from '@warp-drive/ember/experiments';`
    );
  });

  it('reports 30 names of 4.12 as unresolved for to 5.0, as the rule docs say', () => {
    const map = mapping.loadMap({ from: '4.12', to: '5.0' });
    const unresolved = map.tokens.filter((token) => token.decision.reason === 'unresolved');
    assert.strictEqual(unresolved.length, 30);
  });

  it('reads a name that is newer than from as code of the first later release that has it', () => {
    const outcome = (code) => {
      const { messages, fixed } = run(code, OPTIONS);
      return [messages.map((report) => report.messageId), fixed.output === code ? null : fixed.output];
    };
    // 5.5 has getPromiseState in this module, and 5.9 has it in the ember package
    assert.deepStrictEqual(outcome(`import { getPromiseState } from '@ember-data/store/-private';`), [
      [REWRITE],
      `import { getPromiseState } from '@warp-drive/ember';`,
    ]);
    // 5.4 has LiveArray as a value, 5.9 only as a type under another name
    assert.deepStrictEqual(outcome(`import { LiveArray } from '@ember-data/store/-private';`), [
      [MESSAGE_IDS['type-only-target']],
      null,
    ]);
    assert.deepStrictEqual(outcome(`import type { LiveArray } from '@ember-data/store/-private';`), [
      [REWRITE],
      `import type { LegacyLiveArray as LiveArray } from '@warp-drive/core/reactive';`,
    ]);
    // 5.4 to 5.7 export ARRAY_SIGNAL, 5.8 does not, and nobody judged it
    const { messages } = run(`import { ARRAY_SIGNAL } from '@ember-data/store/-private';`, OPTIONS);
    assert.deepStrictEqual(
      messages.map((report) => report.messageId),
      [MESSAGE_IDS.unresolved]
    );
    assert.match(messages[0].message, /5\.7\.0 exports it and 5\.8\.2 does not\./);
  });

  it('does not move a name that no release has, also when the module only re-exports another one', () => {
    for (const code of [
      `import { Bogus } from '@ember-data/store/-private';`,
      `import Foo from '@ember-data/store/-private';`,
      `import { Typo } from '@warp-drive/core-types/request';`,
    ]) {
      const { messages, fixed } = run(code, OPTIONS);
      assert.deepStrictEqual(
        messages.map((report) => report.messageId),
        [MESSAGE_IDS.untracked],
        code
      );
      assert.strictEqual(fixed.output, code);
    }
  });

  it('moves an import of a legacy module that is newer than from', () => {
    assert.strictEqual(
      run(`import { pluralize, dasherize } from '@ember-data/request-utils/string';`, OPTIONS).fixed.output,
      `import { pluralize, dasherize } from '@warp-drive/utilities/string';`
    );
    assert.strictEqual(
      run(`import * as strings from '@ember-data/request-utils/string';`, OPTIONS).fixed.output,
      `import * as strings from '@warp-drive/utilities/string';`
    );
    assert.strictEqual(
      run(`import { findRecord } from '@ember-data/json-api/request';`, OPTIONS).fixed.output,
      `import { findRecord } from '@warp-drive/utilities/json-api';`
    );
  });

  it('keeps an import that the fix of the rule writes, in a module that is newer than from', () => {
    for (const code of [
      `import { Store } from '@warp-drive/core';`,
      `import { getRequestState } from '@warp-drive/core/reactive';`,
    ]) {
      const { messages, fixed } = run(code, OPTIONS);
      assert.deepStrictEqual(messages, [], code);
      assert.strictEqual(fixed.output, code);
    }
  });

  it('reports a judged export as unresolved for an older to that does not have the chosen declaration', () => {
    // the decision names LegacyLiveArray of 5.9, and the data does not link it back to 5.4
    const code = `import { IdentifierArray } from '@ember-data/store/-private';`;
    const { messages, fixed } = run(code, { from: '4.12', to: '5.4' });
    assert.deepStrictEqual(
      messages.map((report) => report.messageId),
      [MESSAGE_IDS.unresolved]
    );
    assert.match(
      messages[0].message,
      /has no known replacement in 5\.4\.1\. 5\.0\.1 exports it and 5\.4\.1 does not\./
    );
    assert.strictEqual(fixed.output, code);
    // a decision that says removed applies to each to
    const removed = run(`import { errorsArrayToHash } from '@ember-data/adapter/error';`, { from: '4.12', to: '5.4' });
    assert.deepStrictEqual(
      removed.messages.map((report) => report.messageId),
      [MESSAGE_IDS.removed]
    );
  });

  it('moves the type names that a 4.12 app takes from the DefinitelyTyped packages', () => {
    // ember-data 4.12 and 5.0 ship no types: these names are in @types/ember-data__model and __store
    const code = [
      `import type { AsyncBelongsTo, AsyncHasMany, SyncHasMany } from '@ember-data/model';`,
      `import type { Snapshot } from '@ember-data/store';`,
      `import type { Handler } from '@ember-data/request';`,
    ].join('\n');
    const moved = [
      `import type { AsyncBelongsTo, AsyncHasMany, HasMany as SyncHasMany } from '@warp-drive/legacy/model';`,
      `import type { Snapshot } from '@warp-drive/legacy/compat/-private';`,
      `import type { Handler } from '@warp-drive/core/request';`,
    ].join('\n');
    for (const from of ['4.12', '5.0']) {
      const { messages, fixed } = run(code, { from, to: '5.9' });
      assert.deepStrictEqual(
        messages.map((report) => report.messageId),
        [REWRITE, MESSAGE_IDS['private-target'], REWRITE],
        from
      );
      assert.strictEqual(fixed.output, moved, from);
    }
    // 5.0 still takes its types from the same packages
    const same = run(code.split('\n').slice(0, 2).join('\n'), { from: '4.12', to: '5.0' });
    assert.deepStrictEqual(same.messages, []);
    // the registries of those types have no successor, and a decision says what to do
    const [registry] = run(`import type { ModelRegistry } from 'ember-data/model';`, OPTIONS).messages;
    assert.strictEqual(registry.messageId, MESSAGE_IDS.removed);
    assert.match(registry.message, /^"ModelRegistry" from "ember-data\/model" has no replacement in 5\.9\.1\. /);
    assert.match(registry.message, /Give each model class a \[Type\] brand/);
  });

  it('knows the modules that only the DefinitelyTyped packages declare', () => {
    // no release has these modules in its code: a 4.12 TypeScript app imports them for their types
    const [registry] = run(`import type ModelRegistry from 'ember-data/types/registries/model';`, OPTIONS).messages;
    assert.strictEqual(registry.messageId, MESSAGE_IDS.removed);
    assert.match(registry.message, /^The default export of "ember-data\/types\/registries\/model" has no replacement/);
    assert.match(registry.message, /Give each model class a \[Type\] brand/);
    assert.strictEqual(
      run(`import type BooleanTransform from 'ember-data/transforms/boolean';`, OPTIONS).fixed.output,
      `import type { BooleanTransform } from '@warp-drive/legacy/serializer/transform';`
    );
  });

  it('does not take a function that a type package still declares for an export of 5.0', () => {
    // #8550 removed these functions before 5.0; the 4.x type packages that 5.0 apps use declare them
    for (const code of [
      `import { errorsArrayToHash } from '@ember-data/adapter/error';`,
      `import { normalizeModelName } from '@ember-data/store';`,
    ]) {
      const [report] = run(code, { from: '5.0', to: '5.9' }).messages;
      assert.strictEqual(report.messageId, MESSAGE_IDS.untracked, code);
      assert.doesNotMatch(report.message, /5\.0\.1 exports it/, code);
      assert.strictEqual(run(code, OPTIONS).messages[0].messageId, MESSAGE_IDS.removed, code);
    }
  });

  it('names a Store module that the to release has in the ember-data/store hint', () => {
    const hintIn = (to) => run(`import Store from 'ember-data/store';`, { from: '4.12', to }).messages[0].message;
    for (const to of ['5.0', '5.4', '5.5']) {
      assert.match(hintIn(to), /extends Store from "@ember-data\/store"/, to);
      assert.doesNotMatch(hintIn(to), /@warp-drive\/core/, to);
    }
    assert.match(hintIn('5.6'), /extends Store from "@warp-drive\/core"/);
    // the options of the call are the ones the 5.9.1 types require
    assert.match(hintIn('5.9'), /useLegacyStore\(\{ linksMode: false, legacyRequests: true, cache: JSONAPICache, /);
  });

  it('prints the direct import of ember-data/store with the hint for a to that has useLegacyStore', () => {
    const code = `import Store from 'ember-data/store';`;
    const { messages, fixed } = run(code, OPTIONS);
    const [hint] = readHints()['ember-data/store'];
    assert.match(hint.text, /useLegacyStore/);
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].messageId, MESSAGE_IDS['side-effect']);
    assert.strictEqual(
      messages[0].message,
      `No other module replaces "ember-data/store", so the import is left as written. ${hint.text} ${STORE_LINK}`
    );
    assert.doesNotMatch(messages[0].message, /\n/);
    assert.strictEqual(fixed.fixed, false);
    assert.strictEqual(fixed.output, code);
  });

  it('prints the second hint of ember-data/store for a to where @warp-drive/legacy does not exist', () => {
    const { messages } = run(`import Store from 'ember-data/store';`, { from: '4.12', to: '5.6' });
    const [, second] = readHints()['ember-data/store'];
    assert.doesNotMatch(second.text, /useLegacyStore/);
    assert.strictEqual(
      messages[0].message,
      `No other module replaces "ember-data/store", so the import is left as written. ${second.text} ${GUIDE_LINK}`
    );
  });

  it('prints the import of the DS namespace from ember-data', () => {
    const code = `import DS from 'ember-data';`;
    const { messages, fixed } = run(code, OPTIONS);
    const [hint] = readHints()['ember-data'];
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].messageId, MESSAGE_IDS['side-effect']);
    assert.strictEqual(
      messages[0].message,
      `No other module replaces "ember-data", so the import is left as written. ${hint.text} ${GUIDE_LINK}`
    );
    assert.doesNotMatch(messages[0].message, /\n/);
    assert.strictEqual(fixed.output, code);
  });

  it('reports Store from ember-data/-private by name, since it can only move to ember-data/store', () => {
    const code = `import { Store } from 'ember-data/-private';`;
    const { messages, fixed } = run(code, OPTIONS);
    const [hint] = readHints()['ember-data/store'];
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].messageId, MESSAGE_IDS['side-effect']);
    assert.strictEqual(
      messages[0].message,
      '"Store" from "ember-data/-private" has no import to move to in 5.9.1: ' +
        'it is the default export of "ember-data/store", ' +
        'and no other module replaces "ember-data/store", so the import is left as written. ' +
        `${hint.text} ${STORE_LINK}`
    );
    assert.doesNotMatch(messages[0].message, /\n/);
    assert.strictEqual(fixed.fixed, false);
    assert.strictEqual(fixed.output, code);
  });

  it('reports the name that lands in ember-data/store and the direct import of it, each once', () => {
    const { messages } = run(
      `import { Store } from 'ember-data/-private';\nimport Service, { Anything } from 'ember-data/store';`,
      OPTIONS
    );
    assert.deepStrictEqual(
      messages.map((report) => [report.line, report.messageId]),
      [
        [1, MESSAGE_IDS['side-effect']],
        [2, MESSAGE_IDS['side-effect']],
      ]
    );
    assert.ok(messages[0].message.startsWith('"Store" from "ember-data/-private" has no import to move to'));
    assert.ok(messages[1].message.startsWith('No other module replaces "ember-data/store"'));
  });

  it('prints the judged removal of peekCache for an app on 5.5, with its pull request', () => {
    const { messages } = run(`import { peekCache } from '@ember-data/store/-private';`, { from: '5.5', to: '5.9' });
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].messageId, MESSAGE_IDS.removed);
    assert.match(
      messages[0].message,
      /^"peekCache" from "@ember-data\/store\/-private" has no replacement in 5\.9\.1\. It was removed in https:\/\/github\.com\/warp-drive-data\/warp-drive\/pull\/10055\. /
    );
  });

  it('rewrites an export whose decision a 4.12.8 file holds, for an app on 5.5', () => {
    const { fixed } = run(`import { isStableIdentifier } from '@ember-data/store/-private';`, {
      from: '5.5',
      to: '5.9',
    });
    assert.strictEqual(
      fixed.output,
      `import { isResourceKey as isStableIdentifier } from '@warp-drive/core/store/-private';`
    );
  });
});

describe('no-legacy-imports without mapping data', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'no-legacy-imports-'));
  after(() => fs.rmSync(empty, { recursive: true, force: true }));
  useDataDir(empty);

  new RuleTester({ languageOptions: tsParser }).run('stays silent', rule, {
    valid: [`import Store from '@ember-data/store';`, `import 'ember-data';`],
    invalid: [],
  });
});

describe('no-legacy-imports in a project that lacks a legacy package', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-legacy-imports-projects-'));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  /** A project directory whose node_modules has the given packages, each with a package.json. */
  function project(name, packages) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const [pkg, nested] of Object.entries(packages)) {
      const at = path.join(dir, 'node_modules', ...pkg.split('/'));
      fs.mkdirSync(at, { recursive: true });
      fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name: pkg, version: '5.9.1' }));
      for (const inner of nested) {
        const innerAt = path.join(at, 'node_modules', ...inner.split('/'));
        fs.mkdirSync(innerAt, { recursive: true });
        fs.writeFileSync(path.join(innerAt, 'package.json'), JSON.stringify({ name: inner, version: '5.9.1' }));
      }
    }
    return dir;
  }

  /** Lints `code` with the shipped data, as ESLint started in `cwd`. */
  function lintIn(cwd, code) {
    const config = {
      languageOptions: tsParser,
      plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
      rules: { 'warp-drive/no-legacy-imports': ['error', { from: '4.12', to: '5.9' }] },
    };
    // the folder of the process is another one: an editor lints a project that it did not start in
    return {
      messages: new Linter({ cwd }).verify(code, config),
      fixed: new Linter({ cwd }).verifyAndFix(code, config),
    };
  }

  const swapped = project('swapped', { '@warp-drive/core': [], '@warp-drive/legacy': [] });
  const kept = project('kept', { '@warp-drive/core': [], 'ember-data': ['@ember-data/debug'] });
  const empty = project('empty', {});

  it('reports an export that only a legacy package has, and leaves the import as written', () => {
    const code = `import { render } from 'ember-data/test-support';`;
    const { messages, fixed } = lintIn(swapped, code);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.message]),
      [
        [
          MESSAGE_IDS['not-installed'],
          '"render" from "ember-data/test-support" has no home outside "ember-data" in 5.9.1, and "ember-data" is ' +
            'not installed. The import is left as written. Install "ember-data" 5.9.1, or change the code that uses it.',
        ],
      ]
    );
    assert.strictEqual(fixed.output, code);
  });

  it('does not move an import into a legacy package that is not installed, and names the place', () => {
    const code = `import { PromiseArray } from 'ember-data/-private';`;
    const { messages, fixed } = lintIn(swapped, code);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.message]),
      [
        [
          MESSAGE_IDS['not-installed'],
          '"PromiseArray" from "ember-data/-private" has no home outside "ember-data" in 5.9.1 (it is "PromiseArray" ' +
            'in "ember-data/-private/index"), and "ember-data" is not installed. The import is left as written. ' +
            'Install "ember-data" 5.9.1, or change the code that uses it.',
        ],
      ]
    );
    assert.strictEqual(fixed.output, code);
  });

  it('tells a namespace import of a module of a missing package to import the names one by one', () => {
    const code = `import * as AdapterErrors from '@ember-data/adapter/error';`;
    const { messages, fixed } = lintIn(swapped, code);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.message]),
      [
        [
          MESSAGE_IDS['not-installed'],
          'No module outside "@ember-data/adapter" replaces "@ember-data/adapter/error" in 5.9.1, and ' +
            '"@ember-data/adapter" is not installed. The import is left as written. Import the names you use one ' +
            'by one, and the rule then decides each name, or install "@ember-data/adapter" 5.9.1.',
        ],
      ]
    );
    assert.strictEqual(fixed.output, code);
  });

  it('gives a namespace import of a module that is newer than from the same next step as its own release', () => {
    // 4.12 has ember-data/-private and not ember-data/-private/index; 4 of its 5 names move out
    const code = `import * as Private from 'ember-data/-private/index';`;
    const texts = ['4.12', '5.6'].map((from) => {
      const config = {
        languageOptions: tsParser,
        plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
        rules: { 'warp-drive/no-legacy-imports': ['error', { from, to: '5.9' }] },
      };
      return new Linter({ cwd: swapped }).verify(code, config).map((report) => report.message);
    });
    assert.deepStrictEqual(texts[0], [
      'No module outside "ember-data" replaces "ember-data/-private/index" in 5.9.1, and "ember-data" is not ' +
        'installed. The import is left as written. Import the names you use one by one, and the rule then ' +
        'decides each name, or install "ember-data" 5.9.1.',
    ]);
    assert.deepStrictEqual(texts[1], texts[0]);
  });

  it('tells a bare import of a module of a missing package to remove the import or to install the package', () => {
    const { messages } = lintIn(swapped, `import '@ember-data/model';`);
    assert.deepStrictEqual(
      messages.map((report) => report.message),
      [
        'No module outside "@ember-data/model" replaces "@ember-data/model" in 5.9.1, and "@ember-data/model" is ' +
          'not installed. The import is left as written. Remove the import if nothing needs the module to load, ' +
          'or install "@ember-data/model" 5.9.1.',
      ]
    );
  });

  it('does not tell a namespace import to name its exports when each export needs the missing package', () => {
    const code = `import * as Debug from '@ember-data/debug';`;
    const { messages, fixed } = lintIn(swapped, code);
    assert.deepStrictEqual(
      messages.map((report) => [report.messageId, report.message]),
      [
        [
          MESSAGE_IDS['not-installed'],
          'No module outside "@ember-data/debug" replaces "@ember-data/debug" in 5.9.1, and "@ember-data/debug" is ' +
            'not installed. The import is left as written. Install "@ember-data/debug" 5.9.1, or change the code ' +
            'that uses it.',
        ],
      ]
    );
    assert.strictEqual(fixed.output, code);
  });

  it('sees a package that is installed after the first lint of the same process', () => {
    const later = project('later', { '@warp-drive/core': [] });
    const code = `import { render } from 'ember-data/test-support';`;
    assert.deepStrictEqual(
      lintIn(later, code).messages.map((report) => report.messageId),
      [MESSAGE_IDS['not-installed']]
    );
    const at = path.join(later, 'node_modules', 'ember-data');
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name: 'ember-data', version: '5.9.1' }));
    assert.deepStrictEqual(lintIn(later, code).messages, []);
    fs.rmSync(at, { recursive: true, force: true });
    assert.deepStrictEqual(
      lintIn(later, code).messages.map((report) => report.messageId),
      [MESSAGE_IDS['not-installed']]
    );
  });

  it('still moves an import whose new home is not a legacy package', () => {
    const { messages, fixed } = lintIn(swapped, `import Model, { attr } from '@ember-data/model';`);
    assert.deepStrictEqual(
      messages.map((report) => report.messageId),
      [REWRITE]
    );
    assert.strictEqual(fixed.output, `import Model, { attr } from '@warp-drive/legacy/model';`);
  });

  it('stays silent, and moves into the legacy package, when the package is installed', () => {
    assert.deepStrictEqual(lintIn(kept, `import { render } from 'ember-data/test-support';`).messages, []);
    const { fixed } = lintIn(kept, `import { PromiseArray } from 'ember-data/-private';`);
    assert.strictEqual(fixed.output, `import { PromiseArray } from 'ember-data/-private/index';`);
  });

  it('counts a package that ember-data brings as installed', () => {
    assert.deepStrictEqual(lintIn(kept, `import setup from '@ember-data/debug';`).messages, []);
    assert.deepStrictEqual(
      lintIn(swapped, `import setup from '@ember-data/debug';`).messages.map((report) => report.messageId),
      [MESSAGE_IDS['not-installed']]
    );
  });

  /**
   * A project as an install with a store of symlinks makes it: `node_modules/<name>` is a link
   * into the store, and the dependencies of a package sit beside its real directory.
   * @param {string} name
   * @param {Record<string, { version: string, exports?: object, brings?: string[] }>} packages
   * @param {string[]} direct  the packages that the project itself depends on
   */
  function linkedProject(name, packages, direct) {
    const dir = path.join(root, name);
    const realOf = (pkg) => path.join(dir, 'node_modules', '.store', pkg.replace('/', '+'), 'node_modules', pkg);
    const link = (from, to) => {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.symlinkSync(from, to, 'dir');
    };
    for (const [pkg, { version, exports }] of Object.entries(packages)) {
      fs.mkdirSync(realOf(pkg), { recursive: true });
      fs.writeFileSync(path.join(realOf(pkg), 'package.json'), JSON.stringify({ name: pkg, version, exports }));
    }
    for (const [pkg, { brings = [] }] of Object.entries(packages)) {
      for (const dependency of brings) {
        link(realOf(dependency), path.join(realOf(pkg), '..', ...(pkg.includes('/') ? ['..'] : []), dependency));
      }
    }
    for (const pkg of direct) link(realOf(pkg), path.join(dir, 'node_modules', pkg));
    return dir;
  }
  // as ember-data 5.4 and later: no request for `ember-data/package.json` resolves
  const EMBER_DATA_EXPORTS = { '.': './dist/index.js', './*': './dist/*.js' };

  it('counts a package that ember-data brings as installed, in an install with a store of symlinks', () => {
    const linked = linkedProject(
      'linked',
      {
        '@warp-drive/core': { version: '5.9.1' },
        '@ember-data/debug': { version: '5.9.1' },
        'ember-data': { version: '5.9.1', exports: EMBER_DATA_EXPORTS, brings: ['@ember-data/debug'] },
      },
      ['@warp-drive/core', 'ember-data']
    );
    assert.strictEqual(mapping.isMissingPackage('@ember-data/debug', linked), false);
    assert.strictEqual(mapping.isMissingPackage('@ember-data/model', linked), true);
    assert.deepStrictEqual(lintIn(linked, `import setup from '@ember-data/debug';`).messages, []);
  });

  it('takes the default to from the @warp-drive/core that ember-data brings', () => {
    const onlyEmberData = linkedProject(
      'only-ember-data',
      {
        '@warp-drive/core': { version: '5.6.0' },
        'ember-data': { version: '5.6.0', exports: EMBER_DATA_EXPORTS, brings: ['@warp-drive/core'] },
      },
      ['ember-data']
    );
    assert.strictEqual(mapping.loadMap({ cwd: onlyEmberData }).to, '5.6.0');
  });

  it('takes the default to from the folder ESLint runs in, not from the folder of the process', () => {
    const older = project('older', {});
    const at = path.join(older, 'node_modules', '@warp-drive', 'core');
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name: '@warp-drive/core', version: '5.6.0' }));
    const config = {
      languageOptions: tsParser,
      plugins: { 'warp-drive': { rules: { 'no-legacy-imports': rule } } },
      rules: { 'warp-drive/no-legacy-imports': ['error', { from: '4.12' }] },
    };
    const [report] = new Linter({ cwd: older }).verify(`import Model from '@ember-data/model';`, config);
    assert.match(report.message, /^Imports from "@ember-data\/model" moved in 5\.6\.0: /);
  });

  it('concludes nothing when the project has no @warp-drive/core to look at', () => {
    assert.deepStrictEqual(lintIn(empty, `import { render } from 'ember-data/test-support';`).messages, []);
  });
});
