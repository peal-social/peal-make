# Peal — Make.com App Review & Marketplace Submission Pack

This document contains the complete submission metadata, Marketplace copy, reviewer setup instructions, reproducible test scenario blueprints covering all **48 modules** (plus an intentional API error scenario), and the pre-submission checklist for publishing **Peal** (`v1`) to the Make.com App Marketplace.

---

## 1. App Identity

| Field | Value |
| --- | --- |
| **App internal name** | `peal` |
| **Display label** | `Peal` |
| **Version** | `1` |
| **Theme color** | `#415eee` |
| **Language** | `en` |
| **Countries** | `[]` (global availability) |
| **API Base URL** | `https://api.peal.social` (production domain owned by Peal) |
| **API Documentation URL** | `https://peal.social/docs` |
| **Software Homepage** | `https://peal.social` |
| **Icon asset** | `assets/icon.png` (512×512 RGBA PNG, transparent background with opaque dark-shade pixels, ≤ 500 kB, generated deterministically via `bun run icon:generate`) |
| **License** | Apache-2.0 (`LICENSE`, `NOTICE`) |

---

## 2. App Marketplace Copy

### Short Description

Schedule social media posts, manage media and client approvals, track organic and paid analytics, and propose paid ad changes with Peal.

### Long Description

Peal is an open-source social media scheduling and paid ads control plane built for marketing teams, agencies, and automated workflows.

Connect your Peal workspace to Make to automate your entire content and performance marketing lifecycle:

- **Multi-platform publishing & validation**: Validate posts against platform rules, create multi-part threads or single posts, update drafts with safe read-merge-write semantics, schedule posts into weekly queues or exact timestamps, submit posts for client review, retry failed targets, and cancel scheduled posts.
- **Direct media ingestion**: Upload images, videos, and PDFs directly from binary files (up to 90 MiB) or public HTTPS URLs, and clean up unused assets from your workspace library.
- **Profiles & customer social-account onboarding**: Create and synchronize client profiles by external ID, generate hosted OAuth connect sessions, finalize page/account selections, and connect Bluesky accounts.
- **Client review batches & weekly queues**: Generate shareable review links for external stakeholders, revoke expired batches, and inspect or configure weekly workspace queue slots.
- **Organic & paid analytics**: Query account-level organic metrics, post-level organic metrics (with automatic HTTP `202` backfill retry awareness), paid ad campaign metrics, and incremental delta feeds via polling triggers.
- **Human-in-the-loop paid ad proposals**: Inspect connected ad accounts and change sheets, and submit structured paid ad change-sheet proposals that require explicit human owner approval in Peal before any ad spend changes occur.
- **Real-time Standard Webhooks triggers**: React instantly to post lifecycle events, review decisions, social-account connection changes, and paid ad change-sheet updates.

### Target Categories & Subcategories

Make App Review requires selecting at least one category and one subcategory per category:

- **Primary Category**: `Marketing`
  - **Subcategory**: `Social Media`
- **Secondary Category (optional)**: `Marketing` → `Advertising` (for paid ad analytics and change-sheet proposal workflows)

### Highlights

- **48 modules across 12 organized groups** covering Triggers, Posts, Media, Profiles, Social Accounts, Queues, Reviews, Analytics, Ads, Webhooks, Workspace, and a host-locked `Make an API call` universal module.
- **Dual authentication**: Scoped Workspace API keys (`Peal (API key)`) and OAuth 2.1 with mandatory PKCE (`S256`) (`Peal (OAuth 2.0)`).
- **Safe automation guardrails**: Paid ad budget/status changes are strictly proposed for human approval; sensitive workspace administration and webhook registration remain human-session-only in Peal.
- **Dynamic dropdowns & pagination**: 8 dynamic RPCs populate social accounts, profiles, posts, post targets, review batches, ad accounts, ad change sheets, and webhook endpoints automatically.

---

## 3. Connection Setup Guide for Make Reviewers

Every authenticated module and RPC in Peal supports both connection types: `Peal (API key)` (primary) and `Peal (OAuth 2.0)` (alternative).

### Option A: `Peal (API key)` (`pealApiKey`)

1. Sign in to your Peal workspace at `https://peal.social`.
2. Open **Settings > API keys** and create a new API key.
3. Grant the scopes needed for your test scenarios:
   - Minimum required to validate the connection (`GET /v1/usage`): `workspace:read`
   - Full test suite across all 48 modules: `workspace:read`, `workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`
4. Copy the generated key (prefixed with `peal_sk_...`).
5. In Make, click **Add** next to **Connection**, choose **Peal (API key)**, paste the key into the password-masked **API key** field, and click **Save**.
6. Make validates the key against `GET https://api.peal.social/v1/usage` and stores your `workspaceId` and `planTier` as connection metadata (never logging the `Authorization` header).

### Option B: `Peal (OAuth 2.0)` (`pealOAuth2`)

Peal implements **OAuth 2.1** with mandatory **PKCE (`S256`)** and `client_secret_basic` (for confidential clients) or `none` (for public clients):

- **Authorization URL**: `https://api.peal.social/api/auth/oauth2/authorize`
- **Token / Refresh URL**: `https://api.peal.social/api/auth/oauth2/token`
- **Revocation URL**: `https://api.peal.social/api/auth/oauth2/revoke`
- **User / Workspace Info URL**: `https://api.peal.social/v1/usage`
- **Make Callback (Redirect) URI**: `https://www.make.com/oauth/cb/app`
- **Default Scopes**: `openid`, `profile`, `email`, `offline_access`, `workspace:read`
- **All Supported Scopes**: `openid`, `profile`, `email`, `offline_access`, `workspace:read`, `workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`

#### Connecting via OAuth 2.0 in Make

1. In Make, click **Add** next to **Connection** and select **Peal (OAuth 2.0)**.
2. To grant extra scopes for `Make an API call` or specialized workflows, expand **Show advanced settings** and add scopes under **Additional scopes** (connections are editable so you can add scopes later without recreating the connection).
3. Advanced users or self-managed OAuth apps can optionally supply a custom **Client ID** and **Client secret** under **Show advanced settings**. If left empty, Make uses the app's configured OAuth client credentials.
4. Click **Save**, authorize the requested scopes in Peal, and wait for Make to redirect back to `https://www.make.com/oauth/cb/app`.
5. Make exchanges the authorization code with the PKCE `code_verifier`, stores access + rotated refresh tokens with dual expiry tracking, and validates the connection via `GET /v1/usage`.

---

## 4. Manual Webhook Setup Guide (Instant Triggers)

### Why Peal Uses Manual Webhooks

Peal's backend enforces `HumanSessionRequired` (HTTP `403`) on `RegisterWebhookEndpoint` and `RevokeWebhookEndpoint`. This is an intentional security boundary: an API key or OAuth token cannot silently register an external webhook URL and exfiltrate workspace events.

Accordingly, Peal provides **5 dedicated manual webhooks** (one per instant trigger) so Make users retain full control in Peal's web UI:

| Instant Trigger Module | Dedicated Webhook | Event Scope |
| --- | --- | --- |
| **Watch events** (`watchEvents`) | `pealEventsWebhook` | All 23 subscribable workspace events |
| **Watch post events** (`watchPostEvents`) | `pealPostEventsWebhook` | `post.scheduled`, `post.published`, `post.failed`, `post.unconfirmed`, `post.partial`, `post.finished` |
| **Watch review events** (`watchReviewEvents`) | `pealReviewEventsWebhook` | `review.batch_created`, `review.decision_recorded` |
| **Watch social account events** (`watchConnectionEvents`) | `pealConnectionEventsWebhook` | `social_account.connected`, `social_account.disconnected`, `social_account.reconnect_required`, `connection.connected`, `connection.revoked`, `connection.reauth_required` |
| **Watch ad change events** (`watchAdChangeEvents`) | `pealAdChangeEventsWebhook` | `ad_change.proposed`, `ad_change.updated`, `ad_change.approved`, `ad_change.verified`, `ad_change.failed`, `ad_change.rejected`, `ad_change.rolled_back` |

### Step-by-Step Setup

1. Add any of the 5 Peal instant triggers to a Make scenario and click **Create a webhook**.
2. Optionally restrict **Event types** and choose whether to **Include synthetic test events** (leave unchecked in production; enable temporarily while testing with `Send a test webhook`).
3. Click **Save** and copy the generated Make webhook URL (`https://hook.<zone>.make.com/...`).
4. In the Peal web app, navigate to **Settings > Webhooks > Add endpoint**.
5. Paste the Make webhook URL, select the matching event types, and save the endpoint.
6. Verify delivery by running Peal's **Send a test webhook** module (with **Include synthetic test events** enabled on the trigger during testing).

### Webhook Verification Note (Make Platform Behavior)

Peal signs outbound webhook requests according to the **Standard Webhooks** specification (`webhook-id`, `webhook-timestamp`, and `webhook-signature: v1,<base64>`). Because Make's Custom App webhook runtime exposes a parsed JSON `body` object rather than the raw HTTP request bytes required for byte-exact HMAC-SHA256 verification, Peal's custom IML function `prepareWebhookEvent` enforces:

1. Required Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`) matched case-insensitively.
2. Timestamp freshness within a strict **±300 second** replay window against Make's `now`.
3. Valid Standard Webhooks signature structure (`v1,<base64>`).
4. Synthetic test-event filtering (`data.synthetic === true` dropped unless explicitly opted in).
5. Domain-level and user-selected event allowlist filtering.

---

## 5. Test Scenario Blueprints for Make App Review

All test scenarios use synthetic **Northstar Coffee Roasters** fixtures (`ws_northstar_01`, `northstar.coffee`, `prof_northstar_flagship`). **No real personal data, customer emails, live paid budgets, or secret keys appear in any scenario or execution log.**

> **Reviewer Reminder**: Re-run every scenario below immediately before submitting the Make App Review form (and after any requested revision) so recent execution logs remain inside Make's log retention window.

### Scenario A — Posts, Media, Reviews & Queues Lifecycle (17 modules)

Chains creation, inspection, updates, review workflows, media cleanup, and search branches cleanly:

1. **Upload media from a URL** (`uploadMediaFromUrl`) — Ingest synthetic Northstar roast hero image (`https://assets.northstar.coffee/roast-hero.jpg`, `image/jpeg`).
2. **Upload a media file** (`uploadMediaFile`) — Upload a small synthetic PNG buffer from a Make `Tools > Set variable` / `HTTP > Get a file` step (`northstar-bag.png`, `image/png`, < 1 MiB) exercising the 3-step reserve → presigned `PUT` → complete flow.
3. **Validate a post** (`validatePost`) — Validate synthetic Northstar launch copy ("Fresh autumn Ethiopian roast now brewing at Northstar Coffee Roasters.") for Bluesky/X targets.
4. **Create a post** (`createPost`) — Create draft post referencing the uploaded media asset ID and a synthetic Northstar social account.
5. **Get a post** (`getPost`) — Fetch the created post by `postId` to confirm `status: "draft"`.
6. **Update a post** (`updatePost`) — Update the post's title and caption (demonstrating read-merge-write preserving existing targets and stripping read-only fields).
7. **Submit a post for review** (`submitPostForReview`) — Move the post into `inReview`.
8. **Create a review batch** (`createReviewBatch`) — Create a client review batch titled `"Northstar Autumn Menu Launch"` containing the post ID.
9. **Revoke a review batch** (`revokeReviewBatch`) — Revoke the synthetic review batch permanently.
10. **Schedule a post** (`schedulePost`) — Schedule a non-YouTube post for a future UTC timestamp (`2027-01-15T15:00:00Z`, `America/New_York`).
11. **Retry a post target** (`retryPostTarget`) — Retry a designated failed target on a synthetic failed test post (`post_northstar_retry_fixture`, `tgt_1`).
12. **Cancel a post** (`cancelPost`) — Cancel the scheduled post permanently.
13. **Delete a media asset** (`deleteMediaAsset`) — Permanently delete the uploaded synthetic media asset from Step 1.
14. **Configure queue slots** (`configureQueueSlots`) — Set Northstar weekly queue slots (`America/New_York`, Monday `09:00` and Wednesday `14:00`).
15. **Router — Read/Search Branches** (each search/list module on its own terminal route to avoid multiplying downstream operations, with pagination demonstrated via `limit`):
    - Route 1: **Search posts** (`searchPosts`) — Filter by `status: "draft"`, `limit: 25`.
    - Route 2: **Search review batches** (`searchReviewBatches`) — Filter by `status: "revoked"`, `limit: 25`.
    - Route 3: **List queue slots** (`listQueueSlots`) — `limit: 25`.

### Scenario B — Profiles & Social Accounts Onboarding (9 modules)

1. **Create a profile** (`createProfile`) — Create synthetic profile `"Northstar Roastery East"` (`externalId: "northstar_east_01"`, `timeZone: "America/New_York"`, metadata `tier: "flagship"`).
2. **Get a profile** (`getProfile`) — Fetch the newly created profile by `profileId`.
3. **Create or update a profile** (`upsertProfile`) — Upsert `"northstar_east_01"` updating `displayName` to `"Northstar Roastery Flagship"` and metadata `region: "northeast"`.
4. **Create a connect session** (`createConnectSession`) — Create a hosted OAuth connect session for the profile (`platform: "linkedin"`).
5. **Get a connect session** (`getConnectSession`) — Read back the created connect session's status and `connectUrl`.
6. **Finalize a connect session** (`finalizeConnectSession`) — Complete a synthetic sandbox connect session selecting a target page (`selectedAccountIds: ["page_northstar_01"]`).
7. **Connect a Bluesky account** (`connectBlueskyAccount`) — Connect synthetic test Bluesky handle (`northstar-sandbox.bsky.social` with sandbox app password — sanitized in logs).
8. **Router — Search Branches** (terminal routes demonstrating pagination):
   - Route 1: **Search profiles** (`searchProfiles`) — `limit: 25` (demonstrating cursor pagination across profiles).
   - Route 2: **Search social accounts** (`searchSocialAccounts`) — Filter by `profileId`, `limit: 25`.

### Scenario C — Analytics, Paid Ads, Webhooks, Workspace & Universal Call (15 modules)

1. **Propose an ad change sheet** (`proposeAdChangeSheet`) — Submit a synthetic budget proposal (`adAccountId: "adacc_northstar_meta_us"`, `network: "meta"`, `kind: "updateBudget"`, `targetRef: "cmp_northstar_q2_launch"`, `field: "daily_budget"`, `currentValue: "100.00 USD"`, `proposedValue: "150.00 USD"`, `currency: "USD"`, `rationale: "Northstar seasonal espresso promo test"`) for human owner approval.
2. **Get an ad change sheet** (`getAdChangeSheet`) — Retrieve the created change sheet by `changeSheetId`.
3. **Get analytics delta** (`getAnalyticsDelta`) — Fetch incremental analytics changes from `since: 0`.
4. **Get workspace usage** (`getWorkspaceUsage`) — Inspect `ws_northstar_01` plan tier, connected accounts, and monthly post counters.
5. **Get workspace entitlements** (`getWorkspaceEntitlements`) — Inspect billing tier and X API spend guardrails.
6. **Send a test webhook** (`sendTestWebhook`) — Dispatch a synthetic `post.published` event to the configured test webhook endpoint.
7. **Replay a webhook delivery** (`replayWebhookDelivery`) — Re-queue a synthetic dead-letter delivery ID (`dlv_northstar_dlq_01`) on the test endpoint.
8. **Make an API call** (`makeApiCall`) — Execute `GET /v1/usage` to demonstrate host-locked universal API access.
9. **Router — Search/List Branches** (terminal routes demonstrating pagination):
   - Route 1: **Search organic account analytics** (`searchOrganicAccountAnalytics`) — `limit: 25`.
   - Route 2: **Search organic post analytics** (`searchOrganicPostAnalytics`) — `limit: 25`.
   - Route 3: **Search paid ad analytics** (`searchPaidAdAnalytics`) — `limit: 25`.
   - Route 4: **Search ad accounts** (`searchAdAccounts`) — `limit: 25`.
   - Route 5: **Search ad change sheets** (`searchAdChangeSheets`) — Filter by `status: "pendingApproval"`, `limit: 25`.
   - Route 6: **List webhook endpoints** (`listWebhookEndpoints`) — `limit: 25`.
   - Route 7: **List workspace members** (`listWorkspaceMembers`) — `limit: 25`.

### Scenario D — Polling & Instant Triggers (7 modules)

Because Make requires each trigger to be the first module of a scenario, create 7 minimal trigger scenarios (each triggered once with synthetic Northstar test data and terminated with a lightweight `Tools > Set variable` or `Get workspace usage` step):

1. **Scenario D1 — Watch events** (`watchEvents`): Manual webhook configured in Peal `Settings > Webhooks` (`Include synthetic test events: true`), triggered via `Send a test webhook` (`post.published`).
2. **Scenario D2 — Watch post events** (`watchPostEvents`): Triggered with synthetic `post.scheduled` delivery.
3. **Scenario D3 — Watch review events** (`watchReviewEvents`): Triggered with synthetic `review.batch_created` delivery.
4. **Scenario D4 — Watch social account events** (`watchConnectionEvents`): Triggered with synthetic `social_account.connected` delivery.
5. **Scenario D5 — Watch ad change events** (`watchAdChangeEvents`): Triggered with synthetic `ad_change.proposed` delivery.
6. **Scenario D6 — Watch new profiles** (`watchNewProfiles`): Polling trigger (`limit: 10`), run once after creating a synthetic Northstar profile.
7. **Scenario D7 — Watch analytics updates** (`watchAnalyticsDelta`): Polling trigger (`limit: 50`), run once to verify ascending `deltaSeq` cursor progression via `flattenAnalyticsDelta`.

### Scenario E — Intentional API Error Scenario (Required by Make App Review)

Make App Review explicitly requires a dedicated scenario that **intentionally produces an API error** in run history so reviewers can verify error handling and credential sanitization.

Configure a 1-module scenario using a valid Northstar connection and run it (expected outcome: **Error**, never evaluated as HTTP 200 success):

- **Primary Review Run (`404 Not Found` / Domain Rejection)**:
  - Module: **Get a profile** (`getProfile`) with `profileId: "prof_nonexistent_review_check"` (or **Make an API call** with `GET /v1/profiles/prof_nonexistent_review_check`).
  - Expected Make error output formatted via `formatPealError`:
    `[404] Profile "prof_nonexistent_review_check" was not found. (NOT_FOUND)`
- **Additional Error Verification Checks (verified in unit tests & optionally demonstrated)**:
  - **401 Unauthorized** (invalid API key during connection creation): returns `InvalidAccessTokenError` with `[401] ...` and `Authorization` header redacted in logs.
  - **422 Validation Error** (**Validate a post** or **Create a post** with empty `targets`): returns `[422] ...` with actionable validation message and zero raw credentials.

### Complete 48-Module Coverage Matrix

| # | Group | Module Name | Label | Covered In |
| --- | --- | --- | --- | --- |
| 1 | TRIGGERS | `watchEvents` | Watch events | Scenario D1 |
| 2 | TRIGGERS | `watchPostEvents` | Watch post events | Scenario D2 |
| 3 | TRIGGERS | `watchReviewEvents` | Watch review events | Scenario D3 |
| 4 | TRIGGERS | `watchConnectionEvents` | Watch social account events | Scenario D4 |
| 5 | TRIGGERS | `watchAdChangeEvents` | Watch ad change events | Scenario D5 |
| 6 | TRIGGERS | `watchNewProfiles` | Watch new profiles | Scenario D6 |
| 7 | TRIGGERS | `watchAnalyticsDelta` | Watch analytics updates | Scenario D7 |
| 8 | POSTS | `searchPosts` | Search posts | Scenario A (Route 1) |
| 9 | POSTS | `getPost` | Get a post | Scenario A (Step 5) |
| 10 | POSTS | `validatePost` | Validate a post | Scenario A (Step 3) |
| 11 | POSTS | `createPost` | Create a post | Scenario A (Step 4) |
| 12 | POSTS | `updatePost` | Update a post | Scenario A (Step 6) |
| 13 | POSTS | `schedulePost` | Schedule a post | Scenario A (Step 10) |
| 14 | POSTS | `submitPostForReview` | Submit a post for review | Scenario A (Step 7) |
| 15 | POSTS | `retryPostTarget` | Retry a post target | Scenario A (Step 11) |
| 16 | POSTS | `cancelPost` | Cancel a post | Scenario A (Step 12) |
| 17 | MEDIA | `uploadMediaFromUrl` | Upload media from a URL | Scenario A (Step 1) |
| 18 | MEDIA | `uploadMediaFile` | Upload a media file | Scenario A (Step 2) |
| 19 | MEDIA | `deleteMediaAsset` | Delete a media asset | Scenario A (Step 13) |
| 20 | PROFILES | `searchProfiles` | Search profiles | Scenario B (Route 1) |
| 21 | PROFILES | `getProfile` | Get a profile | Scenario B (Step 2) & Scenario E |
| 22 | PROFILES | `createProfile` | Create a profile | Scenario B (Step 1) |
| 23 | PROFILES | `upsertProfile` | Create or update a profile | Scenario B (Step 3) |
| 24 | SOCIAL ACCOUNTS | `searchSocialAccounts` | Search social accounts | Scenario B (Route 2) |
| 25 | SOCIAL ACCOUNTS | `getConnectSession` | Get a connect session | Scenario B (Step 5) |
| 26 | SOCIAL ACCOUNTS | `createConnectSession` | Create a connect session | Scenario B (Step 4) |
| 27 | SOCIAL ACCOUNTS | `connectBlueskyAccount` | Connect a Bluesky account | Scenario B (Step 7) |
| 28 | SOCIAL ACCOUNTS | `finalizeConnectSession` | Finalize a connect session | Scenario B (Step 6) |
| 29 | QUEUES | `listQueueSlots` | List queue slots | Scenario A (Route 3) |
| 30 | QUEUES | `configureQueueSlots` | Configure queue slots | Scenario A (Step 14) |
| 31 | REVIEWS | `searchReviewBatches` | Search review batches | Scenario A (Route 2) |
| 32 | REVIEWS | `createReviewBatch` | Create a review batch | Scenario A (Step 8) |
| 33 | REVIEWS | `revokeReviewBatch` | Revoke a review batch | Scenario A (Step 9) |
| 34 | ANALYTICS | `searchOrganicAccountAnalytics` | Search organic account analytics | Scenario C (Route 1) |
| 35 | ANALYTICS | `searchOrganicPostAnalytics` | Search organic post analytics | Scenario C (Route 2) |
| 36 | ANALYTICS | `searchPaidAdAnalytics` | Search paid ad analytics | Scenario C (Route 3) |
| 37 | ANALYTICS | `getAnalyticsDelta` | Get analytics delta | Scenario C (Step 3) |
| 38 | ADS | `searchAdAccounts` | Search ad accounts | Scenario C (Route 4) |
| 39 | ADS | `searchAdChangeSheets` | Search ad change sheets | Scenario C (Route 5) |
| 40 | ADS | `getAdChangeSheet` | Get an ad change sheet | Scenario C (Step 2) |
| 41 | ADS | `proposeAdChangeSheet` | Propose an ad change sheet | Scenario C (Step 1) |
| 42 | WEBHOOKS | `listWebhookEndpoints` | List webhook endpoints | Scenario C (Route 6) |
| 43 | WEBHOOKS | `sendTestWebhook` | Send a test webhook | Scenario C (Step 6) |
| 44 | WEBHOOKS | `replayWebhookDelivery` | Replay a webhook delivery | Scenario C (Step 7) |
| 45 | WORKSPACE | `listWorkspaceMembers` | List workspace members | Scenario C (Route 7) |
| 46 | WORKSPACE | `getWorkspaceUsage` | Get workspace usage | Scenario C (Step 4) |
| 47 | WORKSPACE | `getWorkspaceEntitlements` | Get workspace entitlements | Scenario C (Step 5) |
| 48 | OTHER | `makeApiCall` | Make an API call | Scenario C (Step 8) |

---

## 6. Make App Review Pre-Submission Checklist

### Automated / Repo-Verified Checks (Passing via `bun run verify`)

- [x] **Base & connections sanitization**: `request.headers.authorization`, OAuth codes/verifiers/tokens, and Bluesky `appPassword` are sanitized in `log.sanitize`.
- [x] **Base & connections error handling**: `formatPealError` formats all 5 Peal error envelopes, maps `401` to `InvalidAccessTokenError`, preserves `429` (`RateLimitError`) and `5xx` (`ConnectionError`), and redacts credentials.
- [x] **Production API domain**: Locked strictly to `https://api.peal.social` across Base, Connections, and `makeApiCall`.
- [x] **Connection validation**: Both `pealApiKey` and `pealOAuth2` validate against `GET /v1/usage`, store `workspaceId` + `planTier` metadata, and reject invalid credentials.
- [x] **Universal module**: `makeApiCall` ("Make an API call") implemented with host lock, `Additional scopes` info banner (≤ 256 chars), and `GET /v1/usage` URL hint.
- [x] **Module labels, descriptions & grouping**: 48 modules partitioned cleanly into 12 Make groups (`TRIGGERS` first, `OTHER` last, RCUD order inside each group), `List` (0 filters) vs `Search` (≥1 filter), `Create or update` (no "Upsert"), and `"This action cannot be undone."` on irreversible deletes/cancellations/revocations.
- [x] **Dates, limits & pagination**: All dates formatted/parsed via Make date types; optional non-advanced `limit` on Search/List modules; required static `limit` on Polling triggers; static `limit` (1–500) on all 8 RPCs; cursor/page pagination configured where supported.
- [x] **Icon**: `assets/icon.png` verified 512×512 RGBA PNG, transparent background with opaque dark-shade pixels, ≤ 500 kB.
- [x] **Zero human-only 403 traps**: Validated against `contracts/openapi.json` (0 errors, 0 warnings).

### Owner-Action Items Required Before Submission

- [ ] **Owner action — Enable custom IML functions on Make developer account**: Confirm custom IML functions are enabled on the Make organization/developer account before deploying the 8 functions under `app/functions/`.
- [ ] **Owner action — Deploy private `v1` app to Make**: Run `MAKE_API_KEY=... MAKE_ZONE=<zone>.make.com bun run sync:live` (after `bun run verify` and `bun run sync:dry-run`) and verify all 48 modules, 8 RPCs, 8 IML functions, 5 webhooks, 2 connections, icon, and 12 groups in Make's Custom Apps editor.
- [ ] **Owner action — Attach Alternative connection (`pealOAuth2`) to the 43 authenticated modules in Make UI**: Make API v2 `POST/PATCH /sdk/apps/{app}/{ver}/modules` does not accept `altConnection` (`sync:live` prints the exact `[MANUAL CHECKLIST]` of 43 modules). In Make's Custom Apps editor, set **Alternative connection** to the synced `Peal (OAuth 2.0)` connection on each of those 43 modules (all 8 RPCs are already bound via API).
- [ ] **Owner action — Configure OAuth 2.1 client credentials in Make Common Data**: Register Make's callback URL (`https://www.make.com/oauth/cb/app`) in Peal's OAuth 2.1 client registry and set `clientId` (and `clientSecret`, if confidential) in Make's private `pealOAuth2` Common Data tab (never commit secrets to Git).
- [ ] **Owner action — Provide legal, support & listing URLs**: Prepare the public **Privacy Policy URL**, **Support Email & Support URL**, **Author Name**, **Company Name (ISV)**, **Software Homepage** (`https://peal.social`), and **API Documentation URL** (`https://peal.social/docs`) for Make's **Review (New)** submission form.
- [ ] **Owner action — Provision synthetic Northstar test workspace**: Create a clean synthetic **Northstar Coffee Roasters** Peal workspace (and optional scoped reviewer test credentials if Make QA requests them) with zero real personal or sensitive data.
- [ ] **Owner action — Execute all Make App Review test scenarios**: Build and run Scenarios A, B, C, D1–D7 (all 48 modules) and Scenario E (intentional API error) in Make immediately prior to submission so fresh execution logs are available to reviewers.
- [ ] **Owner action — Submit `v1` for Make App Review**: In Make **Custom Apps > Peal > Review (New)**, click **Publish app** → **Prepare for review**, attach all test scenario links and the intentional error scenario link, select **Marketing / Social Media**, confirm **Rights and compliance**, and click **Submit for review**.
