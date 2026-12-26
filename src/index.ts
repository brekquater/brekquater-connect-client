export interface Tokens {
  accessToken: string;
  /** Milliseconds since 1970, on this device's clock. */
  expiresAt: number;
  refreshToken?: string;
}

/** Where the tokens are kept and how new ones are had. Each way of signing in brings its own. */
export interface TokenSource {
  load(): Promise<Tokens | null>;
  save(tokens: Tokens | null): Promise<void>;
  /** Throws {@link SignedOutError} when the issuer refuses, and anything else when it could not be asked. */
  renew(tokens: Tokens): Promise<Tokens>;
}

export interface ConnectOptions {
  /** Base addresses that get the token. No other address ever does. */
  apis: string[];
  /** "include" when the APIs stand behind a gate that uses cookies, such as a single sign-on proxy. */
  credentials?: RequestCredentials;
  now?: () => number;
}

/** The session is over: the person has to sign in again. */
export class SignedOutError extends Error {
  override name = 'SignedOutError';
}

const EARLY = 30_000;

/** One signed-in person. Framework packages and sign-in methods are built on this. */
export class Connect {
  readonly credentials: RequestCredentials | undefined;
  private readonly apis: URL[];
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private tokens: Tokens | null | undefined;
  private loading: Promise<Tokens | null> | undefined;
  private renewing: Promise<Tokens> | undefined;
  private changing: Promise<void> = Promise.resolve();

  constructor(private readonly source: TokenSource, options: ConnectOptions) {
    this.apis = options.apis.map((api) => new URL(api));
    this.credentials = options.credentials;
    this.now = options.now ?? Date.now;
  }

  /** Reads the kept session. Call it once when the application starts. */
  async restore(): Promise<boolean> {
    return (await this.current()) !== null;
  }

  /** False until {@link restore} has finished. */
  get signedIn(): boolean {
    return !!this.tokens;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts a session with tokens from a sign-in, or ends it with null. */
  use(tokens: Tokens | null): Promise<void> {
    return this.change(tokens);
  }

  /** A token that is good for at least half a minute, or null when nobody is signed in. */
  async accessToken(): Promise<string | null> {
    const tokens = await this.current();
    if (!tokens) return null;
    return (tokens.expiresAt - this.now() > EARLY ? tokens : await this.renew(tokens)).accessToken;
  }

  /**
   * Gets a new token after an API refused `refused`. Any number of callers share one renewal, and a caller that was
   * refused with an older token gets the current one.
   */
  async renewAfter(refused: string): Promise<string | null> {
    const tokens = await this.current();
    if (!tokens) return null;
    return (tokens.accessToken === refused ? await this.renew(tokens) : tokens).accessToken;
  }

  /** Whether the token may be sent there. */
  isOurs(address: string): boolean {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return false;
    }
    return this.apis.some(
      (api) => url.origin === api.origin && `${url.pathname}/`.startsWith(api.pathname.replace(/\/?$/, '/'))
    );
  }

  /** `fetch` with the token. Renews once and tries again when an API answers 401. */
  readonly fetch = async (address: string, init: RequestInit = {}): Promise<Response> => {
    if (!this.isOurs(address)) return fetch(address, init);
    const send = (token: string | null) => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(address, { ...(this.credentials && { credentials: this.credentials }), ...init, headers });
    };
    const token = await this.accessToken();
    const response = await send(token);
    if (response.status !== 401 || !token) return response;
    return send(await this.renewAfter(token));
  };

  private async current(): Promise<Tokens | null> {
    if (this.tokens === undefined) {
      this.loading ??= this.source.load();
      const kept = await this.loading;
      // A sign-in may have finished while the kept session was being read.
      if (this.tokens === undefined) {
        this.tokens = kept;
        this.listeners.forEach((listener) => listener());
      }
    }
    return this.tokens ?? null;
  }

  /** One change at a time. With `from`, only if that is still the session: a late renewal must not undo a sign-out. */
  private change(tokens: Tokens | null, from?: Tokens): Promise<void> {
    const done = this.changing.then(async () => {
      if (from && this.tokens !== from) throw new SignedOutError('The session has ended.');
      // Kept before anybody uses it: a refresh token works once, so losing the new one would end the session.
      await this.source.save(tokens);
      this.tokens = tokens;
      this.listeners.forEach((listener) => listener());
    });
    this.changing = done.catch(() => {});
    return done;
  }

  private renew(tokens: Tokens): Promise<Tokens> {
    this.renewing ??= (async () => {
      try {
        const next = await this.source.renew(tokens);
        await this.change(next, tokens);
        return next;
      } catch (error) {
        // Only a refusal ends the session. Being offline, or a server that is still waking up, does not.
        if (error instanceof SignedOutError && this.tokens === tokens) await this.use(null);
        throw error;
      } finally {
        this.renewing = undefined;
      }
    })();
    return this.renewing;
  }
}
