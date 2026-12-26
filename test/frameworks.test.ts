// @vitest-environment jsdom
import '@angular/compiler';
import { HttpErrorResponse, HttpRequest, HttpResponse, type HttpEvent } from '@angular/common/http';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { connectInterceptor } from '../src/angular.js';
import { Connect, type Tokens } from '../src/index.js';
import { useSignedIn } from '../src/react.js';

const tokens = (name: string): Tokens => ({ accessToken: name, expiresAt: Date.now() + 900_000 });
const create = (kept: Tokens | null, renew = vi.fn(async () => tokens('b'))) =>
  new Connect({ load: async () => kept, save: async () => {}, renew }, { apis: ['https://api.example.com'], credentials: 'include' });

it('Angular: adds the token, renews once after 401, and leaves other addresses alone', async () => {
  const connect = create(tokens('a'));
  const seen: (string | null)[] = [];
  const next = (request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> => {
    const auth = request.headers.get('Authorization');
    seen.push(auth && `${auth} ${request.withCredentials}`);
    return auth === 'Bearer a' ? throwError(() => new HttpErrorResponse({ status: 401 })) : of(new HttpResponse({ status: 200 }));
  };
  const intercept = connectInterceptor(() => connect);
  await firstValueFrom(intercept(new HttpRequest('GET', 'https://api.example.com/x'), next));
  await firstValueFrom(intercept(new HttpRequest('GET', 'https://other.test/x'), next));
  expect(seen).toEqual(['Bearer a true', 'Bearer b true', null]);
});

it('React: draws again when somebody signs in or out', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const connect = create(null);
  const place = document.createElement('div');
  const Name = () => createElement('p', null, useSignedIn(connect) ? 'in' : 'out');
  await act(async () => createRoot(place).render(createElement(Name)));
  expect(place.textContent).toBe('out');
  await act(() => connect.use(tokens('a')));
  expect(place.textContent).toBe('in');
  await act(() => connect.use(null));
  expect(place.textContent).toBe('out');
});
