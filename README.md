# Peal for Make.com

Official Apache-2.0 Make.com Custom App for [Peal](https://peal.social) (API v2).

Automate social media publishing, media uploads, client review approvals, customer profile & social-account onboarding, weekly publishing queues, organic and paid analytics, paid ad change-sheet proposals, and Standard Webhooks triggers inside Make scenarios.

- **App Identity**: `peal` (`v1`, theme `#415eee`, global English)
- **API Base URL**: `https://api.peal.social`
- **Authentication**: Workspace API key (`peal_sk_...`) or OAuth 2.1 with PKCE (`S256`)
- **OAuth 2.1 Callback URL**: `https://www.make.com/oauth/cb/app`
- **Documentation**: https://peal.social/docs
- **Marketplace Submission Pack**: [MARKETPLACE.md](MARKETPLACE.md)
- **License**: Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE))

---

## Architecture Summary

| Component | Count | Directory |
| --- | ---: | --- |
| **Modules** | 48 | `app/modules/` (organized into 12 Make groups in `app/groups.json`) |
| **Dynamic RPCs** | 8 | `app/rpcs/` |
| **Custom IML Functions** | 8 | `app/functions/` |
| **Dedicated Manual Webhooks** | 5 | `app/webhooks/` |
| **Connections** | 2 | `app/connections/` (`pealApiKey`, `pealOAuth2`) |

---

## Connections (2)

Every authenticated module (all 43 non-instant-trigger modules) and all 8 dynamic RPCs bind `pealApiKey` as the primary connection and `pealOAuth2` as the alternative connection.

| Name | Label | Type | Details |
| --- | --- | --- | --- |
| `pealApiKey` | Peal (API key) | `basic` | Password-masked editable `apiKey` (`peal_sk_...`, requires at least `workspace:read`). Validated via `GET /v1/usage`; stores `workspaceId` & `planTier` metadata. |
| `pealOAuth2` | Peal (OAuth 2.0) | `oauth` | OAuth 2.1 Authorization Code with mandatory PKCE (`S256`), callback `https://www.make.com/oauth/cb/app`, conditional `client_secret_basic` or public `none` auth, refresh-token rotation, default scopes (`openid`, `profile`, `email`, `offline_access`, `workspace:read`), all 9 Peal scopes, and editable `additionalScopes` / optional custom `clientId` & `clientSecret`. |

---

## Module Catalog (48 Modules across 12 Groups)

Modules are ordered per Make's official grouping and RCUD conventions in [`app/groups.json`](app/groups.json).

### 1. `TRIGGERS` (7)

| Module | Label | Type | Scopes | Description |
| --- | --- | --- | --- | --- |
| `watchEvents` | Watch events | Instant trigger (`pealEventsWebhook`) | — | Triggers when a selected Peal workspace event occurs (all 23 subscribable events). |
| `watchPostEvents` | Watch post events | Instant trigger (`pealPostEventsWebhook`) | — | Triggers when a post is scheduled, published, failed, unconfirmed, partially published, or finished. |
| `watchReviewEvents` | Watch review events | Instant trigger (`pealReviewEventsWebhook`) | — | Triggers when a review batch is created or a review decision is recorded. |
| `watchConnectionEvents` | Watch social account events | Instant trigger (`pealConnectionEventsWebhook`) | — | Triggers when a social account is connected, disconnected, or requires reconnection. |
| `watchAdChangeEvents` | Watch ad change events | Instant trigger (`pealAdChangeEventsWebhook`) | — | Triggers when a paid ad change sheet is proposed, approved, verified, failed, rejected, or rolled back. |
| `watchNewProfiles` | Watch new profiles | Polling trigger (`date`) | `workspace:read` | Triggers when a new profile is created (`GET /v1/profiles`). |
| `watchAnalyticsDelta` | Watch analytics updates | Polling trigger (`id`, `asc`) | `workspace:read` | Triggers when new organic or paid analytics updates arrive (`GET /v1/analytics/delta`). |

### 2. `POSTS` (9)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchPosts` | Search posts | Search | `workspace:read` | `GET /v1/WorkspacePosts/{key}` |
| `getPost` | Get a post | Action | `workspace:read` | `GET /v1/WorkspacePosts/{key}` |
| `validatePost` | Validate a post | Action | `workspace:read` | `POST /v1/posts/validate` |
| `createPost` | Create a post | Action | `workspace:write`, `workspace:read` | `POST /v1/CreatePost` |
| `updatePost` | Update a post | Action | `workspace:write`, `workspace:read` | `GET /v1/WorkspacePosts/{key}` → `POST /v1/UpdatePost` |
| `schedulePost` | Schedule a post | Action | `workspace:publish`, `workspace:read` | `POST /v1/SchedulePost` |
| `submitPostForReview` | Submit a post for review | Action | `workspace:write`, `workspace:read` | `POST /v1/SubmitPostForReview` |
| `retryPostTarget` | Retry a post target | Action | `workspace:publish`, `workspace:read` | `POST /v1/posts/{postId}/targets/{targetId}/retry` |
| `cancelPost` | Cancel a post | Action | `workspace:write`, `workspace:read` | `POST /v1/CancelPost` |

### 3. `MEDIA` (3)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `uploadMediaFromUrl` | Upload media from a URL | Action | `workspace:write`, `workspace:read` | `POST /v1/media/from-url` |
| `uploadMediaFile` | Upload a media file | Action | `workspace:write`, `workspace:read` | `POST /v1/media/uploads` → presigned `PUT` (≤ 90 MiB) → `POST /v1/media/uploads/{mediaId}/complete` |
| `deleteMediaAsset` | Delete a media asset | Action | `workspace:write` | `POST /v1/DeleteMediaAsset` |

### 4. `PROFILES` (4)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchProfiles` | Search profiles | Search | `workspace:read` | `GET /v1/profiles` |
| `getProfile` | Get a profile | Action | `workspace:read` | `GET /v1/profiles/{profileId}` |
| `createProfile` | Create a profile | Action | `workspace:write` | `POST /v1/profiles` |
| `upsertProfile` | Create or update a profile | Action | `workspace:write` | `PUT /v1/profiles/by-external/{externalId}` |

### 5. `SOCIAL ACCOUNTS` (5)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchSocialAccounts` | Search social accounts | Search | `workspace:read` | `GET /v1/WorkspaceConnections/{key}` |
| `getConnectSession` | Get a connect session | Action | `workspace:read` | `GET /v1/connect-sessions/{sessionId}` |
| `createConnectSession` | Create a connect session | Action | `workspace:write`, `workspace:read` | `POST /v1/connect-sessions` |
| `connectBlueskyAccount` | Connect a Bluesky account | Action | `workspace:write`, `workspace:read` | `POST /v1/connections/bluesky/app-password` |
| `finalizeConnectSession` | Finalize a connect session | Action | `workspace:write` | `POST /v1/connect-sessions/{sessionId}/finalize` |

### 6. `QUEUES` (2)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listQueueSlots` | List queue slots | Search | `workspace:read` | `GET /v1/WorkspaceQueueSlots/{key}` |
| `configureQueueSlots` | Configure queue slots | Action | `workspace:write` | `POST /v1/ConfigureQueueSlots` |

### 7. `REVIEWS` (3)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchReviewBatches` | Search review batches | Search | `workspace:read` | `GET /v1/WorkspaceReviews/{key}` |
| `createReviewBatch` | Create a review batch | Action | `workspace:write`, `workspace:read` | `POST /v1/CreateReviewBatch` |
| `revokeReviewBatch` | Revoke a review batch | Action | `workspace:write`, `workspace:read` | `POST /v1/RevokeReviewBatch` |

### 8. `ANALYTICS` (4)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchOrganicAccountAnalytics` | Search organic account analytics | Search | `workspace:read` | `GET /v1/analytics/accounts` |
| `searchOrganicPostAnalytics` | Search organic post analytics | Search | `workspace:read` | `GET /v1/analytics/posts` (with HTTP `202` backfill `RateLimitError` retry guard) |
| `searchPaidAdAnalytics` | Search paid ad analytics | Search | `ads:read`, `workspace:read` | `GET /v1/analytics/ads` |
| `getAnalyticsDelta` | Get analytics delta | Action | `workspace:read` | `GET /v1/analytics/delta` |

### 9. `ADS` (4)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchAdAccounts` | Search ad accounts | Search | `ads:read` | `GET /v1/WorkspaceAds/{key}` |
| `searchAdChangeSheets` | Search ad change sheets | Search | `ads:read` | `GET /v1/WorkspaceAds/{key}` |
| `getAdChangeSheet` | Get an ad change sheet | Action | `ads:read` | `GET /v1/ads/change-sheets/{changeSheetId}` |
| `proposeAdChangeSheet` | Propose an ad change sheet | Action | `ads:propose`, `ads:read` | `POST /v1/ads/change-sheets` |

### 10. `WEBHOOKS` (3)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listWebhookEndpoints` | List webhook endpoints | Search | `workspace:write` | `GET /v1/WorkspaceWebhooks/{key}` |
| `sendTestWebhook` | Send a test webhook | Action | `workspace:write` | `POST /v1/webhooks/endpoints/{endpointId}/test` |
| `replayWebhookDelivery` | Replay a webhook delivery | Action | `workspace:write` | `POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay` |

### 11. `WORKSPACE` (3)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listWorkspaceMembers` | List workspace members | Search | `workspace:read` | `GET /v1/WorkspaceMembers/{key}` |
| `getWorkspaceUsage` | Get workspace usage | Action | `workspace:read` | `GET /v1/usage` |
| `getWorkspaceEntitlements` | Get workspace entitlements | Action | `workspace:read` | `GET /v1/WorkspaceEntitlements/{key}` |

### 12. `OTHER` (1)

| Module | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `makeApiCall` | Make an API call | Universal | `workspace:read` | `https://api.peal.social/{{parameters.url}}` (host-locked) |

---

## Dynamic RPCs (8)

All 8 RPCs bind both `pealApiKey` and `pealOAuth2` and enforce static limits (`1–500`).

| RPC | Label | Endpoint | Limit |
| --- | --- | --- | ---: |
| `rpcListSocialAccounts` | List social accounts | `GET /v1/WorkspaceConnections/{key}` | 500 |
| `rpcListProfiles` | List profiles | `GET /v1/profiles` (paginated up to 3 pages) | 300 |
| `rpcListPosts` | List posts | `GET /v1/WorkspacePosts/{key}` | 500 |
| `rpcListPostTargets` | List post targets | `GET /v1/WorkspacePosts/{key}` (filtered by `postId`) | 100 |
| `rpcListReviewBatches` | List review batches | `GET /v1/WorkspaceReviews/{key}` | 200 |
| `rpcListAdAccounts` | List ad accounts | `GET /v1/WorkspaceAds/{key}` | 100 |
| `rpcListAdChangeSheets` | List ad change sheets | `GET /v1/WorkspaceAds/{key}` | 100 |
| `rpcListWebhookEndpoints` | List webhook endpoints | `GET /v1/WorkspaceWebhooks/{key}` | 100 |

---

## Custom IML Functions (8)

Each function is pure ES6 (zero Node built-ins) and strictly under Make's 5,000 UTF-16 code-unit limit (`IM005`).

| Function | Purpose |
| --- | --- |
| `formatPealError(statusCode, body)` | Formats all 5 Peal error envelopes into human-readable Make error messages and redacts `Bearer`, `Basic`, and `peal_sk_` tokens. |
| `mapEntriesToList(record, idField, filters, sortField, sortDir)` | Null-safely converts Peal `Workspace*` `Record<id, value>` maps into filtered, deterministically sorted arrays. |
| `buildCreatePostBody(workspaceId, parameters, fallbackId)` | Builds OpenAPI-compliant `CreatePostRequest` payloads with auto-generated `postId`, `idempotencyKey`, normalized media alt text, and platform options. |
| `mergePostForUpdate(existingPost, workspaceId, parameters)` | Performs safe read-merge-write for `UpdatePost`, stripping read-only target fields (`status`, `permalink`, `failureReason`, `liveVerification`) and mapping Make `erase` (`null`) on `title` to `""`. |
| `buildValidatePostBody(parameters)` | Builds `ValidatePostRequest` payloads with media metadata and cleaned platform target options. |
| `prepareWebhookEvent(headers, body, domainEvents, selectedEvents, includeSynthetic, nowIso)` | Validates Standard Webhooks headers, ±300 s timestamp window, `v1,<base64>` signature shape, synthetic filtering, and event allowlists. |
| `flattenAnalyticsDelta(delta)` | Merges `organicAccounts`, `organicPosts`, and `paidAds` delta entries into a single `deltaSeq`-ascending bundle stream. |
| `buildProfileMetadata(entries)` | Converts Make key/value arrays or objects into Peal `Record<string, string>` profile metadata (with `null` or `[]` clearing to `{}`). |

---

## Dedicated Manual Webhooks (5)

| Webhook | Label | Paired Instant Trigger | Domain Events |
| --- | --- | --- | --- |
| `pealEventsWebhook` | Peal events webhook | `watchEvents` | All 23 subscribable Peal workspace events |
| `pealPostEventsWebhook` | Peal post events webhook | `watchPostEvents` | `post.scheduled`, `post.published`, `post.failed`, `post.unconfirmed`, `post.partial`, `post.finished` |
| `pealReviewEventsWebhook` | Peal review events webhook | `watchReviewEvents` | `review.batch_created`, `review.decision_recorded` |
| `pealConnectionEventsWebhook` | Peal social account events webhook | `watchConnectionEvents` | `social_account.connected`, `social_account.disconnected`, `social_account.reconnect_required`, `connection.connected`, `connection.revoked`, `connection.reauth_required` |
| `pealAdChangeEventsWebhook` | Peal ad change events webhook | `watchAdChangeEvents` | `ad_change.proposed`, `ad_change.updated`, `ad_change.approved`, `ad_change.verified`, `ad_change.failed`, `ad_change.rejected`, `ad_change.rolled_back` |

---

## Security & Platform Notes

### Peal Human-Session-Only (`HumanSessionRequired`) Rules

Peal strictly requires an interactive human browser session (HTTP `403 HumanSessionRequired` for API keys and OAuth tokens) for high-impact administrative and financial actions, including:

- Registering or revoking webhook endpoints (`POST /v1/RegisterWebhookEndpoint`, `POST /v1/RevokeWebhookEndpoint`)
- Approving posts or recording review decisions (`POST /v1/ReviewPost`, `POST /v1/posts/{postId}/approve`, `POST /v1/RecordReviewDecision`)
- Approving, rejecting, rolling back, or configuring paid ad writes (`ApproveAdChange`, `RejectAdChange`, `RollbackAdChange`, `ConfigureAdAccountWrites`, ad account connect/disconnect)
- Connecting/disconnecting/resuming direct workspace social accounts, workspace lifecycle/member/API-key/billing mutations

Because of these rules, none of those endpoints are exposed as dedicated Make modules (enforced statically by `scripts/validate.ts`), webhook endpoints are registered manually in Peal **Settings > Webhooks**, and paid ad mutations follow a propose-in-Make → approve-in-Peal workflow. Note that `SchedulePost` works for API keys and OAuth tokens on non-YouTube posts and on human-approved YouTube posts.

### Make Webhook Signature Verification Limitation

Peal signs outbound webhook deliveries using Standard Webhooks (`webhook-id`, `webhook-timestamp`, and `webhook-signature: v1,<base64>` computed over raw request bytes). Make's Custom App webhook runtime exposes a parsed JSON `body` rather than the raw HTTP request bytes, so byte-exact HMAC-SHA256 verification is not possible inside Make webhook IML. Instead, `prepareWebhookEvent` enforces:

- Presence of `webhook-id`, `webhook-timestamp`, and `webhook-signature` (matched case-insensitively)
- Timestamp freshness within **±300 seconds** of Make's `now`
- Standard Webhooks `v1,<base64>` signature shape
- Filtering of synthetic test deliveries unless `includeSynthetic` is explicitly enabled
- Strict domain and user-selected event type allowlists

---

## Development, Verification & Deployment

### Prerequisites

- [Bun](https://bun.sh) (`>= 1.4`)

### Install & Verify Locally

```bash
bun install --frozen-lockfile

# Full verification: TypeScript check + Make schema/App Review/OpenAPI validator + IML sandbox tests + full Bun test suite
bun run verify
```

Individual verification scripts:

```bash
bun run typecheck       # tsc --noEmit
bun run validate        # Make draft-07 editor schemas, App Review lint, group coverage, OpenAPI 3.1.0 parity
bun run test:iml        # Offline node:vm sandbox tests for all 8 custom IML functions
bun test                # Full unit & end-to-end integration test suite
bun run icon:generate   # Deterministically regenerate assets/icon.png (512x512 RGBA PNG)
```

### Deploying to Make.com

`scripts/sync-make.ts` uses `@makehq/sdk` and defaults to an **offline dry-run** (zero network requests, ignores credentials). Live sync always verifies `public === false` (private app) and uploads in strict dependency order (`app` → `icon` → `base` → `functions` → `connections` → `webhooks` → `rpcs` → `modules` → `groups`) with readback verification.

```bash
# 1. Inspect the deterministic sync plan offline (default, safe)
bun run sync:dry-run

# 2. Deploy to a private Make custom app (never publishes or submits App Review)
MAKE_API_KEY="<your-make-api-key>" MAKE_ZONE="eu1.make.com" bun run sync:live
```

> **Post-sync Make UI step (`altConnection`)**: Make API v2 accepts `altConnection` on RPC `PATCH` (all 8 RPCs are bound automatically), but does not accept `altConnection` on module `POST`/`PATCH`. After running `sync:live`, follow the printed `[MANUAL CHECKLIST]` to attach the synced **Peal (OAuth 2.0)** connection as the **Alternative connection** on the 43 authenticated modules in Make's Custom Apps editor.
