import Ajv from "ajv";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");

const SEARCH_LIMIT_HELP =
  "Maximum number of results to return and work with during one execution cycle. For information about setting limits, see our Help Center.";

const EXPECTED_MODULES = [
  {
    name: "listQueueSlots",
    label: "List queue slots",
    typeId: 9,
    crud: undefined,
    scope: ["workspace:read"],
    method: "GET",
    urlPrefix: "/v1/WorkspaceQueueSlots/",
  },
  {
    name: "configureQueueSlots",
    label: "Configure queue slots",
    typeId: 4,
    crud: "update",
    scope: ["workspace:write"],
    method: "POST",
    urlPrefix: "/v1/ConfigureQueueSlots",
  },
  {
    name: "searchReviewBatches",
    label: "Search review batches",
    typeId: 9,
    crud: undefined,
    scope: ["workspace:read"],
    method: "GET",
    urlPrefix: "/v1/WorkspaceReviews/",
  },
  {
    name: "createReviewBatch",
    label: "Create a review batch",
    typeId: 4,
    crud: "create",
    scope: ["workspace:write", "workspace:read"],
    method: "POST",
    urlPrefix: "/v1/CreateReviewBatch",
  },
  {
    name: "revokeReviewBatch",
    label: "Revoke a review batch",
    typeId: 4,
    crud: "delete",
    scope: ["workspace:write", "workspace:read"],
    method: "POST",
    urlPrefix: "/v1/RevokeReviewBatch",
  },
] as const;

interface ModuleMetadata {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly typeId: number;
  readonly crud?: string;
  readonly connection: string;
  readonly altConnection: string;
}

interface ModuleParameter {
  readonly name: string;
  readonly type: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly editable?: boolean;
  readonly mode?: string;
  readonly multiple?: boolean;
  readonly default?: unknown;
  readonly help?: string;
  readonly options?: string | readonly { readonly label: string; readonly value: unknown }[];
  readonly validate?: Record<string, unknown>;
  readonly spec?: ModuleParameter | readonly ModuleParameter[];
}

interface ModuleApi {
  readonly url: string;
  readonly method: string;
  readonly temp?: Record<string, unknown>;
  readonly body?: Record<string, unknown>;
  readonly response: {
    readonly iterate?: string;
    readonly output: unknown;
    readonly limit?: string | number;
  };
}

interface ImlContext {
  readonly connection?: Record<string, unknown>;
  readonly parameters?: Record<string, unknown>;
  readonly body?: unknown;
  readonly item?: unknown;
  readonly temp?: Record<string, unknown>;
  readonly uuid?: string;
}

type ImlCallable = (...args: unknown[]) => unknown;

function readModuleJson<T>(moduleName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "modules", moduleName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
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
  readonly spec: Record<string, unknown>;
  readonly validateSchema: (schemaName: string, payload: unknown) => readonly string[];
} {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as Record<string, unknown>;
  const ajv = new Ajv({ allErrors: true, strict: false, unicodeRegExp: false });
  ajv.addSchema(spec, "peal-openapi");

  return {
    spec,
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

const mapEntriesToListFn = loadImlFunction("mapEntriesToList");

function formatUtcIso(input: unknown, format: string, tz?: string): string {
  const date = input instanceof Date ? input : new Date(String(input));
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${String(input)}`);
  }
  if (format === "YYYY-MM-DDTHH:mm:ss.SSSZ") {
    const iso = date.toISOString();
    return tz === "UTC" ? iso.replace(/Z$/u, "+00:00") : iso;
  }
  return date.toISOString();
}

function evalImlString(template: string, ctx: ImlContext): unknown {
  const sandbox = {
    connection: ctx.connection ?? {},
    parameters: ctx.parameters ?? {},
    body: ctx.body,
    item: ctx.item,
    temp: ctx.temp ?? {},
    uuid: ctx.uuid ?? "550e8400-e29b-41d4-a716-446655440000",
    emptyarray: [] as unknown[],
    mapEntriesToList: mapEntriesToListFn,
    formatDate: formatUtcIso,
    imlIf: (cond: unknown, thenVal: unknown, elseVal: unknown): unknown =>
      Boolean(cond) ? thenVal : elseVal,
    get: (source: unknown, dotPath: string): unknown => {
      if (source === null || source === undefined || typeof source !== "object") return undefined;
      let cur: unknown = source;
      for (const seg of String(dotPath).split(".")) {
        if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
        cur = (cur as Record<string, unknown>)[seg];
      }
      return cur;
    },
    ifempty: (val: unknown, fallback: unknown): unknown => {
      if (val === undefined || val === null || val === "") return fallback;
      if (Array.isArray(val) && val.length === 0) return fallback;
      return val;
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

function evalImlNode(node: unknown, ctx: ImlContext): unknown {
  if (typeof node === "string") {
    return evalImlString(node, ctx);
  }
  if (Array.isArray(node)) {
    return node.map((el) => evalImlNode(el, ctx));
  }
  if (node !== null && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      const evaluated = evalImlNode(v, ctx);
      if (evaluated !== undefined) {
        out[k] = evaluated;
      }
    }
    return out;
  }
  return node;
}

describe("Queues & Reviews modules (PR #9)", () => {
  const { spec, validateSchema } = createOpenApiValidator();

  it("passes validateApp with 0 errors and 0 warnings and registers all 5 modules in sync plan", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    // 2 connection /v1/usage + 8 RPCs + 5 Queues & Reviews modules = 15 OpenAPI calls
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(15);

    const plan = buildSyncPlan(REPO_ROOT);
    for (const mod of EXPECTED_MODULES) {
      expect(plan.modules).toContain(mod.name);
    }
  });

  it("enforces common module metadata, dual-connection binding, empty static parameters, and RPC scopes (FIX-3)", () => {
    for (const mod of EXPECTED_MODULES) {
      const meta = readModuleJson<ModuleMetadata>(mod.name, "metadata.json");
      const api = readModuleJson<ModuleApi>(mod.name, "api.imljson");
      const params = readModuleJson<readonly unknown[]>(mod.name, "parameters.imljson");
      const scope = readModuleJson<readonly string[]>(mod.name, "scope.imljson");

      expect(meta.name).toBe(mod.name);
      expect(meta.label).toBe(mod.label);
      expect(meta.typeId).toBe(mod.typeId);
      expect(meta.crud).toBe(mod.crud);
      expect(meta.connection).toBe("pealApiKey");
      expect(meta.altConnection).toBe("pealOAuth2");
      expect(meta.description.endsWith(".")).toBe(true);

      expect(params).toStrictEqual([]);
      expect(scope).toStrictEqual([...mod.scope]);
      expect(api.method).toBe(mod.method);
      expect(api.url.startsWith(mod.urlPrefix)).toBe(true);
    }
  });

  it("implements listQueueSlots with zero filters, List label, null-body safety, and exact OpenAPI QueueSlot output (KILL-4, FIX-8)", () => {
    const meta = readModuleJson<ModuleMetadata>("listQueueSlots", "metadata.json");
    const api = readModuleJson<ModuleApi>("listQueueSlots", "api.imljson");
    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "listQueueSlots",
      "expect.imljson",
    );
    const iface = readModuleJson<readonly ModuleParameter[]>("listQueueSlots", "interface.imljson");
    const sample = readModuleJson<Record<string, unknown>>("listQueueSlots", "samples.imljson");

    expect(meta.label).toBe("List queue slots");
    expect(expectParams).toStrictEqual([
      {
        name: "limit",
        type: "uinteger",
        label: "Limit",
        required: false,
        default: 10,
        advanced: false,
        help: SEARCH_LIMIT_HELP,
      },
    ]);

    // Populated workspace response
    const populatedBody = {
      timeZone: "America/New_York",
      slots: [
        { dayOfWeek: 1, time: { hour: 9, minute: 30 } },
        { dayOfWeek: 3, time: { hour: 14, minute: 0 } },
        { dayOfWeek: 5, time: { hour: 17, minute: 15 } },
      ],
    };
    const iterated = evalImlString(api.response.iterate ?? "", { body: populatedBody });
    expect(Array.isArray(iterated)).toBe(true);
    const outputs = (iterated as unknown[]).slice(0, 2).map((item) =>
      evalImlNode(api.response.output, { body: populatedBody, item }),
    );
    expect(outputs).toStrictEqual([
      { dayOfWeek: 1, time: { hour: 9, minute: 30 }, timeZone: "America/New_York" },
      { dayOfWeek: 3, time: { hour: 14, minute: 0 }, timeZone: "America/New_York" },
    ]);

    // Null & empty responses must emit empty arrays cleanly
    expect(evalImlString(api.response.iterate ?? "", { body: null })).toStrictEqual([]);
    expect(
      evalImlString(api.response.iterate ?? "", { body: { slots: [], timeZone: null } }),
    ).toStrictEqual([]);

    // Interface & sample match OpenAPI WorkspaceQueueSlots fields
    expect(iface.map((f) => f.name)).toStrictEqual(["dayOfWeek", "time", "timeZone"]);
    expect(sample).toStrictEqual({
      dayOfWeek: 1,
      time: { hour: 9, minute: 30 },
      timeZone: "America/New_York",
    });
  });

  it("implements configureQueueSlots without profileId (FIX-4) and matches OpenAPI ConfigureQueueSlotsRequest & CommandReceipt", () => {
    const api = readModuleJson<ModuleApi>("configureQueueSlots", "api.imljson");
    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "configureQueueSlots",
      "expect.imljson",
    );
    const sample = readModuleJson<Record<string, unknown>>(
      "configureQueueSlots",
      "samples.imljson",
    );

    // FIX-4: profileId must NOT exist in expect parameters or api.imljson
    const rawExpect = readFileSync(
      path.join(APP_DIR, "modules", "configureQueueSlots", "expect.imljson"),
      "utf8",
    );
    const rawApi = readFileSync(
      path.join(APP_DIR, "modules", "configureQueueSlots", "api.imljson"),
      "utf8",
    );
    expect(rawExpect).not.toContain("profileId");
    expect(rawApi).not.toContain("profileId");
    expect(expectParams.map((p) => p.name)).toStrictEqual([
      "timeZone",
      "slots",
      "commandId",
      "consistency",
    ]);

    // timeZone uses Make timezone type with editable: true
    const tzParam = expectParams.find((p) => p.name === "timeZone");
    expect(tzParam?.type).toBe("timezone");
    expect(tzParam?.editable).toBe(true);
    expect(tzParam?.required).toBe(true);

    // slots matches OpenAPI QueueSlot: dayOfWeek (0..6) + time { hour (0..23), minute (0..59) }
    const slotsParam = expectParams.find((p) => p.name === "slots");
    expect(slotsParam?.type).toBe("array");
    expect(slotsParam?.required).toBe(true);
    const slotSpec = (slotsParam?.spec as ModuleParameter | undefined)?.spec as
      | readonly ModuleParameter[]
      | undefined;
    const dayParam = slotSpec?.find((p) => p.name === "dayOfWeek");
    const timeParam = slotSpec?.find((p) => p.name === "time");
    expect(dayParam?.type).toBe("select");
    expect(
      Array.isArray(dayParam?.options) ? dayParam.options.map((o) => o.value) : [],
    ).toStrictEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(timeParam?.type).toBe("collection");
    const timeFields = Array.isArray(timeParam?.spec) ? timeParam.spec : [];
    expect(timeFields.map((f) => f.name)).toStrictEqual(["hour", "minute"]);

    // Evaluated request body validates cleanly against OpenAPI ConfigureQueueSlotsRequest (additionalProperties: false)
    const requestPayload = evalImlNode(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        timeZone: "America/New_York",
        slots: [
          { dayOfWeek: 1, time: { hour: 9, minute: 30 } },
          { dayOfWeek: 4, time: { hour: 15, minute: 0 } },
        ],
        commandId: "cmd_queue_01",
        consistency: "strong",
      },
    });
    expect(validateSchema("ConfigureQueueSlotsRequest", requestPayload)).toStrictEqual([]);

    // Optional fields omitted + empty slots still validate cleanly
    const minimalPayload = evalImlNode(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        timeZone: "UTC",
        slots: [],
      },
    });
    expect(minimalPayload).toStrictEqual({
      input: {
        workspaceId: "ws_northstar",
        timeZone: "UTC",
        slots: [],
      },
    });
    expect(validateSchema("ConfigureQueueSlotsRequest", minimalPayload)).toStrictEqual([]);

    // Sample matches OpenAPI CommandReceipt
    expect(validateSchema("CommandReceipt", sample)).toStrictEqual([]);
  });

  it("implements searchReviewBatches with Search label, OpenAPI status enum, mapEntriesToList filtering, and null safety (KILL-4, FIX-8)", () => {
    const meta = readModuleJson<ModuleMetadata>("searchReviewBatches", "metadata.json");
    const api = readModuleJson<ModuleApi>("searchReviewBatches", "api.imljson");
    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "searchReviewBatches",
      "expect.imljson",
    );
    const iface = readModuleJson<readonly ModuleParameter[]>(
      "searchReviewBatches",
      "interface.imljson",
    );
    const sample = readModuleJson<Record<string, unknown>>(
      "searchReviewBatches",
      "samples.imljson",
    );

    expect(meta.label).toBe("Search review batches");
    expect(expectParams.map((p) => p.name)).toStrictEqual(["status", "query", "limit"]);

    // Verify status options match OpenAPI WorkspaceReviews status enum exactly
    const openApiPaths = spec.paths as Record<
      string,
      {
        readonly get?: {
          readonly responses?: {
            readonly "200"?: {
              readonly content?: {
                readonly "application/json"?: {
                  readonly schema?: {
                    readonly anyOf?: readonly {
                      readonly properties?: {
                        readonly batches?: {
                          readonly additionalProperties?: {
                            readonly properties?: {
                              readonly status?: { readonly enum?: readonly string[] };
                            };
                          };
                        };
                      };
                    }[];
                  };
                };
              };
            };
          };
        };
      }
    >;
    const openApiStatusEnum =
      openApiPaths["/v1/WorkspaceReviews/{key}"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema?.anyOf?.[0]?.properties?.batches?.additionalProperties?.properties?.status?.enum;
    const statusParam = expectParams.find((p) => p.name === "status");
    const statusValues = Array.isArray(statusParam?.options)
      ? statusParam.options.map((o) => o.value)
      : [];
    expect(openApiStatusEnum).toBeDefined();
    expect(statusValues).toStrictEqual([...(openApiStatusEnum ?? [])]);

    // limit is optional, default 10, not advanced, exact Make help template
    const limitParam = expectParams.find((p) => p.name === "limit");
    expect(limitParam).toStrictEqual({
      name: "limit",
      type: "uinteger",
      label: "Limit",
      required: false,
      default: 10,
      advanced: false,
      help: SEARCH_LIMIT_HELP,
    });

    // Evaluate mapEntriesToList filtering & descending expiresAt sort
    const reviewsBody = {
      batches: {
        rb_old: {
          title: "November Launch",
          status: "completed",
          postCount: 2,
          decidedCount: 2,
          expiresAt: "2026-11-30T23:59:59.000Z",
          answeredRevisions: { post_1: 0, post_2: 1 },
        },
        rb_dec_early: {
          title: "Week of Dec 8-14",
          status: "open",
          postCount: 3,
          decidedCount: 1,
          expiresAt: "2026-12-15T23:59:59.000Z",
        },
        rb_dec_late: {
          title: "Week of Dec 15-21",
          status: "open",
          postCount: 4,
          decidedCount: 0,
          expiresAt: "2026-12-22T23:59:59.000Z",
        },
      },
    };

    const runSearch = (body: unknown, parameters: Record<string, unknown>) => {
      const temp = evalImlNode(api.temp ?? {}, { body, parameters }) as Record<string, unknown>;
      const list = evalImlString(api.response.iterate ?? "", { body, parameters, temp });
      expect(Array.isArray(list)).toBe(true);
      const limit = typeof parameters.limit === "number" ? parameters.limit : 10;
      return (list as unknown[])
        .slice(0, limit)
        .map((item) => evalImlNode(api.response.output, { body, parameters, temp, item }));
    };

    // Unfiltered -> sorted by expiresAt desc with injected id
    const allResults = runSearch(reviewsBody, {}) as readonly Record<string, unknown>[];
    expect(allResults.map((r) => r.id)).toStrictEqual(["rb_dec_late", "rb_dec_early", "rb_old"]);

    // Filtered by status + query
    const filtered = runSearch(reviewsBody, { status: "open", query: "dec 15" }) as readonly Record<
      string,
      unknown
    >[];
    expect(filtered.map((r) => r.id)).toStrictEqual(["rb_dec_late"]);

    // Null & empty map safety
    expect(runSearch(null, {})).toStrictEqual([]);
    expect(runSearch({ batches: {} }, {})).toStrictEqual([]);

    // Interface & sample field parity
    expect(iface.map((f) => f.name)).toStrictEqual([
      "id",
      "title",
      "status",
      "postCount",
      "decidedCount",
      "expiresAt",
      "answeredRevisions",
    ]);
    expect(sample.status).toBe("open");
    expect(typeof sample.id).toBe("string");
  });

  it("implements createReviewBatch with date expiresAt, auto-generated reviewBatchId, rpcListPosts postIds, and OpenAPI parity (FIX-8)", () => {
    const api = readModuleJson<ModuleApi>("createReviewBatch", "api.imljson");
    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "createReviewBatch",
      "expect.imljson",
    );
    const sample = readModuleJson<Record<string, unknown>>("createReviewBatch", "samples.imljson");

    const titleParam = expectParams.find((p) => p.name === "title");
    const postIdsParam = expectParams.find((p) => p.name === "postIds");
    const expiresAtParam = expectParams.find((p) => p.name === "expiresAt");
    const reviewBatchIdParam = expectParams.find((p) => p.name === "reviewBatchId");

    expect(titleParam?.required).toBe(true);
    expect(postIdsParam?.options).toBe("rpc://rpcListPosts");
    expect(postIdsParam?.required).toBe(true);
    expect(postIdsParam?.multiple).toBe(true);
    expect(expiresAtParam?.type).toBe("date");
    expect(expiresAtParam?.required).toBe(true);
    expect(reviewBatchIdParam?.required).toBe(false);
    expect(reviewBatchIdParam?.advanced).toBe(true);
    expect(reviewBatchIdParam?.validate?.pattern).toBe("^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$");

    // Auto-generated reviewBatchId when omitted
    const generatedPayload = evalImlNode(api.body, {
      connection: { workspaceId: "ws_northstar" },
      uuid: "550e8400-e29b-41d4-a716-446655440000",
      parameters: {
        title: "Week of Dec 15-21",
        postIds: ["post_q4_launch", "post_q4_recap"],
        expiresAt: "2026-12-22T23:59:59.000Z",
      },
    }) as { readonly input: Record<string, unknown> };

    expect(generatedPayload.input.reviewBatchId).toBe(
      "rb_550e8400-e29b-41d4-a716-446655440000",
    );
    expect(String(generatedPayload.input.reviewBatchId)).toMatch(
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u,
    );
    expect(generatedPayload.input.expiresAt).toBe("2026-12-22T23:59:59.000+00:00");
    expect(validateSchema("CreateReviewBatchRequest", generatedPayload)).toStrictEqual([]);

    // Explicit custom reviewBatchId preserved
    const customPayload = evalImlNode(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        title: "Week of Dec 15-21",
        postIds: ["post_q4_launch"],
        expiresAt: "2026-12-22T23:59:59.000Z",
        reviewBatchId: "rev_wk51_northstar",
        commandId: "cmd_review_batch_wk51",
        consistency: "strong",
      },
    }) as { readonly input: Record<string, unknown> };

    expect(customPayload.input.reviewBatchId).toBe("rev_wk51_northstar");
    expect(validateSchema("CreateReviewBatchRequest", customPayload)).toStrictEqual([]);

    // Sample matches OpenAPI CreateReviewBatchResponse
    expect(validateSchema("CreateReviewBatchResponse", sample)).toStrictEqual([]);
  });

  it("implements revokeReviewBatch with irreversible warning, mode:edit Review batch ID select, and OpenAPI parity (FIX-8)", () => {
    const meta = readModuleJson<ModuleMetadata>("revokeReviewBatch", "metadata.json");
    const api = readModuleJson<ModuleApi>("revokeReviewBatch", "api.imljson");
    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "revokeReviewBatch",
      "expect.imljson",
    );
    const sample = readModuleJson<Record<string, unknown>>("revokeReviewBatch", "samples.imljson");

    expect(meta.crud).toBe("delete");
    expect(meta.description).toContain("This action cannot be undone.");

    const idParam = expectParams.find((p) => p.name === "reviewBatchId");
    expect(idParam?.type).toBe("select");
    expect(idParam?.mode).toBe("edit");
    expect(idParam?.label).toBe("Review batch ID");
    expect(idParam?.options).toBe("rpc://rpcListReviewBatches");
    expect(idParam?.required).toBe(true);

    const requestPayload = evalImlNode(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        reviewBatchId: "rev_wk51_northstar",
        commandId: "cmd_revoke_01",
        consistency: "eventual",
      },
    });
    expect(validateSchema("RevokeReviewBatchRequest", requestPayload)).toStrictEqual([]);
    expect(validateSchema("CommandReceipt", sample)).toStrictEqual([]);
  });
});
