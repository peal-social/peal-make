<p align="center">
  <img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Peal for Make</h1>

<p align="center">
  The official <a href="https://peal.social">Peal</a> app for <a href="https://www.make.com">Make</a>. Publish social posts, get client approval, and read your results from a Make scenario.
</p>

<p align="center">
  <a href="https://github.com/peal-social/peal-make/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-make/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" /></a>
</p>

Peal connects your social and ad accounts to one workspace. With this app, a Make scenario can:

- **Publish** to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky: upload media, check a post against each network's rules, create it, and schedule it.
- **Ask for approval** by sending clients a review link.
- **Report** on accounts, posts, and Meta Ads and Google Ads campaigns.
- **Propose ad changes**, which wait for a person to approve them in Peal.
- **React** when a post goes live, a client answers, or an account needs reconnecting.

There are 48 modules in all, and each one is [listed below](#modules). The app works with Peal Cloud. If you self-host Peal, call your own server from Make's HTTP module instead.

## Install

The Peal app isn't in Make's public app directory, so searching for it in the scenario editor finds nothing until you add a private copy to your Make account. You do this once, with this repository.

You need a [Peal workspace](https://app.peal.social/onboarding/welcome), a Make account, Git, and [Bun](https://bun.sh) 1.4 or newer.

1. Ask [Make's support team](https://www.make.com/en/ticket) to turn on custom IML functions for your account. Make keeps them [off by default](https://developers.make.com/custom-apps-documentation/app-components/iml-functions), and this app needs them.
2. In Make, open your profile, go to the **API** tab, and [create a token](https://developers.make.com/api-documentation/authentication/create-authentication-token) with the `sdk-apps:read` and `sdk-apps:write` scopes.
3. Download the app and preview what will be uploaded. This step doesn't contact Make.

   ```bash
   git clone https://github.com/peal-social/peal-make.git
   cd peal-make
   bun install --frozen-lockfile
   bun run sync:dry-run
   ```

4. Upload it. `MAKE_ZONE` is the host in your Make address, such as `eu1.make.com` or `us2.make.com`.

   ```bash
   MAKE_API_KEY="<your-make-api-token>" MAKE_ZONE="eu1.make.com" bun run sync:live
   ```

5. In Make, create a scenario, add a **Peal** module, and save. Confirm the installation when Make asks, so [everyone in your organization](https://developers.make.com/custom-apps-documentation/create-your-first-app/app-visibility) can use the app.

The app stays private: the script never publishes it. To update your copy, pull the latest changes and run `bun run sync:live` again.

## Connect your workspace

Start with an API key. It works as soon as the app is uploaded.

1. In Peal, open **Settings > API Keys** and select **Create API key**. Only workspace owners can create keys.
2. Choose the scopes. `workspace:read` is always required, because Make uses it to check the key.

   | To do this | Add |
   | --- | --- |
   | Read posts, accounts, reviews, and organic analytics | `workspace:read` |
   | Create and edit posts, upload media, manage profiles, queues, and reviews | `workspace:write` |
   | Schedule posts and retry failed ones | `workspace:publish` |
   | Read ad accounts, ad results, and ad changes | `ads:read` |
   | Propose ad changes | `ads:propose` |

3. Copy the key, which starts with `peal_sk_`. Peal shows it once.
4. In Make, open any Peal module, add a **Peal (API key)** connection, and paste the key.

<details>
<summary>Sign in with OAuth instead</summary>

A copy you upload yourself has no OAuth client, so you add your own:

1. In Peal, open **Settings > OAuth**, select **Register app**, choose the scopes your scenarios need (always include `workspace:read`), and use this redirect URI:

   ```text
   https://www.make.com/oauth/cb/app
   ```

2. In Make's custom app editor, set **Alternative connection** to **Peal (OAuth 2.0)** on each module where you want it. `sync:live` ends with the list of the 43 modules that accept it.
3. In a scenario, add a **Peal (OAuth 2.0)** connection and select **Show advanced settings**. Enter your **Client ID**, and your **Client secret** if the app has one.
4. Under **Additional scopes**, list what your scenario needs beyond `workspace:read`, then save and approve the request in Peal.

An app registered in **Settings > OAuth** works in that workspace only.

</details>

## Build your first scenario

This one uploads a photo and schedules a post for Northstar Coffee.

1. **Upload media from a URL**: enter a public HTTPS address and a file name, such as `autumn-roast.jpg`. It returns a `mediaId`.
2. **Create a post**: write the text in **Parts**, add the `mediaId`, and choose your LinkedIn and Bluesky accounts in **Targets**. It returns a `postId`. The post is a draft.
3. **Schedule a post**: map the `postId`, then set the date and the time zone.

Run it once and open the post in Peal to check it. To catch text or media problems before anything is created, add **Validate a post** before step 2.

To send results to a spreadsheet or database, start a scenario with **Watch analytics updates**. Each run returns the rows that changed since the last one.

## Start a scenario from a Peal event

The five instant triggers use a webhook. Peal lets only a signed-in owner add webhooks, so you paste the address yourself:

1. In Make, add an instant trigger such as **Watch post events** and create a webhook. Choose the event types, or leave them empty to accept all of that trigger's events. Copy the address.
2. In Peal, open **Settings > Webhooks** and select **Create webhook**. Paste the address and choose the same events.

| Trigger | Starts when |
| --- | --- |
| **Watch post events** | A post is scheduled, published, partly published, failed, unconfirmed, or finished |
| **Watch review events** | A review link is created or a client answers |
| **Watch social account events** | An account is connected, disconnected, or needs reconnecting |
| **Watch ad change events** | An ad change is proposed, updated, approved, rejected, verified, failed, or rolled back |
| **Watch events** | Any of the above happens, media is ready, or analytics are synced |

Make doesn't give apps the raw request body, so the app can't verify Peal's webhook signature. It checks that the signature headers are present and well formed, and that the event is less than five minutes old. Keep the webhook address private. The [security policy](SECURITY.md#security-design-notes) has the details, and the [webhook docs](https://peal.social/docs/developers/webhooks/) list every event and its fields.

## Modules

<details>
<summary>All 48 modules, with the scopes they use</summary>

| Group | Module | ID | Type | Scopes |
| --- | --- | --- | --- | --- |
| Triggers | Watch events | `watchEvents` | Instant trigger | None |
|  | Watch post events | `watchPostEvents` | Instant trigger | None |
|  | Watch review events | `watchReviewEvents` | Instant trigger | None |
|  | Watch social account events | `watchConnectionEvents` | Instant trigger | None |
|  | Watch ad change events | `watchAdChangeEvents` | Instant trigger | None |
|  | Watch new profiles | `watchNewProfiles` | Polling trigger | `workspace:read` |
|  | Watch analytics updates | `watchAnalyticsDelta` | Polling trigger | `workspace:read` |
| Posts | Search posts | `searchPosts` | Search | `workspace:read` |
|  | Get a post | `getPost` | Action | `workspace:read` |
|  | Validate a post | `validatePost` | Action | `workspace:read` |
|  | Create a post | `createPost` | Action | `workspace:write`, `workspace:read` |
|  | Update a post | `updatePost` | Action | `workspace:write`, `workspace:read` |
|  | Schedule a post | `schedulePost` | Action | `workspace:publish`, `workspace:read` |
|  | Submit a post for review | `submitPostForReview` | Action | `workspace:write`, `workspace:read` |
|  | Retry a post target | `retryPostTarget` | Action | `workspace:publish`, `workspace:read` |
|  | Cancel a post | `cancelPost` | Action | `workspace:write`, `workspace:read` |
| Media | Upload media from a URL | `uploadMediaFromUrl` | Action | `workspace:write`, `workspace:read` |
|  | Upload a media file | `uploadMediaFile` | Action | `workspace:write`, `workspace:read` |
|  | Delete a media asset | `deleteMediaAsset` | Action | `workspace:write` |
| Profiles | Search profiles | `searchProfiles` | Search | `workspace:read` |
|  | Get a profile | `getProfile` | Action | `workspace:read` |
|  | Create a profile | `createProfile` | Action | `workspace:write` |
|  | Create or update a profile | `upsertProfile` | Action | `workspace:write` |
| Social accounts | Search social accounts | `searchSocialAccounts` | Search | `workspace:read` |
|  | Get a connect session | `getConnectSession` | Action | `workspace:read` |
|  | Create a connect session | `createConnectSession` | Action | `workspace:write`, `workspace:read` |
|  | Connect a Bluesky account | `connectBlueskyAccount` | Action | `workspace:write`, `workspace:read` |
|  | Finalize a connect session | `finalizeConnectSession` | Action | `workspace:write` |
| Queues | List queue slots | `listQueueSlots` | Search | `workspace:read` |
|  | Configure queue slots | `configureQueueSlots` | Action | `workspace:write` |
| Reviews | Search review batches | `searchReviewBatches` | Search | `workspace:read` |
|  | Create a review batch | `createReviewBatch` | Action | `workspace:write`, `workspace:read` |
|  | Revoke a review batch | `revokeReviewBatch` | Action | `workspace:write`, `workspace:read` |
| Analytics | Search organic account analytics | `searchOrganicAccountAnalytics` | Search | `workspace:read` |
|  | Search organic post analytics | `searchOrganicPostAnalytics` | Search | `workspace:read` |
|  | Search paid ad analytics | `searchPaidAdAnalytics` | Search | `ads:read`, `workspace:read` |
|  | Get analytics delta | `getAnalyticsDelta` | Action | `workspace:read` |
| Ads | Search ad accounts | `searchAdAccounts` | Search | `ads:read` |
|  | Search ad change sheets | `searchAdChangeSheets` | Search | `ads:read` |
|  | Get an ad change sheet | `getAdChangeSheet` | Action | `ads:read` |
|  | Propose an ad change sheet | `proposeAdChangeSheet` | Action | `ads:propose`, `ads:read` |
| Webhooks | List webhook endpoints | `listWebhookEndpoints` | Search | `workspace:write` |
|  | Send a test webhook | `sendTestWebhook` | Action | `workspace:write` |
|  | Replay a webhook delivery | `replayWebhookDelivery` | Action | `workspace:write` |
| Workspace | List workspace members | `listWorkspaceMembers` | Search | `workspace:read` |
|  | Get workspace usage | `getWorkspaceUsage` | Action | `workspace:read` |
|  | Get workspace entitlements | `getWorkspaceEntitlements` | Action | `workspace:read` |
| Other | Make an API call | `makeApiCall` | Universal | `workspace:read` |

</details>

**Make an API call** reaches any other endpoint under `https://api.peal.social`. See the [API reference](https://peal.social/docs/api-reference/).

### What still needs a person

These happen in the Peal app, whatever scopes your connection has:

- Approving posts, and approving, rejecting, or rolling back ad changes
- Scheduling a YouTube post, or a TikTok post that publishes directly, that nobody has approved
- Adding or removing webhooks, API keys, and members
- Billing

## Troubleshooting

**The connection fails.** Check that the key is still active in **Settings > API Keys** and has `workspace:read`.

**A module returns `403`.** `HUMAN_SESSION_REQUIRED` or `HumanSessionRequired` means the action [needs a person](#what-still-needs-a-person). Otherwise the connection lacks a scope: check the [module list](#modules), then create a key with the right scopes or edit **Additional scopes** on the OAuth connection.

**A file is too large.** **Upload a media file** takes up to 90 MiB and **Upload media from a URL** up to 100 MiB. Images can be up to 50 MiB either way. For larger videos, [upload through the API](https://peal.social/docs/developers/upload-media/).

**A scheduled post went back to draft.** **Update a post** does this to scheduled and approved posts. Schedule the post again afterwards.

**Test events don't start the scenario.** The triggers ignore them by default. Turn on **Include synthetic test events** in the webhook's advanced settings while you test.

**Search organic post analytics reports `[202]`.** Peal is still loading older results for the account. Run the scenario again later.

**Paid ad rows are missing from an analytics update.** Add `ads:read` to the connection.

## Links

- [Make guide in the Peal docs](https://peal.social/docs/developers/make/)
- [API keys and scopes](https://peal.social/docs/developers/authentication/)
- [Changelog](CHANGELOG.md)
- [Report a bug or ask for a feature](https://github.com/peal-social/peal-make/issues)
- [Discord](https://discord.gg/VBZ5pPT9ss)

## Contributing

Run `bun run verify` before you open a pull request. [CONTRIBUTING.md](CONTRIBUTING.md) explains the checks and the rules for Make components, and [MARKETPLACE.md](MARKETPLACE.md) has the test scenarios and the Make App Review checklist. Each module's definition, including the endpoint it calls, is in `app/modules/<ID>`.

## Security

Report vulnerabilities to [security@peal.social](mailto:security@peal.social), not in a public issue. See [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE). See also [NOTICE](NOTICE).
