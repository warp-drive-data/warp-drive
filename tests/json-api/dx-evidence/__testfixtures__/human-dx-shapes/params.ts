/**
 * The named groups of a URLPattern pathname, as a type. `'/api/user/:id'` gives `{ readonly id: string }`.
 * A pattern typed as `string` gives a string record, as the proof of concept does. Regex groups and the
 * `?`, `*` and `+` modifiers are out of scope for this comparison.
 */
type Segments<P extends string> = P extends `${infer Head}/${infer Rest}` ? Head | Segments<Rest> : P;
type NameOf<S extends string> = S extends `:${infer Name}` ? Name : never;

export type ParamsOf<P extends string> = string extends P
  ? Readonly<Record<string, string>>
  : Readonly<{ [K in NameOf<Segments<P>>]: string }>;
