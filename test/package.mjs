// Uses the finished package as an application would. Run it in a folder where the packed file and its optional
// companions are installed; it needs nothing else, so it runs on every Node version we support.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import '@angular/compiler'; // Angular's own packages need it outside an Angular build

const { Connect, SignedOutError } = await import('@brekquater/connect');
const { createAppConnect, SignInError } = await import('@brekquater/connect/react-native');
const { createWebConnect } = await import('@brekquater/connect/web');
const { connectInterceptor } = await import('@brekquater/connect/angular');
const { useSignedIn } = await import('@brekquater/connect/react');
for (const part of [Connect, createWebConnect, connectInterceptor, useSignedIn]) assert.equal(typeof part, 'function');
assert.equal(createRequire(import.meta.url)('@brekquater/connect').Connect, Connect);

// A backend that accepts only the newest token.
let issued = 0;
let refuse = false;
const server = createServer((request, response) => {
  const answer = (status, body) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (request.url === '/v1/auth/challenges') return answer(200, { nonce: 'n' });
  if (request.url.startsWith('/v1/auth/sessions')) {
    if (refuse) return answer(401, { detail: 'Refused.' });
    issued += 1;
    return answer(200, { accessToken: `a${issued}`, refreshToken: `r${issued}`, expiresIn: 900 });
  }
  return answer(request.headers.authorization === `Bearer a${issued}` ? 200 : 401, {});
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const api = `http://127.0.0.1:${server.address().port}`;

const kept = new Map();
const phone = {
  googleIdToken: async (nonce) => `google(${nonce})`,
  integrityToken: async (hash) => `play(${hash})`,
  sha256: async (text) => createHash('sha256').update(text).digest('base64'),
  storage: {
    getItemAsync: async (key) => kept.get(key) ?? null,
    setItemAsync: async (key, value) => void kept.set(key, value),
    deleteItemAsync: async (key) => void kept.delete(key),
  },
};
const connect = createAppConnect({ api, appId: 'notes', phone });
await connect.signIn();
assert.equal((await connect.fetch(`${api}/v1/notes`)).status, 200);

issued += 1; // the backend forgets the token: every call is refused once, and one renewal serves them all
const before = issued;
const answers = await Promise.all(Array.from({ length: 5 }, () => connect.fetch(`${api}/v1/notes`)));
assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200, 200, 200]);
assert.equal(issued, before + 1);

issued += 1;
refuse = true;
await assert.rejects(connect.fetch(`${api}/v1/notes`), (error) => error instanceof SignedOutError && error.name === 'SignedOutError');
assert.equal(connect.signedIn, false);
await assert.rejects(connect.signIn(), (error) => error instanceof SignInError && error.status === 401 && error.message === 'Refused.');
server.close();
console.log(`Node ${process.version}: the package works`);
