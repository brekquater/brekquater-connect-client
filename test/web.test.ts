// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createWebConnect } from '../src/web.js';

const issuer = 'https://id.example.com/realms/apps';
const metadata = { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/certs` };

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it.each([['include', 'include'], [undefined, 'same-origin']] as const)(
  'credentials %s: the issuer is asked with %s',
  async (credentials, sent) => {
    const calls: [string, RequestCredentials | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url, init?.credentials]);
      const body = url.endsWith('/token') ? { access_token: 'b', token_type: 'Bearer', expires_in: 900 } : metadata;
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    });
    const kept = { access_token: 'a', refresh_token: 'r', token_type: 'Bearer', scope: 'openid', profile: { sub: 'u' }, expires_at: 1 };
    sessionStorage.setItem(`oidc.user:${issuer}:orders-web`, JSON.stringify(kept));

    const connect = createWebConnect({ issuer, clientId: 'orders-web', apis: ['https://api.example.com'], credentials });

    expect(await connect.accessToken()).toBe('b');
    expect(calls).toEqual([[`${issuer}/.well-known/openid-configuration`, sent], [`${issuer}/token`, sent]]);
  }
);
