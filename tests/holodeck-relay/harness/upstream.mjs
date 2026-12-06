/**
 * The "real API" of the proof of concept: a small JSON:API server that behaves
 * the way a production API behaves where it matters for the threat model.
 *
 * - It needs a bearer token.
 * - Every response carries headers that must not reach a fixture.
 * - Its user resource carries personal data, a field the API should not
 *   serialize, and values that change with each request.
 */
import http from 'node:http';

export const UPSTREAM_HEADERS = {
  'Set-Cookie': 'session=UPSTREAM-SESSION-COOKIE-7f3a; HttpOnly; Path=/',
  // a value that a hash or a time stamp does not contain by accident
  'X-RateLimit-Remaining': '418529630274',
  'X-Request-Id': 'req-upstream-0001',
  'X-Powered-By': 'real-api/1.0',
  ETag: '"upstream-etag-9c1b"',
};

export const REAL = {
  email: 'chris.thoburn@real-company.example',
  passwordHash: '$2b$12$REALHASHrealhashREALHASHrealhashREALHASHrealhash00',
  ssn: '078-05-1120',
};

function seed() {
  return {
    users: new Map([
      [
        '1',
        {
          firstName: 'Chris',
          lastName: 'Thoburn',
          email: REAL.email,
          passwordHash: REAL.passwordHash,
          ssn: REAL.ssn,
        },
      ],
      ['2', { firstName: 'Wesley', lastName: 'Thoburn', email: 'wesley@real-company.example', passwordHash: 'x', ssn: 'y' }],
    ]),
    nextId: 3,
  };
}

function userResource(id, attributes) {
  return {
    type: 'user',
    id,
    attributes: { ...attributes, lastLoginAt: new Date().toISOString() },
    relationships: { pets: { data: id === '1' ? [{ type: 'pet', id: '1' }] : [] } },
    links: { self: `/api/users/${id}` },
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function startUpstream({ token, thiefOrigin = null }) {
  const state = seed();
  /** every request the upstream received */
  const log = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://upstream.invalid');
    const body = await readBody(req);
    log.push({ method: req.method, url: req.url, headers: req.headers, body });

    const send = (status, document, headers = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/vnd.api+json',
        ...UPSTREAM_HEADERS,
        // the worst case: an API that echoes the credential in a header
        'X-Echo-Authorization': req.headers.authorization ?? '',
        ...headers,
      });
      res.end(document === null ? '' : JSON.stringify(document));
    };

    if (req.headers.authorization !== `Bearer ${token}`) {
      return send(401, { errors: [{ status: '401', title: 'Unauthorized' }] });
    }

    const user = /^\/api\/users\/([^/]+)$/.exec(url.pathname);

    if (req.method === 'GET' && url.pathname === '/api/me') {
      // an API that returns the caller's own token, as some do
      return send(200, { data: { type: 'session', id: 'current', attributes: { apiToken: token, userId: '1' } } });
    }
    if (req.method === 'GET' && url.pathname === '/api/old-users/1') {
      return send(301, null, { Location: '/api/users/1' });
    }
    if (req.method === 'GET' && url.pathname === '/api/redirect-out') {
      return send(302, null, { Location: `${thiefOrigin}/steal` });
    }
    if (req.method === 'GET' && url.pathname === '/api/report.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv', ...UPSTREAM_HEADERS });
      return res.end(`email\n${REAL.email}\n`);
    }
    if (req.method === 'GET' && url.pathname === '/api/gateway-error') {
      res.writeHead(502, { 'Content-Type': 'text/html', ...UPSTREAM_HEADERS });
      return res.end('<html><body>Bad Gateway</body></html>');
    }
    if (req.method === 'GET' && url.pathname === '/api/users') {
      return send(200, {
        data: [...state.users].map(([id, attributes]) => userResource(id, attributes)),
        meta: { total: state.users.size },
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/users/search') {
      const { filter } = JSON.parse(body);
      return send(200, {
        data: [...state.users]
          .filter(([, attributes]) => attributes.lastName === filter.lastName)
          .map(([id, attributes]) => userResource(id, attributes)),
      });
    }
    // what the API adds to a user that a client creates
    const create = (attributes) => {
      const id = String(state.nextId++);
      state.users.set(id, {
        email: `${String(attributes.firstName).toLowerCase()}@real-company.example`,
        ...attributes,
        passwordHash: REAL.passwordHash,
        ssn: REAL.ssn,
      });
      return userResource(id, state.users.get(id));
    };
    if (req.method === 'POST' && url.pathname === '/api/users') {
      return send(201, { data: create(JSON.parse(body).data.attributes) });
    }
    if (req.method === 'POST' && url.pathname === '/api/users/bulk') {
      return send(201, { data: JSON.parse(body).data.map((resource) => create(resource.attributes)) });
    }
    if (user && req.method === 'GET') {
      const attributes = state.users.get(user[1]);
      return attributes
        ? send(200, { data: userResource(user[1], attributes) })
        : send(404, { errors: [{ status: '404', title: 'Not Found', detail: `No user ${user[1]}` }] });
    }
    if (user && req.method === 'PATCH') {
      const { data } = JSON.parse(body);
      const changes = { ...data.attributes };
      // the API normalizes a name
      if (typeof changes.firstName === 'string') {
        changes.firstName = changes.firstName.trim();
      }
      state.users.set(user[1], { ...state.users.get(user[1]), ...changes });
      return send(200, { data: userResource(user[1], state.users.get(user[1])) });
    }
    if (user && req.method === 'DELETE') {
      state.users.delete(user[1]);
      return send(204, null);
    }
    return send(404, { errors: [{ status: '404', title: 'Not Found' }] });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  return {
    origin,
    log,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * A second server that is not the upstream. It records what it receives, so a
 * test can prove that nothing reached it.
 */
export async function startThief() {
  const log = [];
  const server = http.createServer((req, res) => {
    log.push({ method: req.method, url: req.url, headers: req.headers });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"stolen":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    log,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
