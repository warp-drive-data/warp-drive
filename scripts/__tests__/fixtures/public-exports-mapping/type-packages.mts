/**
 * Two DefinitelyTyped-style packages for the type package tests (type-packages.mts, the surface
 * command and the audit), in the forms `@types/ember-data` and `@types/ember-data__<name>` use:
 * - `@types/fixture@2.0.0` declares the namespace `NS` and exports it as default, as
 *   `@types/ember-data` declares `DS`;
 * - `@types/fixture__kit@1.0.0` gives types to `@fixture/kit` by aliasing members of `NS`.
 *
 * Each name of `@fixture/kit` has a type meaning, a value meaning only, or a declaration outside
 * the two packages, so that the surface can tell them apart; `fixture/legacy` uses `export =`.
 *
 * `typePack()` serves them to `fetchTarball` as gzipped tarballs, packed with `tar` from the tree.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import type { Pack } from '../../../public-exports-mapping/published.mts';
import { materialize, type Tree } from './tree.mts';

export const FIXTURE_TYPES = { name: '@types/fixture', version: '2.0.0' };
export const FIXTURE_KIT_TYPES = { name: '@types/fixture__kit', version: '1.0.0' };

export const tree: Tree = {
  'fixture/package/package.json': { name: '@types/fixture', version: '2.0.0', main: '', types: 'index.d.ts' },
  'fixture/package/README.md': '# the namespace package\n',
  'fixture/package/index.d.ts': `import Base from "@fixture/base";

export interface Options {
    size: number;
}

export namespace NS {
    type Alias<T> = T[];
    class Thing extends Base {
        name: string;
        save(): Promise<this>;
    }
    interface Mixin {
        mixed: true;
    }
    function helper(value: string): number;
}

export default NS;
`,
  'fixture/package/registry.d.ts': `interface Registry {}

export default Registry;
`,
  'fixture/package/other.d.ts': 'export const stray: number;\n',
  'fixture/package/legacy.d.ts': `declare namespace Legacy {
    interface Options {}
}
export = Legacy;
`,
  'kit/package/package.json': { name: '@types/fixture__kit', version: '1.0.0', main: '', types: 'index.d.ts' },
  'kit/package/index.d.ts': `import NS from "fixture";
export default NS.Thing;

export import Alias = NS.Alias;
export import Kept = NS.Thing;
export let mixin: NS.Mixin;
export const helper: typeof NS.helper;
export import normalize = NS.helper;
export function Merged(): void;
export interface Merged {
    merged: true;
}
export namespace Helpers {
    function run(): void;
}
export { default as Outside } from "@fixture/elsewhere";
`,
  'kit/package/rest.d.ts': 'export { default as Registry } from "fixture/registry";\n',
  // TypeScript resolves `@fixture/kit/rest` to rest.d.ts first
  'kit/package/rest/index.d.ts': 'export const shadowed: number;\n',
};

const FILES = materialize(tree, 'warp-drive-type-packages-');

/**
 * A `pack` that writes the tarball of either fixture package and reports any other package or
 * version as missing from the registry, recording each call.
 */
export function typePack() {
  const calls: string[] = [];
  const pack: Pack = async ({ name, version, destination }) => {
    calls.push(`${name}@${version}`);
    const folder =
      name === FIXTURE_TYPES.name && version === FIXTURE_TYPES.version
        ? 'fixture'
        : name === FIXTURE_KIT_TYPES.name && version === FIXTURE_KIT_TYPES.version
          ? 'kit'
          : null;
    if (!folder) return null;
    const file = path.join(destination, `${folder}.tgz`);
    execFileSync('tar', ['-czf', file, '-C', path.join(FILES, folder), 'package'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    return file;
  };
  return { pack, calls };
}
