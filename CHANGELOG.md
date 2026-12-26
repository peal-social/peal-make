# Changelog

All notable changes to Peal for Make (`@peal-social/make`) are documented here.

## 1.0.0

Initial release of the official Peal app for Make, built for Peal v2 (`https://api.peal.social`) and Make App Review.

### Connections

- **Peal (API key)**: Password-masked workspace API key (`peal_sk_...`, requires `workspace:read`) validated via `GET /v1/usage` with automatic `workspaceId` and `planTier` metadata discovery.
- **Peal (OAuth 2.0)**: OAuth 2.1 Authorization Code flow with mandatory PKCE (`S256`), callback `https://www.make.com/oauth/cb/app`, refresh-token rotation, editable **Additional scopes**, and optional custom **Client ID** and **Client secret**.

### Modules (48 modules across 12 groups)

- **Triggers (7)**: Five instant webhook triggers (`Watch events`, `Watch post events`, `Watch review events`, `Watch social account events`, `Watch ad change events`) and two polling triggers (`Watch new profiles`, `Watch analytics updates`).
- **Posts (9)**: Search posts, get a post, validate a post, create a post, update a post (safe read-merge-write that strips read-only target fields), schedule a post, submit a post for review, retry a post target, and cancel a post.
- **Media (3)**: Upload media from a URL, upload a binary media file via presigned storage (up to 90 MiB; 50 MiB for images), and delete a media asset.
- **Profiles (4)**: Search profiles, get a profile, create a profile, and create or update a profile by external ID.
- **Social accounts (5)**: Search social accounts, create, inspect, and finalize hosted OAuth connect sessions, and connect a Bluesky account with an app password.
- **Queues (2)**: List weekly queue slots and configure queue slots.
- **Reviews (3)**: Search review batches, create a shareable review batch, and revoke a review batch.
- **Analytics (4)**: Search organic account analytics, search organic post analytics (with HTTP `202` backfill retry handling), search paid ad analytics, and fetch incremental analytics deltas.
- **Ads (4)**: Search ad accounts, search ad change sheets, get an ad change sheet, and propose an ad change sheet for workspace owner approval in Peal.
- **Webhooks (3)**: List webhook endpoints, send a test webhook, and replay a failed webhook delivery.
- **Workspace (3)**: List workspace members, get workspace usage, and get workspace entitlements.
- **Other (1)**: Host-locked `Make an API call` universal module scoped to `https://api.peal.social`.

### Webhooks, pickers, and helpers

- **5 dedicated manual webhooks**: Paired 1:1 with the five instant triggers so webhook registration stays under workspace owner control in Peal **Settings → Webhooks**, with Standard Webhooks header checks, ±300 s timestamp validation, synthetic test-event filtering, and event allowlists.
- **8 dynamic pickers (RPCs)**: Populate social accounts, profiles, posts, post targets, review batches, ad accounts, ad change sheets, and webhook endpoints across both connection types.
- **8 custom IML functions**: Pure ES6 helpers under Make's 5,000 UTF-16 character limit for error formatting and credential redaction, record-to-list mapping, post creation/validation/update payload building, webhook validation, analytics delta flattening, and profile metadata conversion.

### Verification and deployment tooling

- Full local verification via `bun run verify` (TypeScript check, Make draft-07 editor schema and OpenAPI 3.1.0 parity validator, offline IML sandbox tests, and Bun integration tests).
- Safe Make deployment script (`bun run sync:dry-run` by default, `bun run sync:live` for private custom app uploads via `@makehq/sdk` with readback checks).
