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

const EXPECTED_MODULES = [
  {
    name: "searchOrganicAccountAnalytics",
    label: "Search organic account analytics",
    typeId: 9,
    method: "GET",
    url: "/v1/analytics/accounts",
    openApiPath: "/v1/analytics/accounts",
    scopes: ["workspace:read"],
  },
  {
    name: "searchOrganicPostAnalytics",
    label: "Search organic post analytics",
    typeId: 9,
    method: "GET",
    url: "/v1/analytics/posts",
    openApiPath: "/v1/analytics/posts",
    scopes: ["workspace:read"],
  },
  {
    name: "searchPaidAdAnalytics",
    label: "Search paid ad analytics",
    typeId: 9,
    method: "GET",
    url: "/v1/analytics/ads",
    openApiPath: "/v1/analytics/ads",
    scopes: ["ads:read", "workspace:read"],
  },
  {
    name: "getAnalyticsDelta",
    label: "Get analytics delta",
    typeId: 4,
    crud: "read",
    method: "GET",
    url: "/v1/analytics/delta",
    openApiPath: "/v1/analytics/delta",
    scopes: ["workspace:read"],
  },
  {
    name: "searchAdAccounts",
    label: "Search ad accounts",
    typeId: 9,
    method: "GET",
    url: "/v1/WorkspaceAds/{{connection.workspaceId}}",
    openApiPath: "/v1/WorkspaceAds/{key}",
    scopes: ["ads:read"],
  },
  {
    name: "searchAdChangeSheets",
    label: "Search ad change sheets",
    typeId: 9,
    method: "GET",
    url: "/v1/WorkspaceAds/{{connection.workspaceId}}",
    openApiPath: "/v1/WorkspaceAds/{key}",
    scopes: ["ads:read"],
  },
  {
    name: "getAdChangeSheet",
    label: "Get an ad change sheet",
    typeId: 4,
    crud: "read",
    method: "GET",
    url: "/v1/ads/change-sheets/{{parameters.changeSheetId}}",
    openApiPath: "/v1/ads/change-sheets/{changeSheetId}",
    scopes: ["ads:read"],
  },
  {
    name: "proposeAdChangeSheet",
    label: "Propose an ad change sheet",
    typeId: 4,
    crud: "create",
    method: "POST",
    url: "/v1/ads/change-sheets",
    openApiPath: "/v1/ads/change-sheets",
    scopes: ["ads:propose", "ads:read"],
  },
] as const;

const MAKE_SEARCH_LIMIT_HELP =
  "Maximum number of results to return and work with during one execution cycle. For information about setting limits, see our Help Center.";

interface ModuleMetadata {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly typeId: number;
  readonly crud?: string;
  readonly connection: string;
  readonly altConnection: string;
}

interface ModuleApi {
  readonly url: string;
  readonly method: string;
  readonly headers?: Record<string, string>;
  readonly qs?: Record<string, string | number>;
  readonly temp?: Record<string, unknown>;
  readonly body?: Record<string, unknown>;
  readonly pagination?: {
    readonly qs?: Record<string, string | number>;
    readonly condition: string;
  };
  readonly response: {
    readonly valid?: {
      readonly condition: string;
      readonly type?: string;
      readonly message: string;
    };
    readonly iterate?: string;
    readonly output: string;
    readonly limit?: string | number;
  };
}

interface ParameterSpec {
  readonly name: string;
  readonly type: string;
  readonly label: string;
  readonly help?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly default?: unknown;
  readonly mode?: string;
  readonly options?: string | readonly { readonly label: string; readonly value: string }[];
  readonly spec?: ParameterSpec | readonly ParameterSpec[];
  readonly validate?: Record<string, unknown>;
}

interface OpenApiSchema {
  readonly $ref?: string;
  readonly type?: string;
  readonly enum?: readonly string[];
  readonly properties?: Record<string, OpenApiSchema>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | OpenApiSchema;
  readonly items?: OpenApiSchema;
  readonly anyOf?: readonly OpenApiSchema[];
}

interface OpenApiDocument {
  readonly paths: Record<
    string,
    Record<
      string,
      {
        readonly parameters?: readonly { readonly name: string; readonly in: string }[];
        readonly requestBody?: {
          readonly content?: {
            readonly "application/json"?: { readonly schema?: OpenApiSchema };
          };
        };
        readonly responses?: Record<
          string,
          {
            readonly content?: {
              readonly "application/json"?: { readonly schema?: OpenApiSchema };
            };
          }
        >;
      }
    >
  >;
  readonly components: { readonly schemas: Record<string, OpenApiSchema> };
}

function readModuleJson<T>(modName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "modules", modName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

function loadMapEntriesToList(): (
  record: unknown,
  idField?: string,
  filters?: Record<string, unknown>,
  sortField?: string,
  sortDir?: string,
) => Record<string, unknown>[] {
  const source = readFileSync(path.join(APP_DIR, "functions", "mapEntriesToList", "code.js"), "utf8");
  const sandbox: Record<string, unknown> = {};
  vm.runInContext(source, vm.createContext(sandbox), { timeout: 5000 });
  const fn = sandbox.mapEntriesToList;
  if (typeof fn !== "function") {
    throw new Error("Expected mapEntriesToList function");
  }
  return fn as (
    record: unknown,
    idField?: string,
    filters?: Record<string, unknown>,
    sortField?: string,
    sortDir?: string,
  ) => Record<string, unknown>[];
}

function evalImlExpression(expr: string, ctx: Record<string, unknown>): unknown {
  const mapEntriesToList = loadMapEntriesToList();
  const sandbox: Record<string, unknown> = {
    ...ctx,
    mapEntriesToList,
    imlIf: (cond: unknown, thenVal: unknown, elseVal: unknown): unknown =>
      Boolean(cond) ? thenVal : elseVal,
    upper: (val: unknown): string => (typeof val === "string" ? val.toUpperCase() : ""),
  };
  const context = vm.createContext(sandbox);

  const toSafeJs = (iml: string): string =>
    iml
      .replace(/\bif\s*\(/gu, "imlIf(")
      .replace(/\bbody\.([A-Za-z0-9_]+)/gu, "body?.$1");

  const whole = /^\{\{([\s\S]+)\}\}$/u.exec(expr.trim());
  if (whole?.[1] && !whole[1].includes("{{")) {
    return vm.runInContext(`(${toSafeJs(whole[1])})`, context, { timeout: 2000 });
  }

  return expr.replace(/\{\{([^}]+)\}\}/gu, (_m, inner: string) => {
    const val = vm.runInContext(`(${toSafeJs(inner)})`, context, { timeout: 2000 });
    return val === undefined || val === null ? "" : String(val);
  });
}

function createOpenApiValidator(): {
  readonly doc: OpenApiDocument;
  readonly validateSchema: (schema: OpenApiSchema, payload: unknown) => readonly string[];
  readonly validateNamedSchema: (schemaName: string, payload: unknown) => readonly string[];
} {
  const doc = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;
  const ajv = new Ajv({ allErrors: true, strict: false, unicodeRegExp: false });
  ajv.addSchema(doc, "peal-openapi");

  return {
    doc,
    validateSchema(schema: OpenApiSchema, payload: unknown): readonly string[] {
      // Rewrite local #/components/schemas/* refs to peal-openapi#/components/schemas/*
      const rewritten = JSON.parse(
        JSON.stringify(schema).replace(
          /"#\/components\/schemas\//gu,
          '"peal-openapi#/components/schemas/',
        ),
      ) as Record<string, unknown>;
      const compiled = ajv.compile(rewritten);
      if (compiled(payload)) return [];
      return (compiled.errors ?? []).map(
        (err) => `${err.instancePath || "/"}: ${err.message ?? "invalid"} ${JSON.stringify(err.params)}`,
      );
    },
    validateNamedSchema(schemaName: string, payload: unknown): readonly string[] {
      const validate = ajv.getSchema(`peal-openapi#/components/schemas/${schemaName}`);
      if (!validate) throw new Error(`Schema "${schemaName}" not found`);
      if (validate(payload)) return [];
      return (validate.errors ?? []).map(
        (err) => `${err.instancePath || "/"}: ${err.message ?? "invalid"} ${JSON.stringify(err.params)}`,
      );
    },
  };
}

function getWorkspaceAdsItemSchema(
  doc: OpenApiDocument,
  collectionKey: "accounts" | "proposals",
): OpenApiSchema {
  const viewSchema =
    doc.paths["/v1/WorkspaceAds/{key}"]?.get?.responses?.["200"]?.content?.["application/json"]
      ?.schema;
  const objBranch = viewSchema?.anyOf?.find((b) => b.type === "object");
  const mapSchema = objBranch?.properties?.[collectionKey];
  if (!mapSchema?.additionalProperties || typeof mapSchema.additionalProperties !== "object") {
    throw new Error(`Missing WorkspaceAds.${collectionKey} map schema`);
  }
  return mapSchema.additionalProperties;
}

describe("Analytics & Ads modules (PR #10)", () => {
  const { doc, validateSchema, validateNamedSchema } = createOpenApiValidator();

  it("validates all 8 modules with 0 errors and 0 warnings via validateApp and includes them in sync plan", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(18);

    const plan = buildSyncPlan(REPO_ROOT);
    for (const mod of EXPECTED_MODULES) {
      expect(plan.modules).toContain(mod.name);
    }
  });

  it("enforces metadata, dual connection bindings, empty static parameters, search limit rules, and select ID labels", () => {
    for (const spec of EXPECTED_MODULES) {
      const meta = readModuleJson<ModuleMetadata>(spec.name, "metadata.json");
      const api = readModuleJson<ModuleApi>(spec.name, "api.imljson");
      const params = readModuleJson<ParameterSpec[]>(spec.name, "parameters.imljson");
      const expectParams = readModuleJson<ParameterSpec[]>(spec.name, "expect.imljson");
      const scope = readModuleJson<string[]>(spec.name, "scope.imljson");

      expect(meta.name).toBe(spec.name);
      expect(meta.label).toBe(spec.label);
      expect(meta.typeId).toBe(spec.typeId);
      expect(meta.connection).toBe("pealApiKey");
      expect(meta.altConnection).toBe("pealOAuth2");
      expect(meta.description.endsWith(".")).toBe(true);
      if ("crud" in spec) {
        expect(meta.crud).toBe(spec.crud);
      }

      expect(api.method).toBe(spec.method);
      expect(api.url).toBe(spec.url);
      expect(params).toStrictEqual([]);
      expect(scope).toStrictEqual([...spec.scopes]);

      // FIX-8: select label ID rule
      for (const p of expectParams) {
        if (p.type === "select") {
          if (p.mode === "edit") {
            expect(p.label).toContain("ID");
          } else {
            expect(p.label).not.toContain("ID");
          }
        }
      }

      // FIX-8: Search module limit rules
      if (spec.typeId === 9) {
        const lastParam = expectParams[expectParams.length - 1];
        expect(lastParam?.name).toBe("limit");
        expect(lastParam?.type).toBe("uinteger");
        expect(lastParam?.default).toBe(10);
        expect(lastParam?.required).toBe(false);
        expect(lastParam?.advanced).toBe(false);
        expect(lastParam?.help).toBe(MAKE_SEARCH_LIMIT_HELP);
      }
    }
  });

  it("matches OpenAPI query params, enum options, interface fields, and sample schemas across all 8 modules", () => {
    // 1. Verify query parameters exist in OpenAPI for all GET endpoints with qs
    for (const spec of EXPECTED_MODULES) {
      const api = readModuleJson<ModuleApi>(spec.name, "api.imljson");
      const op = doc.paths[spec.openApiPath]?.[spec.method.toLowerCase()];
      expect(op).toBeDefined();

      const allowedQueryParams = new Set(
        (op?.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name),
      );
      for (const key of Object.keys(api.qs ?? {})) {
        expect(allowedQueryParams.has(key)).toBe(true);
      }
      for (const key of Object.keys(api.pagination?.qs ?? {})) {
        expect(allowedQueryParams.has(key)).toBe(true);
      }
    }

    // 2. Verify static select options match OpenAPI enums verbatim
    const socialPlatforms = doc.components.schemas.SocialPlatform?.enum ?? [];
    const adNetworks = doc.components.schemas.AdNetwork?.enum ?? [];
    const adAccountStatuses = doc.components.schemas.AdAccountStatus?.enum ?? [];
    const adChangeKinds = doc.components.schemas.AdChangeKind?.enum ?? [];
    const adChangeStatuses = doc.components.schemas.AdChangeStatus?.enum ?? [];

    const expectOptionValues = (modName: string, paramName: string): string[] => {
      const expectParams = readModuleJson<ParameterSpec[]>(modName, "expect.imljson");
      const param = expectParams.find((p) => p.name === paramName);
      expect(param).toBeDefined();
      expect(Array.isArray(param?.options)).toBe(true);
      return (param?.options as readonly { readonly value: string }[]).map((o) => o.value);
    };

    expect(expectOptionValues("searchOrganicAccountAnalytics", "platform")).toStrictEqual([...socialPlatforms]);
    expect(expectOptionValues("searchOrganicPostAnalytics", "platform")).toStrictEqual([...socialPlatforms]);
    expect(expectOptionValues("searchPaidAdAnalytics", "network")).toStrictEqual([...adNetworks]);
    expect(expectOptionValues("searchAdAccounts", "network")).toStrictEqual([...adNetworks]);
    expect(expectOptionValues("searchAdAccounts", "status")).toStrictEqual([...adAccountStatuses]);
    expect(expectOptionValues("searchAdChangeSheets", "network")).toStrictEqual([...adNetworks]);
    expect(expectOptionValues("searchAdChangeSheets", "kind")).toStrictEqual([...adChangeKinds]);
    expect(expectOptionValues("searchAdChangeSheets", "status")).toStrictEqual([...adChangeStatuses]);
    expect(expectOptionValues("proposeAdChangeSheet", "network")).toStrictEqual([...adNetworks]);
    expect(expectOptionValues("proposeAdChangeSheet", "kind")).toStrictEqual([...adChangeKinds]);

    // 3. Validate samples.imljson & interface.imljson parity against OpenAPI schemas
    const namedSchemaChecks: readonly { readonly mod: string; readonly schema: string }[] = [
      { mod: "searchOrganicAccountAnalytics", schema: "OrganicAccountMetricSnapshot" },
      { mod: "searchOrganicPostAnalytics", schema: "OrganicPostMetricSnapshot" },
      { mod: "searchPaidAdAnalytics", schema: "PaidAdDailyMetric" },
      { mod: "getAnalyticsDelta", schema: "AnalyticsDeltaPage" },
      { mod: "getAdChangeSheet", schema: "AdChangeSheet" },
      { mod: "proposeAdChangeSheet", schema: "AdChangeSheet" },
    ];

    for (const check of namedSchemaChecks) {
      const sample = readModuleJson<Record<string, unknown>>(check.mod, "samples.imljson");
      expect(validateNamedSchema(check.schema, sample)).toStrictEqual([]);

      const iface = readModuleJson<ParameterSpec[]>(check.mod, "interface.imljson");
      const schemaProps = Object.keys(doc.components.schemas[check.schema]?.properties ?? {}).sort();
      const ifaceNames = iface.map((f) => f.name).sort();
      expect(ifaceNames).toStrictEqual(schemaProps);
    }

    // 4. Validate nested AnalyticsDeltaPage item interfaces match OpenAPI schemas
    const deltaIface = readModuleJson<ParameterSpec[]>("getAnalyticsDelta", "interface.imljson");
    const nestedChecks: readonly [string, string][] = [
      ["organicAccounts", "OrganicAccountMetricSnapshot"],
      ["organicPosts", "OrganicPostMetricSnapshot"],
      ["paidAds", "PaidAdDailyMetric"],
    ];
    for (const [fieldName, schemaName] of nestedChecks) {
      const arrField = deltaIface.find((f) => f.name === fieldName);
      const collectionSpec = arrField?.spec as ParameterSpec | undefined;
      const itemFields = (collectionSpec?.spec as readonly ParameterSpec[] | undefined) ?? [];
      expect(itemFields.map((f) => f.name).sort()).toStrictEqual(
        Object.keys(doc.components.schemas[schemaName]?.properties ?? {}).sort(),
      );
    }

    // 5. Validate WorkspaceAds map item samples + interfaces (accounts & proposals + injected id)
    for (const [modName, collectionKey] of [
      ["searchAdAccounts", "accounts"],
      ["searchAdChangeSheets", "proposals"],
    ] as const) {
      const itemSchema = getWorkspaceAdsItemSchema(doc, collectionKey);
      const sample = readModuleJson<Record<string, unknown>>(modName, "samples.imljson");
      const { id, ...rest } = sample;
      expect(typeof id).toBe("string");
      expect((id as string).length).toBeGreaterThan(0);
      expect(validateSchema(itemSchema, rest)).toStrictEqual([]);

      const iface = readModuleJson<ParameterSpec[]>(modName, "interface.imljson");
      const expectedKeys = ["id", ...Object.keys(itemSchema.properties ?? {})].sort();
      expect(iface.map((f) => f.name).sort()).toStrictEqual(expectedKeys);
    }
  });

  it("enforces KILL-8 HTTP 202 backfill guard on searchOrganicPostAnalytics", () => {
    const api = readModuleJson<ModuleApi>("searchOrganicPostAnalytics", "api.imljson");
    const valid = api.response.valid;
    expect(valid).toBeDefined();
    expect(valid?.type).toBe("RateLimitError");

    // 202 backfill pending -> rejected with actionable message
    const backfillBody = {
      backfillJobId: "bf_northstar_001",
      backfillPending: true,
      estimatedReadyInSeconds: 45,
      strictSeparationInvariant: "organic_and_paid_never_blended",
    };
    expect(validateNamedSchema("AnalyticsBackfillPendingResponse", backfillBody)).toStrictEqual([]);

    const cond202 = evalImlExpression(valid!.condition, {
      statusCode: 202,
      body: backfillBody,
    });
    expect(cond202).toBe(false);

    const msg202 = evalImlExpression(valid!.message, {
      statusCode: 202,
      body: backfillBody,
    });
    expect(msg202).toBe(
      "[202] Organic post analytics backfill is still running (job bf_northstar_001). Retry in approximately 45 seconds.",
    );

    // 200 backfillPending: false -> accepted
    const cond200 = evalImlExpression(valid!.condition, {
      statusCode: 200,
      body: {
        backfillPending: false,
        data: [],
        pagination: { hasMore: false, nextCursor: null },
        strictSeparationInvariant: "organic_and_paid_never_blended",
      },
    });
    expect(cond200).toBe(true);
  });

  it("evaluates KILL-4 WorkspaceAds map-to-list iteration for searchAdAccounts and searchAdChangeSheets across populated, filtered, empty, and null bodies", () => {
    const accountsApi = readModuleJson<ModuleApi>("searchAdAccounts", "api.imljson");
    const sheetsApi = readModuleJson<ModuleApi>("searchAdChangeSheets", "api.imljson");

    const workspaceAdsBody = {
      accounts: {
        adacc_b: {
          displayName: "Northstar UK Google",
          network: "google",
          status: "connectedReadOnly",
          currency: "GBP",
          currentMonthSpendCents: 42000,
          ceiling: { currency: "GBP", dailyBudgetCapCents: 20000, monthlySpendCeilingCents: 500000 },
        },
        adacc_a: {
          displayName: "Northstar US Meta",
          network: "meta",
          status: "writesApproved",
          currency: "USD",
          currentMonthSpendCents: 184500,
          ceiling: { currency: "USD", dailyBudgetCapCents: 50000, monthlySpendCeilingCents: 1000000 },
        },
      },
      proposals: {
        cs_02: {
          adAccountId: "adacc_b",
          network: "google",
          kind: "pauseCampaign",
          status: "verified",
          targetRef: "cmp_uk_search",
          field: "status",
          currentValue: "ENABLED",
          proposedValue: "PAUSED",
          rationale: "Pause underperforming keyword group.",
        },
        cs_01: {
          adAccountId: "adacc_a",
          network: "meta",
          kind: "updateBudget",
          status: "pendingApproval",
          targetRef: "cmp_us_launch",
          field: "daily_budget",
          currentValue: "100.00 USD",
          proposedValue: "115.00 USD",
          rationale: "Scale profitable retargeting campaign.",
        },
      },
    };

    // Unfiltered accounts sorted ascending by displayName
    const allAccounts = evalImlExpression(accountsApi.response.iterate!, {
      body: workspaceAdsBody,
      temp: { filters: { network: undefined, status: undefined } },
    }) as Record<string, unknown>[];
    expect(allAccounts.map((a) => a.id)).toStrictEqual(["adacc_b", "adacc_a"]);

    // Filtered accounts by network & status
    const filteredAccounts = evalImlExpression(accountsApi.response.iterate!, {
      body: workspaceAdsBody,
      temp: { filters: { network: "meta", status: "writesApproved" } },
    }) as Record<string, unknown>[];
    expect(filteredAccounts.map((a) => a.id)).toStrictEqual(["adacc_a"]);

    // Null WorkspaceAds body returns empty array safely
    expect(
      evalImlExpression(accountsApi.response.iterate!, {
        body: null,
        temp: { filters: {} },
      }),
    ).toStrictEqual([]);

    // Unfiltered change sheets sorted ascending by status ("pendingApproval" before "verified")
    const allSheets = evalImlExpression(sheetsApi.response.iterate!, {
      body: workspaceAdsBody,
      temp: { filters: {} },
    }) as Record<string, unknown>[];
    expect(allSheets.map((s) => s.id)).toStrictEqual(["cs_01", "cs_02"]);

    // Filtered change sheets
    const filteredSheets = evalImlExpression(sheetsApi.response.iterate!, {
      body: workspaceAdsBody,
      temp: {
        filters: {
          adAccountId: "adacc_a",
          network: "meta",
          kind: "updateBudget",
          status: "pendingApproval",
        },
      },
    }) as Record<string, unknown>[];
    expect(filteredSheets.map((s) => s.id)).toStrictEqual(["cs_01"]);

    // Null body on change sheets returns empty array safely
    expect(
      evalImlExpression(sheetsApi.response.iterate!, {
        body: null,
        temp: { filters: {} },
      }),
    ).toStrictEqual([]);
  });

  it("constructs OpenAPI-valid ProposeChangeSheetRequest bodies with minor-unit guidance and optional idempotency-key header", () => {
    const api = readModuleJson<ModuleApi>("proposeAdChangeSheet", "api.imljson");
    const expectParams = readModuleJson<ParameterSpec[]>("proposeAdChangeSheet", "expect.imljson");
    const requestSchema = doc.components.schemas.ProposeChangeSheetRequest;
    expect(requestSchema).toBeDefined();

    // Every body property must match ProposeChangeSheetRequest verbatim (additionalProperties: false)
    expect(Object.keys(api.body ?? {}).sort()).toStrictEqual(
      Object.keys(requestSchema?.properties ?? {}).sort(),
    );

    // Every required OpenAPI field must be required in expect.imljson
    for (const reqField of requestSchema?.required ?? []) {
      const p = expectParams.find((item) => item.name === reqField);
      expect(p?.required).toBe(true);
    }

    // Minor units fields must document minor units / cents clearly in help text
    const curBudget = expectParams.find((p) => p.name === "currentDailyBudgetMinorUnits");
    const propBudget = expectParams.find((p) => p.name === "proposedDailyBudgetMinorUnits");
    expect(curBudget?.help?.toLowerCase()).toContain("minor unit");
    expect(curBudget?.help?.toLowerCase()).toContain("cents");
    expect(propBudget?.help?.toLowerCase()).toContain("minor unit");
    expect(propBudget?.help?.toLowerCase()).toContain("cents");

    // Idempotency key header present
    expect(api.headers?.["idempotency-key"]).toBe("{{parameters.idempotencyKey}}");

    // Evaluate request body with lowercase currency + minor units -> validates against OpenAPI
    const evalBody = (parameters: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(api.body ?? {})) {
        const evaluated = typeof v === "string" ? evalImlExpression(v, { parameters }) : v;
        if (evaluated !== undefined) out[k] = evaluated;
      }
      return out;
    };

    const fullPayload = evalBody({
      adAccountId: "adacc_northstar_meta_us",
      network: "meta",
      kind: "updateBudget",
      targetRef: "cmp_northstar_q2_launch",
      field: "daily_budget",
      currentValue: "100.00 USD",
      proposedValue: "115.00 USD",
      rationale: "Scale daily budget by 15% based on strong 7d ROAS.",
      currency: "usd",
      currentDailyBudgetMinorUnits: 10000,
      proposedDailyBudgetMinorUnits: 11500,
    });
    expect(fullPayload.currency).toBe("USD");
    expect(validateNamedSchema("ProposeChangeSheetRequest", fullPayload)).toStrictEqual([]);

    // Non-budget proposal omitting optional minor-unit fields -> still validates against OpenAPI
    const pausePayload = evalBody({
      adAccountId: "adacc_northstar_meta_us",
      network: "meta",
      kind: "pauseCampaign",
      targetRef: "cmp_northstar_q2_launch",
      field: "status",
      currentValue: "ACTIVE",
      proposedValue: "PAUSED",
      rationale: "Pause campaign during landing page maintenance.",
      currency: "EUR",
    });
    expect(validateNamedSchema("ProposeChangeSheetRequest", pausePayload)).toStrictEqual([]);
  });

  it("preserves Peal strict organic/paid separation, accurate OAuth scopes, and zero human-only ad actions", () => {
    // Organic endpoints must not require ads:read and must emit scope: "organic"
    for (const mod of ["searchOrganicAccountAnalytics", "searchOrganicPostAnalytics"]) {
      const scope = readModuleJson<string[]>(mod, "scope.imljson");
      const sample = readModuleJson<Record<string, unknown>>(mod, "samples.imljson");
      expect(scope).toStrictEqual(["workspace:read"]);
      expect(sample.scope).toBe("organic");
    }

    // Paid ad analytics must require ads:read (+ workspace:read for rpcListProfiles) and emit scope: "paid"
    const paidScope = readModuleJson<string[]>("searchPaidAdAnalytics", "scope.imljson");
    const paidSample = readModuleJson<Record<string, unknown>>("searchPaidAdAnalytics", "samples.imljson");
    expect(paidScope).toStrictEqual(["ads:read", "workspace:read"]);
    expect(paidSample.scope).toBe("paid");

    // getAnalyticsDelta must NOT depend on rpcListAdAccounts (so workspace:read-only tokens work)
    const deltaExpect = readModuleJson<ParameterSpec[]>("getAnalyticsDelta", "expect.imljson");
    const deltaAdAcc = deltaExpect.find((p) => p.name === "adAccountId");
    expect(deltaAdAcc?.type).toBe("text");
    expect(deltaAdAcc?.help).toContain("ads:read");
    expect(deltaAdAcc?.help).toContain("Additional scopes");

    // Zero human-only approve/reject/rollback/write-config/connect/disconnect ad endpoints
    const forbiddenSubstrings = [
      "/approve",
      "/reject",
      "/rollback",
      "ApproveAdChange",
      "RejectAdChange",
      "RollbackAdChange",
      "ConfigureAdAccountWrites",
      "ConnectAdAccount",
      "DisconnectAdAccount",
      "/v1/ads/connections",
      "/v1/ads/accounts/",
    ];
    for (const spec of EXPECTED_MODULES) {
      const rawApi = readFileSync(path.join(APP_DIR, "modules", spec.name, "api.imljson"), "utf8");
      for (const forbidden of forbiddenSubstrings) {
        expect(rawApi).not.toContain(forbidden);
      }
    }
  });
});
