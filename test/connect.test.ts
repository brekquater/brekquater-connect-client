import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connect, SignedOutError, type Tokens, type TokenSource } from '../src/index.js';

const API = 'https://api.example.com/v1';
let now = 1_000_000;
let kept: Tokens | null;
let renew: ReturnType<typeof vi.fn<TokenSource['renew']>>;
let calls: { url: string; token: string | null }[];
let answer: (token: string | null) => number;

const token = (name: string, seconds = 900): Tokens => ({ accessToken: name, refreshToken: `r-${name}`, expiresAt: now + seconds * 1000 });
const create = () =>
  new Connect({ load: async () => kept, save: async (tokens) => void (kept = tokens), renew }, { apis: [API], now: () => now });

beforeEach(() => {
  now = 1_000_000;
  kept = token('a');
  renew = vi.fn(async () => token('b'));
  calls = [];
  answer = () => 200;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const sent = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? null;
    calls.push({ url, token: sent });
    await Promise.resolve();
    return new Response(null, { status: answer(sent) });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the token', () => {
  it('goes to our APIs and nowhere else', async () => {
    const connect = create();
    const strangers = ['https://api.example.com.evil.test/v1/x', 'http://api.example.com/v1/x', 'https://api.example.com/v10', 'https://api.example.com/v1/../admin', 'https://evil.test/?https://api.example.com/v1', '/v1/x'];
    for (const url of [API, `${API}/x?y=1`, ...strangers]) await connect.fetch(url);
    expect(calls.map((call) => call.token)).toEqual(['a', 'a', ...strangers.map(() => null)]);
  });

  it('is renewed once, shortly before it expires, however many ask', async () => {
    const connect = create();
    now += 869_000;
    await connect.fetch(API);
    expect(renew).not.toHaveBeenCalled();
    now += 2_000;
    await Promise.all(Array.from({ length: 10 }, () => connect.fetch(API)));
    expect(renew).toHaveBeenCalledTimes(1);
    expect(calls.slice(1).every((call) => call.token === 'b')).toBe(true);
    expect(kept?.accessToken).toBe('b');
  });

  it('is renewed once when an API refuses it, and each call is tried once more', async () => {
    answer = (sent) => (sent === 'a' ? 401 : 200);
    const connect = create();
    const results = await Promise.all(Array.from({ length: 5 }, () => connect.fetch(API)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('does not go round in circles when the new one is refused too', async () => {
    answer = () => 401;
    expect((await create().fetch(API)).status).toBe(401);
    expect(calls).toHaveLength(2);
  });

  it('is kept before anybody uses it', async () => {
    const order: string[] = [];
    const connect = new Connect(
      { load: async () => token('old', 0), save: async () => { await Promise.resolve(); order.push('kept'); }, renew },
      { apis: [API], now: () => now }
    );
    await connect.accessToken().then(() => order.push('used'));
    expect(order).toEqual(['kept', 'used']);
  });
});

describe('the session', () => {
  it('ends when the issuer refuses, and tells the application', async () => {
    renew = vi.fn(async () => { throw new SignedOutError(); });
    const connect = create();
    await connect.restore();
    const changed = vi.fn();
    connect.subscribe(changed);
    now += 900_000;
    await expect(connect.accessToken()).rejects.toBeInstanceOf(SignedOutError);
    expect([connect.signedIn, kept, changed.mock.calls.length]).toEqual([false, null, 1]);
    expect(await connect.accessToken()).toBeNull();
  });

  it('survives being offline or a server that is still waking up', async () => {
    renew = vi.fn<TokenSource['renew']>().mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(token('b', 9_000));
    const connect = create();
    now += 900_000;
    await expect(connect.accessToken()).rejects.toThrow('Network');
    expect(kept?.accessToken).toBe('a');
    expect(await connect.accessToken()).toBe('b');
  });

  it.each([['works', false], ['is refused', true]])('stays ended when a renewal still under way %s', async (_, refused) => {
    let finish!: () => void;
    renew = vi.fn(() => new Promise<Tokens>((resolve, reject) => {
      finish = () => (refused ? reject(new SignedOutError()) : resolve(token('b')));
    }));
    const connect = create();
    await connect.restore();
    const late = connect.renewAfter('a');
    await vi.waitFor(() => expect(renew).toHaveBeenCalled());
    await connect.use(null);
    finish();
    await expect(late).rejects.toBeInstanceOf(SignedOutError);
    expect([connect.signedIn, kept]).toEqual([false, null]);
  });

  it('of the next person is left alone by a renewal for the one before', async () => {
    let refuse!: () => void;
    renew = vi.fn(() => new Promise<Tokens>((_, reject) => (refuse = () => reject(new SignedOutError()))));
    const connect = create();
    await connect.restore();
    const late = connect.renewAfter('a');
    await vi.waitFor(() => expect(renew).toHaveBeenCalled());
    await connect.use(token('next'));
    refuse();
    await expect(late).rejects.toBeInstanceOf(SignedOutError);
    expect([connect.signedIn, kept?.accessToken]).toEqual([true, 'next']);
  });

  it('is not undone by a slow read of an older one', async () => {
    let finish!: (tokens: Tokens | null) => void;
    const connect = new Connect(
      { load: () => new Promise((resolve) => (finish = resolve)), save: async () => {}, renew },
      { apis: [API], now: () => now }
    );
    const early = connect.restore();
    await connect.use(token('fresh'));
    finish(null);
    expect(await early).toBe(true);
    expect(await connect.accessToken()).toBe('fresh');
  });
});
