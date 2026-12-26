# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately. Do not open a public issue.

- Preferred: use GitHub's [private vulnerability reporting](https://github.com/brekquater/brekquater-connect-client/security/advisories/new) for this repository.
- Alternative: email `security@brekquater.com`.

Include the affected version, what an attacker could do, and steps to reproduce. Please do not include real secrets or production data.

We aim to acknowledge a report within 5 working days. We will keep you informed while we work on a fix, and we will credit you in the release notes unless you ask us not to.

## Supported versions

Security fixes go into the latest `0.x` release.

## What this library does to stay safe

- The access token goes only to the addresses listed in `apis`, compared by scheme, host, port and path.
- Web sign-in uses the authorization code flow with PKCE. After sign-in, the browser returns only to a path of the same site.
- On a phone, tokens are kept only in the storage the app passes in.
- A renewal that finishes after a sign-out does not bring the session back.
- The library collects no telemetry and writes nothing to the console.

A deviation from any of these is a vulnerability. Please report it.
