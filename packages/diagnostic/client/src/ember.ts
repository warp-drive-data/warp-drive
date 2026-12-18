import { capabilities, setComponentManager, setComponentTemplate } from '@ember/component';
import type { renderComponent as RenderComponent } from '@ember/renderer';
import { run, schedule } from '@ember/runloop';
import { precompileTemplate } from '@ember/template-compilation';
import type { SetupContextOptions, TestContext as EmberTestContext } from '@ember/test-helpers';
import {
  getTestMetadata,
  hasCalledSetupRenderingContext,
  rerender,
  settled,
  setupContext,
  teardownContext,
} from '@ember/test-helpers';
import type { Owner } from '@ember/test-helpers/build-owner';

import { appEmberSatisfies, importSync, macroCondition } from '@embroider/macros';
import { setup } from 'qunit-dom';

import { module as _module, skip as _skip, test as _test, todo as _todo } from './-define';
import isComponent from './-ember/is-component';
import type { Hooks, ModuleCallback, TestCallback } from './-types';
import type { TestHelpers } from './helpers/install';
import { buildHelpers } from './helpers/install';
import { PublicTestInfo } from './internals/run';
import type { SpecTestContext } from './spec';

/**
 * Ember 7.5 removed the private `view:-outlet` API that rendering tests
 * historically used. `renderComponent` (RFC 1099) replaces it, and matches
 * the version gate `@ember/test-helpers` uses: it landed in 6.8, but was not
 * fully usable for tests until 6.12.1.
 */
let renderComponent: typeof RenderComponent | null = null;
if (macroCondition(appEmberSatisfies('>=6.12.1'))) {
  renderComponent = (importSync('@ember/renderer') as { renderComponent: typeof RenderComponent }).renderComponent;
}

// const OUTLET_TEMPLATE = hbs`{{outlet}}`;
const INVOKE_PROVIDED_COMPONENT = precompileTemplate('<this.ProvidedComponent />', { strictMode: false }) as object;

export interface TestContext extends EmberTestContext {
  element: HTMLElement;
  h: TestHelpers;
}
export interface RenderingTestContext extends TestContext {
  [hasCalledSetupRenderingContext]: boolean;
  render(template: object): Promise<void>;
}

export function module<TC extends TestContext = TestContext>(name: string, cb: ModuleCallback<TC>): void {
  return _module<TC>(name, cb);
}

export function test<TC extends TestContext = TestContext>(name: string, cb: TestCallback<TC>): void {
  return _test(name, cb);
}

export function skip<TC extends TestContext = TestContext>(name: string, cb: TestCallback<TC>): void {
  return _skip(name, cb);
}

export function todo<TC extends TestContext = TestContext>(name: string, cb: TestCallback<TC>): void {
  return _todo(name, cb);
}

type RegistryType = 'component' | 'helper' | 'modifier' | 'service' | 'template' | 'route' | 'controller' | 'model';
type RegistryKey =
  | `${RegistryType}:${string}`
  | '-environment:main'
  | 'event_dispatcher:main'
  | 'outlet-view:main'
  | '-top-level-view:main'
  | 'view:-outlet';

type FullOwner = Owner & {
  factoryFor: (name: RegistryKey) => { create(args: object): unknown };
  lookup: (name: RegistryKey) => unknown;
  register: (name: RegistryKey, value: unknown) => void;
};

export function setupTest<TC extends TestContext>(hooks: Hooks<TC>, opts?: SetupContextOptions): void {
  const options = { waitForSettled: false, ...opts };

  hooks.beforeEach(async function (assert) {
    const testMetadata = getTestMetadata(this);
    testMetadata.framework = 'qunit';

    await setupContext(this, Object.assign({}, options));

    assert.dom = () => {
      throw new Error('You must use `setupRenderingTest` not `setupTest` before using `assert.dom`');
    };

    let helpers: TestHelpers | null = null;
    Object.defineProperty(this, 'h', {
      configurable: true,
      enumerable: true,
      get() {
        if (!helpers) {
          helpers = buildHelpers(this, {
            render: async <T>(fn: () => T): Promise<Awaited<T>> => {
              const result = await fn();
              await settled();
              return result;
            },
            rerender: rerender,
            settled: settled,
          });
        }
        return helpers;
      },
    });
  });

  hooks.afterEach(function (this: TestContext) {
    return teardownContext(this, options);
  });
}

type Outlet = { appendTo: (element: Element) => void; setOutletState: (state: object) => void };

function upgradeContext(context: TestContext): asserts context is RenderingTestContext & {
  [PublicTestInfo]: { id: string; name: string };
  rootElement: HTMLDivElement;
} {
  (context as unknown as RenderingTestContext)[hasCalledSetupRenderingContext] = true;
}

function upgradeOwner(owner: Owner): asserts owner is FullOwner {}

function setupLegacyOutlet(owner: FullOwner, testContainer: HTMLDivElement): void {
  const OutletView = owner.factoryFor('view:-outlet')!;
  const environment = owner.lookup('-environment:main');
  const template = owner.lookup('template:-outlet');

  const toplevelView = OutletView.create({
    template,
    environment,
  }) as Outlet;

  owner.register('-top-level-view:main', {
    create() {
      return toplevelView;
    },
  });
  toplevelView.appendTo(testContainer);
}

export function setupRenderingTest<TC extends TestContext>(hooks: Hooks<TC>, options: SetupContextOptions = {}): void {
  const _options = { waitForSettled: false, ...options } as unknown as SetupContextOptions & {
    rootElement: HTMLDivElement;
    waitForSettled: boolean;
  };

  hooks.beforeEach(async function (assert) {
    upgradeContext(this);

    this.render = (template: object) => render(this, template);
    const opts = Object.assign({}, _options);
    const testMetadata = getTestMetadata(this);
    testMetadata.setupTypes.push('setupRenderingContext');
    testMetadata.framework = 'qunit';

    const container = document.getElementById('ember-testing');
    const testContainer = document.createElement('div');
    testContainer.className = 'ember-test-container';
    container!.appendChild(testContainer);
    opts.rootElement = testContainer;
    this.rootElement = testContainer;

    setup(assert, { getRootElement: () => testContainer });

    await setupContext(this, opts);

    const { owner } = this;
    upgradeOwner(owner);

    testContainer.setAttribute('test-id', this[PublicTestInfo].id);
    testContainer.setAttribute('test-name', this[PublicTestInfo].name);

    if (!renderComponent) {
      setupLegacyOutlet(owner, testContainer);
    }

    Object.defineProperty(this, 'element', {
      configurable: true,
      enumerable: true,
      value: testContainer,
      writable: false,
    });

    let helpers: TestHelpers | null = null;
    Object.defineProperty(this, 'h', {
      configurable: true,
      enumerable: true,
      get() {
        if (!helpers) {
          helpers = buildHelpers(this, {
            render: async <T>(fn: () => T): Promise<Awaited<T>> => {
              const result = await fn();
              await settled();
              return result;
            },
            rerender: rerender,
            settled: settled,
          });
        }
        return helpers;
      },
    });
  });

  hooks.afterEach(async function (this: TestContext) {
    await teardownContext(this, _options);
    upgradeContext(this);
    this.rootElement.remove();
  });
}

export function configure(): void {}

export function isRenderingTestContext(context: TestContext): context is RenderingTestContext {
  return hasCalledSetupRenderingContext in context;
}

function isTemplateFunction(template: unknown): template is (owner: Owner) => object {
  return typeof template === 'function';
}

function lookupTemplate(owner: Owner, templateFullName: RegistryKey): object | undefined {
  upgradeOwner(owner);
  const template = owner.lookup(templateFullName) as object | ((owner: Owner) => object) | undefined;
  if (isTemplateFunction(template)) return template(owner);
  return template;
}

function lookupOutletTemplate(owner: Owner): object {
  upgradeOwner(owner);
  const OutletTemplate = lookupTemplate(owner, 'template:-outlet');
  if (!OutletTemplate) {
    throw new Error(`Could not find -outlet template`);
    // owner.register('template:-outlet', OUTLET_TEMPLATE);
    // OutletTemplate = lookupTemplate(owner, 'template:-outlet');
  }

  return OutletTemplate;
}

const RENDER_CONTEXT_CAPABILITIES = capabilities('3.13', {
  destructor: false,
  asyncLifecycleCallbacks: false,
});

// Provides the `this` for `render(hbs`{{this.foo}}`)` when rendering via `renderComponent`
const renderContextManager = {
  capabilities: RENDER_CONTEXT_CAPABILITIES,
  createComponent(definition: { context: object }): object {
    return definition.context;
  },
  getContext(context: object): object {
    return context;
  },
};

function contextComponentFor(template: object, context: object): object {
  const definition = { context };
  setComponentManager(() => renderContextManager, definition);
  setComponentTemplate(template, definition);
  return definition;
}

let templateId = 0;
export async function render(context: TestContext, template: object): Promise<void> {
  if (!template) {
    throw new Error('you must pass a template to `render()`');
  }

  if (!context || !isRenderingTestContext(context)) {
    throw new Error('Cannot call `render` without having first called `setupRenderingContext`.');
  }

  const { owner } = context;
  upgradeOwner(owner);
  const testMetadata = getTestMetadata(context);
  testMetadata.usedHelpers.push('render');

  if (renderComponent) {
    const component = isComponent(template) ? template : contextComponentFor(template, context);
    const into = (context as unknown as { rootElement: HTMLDivElement }).rootElement;
    const renderInto = renderComponent;
    // `schedule` into `render` (rather than calling directly) keeps the same
    // first-paint timing as the legacy outlet path, and routes errors through
    // the runloop so `setupOnerror` still observes them.
    run(() => {
      schedule('render', () => renderInto(component, { into, owner }));
    });
    return;
  }

  // SAFETY: this is all wildly unsafe, because it is all using private API.
  // At some point we should define a path forward for this kind of internal
  // API. For now, just flagging it as *NOT* being safe!

  const toplevelView = owner.lookup('-top-level-view:main') as Outlet;
  const OutletTemplate = lookupOutletTemplate(owner);

  let controllerContext: object = context;
  if (isComponent(template)) {
    controllerContext = {
      ProvidedComponent: template,
    };
    template = INVOKE_PROVIDED_COMPONENT;
  }

  templateId += 1;
  const templateFullName = `template:-undertest-${templateId}` as const;
  owner.register(templateFullName, template);
  const finalTemplate = lookupTemplate(owner, templateFullName);

  const outletState = {
    render: {
      owner,
      into: undefined,
      outlet: 'main',
      name: 'application',
      controller: undefined,
      ViewClass: undefined,
      template: OutletTemplate,
    },

    outlets: {
      main: {
        render: {
          owner,
          into: undefined,
          outlet: 'main',
          name: 'index',
          controller: controllerContext,
          ViewClass: undefined,
          template: finalTemplate,
          outlets: {},
        },
        outlets: {},
      },
    },
  };

  run(() => {
    toplevelView.setOutletState(outletState);
  });
}

export function useEmber(): { name: 'ember'; setup<TC extends SpecTestContext<object>>(hooks: Hooks<TC>): void } {
  return {
    name: 'ember',
    setup: setupRenderingTest,
  } as { name: 'ember'; setup<TC extends SpecTestContext<object>>(hooks: Hooks<TC>): void };
}
