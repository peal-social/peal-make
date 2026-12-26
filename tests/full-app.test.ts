import Ajv from "ajv";
import { describe, expect, it } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { MAX_IML_FUNCTION_CHARS, runAllImlFunctionTests } from "../scripts/test-iml.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");
const GROUPS_SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "editor", "groups.json");

const EXPECTED_GROUPS: readonly {
  readonly label: string;
  readonly modules: readonly string[];
}[] = [
  {
    label: "TRIGGERS",
    modules: [
      "watchEvents",
      "watchPostEvents",
      "watchReviewEvents",
      "watchConnectionEvents",
      "watchAdChangeEvents",
      "watchNewProfiles",
      "watchAnalyticsDelta",
    ],
  },
  {
    label: "POSTS",
    modules: [
      "searchPosts",
      "getPost",
      "validatePost",
      "createPost",
      "updatePost",
      "schedulePost",
      "submitPostForReview",
      "retryPostTarget",
      "cancelPost",
    ],
  },
  {
    label: "MEDIA",
    modules: ["uploadMediaFromUrl", "uploadMediaFile", "deleteMediaAsset"],
  },
  {
    label: "PROFILES",
    modules: ["searchProfiles", "getProfile", "createProfile", "upsertProfile"],
  },
  {
    label: "SOCIAL ACCOUNTS",
    modules: [
      "searchSocialAccounts",
      "getConnectSession",
      "createConnectSession",
      "connectBlueskyAccount",
      "finalizeConnectSession",
    ],
  },
  {
    label: "QUEUES",
    modules: ["listQueueSlots", "configureQueueSlots"],
  },
  {
    label: "REVIEWS",
    modules: ["searchReviewBatches", "createReviewBatch", "revokeReviewBatch"],
  },
  {
    label: "ANALYTICS",
    modules: [
      "searchOrganicAccountAnalytics",
      "searchOrganicPostAnalytics",
      "searchPaidAdAnalytics",
      "getAnalyticsDelta",
    ],
  },
  {
    label: "ADS",
    modules: [
      "searchAdAccounts",
      "searchAdChangeSheets",
      "getAdChangeSheet",
      "proposeAdChangeSheet",
    ],
  },
  {
    label: "WEBHOOKS",
    modules: ["listWebhookEndpoints", "sendTestWebhook", "replayWebhookDelivery"],
  },
  {
    label: "WORKSPACE",
    modules: ["listWorkspaceMembers", "getWorkspaceUsage", "getWorkspaceEntitlements"],
  },
  {
    label: "OTHER",
    modules: ["makeApiCall"],
  },
];

const PERMANENT_DELETE_MODULES = new Set([
  "cancelPost",
  "deleteMediaAsset",
  "revokeReviewBatch",
]);

const FORBIDDEN_HUMAN_ONLY_SUBSTRINGS = [
  "/v1/RegisterWebhookEndpoint",
  "/v1/RevokeWebhookEndpoint",
  "/v1/ReviewPost",
  "/approve",
  "/v1/ApproveAdChange",
  "/v1/RejectAdChange",
  "/v1/RollbackAdChange",
  "/v1/ConfigureAdAccountWrites",
  "/v1/ConnectAdAccount",
  "/v1/DisconnectAdAccount",
  "/v1/ConnectSocialAccount",
  "/v1/DisconnectSocialAccount",
  "/v1/ResumeSocialAccount",
  "/v1/CreateConnectLink",
  "/v1/RevokeConnectLink",
  "/v1/SetXAnalyticsOptIn",
  "/v1/CancelSubscription",
  "/v1/RemovePaymentMethod",
  "/v1/ConfigureXGuardrail",
  "/v1/CreateWorkspace",
  "/v1/RenameWorkspace",
  "/v1/EraseWorkspace",
  "/v1/InviteMember",
  "/v1/AcceptInvitation",
  "/v1/RevokeInvitation",
  "/v1/RemoveMember",
  "/v1/ChangeMemberRole",
  "/v1/IssueApiKey",
  "/v1/RevokeApiKey",
  "/v1/RecordReviewDecision",
];

interface ModuleMetadata {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly typeId: number;
  readonly connection?: string;
  readonly altConnection?: string;
  readonly webhook?: string;
}

interface ModuleParameter {
  readonly name?: string;
  readonly type: string;
  readonly label?: string;
  readonly mode?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly options?:
    | string
    | readonly { readonly label: string; readonly value: string }[]
    | {
        readonly store?: string;
        readonly nested?: readonly ModuleParameter[];
      };
  readonly spec?: ModuleParameter | readonly ModuleParameter[];
}

interface WebhookApiConfig {
  readonly condition: string;
  readonly respond: {
    readonly status: number;
    readonly type: string;
    readonly body: Record<string, unknown>;
  };
  readonly output: string;
}

type ImlCallable = (...args: unknown[]) => unknown;

function readJsonc<T>(filePath: string): T {
  return JSON.parse(stripJsonComments(readFileSync(filePath, "utf8"))) as T;
}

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
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as Record<string, unknown>;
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
        (err) =>
          `${err.instancePath || "/"}: ${err.message ?? "invalid"} ${JSON.stringify(err.params)}`,
      );
    },
  };
}

function listFilesRecursive(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else {
      results.push(full);
    }
  }
  return results.sort();
}

function isOptionsObject(
  options: ModuleParameter["options"],
): options is { readonly store?: string; readonly nested?: readonly ModuleParameter[] } {
  return typeof options === "object" && options !== null && !Array.isArray(options);
}

function isModuleParameter(
  spec: ModuleParameter["spec"],
): spec is ModuleParameter {
  return typeof spec === "object" && spec !== null && !Array.isArray(spec);
}

function collectRpcSelects(
  params: readonly ModuleParameter[],
  out: { readonly name: string; readonly label: string; readonly mode: string | undefined }[],
): void {
  for (const p of params) {
    if (p.type === "select") {
      const isRpcString = typeof p.options === "string" && p.options.startsWith("rpc://");
      const isRpcStore =
        isOptionsObject(p.options) &&
        typeof p.options.store === "string" &&
        p.options.store.startsWith("rpc://");
      if (isRpcString || isRpcStore) {
        out.push({
          name: p.name ?? "(unnamed)",
          label: p.label ?? "",
          mode: p.mode,
        });
      }
    }
    if (isOptionsObject(p.options) && Array.isArray(p.options.nested)) {
      collectRpcSelects(p.options.nested, out);
    }
    if (Array.isArray(p.spec)) {
      collectRpcSelects(p.spec, out);
    } else if (isModuleParameter(p.spec)) {
      collectRpcSelects([p.spec], out);
    }
  }
}

function parseWebhookDomainEvents(conditionExpr: string): readonly string[] {
  if (conditionExpr.includes("emptyarray")) return [];
  const match = /split\('([^']+)',\s*','\)/u.exec(conditionExpr);
  if (!match?.[1]) {
    throw new Error(`Unable to extract domain event list from webhook expression: ${conditionExpr}`);
  }
  return match[1].split(",");
}

describe("Full Peal Make.com Custom App integrity & Make App Review compliance (PR #12)", () => {
  it("passes validateApp with 0 errors and 0 warnings across all files and OpenAPI operations", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    expect(report.filesValidated).toBeGreaterThanOrEqual(315);
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(54);
  });

  it("discovers the complete app inventory in buildSyncPlan", () => {
    const plan = buildSyncPlan(REPO_ROOT);
    expect(plan.app.name).toBe("peal");
    expect(plan.app.label).toBe("Peal");
    expect(plan.app.version).toBe(1);
    expect(plan.app.theme).toBe("#415eee");
    expect(plan.app.language).toBe("en");
    expect(plan.app.countries).toStrictEqual([]);
    expect(plan.hasIcon).toBe(true);
    expect(plan.hasBase).toBe(true);
    expect(plan.hasGroups).toBe(true);
    expect(plan.connections).toStrictEqual(["pealApiKey", "pealOAuth2"]);
    expect(plan.functions).toHaveLength(8);
    expect(plan.rpcs).toHaveLength(8);
    expect(plan.webhooks).toHaveLength(5);
    expect(plan.modules).toHaveLength(48);
  });

  it("partitions all 48 modules into 12 exact groups with 0 missing, 0 extra, 0 duplicates, and OTHER last", () => {
    const groupsPath = path.join(APP_DIR, "groups.json");
    const groups = readJsonc<{ readonly label: string; readonly modules: readonly string[] }[]>(
      groupsPath,
    );

    // Validate directly against Make's official draft-07 groups.json editor schema
    const ajv = new Ajv({ allErrors: true, strict: false });
    const schema = JSON.parse(readFileSync(GROUPS_SCHEMA_PATH, "utf8")) as Record<string, unknown>;
    const validate = ajv.compile(schema);
    expect(validate(groups)).toBe(true);

    expect(groups).toHaveLength(12);
    expect(groups).toStrictEqual([...EXPECTED_GROUPS]);

    const lastGroup = groups[groups.length - 1];
    expect(lastGroup?.label).toBe("OTHER");
    expect(lastGroup?.modules).toStrictEqual(["makeApiCall"]);

    const diskModules = readdirSync(path.join(APP_DIR, "modules"))
      .filter((e) => statSync(path.join(APP_DIR, "modules", e)).isDirectory())
      .sort();

    const flattened = groups.flatMap((g) => g.modules);
    const uniqueGrouped = new Set(flattened);
    expect(flattened).toHaveLength(48);
    expect(uniqueGrouped.size).toBe(48);
    expect([...uniqueGrouped].sort()).toStrictEqual(diskModules);
  });

  it("rejects duplicate or missing modules in app/groups.json via validateApp", () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "peal-make-groups-test-"));
    try {
      symlinkSync(path.join(REPO_ROOT, "schemas"), path.join(tmpRoot, "schemas"));
      symlinkSync(path.join(REPO_ROOT, "contracts"), path.join(tmpRoot, "contracts"));
      cpSync(APP_DIR, path.join(tmpRoot, "app"), { recursive: true });

      const tmpGroupsPath = path.join(tmpRoot, "app", "groups.json");
      const groups = readJsonc<{ label: string; modules: string[] }[]>(tmpGroupsPath);

      // Introduce a duplicate ("getPost") and drop a module ("cancelPost")
      const postsGroup = groups.find((g) => g.label === "POSTS");
      expect(postsGroup).toBeDefined();
      if (postsGroup) {
        postsGroup.modules = postsGroup.modules.filter((m) => m !== "cancelPost");
        postsGroup.modules.push("getPost");
      }
      writeFileSync(tmpGroupsPath, JSON.stringify(groups, null, 2), "utf8");

      const report = validateApp(tmpRoot);
      expect(report.errors.some((e) => e.rule === "group-module-duplicate")).toBe(true);
      expect(report.errors.some((e) => e.rule === "group-all-modules")).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("enforces full-app Make App Review compliance across all 48 modules and repo source files", () => {
    const plan = buildSyncPlan(REPO_ROOT);
    let authenticatedCount = 0;
    let instantTriggerCount = 0;

    for (const modName of plan.modules) {
      const modDir = path.join(APP_DIR, "modules", modName);
      for (const reqFile of [
        "metadata.json",
        "api.imljson",
        "expect.imljson",
        "interface.imljson",
        "parameters.imljson",
        "samples.imljson",
      ]) {
        expect(existsSync(path.join(modDir, reqFile))).toBe(true);
      }

      const meta = readJsonc<ModuleMetadata>(path.join(modDir, "metadata.json"));
      const params = readJsonc<ModuleParameter[]>(path.join(modDir, "parameters.imljson"));
      const expectParams = readJsonc<ModuleParameter[]>(path.join(modDir, "expect.imljson"));
      const samples = readJsonc<Record<string, unknown>>(path.join(modDir, "samples.imljson"));
      const rawApi = readFileSync(path.join(modDir, "api.imljson"), "utf8");

      // Connection & scope bindings
      if (meta.typeId === 10) {
        instantTriggerCount += 1;
        expect(typeof meta.webhook).toBe("string");
        expect(plan.webhooks).toContain(meta.webhook ?? "");
        expect(existsSync(path.join(modDir, "scope.imljson"))).toBe(false);
      } else {
        authenticatedCount += 1;
        expect(meta.connection).toBe("pealApiKey");
        expect(meta.altConnection).toBe("pealOAuth2");
        expect(existsSync(path.join(modDir, "scope.imljson"))).toBe(true);
        const scopes = readJsonc<string[]>(path.join(modDir, "scope.imljson"));
        expect(scopes.length).toBeGreaterThanOrEqual(1);
      }

      // Select field ID label compliance (no "ID" on choose-mode selects; "ID" on edit-mode selects)
      const rpcSelects: { readonly name: string; readonly label: string; readonly mode: string | undefined }[] = [];
      collectRpcSelects(params, rpcSelects);
      collectRpcSelects(expectParams, rpcSelects);
      for (const sel of rpcSelects) {
        const hasIdWord = /\bID\b/u.test(sel.label);
        if (sel.mode === "edit") {
          expect(hasIdWord).toBe(true);
        } else {
          expect(hasIdWord).toBe(false);
        }
      }

      // Search vs List filter count compliance
      if (meta.typeId === 9) {
        const filterCount = expectParams.filter(
          (p) => p.name !== "limit" && p.type !== "banner",
        ).length;
        if (meta.label.startsWith("List ")) {
          expect(filterCount).toBe(0);
        } else if (meta.label.startsWith("Search ")) {
          expect(filterCount).toBeGreaterThanOrEqual(1);
        }
      }

      // Permanent deletes/cancellations/revocations must include irreversible warning
      if (PERMANENT_DELETE_MODULES.has(modName)) {
        expect(meta.description).toContain("This action cannot be undone.");
      }

      // Non-empty synthetic samples on all 47 typed modules; {} on universal makeApiCall
      if (modName === "makeApiCall") {
        expect(samples).toStrictEqual({});
      } else {
        expect(Object.keys(samples).length).toBeGreaterThan(0);
      }

      // Zero forbidden human-session-only endpoints
      for (const forbidden of FORBIDDEN_HUMAN_ONLY_SUBSTRINGS) {
        expect(rawApi).not.toContain(forbidden);
      }
    }

    expect(authenticatedCount).toBe(43);
    expect(instantTriggerCount).toBe(5);

    // Every IML function passes sandbox execution and stays under 5,000 UTF-16 chars
    const imlSummary = runAllImlFunctionTests(APP_DIR);
    expect(imlSummary.results).toHaveLength(8);
    expect(imlSummary.totalFailed).toBe(0);
    expect(imlSummary.totalErrors).toBe(0);
    for (const r of imlSummary.results) {
      expect(r.codeUnits).toBeLessThanOrEqual(MAX_IML_FUNCTION_CHARS);
    }

    // Repo-wide hygiene: zero forbidden lint/type suppressions or leaked Peal API keys
    const forbiddenTokens = [
      ["as", "any"].join(" "),
      ["@ts", "ignore"].join("-"),
      ["@ts", "expect", "error"].join("-"),
      ["oxlint", "disable"].join("-"),
    ];
    const sourceFiles = [
      ...listFilesRecursive(APP_DIR),
      ...listFilesRecursive(path.join(REPO_ROOT, "scripts")),
      ...listFilesRecursive(path.join(REPO_ROOT, "tests")),
      path.join(REPO_ROOT, "README.md"),
      path.join(REPO_ROOT, "MARKETPLACE.md"),
    ];
    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf8");
      expect(/peal_sk_[0-9a-f]{48}/u.test(content)).toBe(false);
      if (file.endsWith(".ts") || file.endsWith(".js")) {
        for (const token of forbiddenTokens) {
          expect(content).not.toContain(token);
        }
      }
    }

    // README.md and MARKETPLACE.md document every single one of the 48 modules
    const readme = readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    const marketplace = readFileSync(path.join(REPO_ROOT, "MARKETPLACE.md"), "utf8");
    for (const modName of plan.modules) {
      expect(readme).toContain(modName);
      expect(marketplace).toContain(modName);
    }
    expect(readme).toContain("https://www.make.com/oauth/cb/app");
    expect(marketplace).toContain("https://www.make.com/oauth/cb/app");
  });
});

describe("End-to-end multi-step mock scenario simulations", () => {
  const { validateSchema } = createOpenApiValidator();

  it("1. Post lifecycle: validatePost -> createPost -> updatePost -> schedulePost -> cancelPost (OpenAPI validated)", () => {
    const buildValidatePostBody = loadImlFunction("buildValidatePostBody");
    const buildCreatePostBody = loadImlFunction("buildCreatePostBody");
    const mergePostForUpdate = loadImlFunction("mergePostForUpdate");

    const workspaceId = "ws_northstar_01";
    const socialAccountId = "sa_northstar_bsky_01";

    // Step 1: validatePost
    const validateBody = buildValidatePostBody({
      parts: [
        {
          text: "Autumn Ethiopian roast is live at Northstar Coffee Roasters.",
          media: [
            {
              byteSize: 420_000,
              contentType: "image/jpeg",
              altText: "Pour-over coffee at Northstar Coffee Roasters",
              width: 1200,
              height: 800,
            },
          ],
        },
      ],
      targets: [
        {
          targetId: "tgt_1",
          platform: "bluesky",
          options: { languages: ["en"] },
        },
      ],
    });
    expect(validateSchema("ValidatePostRequest", validateBody)).toStrictEqual([]);

    // Step 2: createPost
    const createBody = buildCreatePostBody(
      workspaceId,
      {
        title: "Northstar Autumn Roast Launch",
        parts: [
          {
            text: "Autumn Ethiopian roast is live at Northstar Coffee Roasters.",
            media: [
              {
                mediaId: "med_northstar_01",
                altText: "Pour-over coffee at Northstar Coffee Roasters",
              },
            ],
          },
        ],
        targets: [
          {
            targetId: "tgt_1",
            socialAccountId,
            platform: "bluesky",
            options: { languages: ["en"] },
          },
        ],
      },
      "northstar_launch_01",
    ) as { readonly input: { readonly postId: string; readonly parts: unknown[]; readonly targets: unknown[] } };
    expect(validateSchema("CreatePostRequest", createBody)).toStrictEqual([]);
    expect(createBody.input.postId).toBe("post_northstar_launch_01");

    // Step 3: updatePost (read-merge-write from WorkspacePosts summary with read-only target fields + title: null -> "")
    const existingPostFromWorkspace = {
      id: createBody.input.postId,
      title: "Northstar Autumn Roast Launch",
      status: "scheduled",
      parts: createBody.input.parts,
      targets: [
        {
          targetId: "tgt_1",
          socialAccountId,
          platform: "bluesky",
          options: { platform: "bluesky", languages: ["en"] },
          status: "published",
          permalink: "https://bsky.app/profile/northstar.coffee/post/3k123",
          failureReason: null,
          liveVerification: { verified: true },
        },
      ],
    };

    const updateBody = mergePostForUpdate(existingPostFromWorkspace, workspaceId, {
      postId: createBody.input.postId,
      title: null, // Make `erase` pill -> must map to "" (PostTitle is non-nullable string)
      parts: [
        {
          text: "Updated: Autumn Ethiopian roast now available online and in-store.",
          media: [{ mediaId: "med_northstar_01", altText: "Northstar Ethiopian roast bag" }],
        },
      ],
    }) as {
      readonly input: {
        readonly title: string;
        readonly targets: readonly Record<string, unknown>[];
      };
    };

    expect(updateBody.input.title).toBe("");
    expect(updateBody.input.targets).toHaveLength(1);
    const mergedTarget = updateBody.input.targets[0];
    expect(mergedTarget).toBeDefined();
    expect("status" in (mergedTarget ?? {})).toBe(false);
    expect("permalink" in (mergedTarget ?? {})).toBe(false);
    expect("failureReason" in (mergedTarget ?? {})).toBe(false);
    expect("liveVerification" in (mergedTarget ?? {})).toBe(false);
    expect(validateSchema("UpdatePostRequest", updateBody)).toStrictEqual([]);

    // Step 4: schedulePost (matching app/modules/schedulePost/api.imljson shape)
    const scheduleApi = readJsonc<{ readonly url: string; readonly method: string }>(
      path.join(APP_DIR, "modules", "schedulePost", "api.imljson"),
    );
    expect(scheduleApi.url).toBe("/v1/SchedulePost");
    expect(scheduleApi.method).toBe("POST");
    const scheduleBody = {
      commandId: "cmd_northstar_sched_01",
      consistency: "strong",
      input: {
        workspaceId,
        postId: createBody.input.postId,
        scheduledAt: "2027-01-15T15:00:00.000Z",
        timeZone: "America/New_York",
        revision: 2,
      },
    };
    expect(validateSchema("SchedulePostRequest", scheduleBody)).toStrictEqual([]);

    // Step 5: cancelPost (matching app/modules/cancelPost/api.imljson shape)
    const cancelApi = readJsonc<{ readonly url: string; readonly method: string }>(
      path.join(APP_DIR, "modules", "cancelPost", "api.imljson"),
    );
    expect(cancelApi.url).toBe("/v1/CancelPost");
    expect(cancelApi.method).toBe("POST");
    const cancelBody = {
      commandId: "cmd_northstar_cancel_01",
      consistency: "strong",
      input: {
        workspaceId,
        postId: createBody.input.postId,
      },
    };
    expect(validateSchema("CancelPostRequest", cancelBody)).toStrictEqual([]);

    // Step 6: Media-only post (omitted text + non-empty mediaIds) validates against OpenAPI
    const mediaOnlyCreate = buildCreatePostBody(
      workspaceId,
      {
        parts: [{ mediaIds: ["med_northstar_story_01"] }],
        targets: [{ socialAccountId, platform: "instagram" }],
      },
      "northstar_story_01",
    ) as { readonly input: { readonly parts: readonly { readonly text: string; readonly mediaIds: readonly string[] }[] } };
    expect(mediaOnlyCreate.input.parts).toStrictEqual([
      { text: "", mediaIds: ["med_northstar_story_01"] },
    ]);
    expect(validateSchema("CreatePostRequest", mediaOnlyCreate)).toStrictEqual([]);

    const mediaOnlyUpdate = mergePostForUpdate(existingPostFromWorkspace, workspaceId, {
      postId: createBody.input.postId,
      parts: [{ mediaIds: ["med_northstar_story_02"] }],
    }) as { readonly input: { readonly parts: readonly { readonly text: string; readonly mediaIds: readonly string[] }[] } };
    expect(mediaOnlyUpdate.input.parts).toStrictEqual([
      { text: "", mediaIds: ["med_northstar_story_02"] },
    ]);
    expect(validateSchema("UpdatePostRequest", mediaOnlyUpdate)).toStrictEqual([]);

    const mediaOnlyValidate = buildValidatePostBody({
      parts: [{ media: [{ byteSize: 420_000, contentType: "image/jpeg" }] }],
      targets: [{ platform: "instagram" }],
    }) as { readonly parts: readonly { readonly text: string }[] };
    expect(mediaOnlyValidate.parts[0]?.text).toBe("");
    expect(validateSchema("ValidatePostRequest", mediaOnlyValidate)).toStrictEqual([]);
  });

  it("2. Webhook delivery: prepareWebhookEvent across all 5 dedicated webhooks", () => {
    const prepareWebhookEvent = loadImlFunction("prepareWebhookEvent");
    const nowSec = 1_765_000_000;
    const nowIso = new Date(nowSec * 1000).toISOString();

    const webhookCases = [
      {
        webhook: "pealEventsWebhook",
        acceptEvent: "analytics.synced",
        rejectEvent: null, // accepts all 23 events
      },
      {
        webhook: "pealPostEventsWebhook",
        acceptEvent: "post.published",
        rejectEvent: "review.batch_created",
      },
      {
        webhook: "pealReviewEventsWebhook",
        acceptEvent: "review.decision_recorded",
        rejectEvent: "post.published",
      },
      {
        webhook: "pealConnectionEventsWebhook",
        acceptEvent: "social_account.reconnect_required",
        rejectEvent: "ad_change.approved",
      },
      {
        webhook: "pealAdChangeEventsWebhook",
        acceptEvent: "ad_change.proposed",
        rejectEvent: "post.failed",
      },
    ] as const;

    for (const tc of webhookCases) {
      const apiCfg = readJsonc<WebhookApiConfig>(
        path.join(APP_DIR, "webhooks", tc.webhook, "api.imljson"),
      );
      expect(apiCfg.respond).toStrictEqual({
        status: 200,
        type: "json",
        body: { received: true },
      });

      const domainEvents = parseWebhookDomainEvents(apiCfg.condition);

      // Mixed-case headers (case-insensitive Standard Webhooks validation)
      const validHeaders = {
        "Webhook-Id": `msg_northstar_${tc.webhook}`,
        "WEBHOOK-TIMESTAMP": String(nowSec - 15),
        "webhook-signature": "v1,dGVzdHNpZ25hdHVyZWJhc2U2NA==",
      };
      const liveBody = {
        event_id: `evt_${tc.webhook}_01`,
        type: tc.acceptEvent,
        timestamp: nowSec - 15,
        data: {
          workspaceId: "ws_northstar_01",
          synthetic: false,
        },
      };

      const accepted = prepareWebhookEvent(
        validHeaders,
        liveBody,
        domainEvents,
        [tc.acceptEvent],
        false,
        nowIso,
      ) as Record<string, unknown> | null;
      expect(accepted).not.toBeNull();
      expect(accepted?.type).toBe(tc.acceptEvent);
      expect(accepted?.workspaceId).toBe("ws_northstar_01");
      expect(accepted?.synthetic).toBe(false);

      // Out-of-domain event rejected on domain-scoped webhooks
      if (tc.rejectEvent !== null) {
        const rejectedDomain = prepareWebhookEvent(
          validHeaders,
          { ...liveBody, type: tc.rejectEvent },
          domainEvents,
          [],
          false,
          nowIso,
        );
        expect(rejectedDomain).toBeNull();
      }

      // Synthetic event dropped by default, accepted when includeSynthetic === true
      const syntheticBody = {
        ...liveBody,
        data: { workspaceId: "ws_northstar_01", synthetic: true },
      };
      expect(
        prepareWebhookEvent(validHeaders, syntheticBody, domainEvents, [], false, nowIso),
      ).toBeNull();
      const acceptedSynth = prepareWebhookEvent(
        validHeaders,
        syntheticBody,
        domainEvents,
        [],
        true,
        nowIso,
      ) as Record<string, unknown> | null;
      expect(acceptedSynth?.synthetic).toBe(true);

      // Timestamp outside +/-300s replay window rejected
      const staleHeaders = {
        ...validHeaders,
        "WEBHOOK-TIMESTAMP": String(nowSec - 301),
      };
      expect(
        prepareWebhookEvent(staleHeaders, liveBody, domainEvents, [], false, nowIso),
      ).toBeNull();

      // Malformed signature rejected
      const badSigHeaders = {
        ...validHeaders,
        "webhook-signature": "v2,not-v1-signature",
      };
      expect(
        prepareWebhookEvent(badSigHeaders, liveBody, domainEvents, [], false, nowIso),
      ).toBeNull();
    }
  });

  it("3. Analytics delta polling (watchAnalyticsDelta) + HTTP 202 backfill guard (searchOrganicPostAnalytics)", () => {
    const flattenAnalyticsDelta = loadImlFunction("flattenAnalyticsDelta");

    // Verify watchAnalyticsDelta api.imljson polling configuration
    const deltaApi = readJsonc<{
      readonly url: string;
      readonly qs: Record<string, unknown>;
      readonly response: {
        readonly iterate: string;
        readonly trigger: { readonly id: string; readonly type: string; readonly order: string };
      };
    }>(path.join(APP_DIR, "modules", "watchAnalyticsDelta", "api.imljson"));
    expect(deltaApi.url).toBe("/v1/analytics/delta");
    expect(deltaApi.qs.since).toBe("{{data.lastId}}");
    expect(deltaApi.response.iterate).toBe("{{flattenAnalyticsDelta(body.data)}}");
    expect(deltaApi.response.trigger).toStrictEqual({
      id: "{{item.deltaSeq}}",
      type: "id",
      order: "asc",
    });

    // Execute flattenAnalyticsDelta across mixed out-of-order organicAccounts, organicPosts, paidAds
    const flattened = flattenAnalyticsDelta({
      organicAccounts: [
        { deltaSeq: 105, socialAccountId: "sa_northstar_ig", followers: 12450, syncedAt: "2026-12-20T10:05:00Z" },
      ],
      organicPosts: [
        { deltaSeq: 102, postId: "post_northstar_01", impressions: 4820, syncedAt: "2026-12-20T10:02:00Z" },
      ],
      paidAds: [
        { deltaSeq: 103, adAccountId: "ad_northstar_meta", spendMicros: 14500000, syncedAt: "2026-12-20T10:03:00Z" },
      ],
    }) as readonly {
      readonly deltaSeq: number;
      readonly kind: string;
      readonly organicAccount: Record<string, unknown> | null;
      readonly organicPost: Record<string, unknown> | null;
      readonly paidAd: Record<string, unknown> | null;
    }[];

    expect(flattened.map((r) => [r.deltaSeq, r.kind])).toStrictEqual([
      [102, "organicPost"],
      [103, "paidAd"],
      [105, "organicAccount"],
    ]);
    expect(flattened[0]?.organicPost?.postId).toBe("post_northstar_01");
    expect(flattened[1]?.paidAd?.adAccountId).toBe("ad_northstar_meta");
    expect(flattened[2]?.organicAccount?.socialAccountId).toBe("sa_northstar_ig");

    // Verify searchOrganicPostAnalytics HTTP 202 backfillPending RateLimitError guard
    const postAnalyticsApi = readJsonc<{
      readonly response: {
        readonly valid: {
          readonly condition: string;
          readonly type: string;
          readonly message: string;
        };
      };
    }>(path.join(APP_DIR, "modules", "searchOrganicPostAnalytics", "api.imljson"));
    expect(postAnalyticsApi.response.valid.type).toBe("RateLimitError");
    expect(postAnalyticsApi.response.valid.condition).toBe(
      "{{statusCode !== 202 && !body.backfillPending}}",
    );

    const evalGuard = (statusCode: number, body: { readonly backfillPending?: boolean }): boolean =>
      statusCode !== 202 && !body.backfillPending;
    expect(evalGuard(200, { backfillPending: false })).toBe(true);
    expect(evalGuard(202, { backfillPending: true })).toBe(false);
    expect(evalGuard(202, {})).toBe(false);
    expect(evalGuard(200, { backfillPending: true })).toBe(false);
  });

  it("4. Profile metadata upsert (buildProfileMetadata) + Workspace* null-safe map conversion (mapEntriesToList)", () => {
    const buildProfileMetadata = loadImlFunction("buildProfileMetadata");
    const mapEntriesToList = loadImlFunction("mapEntriesToList");

    // Create profile with array metadata entries -> validated against CreateProfileRequest
    const createMeta = buildProfileMetadata([
      { key: "brand", value: "Northstar Coffee Roasters" },
      { key: "storeCount", value: 4 },
      { key: "flagship", value: true },
    ]);
    expect(createMeta).toStrictEqual({
      brand: "Northstar Coffee Roasters",
      storeCount: "4",
      flagship: "true",
    });
    expect(
      validateSchema("CreateProfileRequest", {
        displayName: "Northstar Flagship",
        externalId: "northstar_flagship_01",
        timeZone: "America/New_York",
        metadata: createMeta,
      }),
    ).toStrictEqual([]);

    // Upsert profile with null or [] metadata (Make Manifest 2.0 erase pill on arrays) -> clears metadata to {}
    const clearedMeta = buildProfileMetadata(null);
    expect(clearedMeta).toStrictEqual({});
    expect(
      validateSchema("UpsertProfileBody", {
        displayName: "Northstar Flagship",
        timeZone: "America/New_York",
        metadata: clearedMeta,
      }),
    ).toStrictEqual([]);

    const clearedEmptyArrayMeta = buildProfileMetadata([]);
    expect(clearedEmptyArrayMeta).toStrictEqual({});
    expect(
      validateSchema("UpsertProfileBody", {
        displayName: "Northstar Flagship",
        timeZone: "America/New_York",
        metadata: clearedEmptyArrayMeta,
      }),
    ).toStrictEqual([]);

    expect(buildProfileMetadata(undefined)).toBeUndefined();

    // mapEntriesToList: null-safe for null/undefined/empty Workspace* responses
    expect(mapEntriesToList(null, "id", null, "createdAt", "desc")).toStrictEqual([]);
    expect(mapEntriesToList(undefined, "id", null, "createdAt", "desc")).toStrictEqual([]);
    expect(mapEntriesToList({}, "id", null, "createdAt", "desc")).toStrictEqual([]);

    // Scalar role map (WorkspaceMembers)
    const members = mapEntriesToList(
      {
        usr_northstar_b: "editor",
        usr_northstar_a: "owner",
        usr_northstar_c: "approver",
      },
      "userId",
      null,
      "userId",
      "asc",
    );
    expect(members).toStrictEqual([
      { userId: "usr_northstar_a", role: "owner" },
      { userId: "usr_northstar_b", role: "editor" },
      { userId: "usr_northstar_c", role: "approver" },
    ]);

    // Object map with filter + query + descending timestamp sort (WorkspacePosts)
    const posts = mapEntriesToList(
      {
        post_01: { status: "draft", title: "Winter Blend", updatedAt: "2026-12-01T10:00:00Z" },
        post_02: { status: "scheduled", title: "Northstar Cold Brew", updatedAt: "2026-12-05T10:00:00Z" },
        post_03: { status: "draft", title: "Northstar Espresso", updatedAt: "2026-12-10T10:00:00Z" },
      },
      "id",
      { status: "draft", _query: "northstar" },
      "updatedAt",
      "desc",
    ) as readonly { readonly id: string; readonly title: string }[];
    expect(posts).toHaveLength(1);
    expect(posts[0]?.id).toBe("post_03");
    expect(posts[0]?.title).toBe("Northstar Espresso");
  });

  it("5. Error formatting across all 5 Peal error envelopes + secret redaction (formatPealError)", () => {
    const formatPealError = loadImlFunction("formatPealError");

    // Envelope 1: REST envelope { _tag?, error: { code, message, hint? } }
    expect(
      formatPealError(404, {
        _tag: "NotFoundError",
        error: {
          code: "not_found",
          message: "Profile prof_missing was not found",
          hint: "Verify the profile ID belongs to this workspace.",
        },
      }),
    ).toBe(
      "[404] Profile prof_missing was not found (not_found). Hint: Verify the profile ID belongs to this workspace.",
    );

    // Envelope 2: Domain rejection { _tag, reason?, action? } (including HumanSessionRequired)
    expect(
      formatPealError(403, {
        _tag: "HumanSessionRequired",
        action: "register a webhook endpoint",
      }),
    ).toBe("[403] Human session required to register a webhook endpoint (HumanSessionRequired)");

    // Envelope 3: Rate limiter / server busy { code, error: string }
    expect(
      formatPealError(429, {
        code: "rate_limited",
        error: "Workspace rate limit exceeded",
      }),
    ).toBe("[429] Workspace rate limit exceeded (rate_limited)");

    // Envelope 4: DomainSyncError { error: "DomainSyncError", reason, commandName? }
    expect(
      formatPealError(409, {
        error: "DomainSyncError",
        commandName: "SchedulePost",
        reason: "Stale revision 1; current revision is 2",
      }),
    ).toBe("[409] SchedulePost: Stale revision 1; current revision is 2 (DomainSyncError)");

    // Envelope 5: OAuth / Enterprise { error, error_description }
    expect(
      formatPealError(401, {
        error: "invalid_grant",
        error_description: "PKCE code_verifier mismatch",
      }),
    ).toBe("[401] PKCE code_verifier mismatch (invalid_grant)");

    // Credential redaction + 500-char ceiling
    const redacted = formatPealError(401, {
      error: {
        code: "unauthorized",
        message: "Rejected Bearer eyJhbGciOi.secret.sig and Basic dXNlcjpwYXNz and peal_sk_example123",
      },
    }) as string;
    expect(redacted).not.toContain("eyJhbGciOi");
    expect(redacted).not.toContain("dXNlcjpwYXNz");
    expect(redacted).not.toContain("peal_sk_example123");
    expect(redacted).toContain("Bearer [REDACTED]");
    expect(redacted).toContain("Basic [REDACTED]");
    expect(redacted).toContain("peal_sk_[REDACTED]");

    const longMsg = formatPealError(500, {
      error: { code: "internal", message: "x".repeat(700) },
    }) as string;
    expect(longMsg.length).toBeLessThanOrEqual(500);
    expect(longMsg.endsWith("...")).toBe(true);
  });
});
