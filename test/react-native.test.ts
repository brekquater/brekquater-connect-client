import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignedOutError } from '../src/index.js';
import { createAppConnect, SignInError, type Phone } from '../src/react-native.js';

const API = 'https://api.example.com';
let now = 1_000_000;
let secrets: Map<string, string>;
let requests: { method: string; path: string; body: Record<string, unknown> | undefined; auth: string | null }[];
let refuse: { path: string; status: number } | null;
let issued: number;

const hash = (text: string) => createHash('sha256').update(text).digest('base64url');
const phone: Phone = {
  googleIdToken: async (nonce) => `google(${nonce})`,
  integrityToken: async (requestHash) => `play(${requestHash})`,
  sha256: async (text) => createHash('sha256').update(text).digest('base64'),
  storage: {
    getItemAsync: async (key) => secrets.get(key) ?? null,
    setItemAsync: async (key, value) => void secrets.set(key, value),
    deleteItemAsync: async (key) => void secrets.delete(key),
  },
};
const create = () => createAppConnect({ api: `${API}/`, appId: 'notes', phone, now: () => now });

beforeEach(() => {
  now = 1_000_000;
  secrets = new Map();
  requests = [];
  refuse = null;
  issued = 0;
  // Answers as the backend does.
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = url.replace(API, '');
    requests.push({
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      auth: new Headers(init.headers).get('Authorization'),
    });
    if (refuse && path === refuse.path) return Response.json({ detail: 'Refused.' }, { status: refuse.status });
    if (path.endsWith('/challenges')) return Response.json({ nonce: 'n?>1', expiresAt: '' });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    issued += 1;
    return Response.json({ accessToken: `a${issued}`, refreshToken: `r${issued}`, tokenType: 'Bearer', expiresIn: 900, userId: 'u' });
  });
});
afterEach(() => vi.unstubAllGlobals());

it('signs in the way the backend asks, and is still signed in after a restart', async () => {
  const connect = create();
  expect(await connect.restore()).toBe(false);
  await connect.signIn();

  expect(requests[1]).toMatchObject({
    path: '/v1/auth/sessions',
    body: { appId: 'notes', nonce: 'n?>1', idToken: 'google(n?>1)', integrityToken: `play(${hash('n?>1')})`, adult: true },
  });
  const later = create();
  expect(await later.restore()).toBe(true);
  expect(await later.accessToken()).toBe('a1');
});

it('swaps the refresh token, bound to the integrity check, and keeps the new one', async () => {
  const connect = create();
  await connect.signIn();
  now += 900_000;
  await connect.fetch(`${API}/v1/sync`, { method: 'POST' });

  expect(requests.at(-2)).toMatchObject({
    path: '/v1/auth/sessions/current/tokens',
    body: { appId: 'notes', refreshToken: 'r1', integrityToken: `play(${hash('r1')})` },
  });
  expect(requests.at(-1)?.auth).toBe('Bearer a2');
  expect([...secrets.values()][0]).toContain('"refreshToken":"r2"');
});

it.each([
  [401, true],
  [503, false],
  [429, false],
])('after a renewal answered with %i, the session has ended: %s', async (status, ended) => {
  const connect = create();
  await connect.signIn();
  now += 900_000;
  refuse = { path: '/v1/auth/sessions/current/tokens', status };
  await expect(connect.accessToken()).rejects.toBeInstanceOf(ended ? SignedOutError : SignInError);
  expect(secrets.size).toBe(ended ? 0 : 1);
});

it('says why a sign-in was refused, and starts no session', async () => {
  refuse = { path: '/v1/auth/sessions', status: 403 };
  const connect = create();
  await expect(connect.signIn()).rejects.toMatchObject({ status: 403, message: 'Refused.' });
  expect([connect.signedIn, secrets.size]).toEqual([false, 0]);
});

it('signs out here even when the server cannot be reached', async () => {
  const connect = create();
  await connect.signIn();
  vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
  await expect(connect.signOut({ everywhere: true })).rejects.toThrow('offline');
  expect(connect.signedIn).toBe(true);
  await connect.signOut();
  expect([connect.signedIn, secrets.size]).toEqual([false, 0]);
});
