import type { TOC } from '@ember/component/template-only';

import type { ModelFrom, RouteWithModel } from './model-from.ts';

export type RouteComponent<R extends RouteWithModel> = TOC<RouteSignature<R>>;

export interface RouteSignature<R extends RouteWithModel> {
  Args: {
    model: ModelFrom<R>;
  };
}
