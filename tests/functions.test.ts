import Ajv from "ajv";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { MAX_IML_FUNCTION_CHARS, runAllImlFunctionTests } from "../scripts/test-iml.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");

const EXPECTED_FUNCTIONS = [
  "buildCreatePostBody",
  "buildProfileMetadata",
  "buildValidatePostBody",
  "flattenAnalyticsDelta",
  "formatPealError",
  "mapEntriesToList",
  "mergePostForUpdate",
  "prepareWebhookEvent",
] as const;

type ImlCallable = (...args: unknown[]) => unknown;

function loadImlFunction(name: string): ImlCallable {
  const codePath = path.join(APP_DIR, "functions", name, "code.js");
  const source = readFileSync(codePath, "utf8");
  const sandbox: Record<string, unknown> = { Buffer };
  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: `${name}/code.js`, timeout: 5000 });
  const fn = sandbox[name];
  if (typeof fn !== "function") {
    throw new Error(`Expected function ${name} to be defined in ${codePath}`);
  }
  return fn as ImlCallable;
}

function createOpenApiValidator(): {
  readonly validateSchema: (schemaName: string, payload: unknown) => readonly string[];
} {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
    readonly components: { readonly schemas: Record<string, Record<string, unknown>> };
  };
  const ajv = new Ajv({ allErrors: true, strict: false, unicodeRegExp: false });
  ajv.addSchema(spec, "peal-openapi");

  return {
    validateSchema(schemaName: string, payload: unknown): readonly string[] {
      const validate = ajv.getSchema(`peal-openapi#/components/schemas/${schemaName}`);
      if (!validate) {
        throw new Error(`OpenAPI schema "${schemaName}" not found.`);
      }
      if (validate(payload)) return [];
      return (validate.errors ?? []).map(
        (err) => `${err.instancePath || "/"}: ${err.message ?? "invalid"} ${JSON.stringify(err.params)}`,
      );
    },
  };
}

describe("custom IML functions (app/functions/*)", () => {
  it("runs all 8 custom IML function test suites under Make runtime limits", () => {
    const summary = runAllImlFunctionTests(APP_DIR);
    expect(summary.results.map((r) => r.name)).toStrictEqual([...EXPECTED_FUNCTIONS]);
    expect(summary.totalErrors).toBe(0);
    expect(summary.totalFailed).toBe(0);
    expect(summary.totalPassed).toBeGreaterThanOrEqual(24);
    for (const r of summary.results) {
      expect(r.codeUnits).toBeLessThanOrEqual(MAX_IML_FUNCTION_CHARS);
      expect(r.passed).toBeGreaterThanOrEqual(2);
    }
  });

  const { validateSchema } = createOpenApiValidator();

  it("buildCreatePostBody output strictly matches OpenAPI CreatePostRequest (additionalProperties: false)", () => {
    const buildCreatePostBody = loadImlFunction("buildCreatePostBody");

    const payload = buildCreatePostBody(
      "ws_01",
      {
        title: "Product Announcement",
        commandId: "cmd_01",
        consistency: "strong",
        parts: [
          {
            text: "Introducing Peal for Make",
            media: [
              { mediaId: "med_01", altText: "Dashboard screenshot" },
              { mediaId: "med_02", altText: "" },
            ],
          },
          { text: "Thread follow-up" },
        ],
        targets: [
          {
            socialAccountId: "acc_ig_01",
            platform: "instagram",
            firstComment: "Read the docs!",
            options: {
              shareToFeed: false,
              thumbOffsetMs: 0,
              audioName: undefined,
            },
          },
          {
            targetId: "tgt_x_01",
            socialAccountId: "acc_x_01",
            platform: "x",
            overrideParts: [
              {
                text: "Short X version",
                media: [{ mediaId: "med_01", altText: "Screenshot" }],
              },
            ],
            options: {
              madeWithAi: false,
              paidPartnership: false,
            },
          },
          {
            socialAccountId: "acc_li_01",
            platform: "linkedin",
            options: {},
          },
        ],
      },
      "uuid-1234",
    );

    expect(validateSchema("CreatePostRequest", payload)).toStrictEqual([]);
  });

  it("mergePostForUpdate output strictly matches OpenAPI UpdatePostRequest and strips read-only target fields", () => {
    const mergePostForUpdate = loadImlFunction("mergePostForUpdate");

    const existingWorkspacePost = {
      partCount: 1,
      previewText: "Original post",
      publishedAt: null,
      revision: 1,
      scheduledAt: "2026-07-01T15:00:00.000Z",
      status: "scheduled",
      targetCount: 2,
      timeZone: "UTC",
      title: "Old internal title",
      parts: [{ text: "Original post", mediaIds: ["med_10"], altTextByMediaId: { med_10: "Cover" } }],
      targets: [
        {
          targetId: "tgt_1",
          socialAccountId: "acc_tt_1",
          platform: "tiktok",
          status: "failed",
          permalink: "https://example.com/post/1",
          failureReason: "Upstream timeout",
          liveVerification: { checkedAt: "2026-07-01T15:01:00.000Z" },
          options: {
            platform: "tiktok",
            disableComment: false,
            photoCoverIndex: 0,
          },
        },
        {
          targetId: "tgt_2",
          socialAccountId: "acc_bs_1",
          platform: "bluesky",
          status: "pending",
        },
      ],
    };

    // Erase title (Make null pill -> "") and reject idempotencyKey
    const erasedTitlePayload = mergePostForUpdate(existingWorkspacePost, "ws_01", {
      postId: "post_01",
      title: null,
      idempotencyKey: "must_be_ignored",
      consistency: "eventual",
    }) as { input: Record<string, unknown> };

    expect(validateSchema("UpdatePostRequest", erasedTitlePayload)).toStrictEqual([]);
    expect(erasedTitlePayload.input.title).toBe("");
    expect("idempotencyKey" in erasedTitlePayload.input).toBe(false);

    // Omit title (undefined -> omitted from input) and replace parts
    const updatedPartsPayload = mergePostForUpdate(existingWorkspacePost, "ws_01", {
      postId: "post_01",
      title: undefined,
      parts: [{ text: "Updated copy", mediaIds: [] }],
    }) as { input: Record<string, unknown> };

    expect(validateSchema("UpdatePostRequest", updatedPartsPayload)).toStrictEqual([]);
    expect("title" in updatedPartsPayload.input).toBe(false);
  });

  it("buildValidatePostBody output strictly matches OpenAPI ValidatePostRequest (zero forbidden keys)", () => {
    const buildValidatePostBody = loadImlFunction("buildValidatePostBody");

    const payload = buildValidatePostBody({
      workspaceId: "ws_should_strip",
      postId: "post_should_strip",
      title: "Strip me",
      idempotencyKey: "strip_me",
      parts: [
        {
          text: "Pre-flight check text",
          mediaIds: ["strip_me"],
          media: [
            {
              byteSize: 204800,
              contentType: "image/png",
              altText: "Diagram",
              width: 1200,
              height: 630,
              durationMs: 0,
            },
          ],
        },
      ],
      targets: [
        {
          platform: "instagram",
          socialAccountId: "acc_should_strip",
          options: {
            shareToFeed: false,
            thumbOffsetMs: 0,
          },
        },
        {
          targetId: "tgt_yt",
          platform: "youtube",
          options: {
            madeForKids: false,
            publicStatsViewable: true,
          },
        },
      ],
    });

    expect(validateSchema("ValidatePostRequest", payload)).toStrictEqual([]);
  });

  it("buildProfileMetadata integrates cleanly with OpenAPI CreateProfileRequest & UpsertProfileBody", () => {
    const buildProfileMetadata = loadImlFunction("buildProfileMetadata");

    const createdMetadata = buildProfileMetadata([
      { key: "segment", value: "agency" },
      { key: "zero", value: 0 },
      { key: "active", value: false },
      { key: "note", value: "" },
    ]);
    expect(
      validateSchema("CreateProfileRequest", {
        displayName: "Acme Client",
        externalId: "cust_001",
        timeZone: "America/New_York",
        metadata: createdMetadata,
      }),
    ).toStrictEqual([]);

    const erasedMetadata = buildProfileMetadata(null);
    expect(erasedMetadata).toStrictEqual({});
    expect(
      validateSchema("UpsertProfileBody", {
        displayName: "Acme Client",
        metadata: erasedMetadata,
      }),
    ).toStrictEqual([]);

    // Make Manifest 2.0 `erase` pill on an array parameter evaluates to `[]`
    const emptyArrayErasedMetadata = buildProfileMetadata([]);
    expect(emptyArrayErasedMetadata).toStrictEqual({});
    expect(
      validateSchema("UpsertProfileBody", {
        displayName: "Acme Client",
        metadata: emptyArrayErasedMetadata,
      }),
    ).toStrictEqual([]);

    const omittedMetadata = buildProfileMetadata(undefined);
    expect(omittedMetadata).toBeUndefined();
    expect(
      validateSchema("UpsertProfileBody", {
        displayName: "Acme Client",
      }),
    ).toStrictEqual([]);
  });

  it("flattenAnalyticsDelta accepts an OpenAPI-valid AnalyticsDeltaPage and preserves 0 vs null separation", () => {
    const flattenAnalyticsDelta = loadImlFunction("flattenAnalyticsDelta");

    const deltaPage = {
      cursor: "0",
      hasMore: true,
      nextCursor: "42",
      paidAdsIncluded: true,
      strictSeparationInvariant: "organic_and_paid_never_blended",
      organicAccounts: [
        {
          connectionId: "conn_1",
          deltaSeq: 42,
          followersCount: 0,
          followersDelta: null,
          impressions: null,
          isFinalized: true,
          organizationId: "ws_1",
          platform: "linkedin",
          profileId: null,
          profileViews: 0,
          reach: null,
          scope: "organic",
          snapshotDate: "2026-06-01",
          syncedAt: "2026-06-01T12:00:00.000Z",
          views: null,
          websiteClicks: 0,
        },
      ],
      organicPosts: [
        {
          avgWatchTimeMs: null,
          clicks: 0,
          comments: null,
          completionRate: null,
          connectionId: "conn_1",
          deltaSeq: 10,
          granularity: "day",
          impressions: 0,
          isFinalized: false,
          likes: 0,
          organizationId: "ws_1",
          platform: "linkedin",
          platformPostId: "urn_post_1",
          postId: "post_1",
          profileId: null,
          quotes: null,
          reach: null,
          saves: null,
          scope: "organic",
          shares: 0,
          snapshotDate: "2026-06-01",
          syncedAt: "2026-06-01T11:55:00.000Z",
          views: null,
          watchTimeMs: null,
        },
      ],
      paidAds: [
        {
          adAccountId: "ad_1",
          adId: null,
          adSetId: null,
          attributionWindow: "7d_click",
          campaignId: "camp_1",
          clicks: 0,
          conversionAction: "lead",
          conversionValueMinorUnits: null,
          conversions: 0,
          cpcMinorUnits: null,
          cpmMinorUnits: 0,
          ctr: null,
          currency: "USD",
          day: "2026-06-01",
          deltaSeq: 25,
          impressions: 250,
          isFinalized: true,
          linkedPostId: null,
          nativeBoostPostRef: null,
          network: "meta",
          organizationId: "ws_1",
          profileId: null,
          reach: null,
          roas: null,
          scope: "paid",
          spendMinorUnits: 0,
          syncedAt: "2026-06-01T11:58:00.000Z",
        },
      ],
    };

    expect(validateSchema("AnalyticsDeltaPage", deltaPage)).toStrictEqual([]);

    const flattened = flattenAnalyticsDelta(deltaPage) as readonly {
      readonly deltaSeq: number;
      readonly kind: string;
      readonly organicAccount: Record<string, unknown> | null;
      readonly organicPost: Record<string, unknown> | null;
      readonly paidAd: Record<string, unknown> | null;
    }[];

    expect(flattened.map((row) => [row.deltaSeq, row.kind])).toStrictEqual([
      [10, "organicPost"],
      [25, "paidAd"],
      [42, "organicAccount"],
    ]);
    expect(flattened[0]?.organicPost?.impressions).toBe(0);
    expect(flattened[0]?.organicPost?.reach).toBeNull();
    expect(flattened[1]?.paidAd?.spendMinorUnits).toBe(0);
    expect(flattened[1]?.paidAd?.roas).toBeNull();
    expect(flattened[2]?.organicAccount?.followersCount).toBe(0);
    expect(flattened[2]?.organicAccount?.followersDelta).toBeNull();
  });

  it("formatPealError handles OpenAPI-valid REST and Domain error envelopes", () => {
    const formatPealError = loadImlFunction("formatPealError");

    const restErr = {
      _tag: "ApiForbiddenError",
      error: {
        code: "FORBIDDEN_SCOPE",
        message: "Scope workspace:write is required",
        hint: "Re-authorize with workspace:write.",
        retryable: false,
      },
    };
    expect(validateSchema("ApiForbiddenErrorEncoded", restErr)).toStrictEqual([]);
    expect(formatPealError(403, restErr)).toBe(
      "[403] Scope workspace:write is required (FORBIDDEN_SCOPE). Hint: Re-authorize with workspace:write.",
    );

    const humanErr = {
      _tag: "HumanSessionRequired",
      action: "approve ad changes",
    };
    expect(validateSchema("HumanSessionRequiredEncoded", humanErr)).toStrictEqual([]);
    expect(formatPealError(403, humanErr)).toBe(
      "[403] Human session required to approve ad changes (HumanSessionRequired)",
    );
  });

  it("mapEntriesToList and prepareWebhookEvent handle realistic Peal view maps and Standard Webhooks deliveries", () => {
    const mapEntriesToList = loadImlFunction("mapEntriesToList");
    const prepareWebhookEvent = loadImlFunction("prepareWebhookEvent");

    const membersList = mapEntriesToList(
      { usr_b: "editor", usr_a: "owner" },
      "userId",
      null,
      "userId",
      "asc",
    );
    expect(membersList).toStrictEqual([
      { userId: "usr_a", role: "owner" },
      { userId: "usr_b", role: "editor" },
    ]);

    const nowIso = "2026-06-01T12:00:00.000Z";
    const ts = Math.floor(Date.parse(nowIso) / 1000);
    const event = prepareWebhookEvent(
      {
        "Webhook-Id": "wh_msg_1",
        "Webhook-Timestamp": String(ts),
        "Webhook-Signature": "v1,c2lnbmF0dXJl",
      },
      {
        event_id: "evt_1",
        type: "ad_change.proposed",
        timestamp: ts,
        data: { workspaceId: "ws_1", changeSheetId: "cs_1", synthetic: false },
      },
      ["ad_change.proposed", "ad_change.approved"],
      [],
      false,
      nowIso,
    );
    expect(event).toStrictEqual({
      webhookId: "wh_msg_1",
      eventId: "evt_1",
      type: "ad_change.proposed",
      timestamp: ts,
      occurredAt: nowIso,
      workspaceId: "ws_1",
      synthetic: false,
      data: { workspaceId: "ws_1", changeSheetId: "cs_1", synthetic: false },
    });
  });
});
