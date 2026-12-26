# Security Policy

## Reporting a vulnerability

Please do not open a public GitHub issue for security vulnerabilities.

Email [security@peal.social](mailto:security@peal.social) with:

- A description of the issue and the steps needed to reproduce it.
- The version or commit of `peal-make` you tested against.
- Any relevant logs or proof-of-concept payloads (with real credentials removed).

We will acknowledge your report within two business days and coordinate a fix and disclosure timeline with you.

## Supported versions

Security fixes are released on the latest `1.x` line of `@peal-social/make` (targeting Peal v2 at `https://api.peal.social`).

## Security design notes

- **Credential sanitization**: `app/base.imljson`, both connections (`pealApiKey`, `pealOAuth2`), and `connectBlueskyAccount` configure Make's `log.sanitize` to scrub `Authorization` headers, OAuth codes/verifiers/tokens, and Bluesky app passwords. `formatPealError` also redacts `Bearer`, `Basic`, and `peal_sk_` tokens from error messages.
- **Make webhook verification scope**: Make's webhook runtime exposes parsed JSON bodies instead of raw HTTP request bytes, so byte-exact HMAC-SHA256 verification cannot run in Make webhook IML. Instead, `prepareWebhookEvent` enforces required Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`), a ±300 second timestamp window, valid `v1,<base64>` signature formatting, synthetic event filtering, and strict event allowlists.
