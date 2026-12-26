// @vitest-environment jsdom
import { UserManager, type User } from 'oidc-client-ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWebConnect } from '../src/web.js';

const issuer = 'https://id.example.com/realms/apps';
const metadata = { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/certs` };
let calls: [string, RequestCredentials | undefined][];
let answer: () => Response;

const json = (body: object, status = 200) => Response.json(body, { status });
const create = (credentials?: RequestCredentials) =>
  createWebConnect({ issuer, clientId: 'orders-web', apis: ['https://api.example.com'], credentials });
/** What the sign-in library keeps for a person. */
const keep = (expires_at: number) => {
  const user = { access_token: 'a', refresh_token: 'r', token_type: 'Bearer', scope: 'openid', profile: { sub: 'u' }, expires_at };
  sessionStorage.setItem(`oidc.user:${issuer}:orders-web`, JSON.stringify(user));
};
const LATER = Date.now() / 1000 + 900;

beforeEach(() => {
  calls = [];
  answer = () => json({ access_token: 'b', token_type: 'Bearer', expires_in: 900 });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push([url, init?.credentials]);
    return url.endsWith('/token') ? answer() : json(metadata);
  });
  vi.spyOn(UserManager.prototype, 'signinRedirect').mockResolvedValue();
  vi.spyOn(UserManager.prototype, 'signoutRedirect').mockResolvedValue();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

it.each([['include', 'include'], [undefined, 'same-origin']] as const)(
  'credentials %s: the issuer is asked with %s',
  async (credentials, sent) => {
    keep(1);
    expect(await create(credentials).accessToken()).toBe('b');
    expect(calls).toEqual([[`${issuer}/.well-known/openid-configuration`, sent], [`${issuer}/token`, sent]]);
  }
);

it('sends a stranger to the sign-in page and remembers where they were', async () => {
  history.replaceState(null, '', '/orders?page=2');
  expect(await create().start()).toBe(false);
  expect(UserManager.prototype.signinRedirect).toHaveBeenCalledWith({ state: '/orders?page=2' });
});

it('lets a person with a session in', async () => {
  keep(LATER);
  expect(await create().start()).toBe(true);
  expect(UserManager.prototype.signinRedirect).not.toHaveBeenCalled();
});

it.each([
  ['/orders?page=2', '/orders?page=2'],
  ['//evil.test/x', '/'],
  ['/\\evil.test/x', '/'],
  ['https://evil.test/x', '/'],
  [undefined, '/'],
])('back from the sign-in page with %s, it goes to %s', async (state, place) => {
  history.replaceState(null, '', '/?code=c&state=s');
  vi.spyOn(UserManager.prototype, 'signinRedirectCallback').mockImplementation(async () => {
    keep(LATER);
    return { state } as User;
  });
  expect(await create().start()).toBe(true);
  expect(location.href).toBe(`${location.origin}${place}`);
});

it('asks to sign in again when the issuer refuses to renew', async () => {
  keep(1);
  answer = () => json({ error: 'invalid_grant' }, 400);
  const connect = create();
  expect(await connect.start()).toBe(false);
  expect(UserManager.prototype.signinRedirect).toHaveBeenCalled();
  expect([connect.signedIn, sessionStorage.length]).toEqual([false, 0]);
});

it('keeps the session when the issuer cannot be reached', async () => {
  keep(1);
  answer = () => { throw new TypeError('Failed to fetch'); };
  await expect(create().start()).rejects.toThrow('Failed to fetch');
  expect(UserManager.prototype.signinRedirect).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(1);
});

it('signs out at the issuer too', async () => {
  await create().signOut();
  expect(UserManager.prototype.signoutRedirect).toHaveBeenCalled();
});
