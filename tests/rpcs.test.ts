import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");

const EXPECTED_RPCS = [
  {
    name: "rpcListSocialAccounts",
    label: "List social accounts",
    openApiPath: "/v1/WorkspaceConnections/{key}",
    limit: 500,
    hasParameters: false,
  },
  {
    name: "rpcListProfiles",
    label: "List profiles",
    openApiPath: "/v1/profiles",
    limit: 300,
    hasParameters: false,
  },
  {
    name: "rpcListPosts",
    label: "List posts",
    openApiPath: "/v1/WorkspacePosts/{key}",
    limit: 500,
    hasParameters: false,
  },
  {
    name: "rpcListPostTargets",
    label: "List post targets",
    openApiPath: "/v1/WorkspacePosts/{key}",
    limit: 100,
    hasParameters: true,
  },
  {
    name: "rpcListReviewBatches",
    label: "List review batches",
    openApiPath: "/v1/WorkspaceReviews/{key}",
    limit: 200,
    hasParameters: false,
  },
  {
    name: "rpcListAdAccounts",
    label: "List ad accounts",
    openApiPath: "/v1/WorkspaceAds/{key}",
    limit: 100,
    hasParameters: false,
  },
  {
    name: "rpcListAdChangeSheets",
    label: "List ad change sheets",
    openApiPath: "/v1/WorkspaceAds/{key}",
    limit: 100,
    hasParameters: false,
  },
  {
    name: "rpcListWebhookEndpoints",
    label: "List webhook endpoints",
    openApiPath: "/v1/WorkspaceWebhooks/{key}",
    limit: 100,
    hasParameters: false,
  },
] as const;

interface RpcMetadata {
  readonly name: string;
  readonly label: string;
  readonly connection: string;
  readonly altConnection: string;
}

interface RpcApi {
  readonly url: string;
  readonly method: string;
  readonly qs?: Record<string, string | number>;
  readonly pagination?: {
    readonly qs?: Record<string, string | number>;
    readonly condition: string;
  };
  readonly response: {
    readonly limit: number;
    readonly iterate: string;
    readonly output: {
      readonly label: string;
      readonly value: string;
    };
  };
}

interface RpcParameter {
  readonly name: string;
  readonly type: string;
  readonly label: string;
  readonly required?: boolean;
}

interface OpenApiSchema {
  readonly $ref?: string;
  readonly type?: string;
  readonly properties?: Record<string, OpenApiSchema>;
  readonly additionalProperties?: boolean | OpenApiSchema;
  readonly items?: OpenApiSchema;
  readonly anyOf?: readonly OpenApiSchema[];
}

interface OpenApiOperation {
  readonly parameters?: readonly {
    readonly name: string;
    readonly in: string;
  }[];
  readonly responses?: Record<
    string,
    {
      readonly content?: {
        readonly "application/json"?: {
          readonly schema?: OpenApiSchema;
        };
      };
    }
  >;
}

interface OpenApiDocument {
  readonly paths: Record<string, Record<string, OpenApiOperation>>;
  readonly components?: Record<string, unknown>;
}

interface ImlContext {
  readonly connection?: Record<string, unknown>;
  readonly parameters?: Record<string, unknown>;
  readonly body?: unknown;
  readonly item?: unknown;
  readonly pagination?: { readonly page: number };
}

function readRpcJson<T>(rpcName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "rpcs", rpcName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

function resolveSchemaRef(doc: OpenApiDocument, schema: OpenApiSchema): OpenApiSchema {
  let current: OpenApiSchema = schema;
  const seen = new Set<string>();
  while (current.$ref) {
    if (seen.has(current.$ref)) {
      throw new Error(`Circular OpenAPI $ref: ${current.$ref}`);
    }
    seen.add(current.$ref);
    const parts = current.$ref.replace(/^#\//u, "").split("/");
    let cursor: unknown = doc;
    for (const part of parts) {
      if (typeof cursor !== "object" || cursor === null || !(part in cursor)) {
        throw new Error(`Unresolvable OpenAPI $ref: ${current.$ref}`);
      }
      cursor = (cursor as Record<string, unknown>)[part];
    }
    current = cursor as OpenApiSchema;
  }
  if (current.anyOf) {
    const nonNull = current.anyOf
      .map((branch) => resolveSchemaRef(doc, branch))
      .filter((branch) => branch.type !== "null");
    if (nonNull.length === 1 && nonNull[0]) {
      return nonNull[0];
    }
  }
  return current;
}

function resolveSchemaPath(
  doc: OpenApiDocument,
  rootSchema: OpenApiSchema,
  segments: readonly string[],
): OpenApiSchema {
  let current = resolveSchemaRef(doc, rootSchema);
  for (const segment of segments) {
    if (current.properties && segment in current.properties) {
      const next = current.properties[segment];
      if (!next) {
        throw new Error(`Missing schema property "${segment}"`);
      }
      current = resolveSchemaRef(doc, next);
      continue;
    }
    if (
      current.additionalProperties &&
      typeof current.additionalProperties === "object"
    ) {
      current = resolveSchemaRef(doc, current.additionalProperties);
      continue;
    }
    throw new Error(
      `Property "${segment}" does not exist on OpenAPI schema (available properties: ${Object.keys(current.properties ?? {}).join(", ") || "none"})`,
    );
  }
  return current;
}

function getValueByDotPath(obj: unknown, dotPath: string): unknown {
  if (obj === null || obj === undefined || typeof obj !== "object") return undefined;
  let current: unknown = obj;
  for (const segment of dotPath.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 1 || idx > current.length) return undefined;
      current = current[idx - 1];
      continue;
    }
    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Evaluates Make.com built-in IML expressions used by dynamic RPCs.
 * Supports whole-expression `{{...}}` and string interpolation using Make's
 * verified built-in functions (`if`, `ifempty`, `toArray`, `get`, `substring`,
 * `length`) and keywords (`emptyarray`).
 */
function evalIml(template: string, ctx: ImlContext): unknown {
  const sandbox = {
    connection: ctx.connection ?? {},
    parameters: ctx.parameters ?? {},
    body: ctx.body,
    item: ctx.item,
    pagination: ctx.pagination ?? { page: 1 },
    emptyarray: [] as unknown[],
    imlIf: (cond: unknown, thenVal: unknown, elseVal: unknown): unknown =>
      Boolean(cond) ? thenVal : elseVal,
    ifempty: (val: unknown, fallback: unknown): unknown => {
      if (val === undefined || val === null || val === "") return fallback;
      if (Array.isArray(val) && val.length === 0) return fallback;
      return val;
    },
    toArray: (collection: unknown): { readonly key: string; readonly value: unknown }[] => {
      if (collection === null || collection === undefined || typeof collection !== "object") {
        return [];
      }
      return Object.entries(collection as Record<string, unknown>).map(([key, value]) => ({
        key,
        value,
      }));
    },
    get: (source: unknown, dotPath: string): unknown => getValueByDotPath(source, String(dotPath)),
    substring: (str: unknown, start: number, end?: number): string =>
      String(str ?? "").substring(start, end),
    length: (val: unknown): number => {
      if (Array.isArray(val) || typeof val === "string") return val.length;
      if (Buffer.isBuffer(val)) return val.byteLength;
      return 0;
    },
  };

  const evalSingleExpr = (expr: string): unknown => {
    const jsExpr = expr.replace(/\bif\s*\(/gu, "imlIf(");
    return vm.runInNewContext(`(${jsExpr})`, sandbox, { timeout: 250 });
  };

  const wholeMatch = /^\{\{([\s\S]+)\}\}$/u.exec(template);
  if (wholeMatch?.[1] && !wholeMatch[1].includes("{{")) {
    return evalSingleExpr(wholeMatch[1]);
  }

  return template.replace(/\{\{([\s\S]+?)\}\}/gu, (_full, inner: string) => {
    const val = evalSingleExpr(inner);
    return val === undefined || val === null ? "" : String(val);
  });
}

function runRpcResponse(
  api: RpcApi,
  body: unknown,
  parameters: Record<string, unknown> = {},
): readonly { readonly label: string; readonly value: string }[] {
  const iterated = evalIml(api.response.iterate, { body, parameters });
  expect(Array.isArray(iterated)).toBe(true);
  const items = (iterated as unknown[]).slice(0, api.response.limit);
  return items.map((item) => ({
    label: String(evalIml(api.response.output.label, { body, parameters, item })),
    value: String(evalIml(api.response.output.value, { body, parameters, item })),
  }));
}

describe("Dynamic RPCs (PR #4)", () => {
  it("validates all 8 RPCs cleanly with 0 errors and 0 warnings and registers them in sync plan", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    const rpcWarnings = report.warnings.filter((w) => w.file.startsWith("app/rpcs/"));
    expect(rpcWarnings).toStrictEqual([]);
    // 2 connection /v1/usage calls + 8 RPC calls = 10 OpenAPI calls checked
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(10);

    const plan = buildSyncPlan(REPO_ROOT);
    const expectedNames = EXPECTED_RPCS.map((r) => r.name).sort();
    expect(plan.rpcs).toStrictEqual(expectedNames);
  });

  it("binds both pealApiKey and pealOAuth2 identically and declares static limits 1..500 on every RPC", () => {
    for (const spec of EXPECTED_RPCS) {
      const meta = readRpcJson<RpcMetadata>(spec.name, "metadata.json");
      const api = readRpcJson<RpcApi>(spec.name, "api.imljson");
      const params = readRpcJson<readonly RpcParameter[]>(spec.name, "parameters.imljson");
      const rawApi = readFileSync(path.join(APP_DIR, "rpcs", spec.name, "api.imljson"), "utf8");

      expect(meta).toStrictEqual({
        name: spec.name,
        label: spec.label,
        connection: "pealApiKey",
        altConnection: "pealOAuth2",
      });

      expect(api.method).toBe("GET");
      expect(api.url.startsWith("/v1/")).toBe(true);
      expect(api.response.limit).toBe(spec.limit);
      expect(api.response.limit).toBeGreaterThanOrEqual(1);
      expect(api.response.limit).toBeLessThanOrEqual(500);

      // Guard against non-existent Make IML keywords
      expect(rawApi).not.toContain("emptyobject");

      if (spec.hasParameters) {
        expect(params).toStrictEqual([
          {
            name: "postId",
            type: "text",
            label: "Post ID",
            required: true,
          },
        ]);
      } else {
        expect(params).toStrictEqual([]);
      }
    }
  });

  it("verifies every body.*, item.*, and qs.* field referenced across all 8 RPCs exists in contracts/openapi.json", () => {
    const openApi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;

    for (const spec of EXPECTED_RPCS) {
      const op = openApi.paths[spec.openApiPath]?.get;
      expect(op, `Missing OpenAPI GET ${spec.openApiPath}`).toBeDefined();
      const raw200Schema = op?.responses?.["200"]?.content?.["application/json"]?.schema;
      expect(raw200Schema, `Missing 200 JSON schema for ${spec.openApiPath}`).toBeDefined();
      if (!op || !raw200Schema) continue;

      const bodySchema = resolveSchemaRef(openApi, raw200Schema);
      const api = readRpcJson<RpcApi>(spec.name, "api.imljson");

      // 1. Verify all static and pagination query string keys exist in OpenAPI query parameters
      const allowedQueryParams = new Set(
        (op.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name),
      );
      for (const qsKey of Object.keys(api.qs ?? {})) {
        expect(
          allowedQueryParams.has(qsKey),
          `${spec.name}: qs.${qsKey} missing from OpenAPI GET ${spec.openApiPath}`,
        ).toBe(true);
      }
      for (const qsKey of Object.keys(api.pagination?.qs ?? {})) {
        expect(
          allowedQueryParams.has(qsKey),
          `${spec.name}: pagination.qs.${qsKey} missing from OpenAPI GET ${spec.openApiPath}`,
        ).toBe(true);
      }

      // 2. Verify every `body.<fieldPath>` and `get(body, '<fieldPath>')` reference exists in OpenAPI
      const allExpressions = [
        api.response.iterate,
        api.response.output.label,
        api.response.output.value,
        api.pagination?.condition ?? "",
        ...Object.values(api.pagination?.qs ?? {}).map(String),
      ].join("\n");

      const bodyFieldRefs = new Set<string>();
      for (const match of allExpressions.matchAll(/\bbody\.([A-Za-z0-9_.]+)/gu)) {
        if (match[1]) bodyFieldRefs.add(match[1]);
      }
      for (const match of allExpressions.matchAll(/\bget\(\s*body\s*,\s*'([A-Za-z0-9_.]+)'\s*\)/gu)) {
        if (match[1]) bodyFieldRefs.add(match[1]);
      }
      for (const match of allExpressions.matchAll(
        /\bget\(\s*body\s*,\s*'([A-Za-z0-9_]+)\.'\s*\+\s*parameters\.[A-Za-z0-9_]+\s*\+\s*'\.([A-Za-z0-9_]+)'\s*\)/gu,
      )) {
        if (match[1] && match[2]) bodyFieldRefs.add(`${match[1]}.<key>.${match[2]}`);
      }
      expect(
        bodyFieldRefs.size,
        `${spec.name} should reference at least one body field`,
      ).toBeGreaterThan(0);
      for (const ref of bodyFieldRefs) {
        expect(
          () => resolveSchemaPath(openApi, bodySchema, ref.split(".")),
          `${spec.name}: body.${ref} must exist in OpenAPI ${spec.openApiPath}`,
        ).not.toThrow();
      }

      // 3. Determine the exact OpenAPI schema of `item` produced by `response.iterate`
      let itemSchema: OpenApiSchema;
      const toArrayMatch = /toArray\(get\(\s*body\s*,\s*'([A-Za-z0-9_.]+)'\s*\)\)/u.exec(
        api.response.iterate,
      );
      const getTargetsMatch =
        /get\(\s*body\s*,\s*'([A-Za-z0-9_]+)\.'\s*\+\s*parameters\.postId\s*\+\s*'\.([A-Za-z0-9_]+)'\s*\)/u.exec(
          api.response.iterate,
        );

      if (toArrayMatch?.[1]) {
        // toArray(Record<string, V>) produces { key: string, value: V }
        const mapSchema = resolveSchemaPath(openApi, bodySchema, toArrayMatch[1].split("."));
        expect(
          typeof mapSchema.additionalProperties === "object" &&
            mapSchema.additionalProperties !== null,
          `${spec.name}: body.${toArrayMatch[1]} must be a Record/map in OpenAPI`,
        ).toBe(true);
        const valueSchema = resolveSchemaRef(
          openApi,
          mapSchema.additionalProperties as OpenApiSchema,
        );
        itemSchema = {
          type: "object",
          properties: {
            key: { type: "string" },
            value: valueSchema,
          },
        };
      } else if (getTargetsMatch?.[1] && getTargetsMatch[2]) {
        // get(body, 'posts.' + parameters.postId + '.targets') produces PostSummary.targets[] items
        const postsMapSchema = resolveSchemaPath(openApi, bodySchema, [getTargetsMatch[1]]);
        const postValueSchema = resolveSchemaRef(
          openApi,
          postsMapSchema.additionalProperties as OpenApiSchema,
        );
        const arraySchema = resolveSchemaPath(openApi, postValueSchema, [getTargetsMatch[2]]);
        expect(arraySchema.type).toBe("array");
        expect(arraySchema.items).toBeDefined();
        itemSchema = resolveSchemaRef(openApi, arraySchema.items as OpenApiSchema);
      } else {
        // Direct array iterate (e.g. get(body, 'data'))
        const arrayFieldMatch = /\bget\(\s*body\s*,\s*'([A-Za-z0-9_.]+)'\s*\)/u.exec(
          api.response.iterate,
        );
        expect(arrayFieldMatch?.[1]).toBeDefined();
        const arraySchema = resolveSchemaPath(
          openApi,
          bodySchema,
          (arrayFieldMatch?.[1] ?? "").split("."),
        );
        expect(arraySchema.type).toBe("array");
        expect(arraySchema.items).toBeDefined();
        itemSchema = resolveSchemaRef(openApi, arraySchema.items as OpenApiSchema);
      }

      // 4. Verify every `item.<fieldPath>` referenced in output.label / output.value exists on itemSchema
      const outputExpressions = `${api.response.output.label}\n${api.response.output.value}`;
      const itemFieldRefs = new Set<string>();
      for (const match of outputExpressions.matchAll(/\bitem\.([A-Za-z0-9_.]+)/gu)) {
        if (match[1]) itemFieldRefs.add(match[1]);
      }
      expect(itemFieldRefs.size, `${spec.name} should reference item fields`).toBeGreaterThan(0);
      for (const ref of itemFieldRefs) {
        expect(
          () => resolveSchemaPath(openApi, itemSchema, ref.split(".")),
          `${spec.name}: item.${ref} must exist in OpenAPI ${spec.openApiPath}`,
        ).not.toThrow();
      }
    }
  });

  it("evaluates all 7 Workspace* map RPCs cleanly for populated, empty, and null responses (KILL-4)", () => {
    // 1. rpcListSocialAccounts
    const socialApi = readRpcJson<RpcApi>("rpcListSocialAccounts", "api.imljson");
    expect(
      runRpcResponse(socialApi, {
        connectLinks: {},
        connections: {
          sa_li_1: {
            displayName: "Northstar Labs",
            handle: "@northstar",
            platform: "linkedin",
            status: "active",
            tokenExpiresAt: null,
            xAnalyticsOptIn: false,
          },
          sa_x_2: {
            displayName: "Northstar Support",
            handle: "",
            platform: "x",
            status: "needsReconnect",
            tokenExpiresAt: null,
            xAnalyticsOptIn: true,
          },
        },
      }),
    ).toStrictEqual([
      { label: "@northstar (linkedin) — active", value: "sa_li_1" },
      { label: "Northstar Support (x) — needsReconnect", value: "sa_x_2" },
    ]);
    expect(runRpcResponse(socialApi, null)).toStrictEqual([]);
    expect(runRpcResponse(socialApi, { connectLinks: {}, connections: {} })).toStrictEqual([]);

    // 2. rpcListPosts
    const postsApi = readRpcJson<RpcApi>("rpcListPosts", "api.imljson");
    const longPreview =
      "A very long synthetic preview text exceeding sixty characters to verify truncation works cleanly.";
    expect(
      runRpcResponse(postsApi, {
        posts: {
          post_titled: {
            title: "Q4 Launch",
            previewText: "Ignored because title exists",
            status: "scheduled",
            partCount: 1,
            targetCount: 1,
            scheduledAt: "2027-01-12T09:00:00.000Z",
          },
          post_untitled: {
            previewText: longPreview,
            status: "draft",
            partCount: 1,
            targetCount: 1,
            scheduledAt: null,
          },
          post_blank: {
            title: "",
            previewText: "",
            status: "failed",
            partCount: 1,
            targetCount: 1,
            scheduledAt: null,
          },
        },
      }),
    ).toStrictEqual([
      { label: "Q4 Launch [scheduled]", value: "post_titled" },
      { label: `${longPreview.substring(0, 60)} [draft]`, value: "post_untitled" },
      { label: "post_blank [failed]", value: "post_blank" },
    ]);
    expect(runRpcResponse(postsApi, null)).toStrictEqual([]);

    // 3. rpcListPostTargets (dependent nested RPC filtered by parameters.postId)
    const targetsApi = readRpcJson<RpcApi>("rpcListPostTargets", "api.imljson");
    const postsBody = {
      posts: {
        post_alpha: {
          previewText: "Hello",
          status: "partialFailure",
          partCount: 1,
          targetCount: 2,
          scheduledAt: null,
          targets: [
            {
              targetId: "tgt_1",
              socialAccountId: "sa_li_1",
              platform: "linkedin",
              status: "failed",
            },
            {
              targetId: "tgt_2",
              socialAccountId: "sa_x_2",
              platform: "x",
            },
          ],
        },
        post_no_targets: {
          previewText: "No targets",
          status: "draft",
          partCount: 1,
          targetCount: 0,
          scheduledAt: null,
        },
      },
    };
    expect(runRpcResponse(targetsApi, postsBody, { postId: "post_alpha" })).toStrictEqual([
      { label: "linkedin — tgt_1 [failed]", value: "tgt_1" },
      { label: "x — tgt_2", value: "tgt_2" },
    ]);
    expect(runRpcResponse(targetsApi, postsBody, { postId: "post_missing" })).toStrictEqual([]);
    expect(runRpcResponse(targetsApi, postsBody, { postId: "post_no_targets" })).toStrictEqual([]);
    expect(runRpcResponse(targetsApi, postsBody, {})).toStrictEqual([]);
    expect(runRpcResponse(targetsApi, null, { postId: "post_alpha" })).toStrictEqual([]);

    // 4. rpcListReviewBatches
    const reviewsApi = readRpcJson<RpcApi>("rpcListReviewBatches", "api.imljson");
    expect(
      runRpcResponse(reviewsApi, {
        batches: {
          rb_1: {
            title: "January Sprint",
            status: "open",
            decidedCount: 1,
            postCount: 3,
            expiresAt: "2027-02-01T00:00:00.000Z",
          },
          rb_2: {
            title: "",
            status: "completed",
            decidedCount: 2,
            postCount: 2,
            expiresAt: "2027-02-01T00:00:00.000Z",
          },
        },
      }),
    ).toStrictEqual([
      { label: "January Sprint [open]", value: "rb_1" },
      { label: "rb_2 [completed]", value: "rb_2" },
    ]);
    expect(runRpcResponse(reviewsApi, null)).toStrictEqual([]);

    // 5. rpcListAdAccounts (displayName + optional currency falling back to ceiling.currency)
    const adAccountsApi = readRpcJson<RpcApi>("rpcListAdAccounts", "api.imljson");
    expect(
      runRpcResponse(adAccountsApi, {
        accounts: {
          ad_meta_1: {
            displayName: "Northstar EU Paid",
            network: "meta",
            currency: "EUR",
            status: "writesApproved",
            currentMonthSpendCents: 15000,
            ceiling: {
              currency: "EUR",
              dailyBudgetCapCents: 50000,
              monthlySpendCeilingCents: 1000000,
            },
          },
          ad_google_2: {
            displayName: "Northstar Search",
            network: "google",
            status: "connectedReadOnly",
            currentMonthSpendCents: 0,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 25000,
              monthlySpendCeilingCents: 500000,
            },
          },
        },
        proposals: {},
      }),
    ).toStrictEqual([
      { label: "Northstar EU Paid (meta, EUR)", value: "ad_meta_1" },
      { label: "Northstar Search (google, USD)", value: "ad_google_2" },
    ]);
    expect(runRpcResponse(adAccountsApi, null)).toStrictEqual([]);

    // 6. rpcListAdChangeSheets (optional targetRef falling back to field)
    const changeSheetsApi = readRpcJson<RpcApi>("rpcListAdChangeSheets", "api.imljson");
    expect(
      runRpcResponse(changeSheetsApi, {
        accounts: {},
        proposals: {
          cs_1: {
            adAccountId: "ad_meta_1",
            kind: "updateBudget",
            targetRef: "camp_winter_2027",
            field: "dailyBudget",
            currentValue: "10000",
            proposedValue: "12000",
            rationale: "Scale top performing campaign",
            network: "meta",
            status: "pendingApproval",
          },
          cs_2: {
            adAccountId: "ad_google_2",
            kind: "pauseCampaign",
            field: "status",
            currentValue: "ACTIVE",
            proposedValue: "PAUSED",
            rationale: "Pause during inventory restock",
            network: "google",
            status: "approved",
          },
        },
      }),
    ).toStrictEqual([
      { label: "updateBudget — camp_winter_2027 [pendingApproval]", value: "cs_1" },
      { label: "pauseCampaign — status [approved]", value: "cs_2" },
    ]);
    expect(runRpcResponse(changeSheetsApi, null)).toStrictEqual([]);

    // 7. rpcListWebhookEndpoints (no item.status; uses url + length(events))
    const webhooksApi = readRpcJson<RpcApi>("rpcListWebhookEndpoints", "api.imljson");
    expect(
      runRpcResponse(webhooksApi, {
        endpoints: {
          wh_1: {
            url: "https://hooks.example.test/peal",
            events: ["post.published", "post.failed", "review.batch_created"],
            createdAt: "2027-01-01T00:00:00.000Z",
          },
          wh_2: {
            url: "https://hooks.example.test/empty",
            events: [],
            createdAt: "2027-01-02T00:00:00.000Z",
          },
        },
      }),
    ).toStrictEqual([
      { label: "https://hooks.example.test/peal (3 events)", value: "wh_1" },
      { label: "https://hooks.example.test/empty (0 events)", value: "wh_2" },
    ]);
    expect(runRpcResponse(webhooksApi, null)).toStrictEqual([]);
  });

  it("paginates rpcListProfiles up to page 3 (300 items max) and stops cleanly", () => {
    const api = readRpcJson<RpcApi>("rpcListProfiles", "api.imljson");
    expect(api.qs).toStrictEqual({ limit: 100 });
    expect(api.response.limit).toBe(300);
    expect(api.pagination).toBeDefined();

    // Synthesize 450 profiles across 5 pages of 100
    const allProfiles = Array.from({ length: 450 }, (_, idx) => ({
      id: `prof_${String(idx + 1).padStart(4, "0")}`,
      displayName: `Client ${idx + 1}`,
      externalId: idx % 2 === 0 ? `crm_${idx + 1}` : "",
      organizationId: "org_synthetic",
      timeZone: "UTC",
      metadata: {},
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:00.000Z",
    }));

    const simulateProfilesPagination = (totalCount: number) => {
      const dataset = allProfiles.slice(0, totalCount);
      const requests: { readonly page: number; readonly cursor?: string; readonly limit: number }[] =
        [];
      const collected: { readonly label: string; readonly value: string }[] = [];

      let currentPage = 1;
      let cursor: string | undefined;

      while (true) {
        const limit = Number(api.qs?.limit ?? 100);
        requests.push({ page: currentPage, limit, ...(cursor ? { cursor } : {}) });

        const startIdx = cursor ? dataset.findIndex((p) => p.id === cursor) + 1 : 0;
        const pageItems = dataset.slice(startIdx, startIdx + limit);
        const hasMore = startIdx + limit < dataset.length;
        const nextCursor = hasMore ? (pageItems[pageItems.length - 1]?.id ?? null) : null;

        const body = {
          data: pageItems,
          pagination: { hasMore, nextCursor },
        };

        for (const option of runRpcResponse(api, body)) {
          if (collected.length < api.response.limit) {
            collected.push(option);
          }
        }

        // Make increments pagination.page to the upcoming page number (2, 3, 4...)
        const nextPage = currentPage + 1;
        const shouldContinue = Boolean(
          evalIml(api.pagination?.condition ?? "false", {
            body,
            pagination: { page: nextPage },
          }),
        );
        if (!shouldContinue) break;

        const nextCursorVal = evalIml(String(api.pagination?.qs?.cursor ?? ""), {
          body,
          pagination: { page: nextPage },
        });
        cursor = typeof nextCursorVal === "string" ? nextCursorVal : undefined;
        currentPage = nextPage;
      }

      return { requests, collected };
    };

    // Case 1: 450 profiles available -> stops strictly after page 3 with 300 items
    const fullRun = simulateProfilesPagination(450);
    expect(fullRun.requests).toHaveLength(3);
    expect(fullRun.requests[0]).toStrictEqual({ page: 1, limit: 100 });
    expect(fullRun.requests[1]).toStrictEqual({ page: 2, limit: 100, cursor: "prof_0100" });
    expect(fullRun.requests[2]).toStrictEqual({ page: 3, limit: 100, cursor: "prof_0200" });
    expect(fullRun.collected).toHaveLength(300);
    expect(fullRun.collected[0]).toStrictEqual({ label: "Client 1 (crm_1)", value: "prof_0001" });
    expect(fullRun.collected[1]).toStrictEqual({ label: "Client 2", value: "prof_0002" });
    expect(fullRun.collected[299]).toStrictEqual({ label: "Client 300", value: "prof_0300" });

    // Case 2: 35 profiles available -> single page, stops immediately when hasMore is false
    const singlePageRun = simulateProfilesPagination(35);
    expect(singlePageRun.requests).toHaveLength(1);
    expect(singlePageRun.collected).toHaveLength(35);

    // Case 3: Defensive check when hasMore is true but nextCursor is null -> stops cleanly
    expect(
      Boolean(
        evalIml(api.pagination?.condition ?? "false", {
          body: { data: [], pagination: { hasMore: true, nextCursor: null } },
          pagination: { page: 2 },
        }),
      ),
    ).toBe(false);
  });
});
