import { ErrorResponse, UserManager, type User } from 'oidc-client-ts';
import { Connect, SignedOutError, type ConnectOptions, type Tokens } from './index.js';

export interface WebOptions extends ConnectOptions {
  issuer: string;
  clientId: string;
  /** Added to "openid profile email". */
  scopes?: string[];
}

/** Sign-in for web applications: authorization code with PKCE at the issuer's own page. */
export interface WebConnect extends Connect {
  /** Returns true once signed in; false when the browser is leaving for the sign-in page. */
  start(): Promise<boolean>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
}

const toTokens = (user: User): Tokens => ({
  accessToken: user.access_token,
  expiresAt: (user.expires_at ?? 0) * 1000,
});

export function createWebConnect(options: WebOptions): WebConnect {
  // The library keeps the user, refresh token included, in sessionStorage: closing the tab forgets it.
  const manager = new UserManager({
    authority: options.issuer,
    client_id: options.clientId,
    redirect_uri: `${location.origin}/`,
    post_logout_redirect_uri: `${location.origin}/`,
    scope: ['openid', 'profile', 'email', ...(options.scopes ?? [])].join(' '),
    automaticSilentRenew: false,
    // The gate in front of the APIs also stands in front of the issuer, which then needs its cookie too.
    fetchRequestCredentials: options.credentials,
  });
  const connect = new Connect(
    {
      load: async () => {
        const user = await manager.getUser();
        return user && (user.refresh_token || !user.expired) ? toTokens(user) : null;
      },
      save: async (tokens) => {
        if (!tokens) await manager.removeUser();
      },
      renew: async () => {
        try {
          const user = (await manager.getUser())?.refresh_token ? await manager.signinSilent() : null;
          if (user) return toTokens(user);
        } catch (error) {
          if (!(error instanceof ErrorResponse)) throw error;
        }
        throw new SignedOutError('The session has ended.');
      },
    },
    options
  );
  const signIn = () => manager.signinRedirect({ state: location.pathname + location.search });
  return Object.assign(connect, {
    signIn,
    signOut: () => manager.signoutRedirect(),
    start: async () => {
      const query = new URLSearchParams(location.search);
      if (query.has('state') && (query.has('code') || query.has('error'))) {
        const user = await manager.signinRedirectCallback();
        // Only a path of this site, whatever came back.
        const back = typeof user.state === 'string' && /^\/(?![/\\])/.test(user.state) ? user.state : '/';
        history.replaceState(null, '', back);
      }
      if (await connect.restore()) {
        try {
          await connect.accessToken();
          return true;
        } catch (error) {
          if (!(error instanceof SignedOutError)) throw error;
        }
      }
      await signIn();
      return false;
    },
  });
}
