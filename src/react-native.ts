import { Connect, SignedOutError, type ConnectOptions, type Tokens } from './index.js';

/** What the phone does for us. Passed in, so this package needs no native code of its own. */
export interface Phone {
  /** Shows Google's account picker and returns an ID token whose nonce claim is `nonce`. */
  googleIdToken(nonce: string): Promise<string>;
  /** A Play Integrity token bound to `requestHash`; undefined where Play is missing (test accounts only). */
  integrityToken(requestHash: string): Promise<string | undefined>;
  /** SHA-256 as ordinary Base64. */
  sha256(text: string): Promise<string>;
  /** The phone's encrypted storage, for example expo-secure-store. */
  storage: {
    getItemAsync(key: string): Promise<string | null>;
    setItemAsync(key: string, value: string): Promise<void>;
    deleteItemAsync(key: string): Promise<void>;
  };
}

export interface AppOptions extends Omit<ConnectOptions, 'apis'> {
  /** The backend that signs people in, for example https://api.example.com */
  api: string;
  /** The app's id in that backend, for example "notes". */
  appId: string;
  phone: Phone;
}

/** The server refused the sign-in; `status` and `message` say why. */
export class SignInError extends Error {
  override name = 'SignInError';
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Sign-in for Android apps: the person's Google account, checked and exchanged by the backend. */
export interface AppConnect extends Connect {
  /** Call it only after the person has confirmed that they are 18 or older: the server records it as such. */
  signIn(): Promise<void>;
  /** Ends the session here, and on the server if it can be reached. */
  signOut(options?: { everywhere?: boolean }): Promise<void>;
}

interface SessionBody {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export function createAppConnect(options: AppOptions): AppConnect {
  const { phone, appId } = options;
  const api = options.api.replace(/\/$/, '');
  const now = options.now ?? Date.now;
  const key = `brekquater.connect.${appId}`;

  const integrity = async (binding: string) =>
    phone.integrityToken((await phone.sha256(binding)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

  const post = async <T>(path: string, body?: object): Promise<T> => {
    const response = await fetch(`${api}/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
      throw new SignInError(response.status, problem?.detail ?? `The server answered ${response.status}.`);
    }
    return (await response.json()) as T;
  };

  const toTokens = (body: SessionBody): Tokens => ({
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    expiresAt: now() + body.expiresIn * 1000,
  });

  const connect = new Connect(
    {
      load: async () => {
        const kept = await phone.storage.getItemAsync(key);
        return kept ? (JSON.parse(kept) as Tokens) : null;
      },
      save: (tokens) =>
        tokens ? phone.storage.setItemAsync(key, JSON.stringify(tokens)) : phone.storage.deleteItemAsync(key),
      renew: async ({ refreshToken = '' }) => {
        const integrityToken = await integrity(refreshToken);
        try {
          return toTokens(await post<SessionBody>('sessions/current/tokens', { appId, refreshToken, integrityToken }));
        } catch (error) {
          // 401 is about this session. Anything else (offline, busy, integrity check down) may pass.
          if (error instanceof SignInError && error.status === 401) throw new SignedOutError(error.message);
          throw error;
        }
      },
    },
    { ...options, apis: [api] }
  );

  return Object.assign(connect, {
    signIn: async () => {
      const { nonce } = await post<{ nonce: string }>('challenges');
      const idToken = await phone.googleIdToken(nonce);
      const integrityToken = await integrity(nonce);
      await connect.use(toTokens(await post<SessionBody>('sessions', { appId, nonce, idToken, integrityToken, adult: true })));
    },
    signOut: async ({ everywhere = false } = {}) => {
      try {
        await connect.fetch(`${api}/v1/auth/sessions${everywhere ? '' : '/current'}`, { method: 'DELETE' });
      } catch (error) {
        // "Everywhere" is a promise about other phones, so failing it must be heard.
        if (everywhere) throw error;
      }
      await connect.use(null);
    },
  });
}
