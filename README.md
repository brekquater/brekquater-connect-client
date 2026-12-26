# brekquater-connect-client

`@brekquater/connect`: signs people in and adds the token to calls to Brekquater APIs, the same way everywhere. The
part for backends is [brekquater-connect-server](https://github.com/brekquater/brekquater-connect-server).

- The token goes to the addresses you list and to no other.
- It is renewed shortly before it expires, once, however many requests ask at the same time.
- Only a refusal ends the session. Being offline, or a server that is still waking up, does not.

| Import | For |
|---|---|
| `@brekquater/connect/web` | Web applications: sign-in at an OpenID Connect provider, with PKCE |
| `@brekquater/connect/react-native` | Android apps: the person's Google account, exchanged for a session by the backend |
| `@brekquater/connect/angular` | An HTTP interceptor |
| `@brekquater/connect/react` | `useSignedIn`, for React and React Native |
| `@brekquater/connect` | The session itself |

## Install

`npm install @brekquater/connect`, and `oidc-client-ts` too for a web application. Works with Node 20.19 and newer; every
change is tested on Node 20, 22, 24 and 26.

## A web application

```ts
const connect = createWebConnect({
  issuer: 'https://id.example.com/realms/apps',
  clientId: 'orders-web',
  apis: ['https://orders.example.com'],
  credentials: 'include', // only when a gate in front of them needs its cookie
});
if (await connect.start()) {
  // signed in; otherwise the browser is on its way to the sign-in page
}
```

Angular: `provideHttpClient(withInterceptors([connectInterceptor(() => connect)]))`. Elsewhere: `connect.fetch(url)`.

## An Android app

```ts
const connect = createAppConnect({ api: 'https://api.example.com', appId: 'notes', phone });
await connect.restore(); // when the app starts
await connect.signIn(); // after the person has confirmed that they are 18 or older
await connect.fetch('https://api.example.com/v1/sync', { method: 'POST', body });
```

`phone` hands over what needs native code: Google sign-in, Play Integrity, SHA-256 and encrypted storage. The app
chooses the libraries, so this package has none.

## Good to know

- On the web the tokens are in `sessionStorage`, so a script injected into the page could read them. Serve the page with
  a strict Content-Security-Policy.
- On a phone, pass encrypted storage as `phone.storage`.
- The client only hides things. The backend decides who may do what.

## Build

`npm ci && npm run typecheck && npm test && npm run build`

## Release

1. Raise `version` with `npm version --no-git-tag-version <version>`, in a pull request.
2. After the merge, push the tag `v<version>` on `master`. The Release workflow uploads it.
3. Approve it on npmjs.com. A published version cannot be changed any more.

## Contributions

We do not accept contributions here, so pull requests from others are closed. You are welcome to fork this repository and
build your own packages from it, under the terms of the licence. Please publish them under your own name, not `@brekquater`.

## Security

Please report a vulnerability privately, as [SECURITY.md](SECURITY.md) describes, and never in a public issue.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
