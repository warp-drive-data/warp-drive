/**
 * The headers that an upstream can read the method from. The server has the
 * same list in `server/relay.js`.
 */
export const METHOD_OVERRIDE_HEADERS: string[] = [
  'x-http-method-override',
  'http-method-override',
  'x-http-method',
  'x-method-override',
];

/**
 * The mutation rule of the relay RFC, in the browser. The server applies the
 * same rule before it forwards a request.
 *
 * A `POST`, `PUT`, `PATCH`, or `DELETE` is a mutation. A method override
 * header with a value other than `QUERY` or the method makes each request a
 * mutation. A `POST` is not a mutation if each override header that it has
 * holds `QUERY`. The upstream decides which header it reads, so each header
 * counts.
 */
export function isMutation(request: { method: string; headers: Headers }): boolean {
  const method = request.method.toUpperCase();
  const overrides: string[] = [];
  for (const name of METHOD_OVERRIDE_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) {
      overrides.push(value.trim().toUpperCase());
    }
  }
  if (overrides.some((override) => override !== 'QUERY' && override !== method)) {
    return true;
  }
  if (method === 'POST') {
    return !(overrides.length > 0 && overrides.every((override) => override === 'QUERY'));
  }
  return method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}
