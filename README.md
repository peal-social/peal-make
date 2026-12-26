<p align="center">
  <img src="https://raw.githubusercontent.com/peal-social/peal-make/main/assets/peal.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Peal for Make</h1>

<p align="center">
  Official <a href="https://peal.social">Peal</a> app for <a href="https://www.make.com">Make</a>. Publish across eight social networks from one scenario, upload media, pull organic and paid analytics, propose ad changes for owner approval, and start scenarios from Peal webhooks.
</p>

<p align="center">
  <a href="https://github.com/peal-social/peal-make/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-make/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" /></a>
  <a href="MARKETPLACE.md"><img src="https://img.shields.io/badge/Make%20App-v1-415eee" alt="Make App v1" /></a>
  <a href="https://peal.social/docs/developers/make"><img src="https://img.shields.io/badge/docs-peal.social-415eee" alt="Peal Make docs" /></a>
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#connections">Connections</a> ·
  <a href="#modules">Modules</a> ·
  <a href="#webhooks-and-instant-triggers">Webhooks</a> ·
  <a href="#example-scenarios">Example scenarios</a> ·
  <a href="#troubleshooting">Troubleshooting</a> ·
  <a href="#resources">Resources</a>
</p>

---

[Peal](https://peal.social) connects LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Meta Ads, and Google Ads behind one workspace and one API. This Make app talks to Peal Cloud at `https://api.peal.social` and gives you 48 modules across 12 groups, 5 webhook triggers, and 8 dynamic dropdown pickers.

## Prerequisites

- A Peal workspace on [peal.social](https://app.peal.social/onboarding/welcome) (free or paid).
- A [Make](https://www.make.com) account.

## Getting started

### Make App Marketplace

The Peal app (`v1`) is being submitted for Make App Review. Once it is listed in the Make App Marketplace:

1. Open your scenario editor in Make.
2. Search for **Peal**.
3. Add any trigger, action, or search module to your scenario and connect your workspace.

### Private custom app (install now)

If your team wants to use the app before Marketplace approval, you can deploy this repository as a private custom app in your own Make organization. Run `bun run sync:dry-run` to inspect the upload plan, then run `bun run sync:live` with your Make API key and zone. See [Local development and deployment](#local-development-and-deployment) for the full steps.

## Connections

Every authenticated module (43 modules) and all 8 dynamic pickers accept both connection types.

### Peal (API key)

Use an API key for scheduled scenarios, back-office syncs, and automations that should stay locked to specific scopes.

1. Sign in to Peal as a workspace owner and open **Settings → API Keys → Create API key**.
2. Grant `workspace:read` so Make can verify the key and look up your workspace via `GET /v1/usage`, plus any write, publish, or ads scopes your modules need (`workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`).
3. Copy the `peal_sk_...` key.
4. In Make, click **Add** next to **Connection**, pick **Peal (API key)**, paste the key into **API key**, and save.

### Peal (OAuth 2.0)

Use OAuth 2.1 with PKCE (`S256`) when you prefer signing in through Peal in the browser.

1. In Make, click **Add** next to **Connection** and pick **Peal (OAuth 2.0)**.
2. By default, Make requests `openid`, `profile`, `email`, `offline_access`, and `workspace:read`. To grant extra scopes (such as `workspace:write`, `workspace:publish`, `ads:read`, or `ads:propose`) for `Make an API call` or specialized flows, expand **Show advanced settings** and list them under **Additional scopes**. Because the connection is editable, you can add scopes later without recreating it.
3. To use your own OAuth app instead of Peal's default Make client, register `https://www.make.com/oauth/cb/app` as the callback URL in Peal **Settings → OAuth**, then enter your **Client ID** and (for confidential clients) **Client secret** under **Show advanced settings**.
4. Save and approve the consent prompt in Peal.

## Modules

The app organizes 48 modules into 12 Make groups:

| Group | Modules | What you can do |
| --- | ---: | --- |
| **Triggers** | 7 | Start scenarios from Peal webhooks (all 23 workspace events or focused post, review, social account, and ad change streams) or poll for new profiles and analytics updates. |
| **Posts** | 9 | Search or fetch posts, validate copy and media before publishing, create drafts, update existing posts safely, schedule, submit for client review, retry a failed target, or cancel a post. |
| **Media** | 3 | Upload images, videos, and PDFs from a binary file (up to 90 MiB; 50 MiB for images) or a public HTTPS URL, and delete unused workspace media assets. |
| **Profiles** | 4 | Search, fetch, create, or update customer profiles by your own external ID. |
| **Social accounts** | 5 | List connected accounts, create, inspect, and finalize hosted OAuth connect sessions, or connect a Bluesky account with an app password. |
| **Queues** | 2 | List or replace your workspace's weekly posting time slots. |
| **Reviews** | 3 | Search existing client review batches, create a shareable review link for a set of posts, or revoke a batch. |
| **Analytics** | 4 | Search organic account metrics, organic post metrics, and paid ad metrics, or pull incremental delta rows since your last cursor. |
| **Ads** | 4 | Search connected ad accounts and change sheets, read a single change sheet, or propose a new ad change sheet for owner approval. |
| **Webhooks** | 3 | List registered webhook endpoints, send a synthetic test event, or replay a failed delivery. |
| **Workspace** | 3 | List workspace members and check monthly usage counters or plan entitlements. |
| **Other** | 1 | Run any supported Peal API request against `https://api.peal.social` with `Make an API call`. |

Some actions stay in the Peal web app by design. Approving posts, approving or rolling back paid ad changes, registering or revoking webhooks, managing team roles, billing, and creating API keys all require a signed-in browser session in Peal, so they are not exposed as Make modules.

<details>
<summary>Full module reference (48 modules and 8 dynamic pickers)</summary>

### 1. Triggers (7)

| Module ID | Label | Type | Scopes | Details |
| --- | --- | --- | --- | --- |
| `watchEvents` | Watch events | Instant trigger (`pealEventsWebhook`) | — | Triggers on selected events across all 23 subscribable workspace events. |
| `watchPostEvents` | Watch post events | Instant trigger (`pealPostEventsWebhook`) | — | Triggers when a post is scheduled, published, failed, unconfirmed, partially published, or finished. |
| `watchReviewEvents` | Watch review events | Instant trigger (`pealReviewEventsWebhook`) | — | Triggers when a review batch is created or a review decision is recorded. |
| `watchConnectionEvents` | Watch social account events | Instant trigger (`pealConnectionEventsWebhook`) | — | Triggers when a social account is connected, disconnected, or needs reconnection. |
| `watchAdChangeEvents` | Watch ad change events | Instant trigger (`pealAdChangeEventsWebhook`) | — | Triggers when a paid ad change sheet is proposed, updated, approved, verified, failed, rejected, or rolled back. |
| `watchNewProfiles` | Watch new profiles | Polling trigger (`date`) | `workspace:read` | Polls `GET /v1/profiles` for new customer profiles. |
| `watchAnalyticsDelta` | Watch analytics updates | Polling trigger (`id`, `asc`) | `workspace:read` | Polls `GET /v1/analytics/delta` for new organic and paid analytics rows. |

### 2. Posts (9)

| Module ID | Label | Type | Scopes | Endpoint |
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

### 3. Media (3)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `uploadMediaFromUrl` | Upload media from a URL | Action | `workspace:write`, `workspace:read` | `POST /v1/media/from-url` |
| `uploadMediaFile` | Upload a media file | Action | `workspace:write`, `workspace:read` | `POST /v1/media/uploads` → presigned `PUT` (≤ 90 MiB) → `POST /v1/media/uploads/{mediaId}/complete` |
| `deleteMediaAsset` | Delete a media asset | Action | `workspace:write` | `POST /v1/DeleteMediaAsset` |

### 4. Profiles (4)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchProfiles` | Search profiles | Search | `workspace:read` | `GET /v1/profiles` |
| `getProfile` | Get a profile | Action | `workspace:read` | `GET /v1/profiles/{profileId}` |
| `createProfile` | Create a profile | Action | `workspace:write` | `POST /v1/profiles` |
| `upsertProfile` | Create or update a profile | Action | `workspace:write` | `PUT /v1/profiles/by-external/{externalId}` |

### 5. Social accounts (5)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchSocialAccounts` | Search social accounts | Search | `workspace:read` | `GET /v1/WorkspaceConnections/{key}` |
| `getConnectSession` | Get a connect session | Action | `workspace:read` | `GET /v1/connect-sessions/{sessionId}` |
| `createConnectSession` | Create a connect session | Action | `workspace:write`, `workspace:read` | `POST /v1/connect-sessions` |
| `connectBlueskyAccount` | Connect a Bluesky account | Action | `workspace:write`, `workspace:read` | `POST /v1/connections/bluesky/app-password` |
| `finalizeConnectSession` | Finalize a connect session | Action | `workspace:write` | `POST /v1/connect-sessions/{sessionId}/finalize` |

### 6. Queues (2)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listQueueSlots` | List queue slots | Search | `workspace:read` | `GET /v1/WorkspaceQueueSlots/{key}` |
| `configureQueueSlots` | Configure queue slots | Action | `workspace:write` | `POST /v1/ConfigureQueueSlots` |

### 7. Reviews (3)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchReviewBatches` | Search review batches | Search | `workspace:read` | `GET /v1/WorkspaceReviews/{key}` |
| `createReviewBatch` | Create a review batch | Action | `workspace:write`, `workspace:read` | `POST /v1/CreateReviewBatch` |
| `revokeReviewBatch` | Revoke a review batch | Action | `workspace:write`, `workspace:read` | `POST /v1/RevokeReviewBatch` |

### 8. Analytics (4)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchOrganicAccountAnalytics` | Search organic account analytics | Search | `workspace:read` | `GET /v1/analytics/accounts` |
| `searchOrganicPostAnalytics` | Search organic post analytics | Search | `workspace:read` | `GET /v1/analytics/posts` |
| `searchPaidAdAnalytics` | Search paid ad analytics | Search | `ads:read`, `workspace:read` | `GET /v1/analytics/ads` |
| `getAnalyticsDelta` | Get analytics delta | Action | `workspace:read` | `GET /v1/analytics/delta` |

### 9. Ads (4)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `searchAdAccounts` | Search ad accounts | Search | `ads:read` | `GET /v1/WorkspaceAds/{key}` |
| `searchAdChangeSheets` | Search ad change sheets | Search | `ads:read` | `GET /v1/WorkspaceAds/{key}` |
| `getAdChangeSheet` | Get an ad change sheet | Action | `ads:read` | `GET /v1/ads/change-sheets/{changeSheetId}` |
| `proposeAdChangeSheet` | Propose an ad change sheet | Action | `ads:propose`, `ads:read` | `POST /v1/ads/change-sheets` |

### 10. Webhooks (3)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listWebhookEndpoints` | List webhook endpoints | Search | `workspace:write` | `GET /v1/WorkspaceWebhooks/{key}` |
| `sendTestWebhook` | Send a test webhook | Action | `workspace:write` | `POST /v1/webhooks/endpoints/{endpointId}/test` |
| `replayWebhookDelivery` | Replay a webhook delivery | Action | `workspace:write` | `POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay` |

### 11. Workspace (3)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `listWorkspaceMembers` | List workspace members | Search | `workspace:read` | `GET /v1/WorkspaceMembers/{key}` |
| `getWorkspaceUsage` | Get workspace usage | Action | `workspace:read` | `GET /v1/usage` |
| `getWorkspaceEntitlements` | Get workspace entitlements | Action | `workspace:read` | `GET /v1/WorkspaceEntitlements/{key}` |

### 12. Other (1)

| Module ID | Label | Type | Scopes | Endpoint |
| --- | --- | --- | --- | --- |
| `makeApiCall` | Make an API call | Universal | `workspace:read` | `https://api.peal.social/{{parameters.url}}` (host-locked) |

### Dynamic pickers (8 RPCs)

| RPC ID | Label | Endpoint | Limit |
| --- | --- | --- | ---: |
| `rpcListSocialAccounts` | List social accounts | `GET /v1/WorkspaceConnections/{key}` | 500 |
| `rpcListProfiles` | List profiles | `GET /v1/profiles` | 300 |
| `rpcListPosts` | List posts | `GET /v1/WorkspacePosts/{key}` | 500 |
| `rpcListPostTargets` | List post targets | `GET /v1/WorkspacePosts/{key}` | 100 |
| `rpcListReviewBatches` | List review batches | `GET /v1/WorkspaceReviews/{key}` | 200 |
| `rpcListAdAccounts` | List ad accounts | `GET /v1/WorkspaceAds/{key}` | 100 |
| `rpcListAdChangeSheets` | List ad change sheets | `GET /v1/WorkspaceAds/{key}` | 100 |
| `rpcListWebhookEndpoints` | List webhook endpoints | `GET /v1/WorkspaceWebhooks/{key}` | 100 |

</details>

## Webhooks and instant triggers

Registering a webhook endpoint requires a signed-in workspace owner in Peal, so instant triggers use manual webhooks that you add once in Peal Settings.

1. Add one of the five instant triggers to your scenario:
   - **Watch events** (all 23 workspace events)
   - **Watch post events** (`post.scheduled`, `post.published`, `post.failed`, `post.unconfirmed`, `post.partial`, `post.finished`)
   - **Watch review events** (`review.batch_created`, `review.decision_recorded`)
   - **Watch social account events** (`social_account.*` and `connection.*`)
   - **Watch ad change events** (`ad_change.*`)
2. Click **Create a webhook**, optionally narrow **Event types**, and save. Copy the `https://hook.<zone>.make.com/...` URL Make generates.
3. In Peal, open **Settings → Webhooks → Create webhook**, paste the Make webhook URL, select the matching events, and save.

By default, **Include synthetic test events** is turned off so test pings do not trigger production scenarios. Turn it on temporarily while testing with **Send a test webhook** or Peal's test button.

Peal signs webhook deliveries using the Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, and `webhook-signature: v1,<base64>`). Because Make's webhook runtime passes a parsed JSON object instead of raw HTTP request bytes, the trigger cannot verify byte-exact HMAC-SHA256 signatures. Instead, it checks that all three headers are present, rejects timestamps outside ±300 seconds, validates the `v1,<base64>` signature format, drops synthetic deliveries unless you opt in, and enforces your event allowlist.

## Example scenarios

### 1. Upload an image and schedule a post

Use this flow when your team adds a new product photo to a shared folder or spreadsheet for Northstar Coffee Roasters:

1. Download or pass the file into **Upload a media file** (or pass a public HTTPS link to **Upload media from a URL**) to get a `mediaId`.
2. Call **Validate a post** with your caption (for example, `"Autumn Ethiopian roast is live at Northstar Coffee Roasters."`), media metadata, and target platforms to catch length or media errors early.
3. Call **Create a post** using the `mediaId` and your connected LinkedIn and Bluesky accounts.
4. Call **Schedule a post** with the returned `postId`, a UTC timestamp, and a time zone such as `America/New_York`.

### 2. React when a post goes live

1. Start with **Watch post events** filtered to `post.published`.
2. Add **Get a post** with the `postId` from the webhook payload to read the published permalinks and post details.
3. Add **Propose an ad change sheet** to suggest a paid boost for Northstar's seasonal launch campaign. The proposal lands in Peal as `pendingApproval` until a workspace owner approves it.

### 3. Sync daily analytics into a database or sheet

- **Polling trigger**: Start a scenario with **Watch analytics updates**. Make tracks the ascending `deltaSeq` cursor automatically and emits each new organic account, organic post, or paid ad row to your database or spreadsheet.
- **Scheduled scenario**: Run **Get analytics delta** on a Make schedule, pass the `nextCursor` you stored from the previous run (leave it empty on the first run), write the returned rows, and save the new `nextCursor`.

## Troubleshooting

- **Connection fails with `401` or `403`:** Check that the API key is active in Peal **Settings → API Keys** and includes `workspace:read`. Make validates both connection types against `GET /v1/usage`, which requires `workspace:read`.
- **`403 HumanSessionRequired`:** Peal blocks API keys and OAuth tokens from running owner-only actions such as approving posts, approving or rolling back paid ad changes, or registering webhooks. Complete those actions in the Peal web app.
- **`Upload a media file` rejects a large video:** Binary uploads through Make are capped at 90 MiB (50 MiB for images). Host the file at a public HTTPS URL and use **Upload media from a URL** instead.
- **`Search organic post analytics` pauses with HTTP `202`:** Peal is still running a historical metrics backfill for those posts. The module raises a `RateLimitError` so Make retries once the backfill finishes.
- **`Get analytics delta` omits paid ad rows or rejects `adAccountId`:** Paid ad analytics require the `ads:read` scope. For OAuth 2.0 connections, edit the connection, open **Show advanced settings**, and add `ads:read` under **Additional scopes**. For API keys, create a key with `ads:read`.
- **Test webhooks never fire your scenario:** Open the trigger's webhook settings in Make and turn on **Include synthetic test events**, then send the test event again. Turn it back off before running live traffic.

## Resources

- [Peal Make integration guide](https://peal.social/docs/developers/make)
- [Peal API authentication](https://peal.social/docs/developers/authentication)
- [Peal webhooks guide](https://peal.social/docs/developers/webhooks)
- [Make developer documentation](https://developers.make.com)
- [Marketplace submission pack](MARKETPLACE.md)
- [Report a bug or request a feature](https://github.com/peal-social/peal-make/issues)
- [Security policy](SECURITY.md)

## Version history

See [CHANGELOG.md](CHANGELOG.md) for full release notes.

- **1.0.0**: Initial release for Peal v2 (`https://api.peal.social`) with 48 modules across 12 groups, API key and OAuth 2.1 (PKCE) connections, 5 manual webhooks, 8 dynamic pickers, and 8 custom IML helpers.

## Local development and deployment

Requires [Bun](https://bun.sh) 1.4 or newer. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

```bash
bun install --frozen-lockfile
bun run verify          # TypeScript check, Make schema & OpenAPI validator, IML sandbox tests, Bun test suite
bun run sync:dry-run    # Preview the Make deployment plan offline (zero network calls)
```

To deploy a private copy of the app to your Make organization:

```bash
MAKE_API_KEY="<your-make-api-key>" MAKE_ZONE="eu1.make.com" bun run sync:live
```

`sync:live` verifies the target app stays private (`public === false`) and binds both connections on all 8 RPCs automatically. Because Make API v2 does not accept `altConnection` on module endpoints, follow the `[MANUAL CHECKLIST]` printed by `sync:live` to attach **Peal (OAuth 2.0)** as the **Alternative connection** on the 43 authenticated modules in Make's Custom Apps editor.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
