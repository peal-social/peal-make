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

const MAKE_SEARCH_LIMIT_HELP =
  "Maximum number of results to return and work with during one execution cycle. For information about setting limits, see our Help Center.";

const EXPECTED_MODULES = [
  {
    name: "searchProfiles",
    label: "Search profiles",
    description: "Returns a list of profiles in the workspace filtered by external ID.",
    typeId: 9,
    crud: undefined,
    method: "GET",
    openApiPath: "/v1/profiles",
    scopes: ["workspace:read"],
  },
  {
    name: "getProfile",
    label: "Get a profile",
    description: "Returns information about a specific profile by its ID.",
    typeId: 4,
    crud: "read",
    method: "GET",
    openApiPath: "/v1/profiles/{profileId}",
    scopes: ["workspace:read"],
  },
  {
    name: "createProfile",
    label: "Create a profile",
    description: "Creates a new customer profile to group social accounts.",
    typeId: 4,
    crud: "create",
    method: "POST",
    openApiPath: "/v1/profiles",
    scopes: ["workspace:write"],
  },
  {
    name: "upsertProfile",
    label: "Create or update a profile",
    description:
      "Creates a new profile or updates an existing one if a matching external ID is found.",
    typeId: 4,
    crud: "update",
    method: "PUT",
    openApiPath: "/v1/profiles/by-external/{externalId}",
    scopes: ["workspace:write"],
  },
  {
    name: "searchSocialAccounts",
    label: "Search social accounts",
    description:
      "Returns a list of connected social accounts filtered by platform, status, or profile.",
    typeId: 9,
    crud: undefined,
    method: "GET",
    openApiPath: "/v1/WorkspaceConnections/{key}",
    scopes: ["workspace:read"],
  },
  {
    name: "getConnectSession",
    label: "Get a connect session",
    description:
      "Returns the current status and details of a customer social-account connect session.",
    typeId: 4,
    crud: "read",
    method: "GET",
    openApiPath: "/v1/connect-sessions/{sessionId}",
    scopes: ["workspace:read"],
  },
  {
    name: "createConnectSession",
    label: "Create a connect session",
    description:
      "Creates a hosted OAuth connect session URL so a customer can connect a social account.",
    typeId: 4,
    crud: "create",
    method: "POST",
    openApiPath: "/v1/connect-sessions",
    scopes: ["workspace:write", "workspace:read"],
  },
  {
    name: "connectBlueskyAccount",
    label: "Connect a Bluesky account",
    description: "Connects a Bluesky account using a handle and app password.",
    typeId: 4,
    crud: "create",
    method: "POST",
    openApiPath: "/v1/connections/bluesky/app-password",
    scopes: ["workspace:write", "workspace:read"],
  },
  {
    name: "finalizeConnectSession",
    label: "Finalize a connect session",
    description:
      "Completes a customer connect session by selecting the target page or account.",
    typeId: 4,
    crud: "update",
    method: "POST",
    openApiPath: "/v1/connect-sessions/{sessionId}/finalize",
    scopes: ["workspace:write"],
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

interface ModuleApi {
  readonly url: string;
  readonly method: string;
  readonly encodeUrl?: boolean;
  readonly headers?: Record<string, string>;
  readonly qs?: Record<string, string | number>;
  readonly temp?: Record<string, unknown>;
  readonly body?: Record<string, unknown>;
  readonly pagination?: {
    readonly qs?: Record<string, string | number>;
    readonly condition: string;
  };
  readonly response: {
    readonly iterate?: string;
    readonly output: unknown;
    readonly limit?: string | number;
  };
  readonly log?: {
    readonly sanitize?: readonly string[];
  };
}

interface MakeParam {
  readonly name: string;
  readonly type: string;
  readonly label?: string;
  readonly mode?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly default?: unknown;
  readonly help?: string;
  readonly options?: string | readonly { readonly label: string; readonly value: string }[];
  readonly spec?: MakeParam | readonly MakeParam[];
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

interface OpenApiOperation {
  readonly parameters?: readonly {
    readonly name: string;
    readonly in: string;
  }[];
  readonly requestBody?: {
    readonly content?: {
      readonly "application/json"?: {
        readonly schema?: OpenApiSchema;
      };
    };
  };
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
  readonly components?: {
    readonly schemas?: Record<string, OpenApiSchema>;
  };
}

function readModuleJson<T>(modName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "modules", modName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

function loadOpenApi(): OpenApiDocument {
  return JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;
}

function resolveRef(doc: OpenApiDocument, schema: OpenApiSchema): OpenApiSchema {
  let current = schema;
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
      .map((branch) => resolveRef(doc, branch))
      .filter((branch) => branch.type !== "null");
    if (nonNull.length === 1 && nonNull[0]) {
      return nonNull[0];
    }
  }
  return current;
}

function inlineSchema(doc: OpenApiDocument, schema: OpenApiSchema): Record<string, unknown> {
  const deref = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(deref);
    if (typeof node !== "object" || node === null) return node;
    const obj = node as Record<string, unknown>;
    if (typeof obj.$ref === "string") {
      const target = resolveRef(doc, { $ref: obj.$ref });
      return deref(target);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = deref(v);
    }
    return out;
  };
  return deref(schema) as Record<string, unknown>;
}

function loadCustomFunction(fnName: string): (...args: unknown[]) => unknown {
  const code = readFileSync(path.join(APP_DIR, "functions", fnName, "code.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(code, context, { timeout: 250 });
  const fn = (context as Record<string, unknown>)[fnName];
  if (typeof fn !== "function") {
    throw new Error(`Custom function ${fnName} did not define a callable function`);
  }
  return fn as (...args: unknown[]) => unknown;
}

function evalIml(
  template: string,
  ctx: {
    readonly parameters?: Record<string, unknown>;
    readonly connection?: Record<string, unknown>;
    readonly body?: unknown;
    readonly temp?: Record<string, unknown>;
    readonly item?: unknown;
  },
): unknown {
  const mapEntriesToList = loadCustomFunction("mapEntriesToList");
  const buildProfileMetadata = loadCustomFunction("buildProfileMetadata");

  const sandbox = {
    parameters: ctx.parameters ?? {},
    connection: ctx.connection ?? {},
    body: ctx.body,
    temp: ctx.temp ?? {},
    item: ctx.item,
    mapEntriesToList,
    buildProfileMetadata,
  };

  const rewriteImlIf = (input: string): string => {
    let result = input;
    const pattern = /\bif\s*\(/u;
    let match = pattern.exec(result);
    while (match) {
      const startIdx = match.index;
      const openParen = startIdx + match[0].length - 1;
      let depth = 0;
      let inQuote: string | null = null;
      const commas: number[] = [];
      let closeParen = -1;

      for (let i = openParen; i < result.length; i += 1) {
        const ch = result[i] ?? "";
        if (inQuote) {
          if (ch === "\\") {
            i += 1;
          } else if (ch === inQuote) {
            inQuote = null;
          }
          continue;
        }
        if (ch === "'" || ch === '"') {
          inQuote = ch;
        } else if (ch === "(") {
          depth += 1;
        } else if (ch === ")") {
          depth -= 1;
          if (depth === 0) {
            closeParen = i;
            break;
          }
        } else if (ch === "," && depth === 1) {
          commas.push(i);
        }
      }

      if (closeParen === -1 || commas.length !== 2) {
        throw new Error(`Malformed IML if() expression: ${result}`);
      }
      const cond = result.slice(openParen + 1, commas[0]).trim();
      const thenExpr = result.slice((commas[0] ?? 0) + 1, commas[1]).trim();
      const elseExpr = result.slice((commas[1] ?? 0) + 1, closeParen).trim();
      result =
        result.slice(0, startIdx) +
        `((${cond}) ? (${thenExpr}) : (${elseExpr}))` +
        result.slice(closeParen + 1);
      match = pattern.exec(result);
    }
    return result;
  };

  const evalExpr = (expr: string): unknown => {
    const jsExpr = rewriteImlIf(expr);
    return vm.runInNewContext(`(${jsExpr})`, sandbox, { timeout: 250 });
  };

  const whole = /^\{\{([\s\S]+)\}\}$/u.exec(template);
  if (whole?.[1] && !whole[1].includes("{{")) {
    return evalExpr(whole[1]);
  }
  return template.replace(/\{\{([\s\S]+?)\}\}/gu, (_full, inner: string) => {
    const val = evalExpr(inner);
    return val === undefined || val === null ? "" : String(val);
  });
}

describe("Profiles & Social Accounts modules (PR #8)", () => {
  it("validates all 9 modules cleanly with 0 errors and 0 warnings and registers them in sync plan", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    // 2 connection calls + 8 RPC calls + 9 module calls = 19 OpenAPI calls checked
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(19);

    const plan = buildSyncPlan(REPO_ROOT);
    const expectedNames = EXPECTED_MODULES.map((m) => m.name).sort();
    for (const modName of expectedNames) {
      expect(plan.modules).toContain(modName);
    }
  });

  it("enforces metadata, dual-connection bindings, empty static parameters, and FIX-3 scopes on all 9 modules", () => {
    for (const spec of EXPECTED_MODULES) {
      const meta = readModuleJson<ModuleMetadata>(spec.name, "metadata.json");
      const params = readModuleJson<readonly unknown[]>(spec.name, "parameters.imljson");
      const scope = readModuleJson<readonly string[]>(spec.name, "scope.imljson");
      const api = readModuleJson<ModuleApi>(spec.name, "api.imljson");

      expect(meta.name).toBe(spec.name);
      expect(meta.label).toBe(spec.label);
      expect(meta.description).toBe(spec.description);
      expect(meta.typeId).toBe(spec.typeId);
      expect(meta.crud).toBe(spec.crud);
      expect(meta.connection).toBe("pealApiKey");
      expect(meta.altConnection).toBe("pealOAuth2");
      expect(params).toStrictEqual([]);
      expect(scope).toStrictEqual([...spec.scopes]);
      expect(api.method).toBe(spec.method);
    }

    // Explicit FIX-8 check: upsertProfile must NEVER use "Upsert" in its user-facing label
    const upsertMeta = readModuleJson<ModuleMetadata>("upsertProfile", "metadata.json");
    expect(upsertMeta.label).toBe("Create or update a profile");
    expect(upsertMeta.label.toLowerCase()).not.toContain("upsert");
  });

  it("sanitizes both request.headers.authorization and request.body.appPassword on connectBlueskyAccount", () => {
    const api = readModuleJson<ModuleApi>("connectBlueskyAccount", "api.imljson");
    const expectParams = readModuleJson<readonly MakeParam[]>(
      "connectBlueskyAccount",
      "expect.imljson",
    );

    expect(api.log?.sanitize).toBeDefined();
    expect(api.log?.sanitize).toContain("request.headers.authorization");
    expect(api.log?.sanitize).toContain("request.body.appPassword");

    const appPasswordParam = expectParams.find((p) => p.name === "appPassword");
    expect(appPasswordParam?.type).toBe("password");
    expect(appPasswordParam?.required).toBe(true);
  });

  it("enforces Make App Review FIX-8 rules for search limits, select modes/labels, and enum options", () => {
    const openApi = loadOpenApi();

    // Search modules: limit is last non-advanced field, uinteger, optional, default 10, exact Make help text
    for (const searchMod of ["searchProfiles", "searchSocialAccounts"] as const) {
      const expectParams = readModuleJson<readonly MakeParam[]>(searchMod, "expect.imljson");
      const nonAdvanced = expectParams.filter((p) => p.advanced !== true);
      const lastStandard = nonAdvanced[nonAdvanced.length - 1];
      expect(lastStandard).toMatchObject({
        name: "limit",
        type: "uinteger",
        default: 10,
        required: false,
        advanced: false,
        help: MAKE_SEARCH_LIMIT_HELP,
      });
    }

    // getProfile: mode:"edit" MUST have "ID" in label
    const getProfileExpect = readModuleJson<readonly MakeParam[]>("getProfile", "expect.imljson");
    expect(getProfileExpect).toHaveLength(1);
    expect(getProfileExpect[0]).toMatchObject({
      name: "profileId",
      type: "select",
      mode: "edit",
      label: "Profile ID",
      options: "rpc://rpcListProfiles",
      required: true,
    });

    // Create / Search choose-mode selects MUST NOT contain "ID" in label
    for (const modName of [
      "searchSocialAccounts",
      "createConnectSession",
      "connectBlueskyAccount",
    ] as const) {
      const expectParams = readModuleJson<readonly MakeParam[]>(modName, "expect.imljson");
      const profileParam = expectParams.find((p) => p.name === "profileId");
      expect(profileParam).toBeDefined();
      expect(profileParam?.mode).not.toBe("edit");
      expect(profileParam?.label).toBe("Profile");
      expect(profileParam?.options).toBe("rpc://rpcListProfiles");
    }

    // Verify platform, status, and credentialsMode options match OpenAPI enums verbatim
    const openApiPlatforms = openApi.components?.schemas?.SocialPlatform?.enum ?? [];
    expect(openApiPlatforms).toHaveLength(8);

    const searchAccountsExpect = readModuleJson<readonly MakeParam[]>(
      "searchSocialAccounts",
      "expect.imljson",
    );
    const searchPlatformOpts = searchAccountsExpect.find((p) => p.name === "platform")?.options;
    expect(Array.isArray(searchPlatformOpts)).toBe(true);
    expect(
      (searchPlatformOpts as readonly { value: string }[]).map((o) => o.value),
    ).toStrictEqual([...openApiPlatforms]);

    const connectionsGet = openApi.paths["/v1/WorkspaceConnections/{key}"]?.get;
    const connectionsBodySchema = resolveRef(
      openApi,
      connectionsGet?.responses?.["200"]?.content?.["application/json"]?.schema ?? {},
    );
    const connValueSchema = resolveRef(
      openApi,
      (connectionsBodySchema.properties?.connections?.additionalProperties as OpenApiSchema) ?? {},
    );
    const openApiStatuses = connValueSchema.properties?.status?.enum ?? [];
    const searchStatusOpts = searchAccountsExpect.find((p) => p.name === "status")?.options;
    expect(
      (searchStatusOpts as readonly { value: string }[]).map((o) => o.value),
    ).toStrictEqual([...openApiStatuses]);

    const createSessionExpect = readModuleJson<readonly MakeParam[]>(
      "createConnectSession",
      "expect.imljson",
    );
    const sessionPlatformOpts = createSessionExpect.find((p) => p.name === "platform")?.options;
    expect(
      (sessionPlatformOpts as readonly { value: string }[]).map((o) => o.value),
    ).toStrictEqual([...openApiPlatforms]);

    const createSessionReqSchema = resolveRef(
      openApi,
      openApi.paths["/v1/connect-sessions"]?.post?.requestBody?.content?.["application/json"]
        ?.schema ?? {},
    );
    const openApiCredModes = createSessionReqSchema.properties?.credentialsMode?.enum ?? [];
    const sessionCredOpts = createSessionExpect.find((p) => p.name === "credentialsMode")?.options;
    expect(
      (sessionCredOpts as readonly { value: string }[]).map((o) => o.value),
    ).toStrictEqual([...openApiCredModes]);
  });

  it("verifies exact OpenAPI 3.1.0 request body, query string, interface, and sample parity across all 9 modules", () => {
    const openApi = loadOpenApi();
    const ajv = new Ajv({ allErrors: true, strict: false });

    for (const spec of EXPECTED_MODULES) {
      const op = openApi.paths[spec.openApiPath]?.[spec.method.toLowerCase()];
      expect(op, `Missing OpenAPI ${spec.method} ${spec.openApiPath}`).toBeDefined();
      if (!op) continue;

      const api = readModuleJson<ModuleApi>(spec.name, "api.imljson");
      const expectParams = readModuleJson<readonly MakeParam[]>(spec.name, "expect.imljson");
      const iface = readModuleJson<readonly MakeParam[]>(spec.name, "interface.imljson");
      const sample = readModuleJson<Record<string, unknown>>(spec.name, "samples.imljson");

      // 1. Query string parity
      const allowedQs = new Set(
        (op.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name),
      );
      for (const qsKey of [
        ...Object.keys(api.qs ?? {}),
        ...Object.keys(api.pagination?.qs ?? {}),
      ]) {
        expect(
          allowedQs.has(qsKey),
          `${spec.name}: qs.${qsKey} must exist in OpenAPI ${spec.method} ${spec.openApiPath}`,
        ).toBe(true);
      }

      // 2. Request body parity (every key in api.body must exist in OpenAPI requestBody; every required OpenAPI property must be sent and required in expect)
      const rawReqSchema = op.requestBody?.content?.["application/json"]?.schema;
      if (rawReqSchema) {
        const reqSchema = resolveRef(openApi, rawReqSchema);
        const allowedBodyKeys = Object.keys(reqSchema.properties ?? {}).sort();
        const apiBodyKeys = Object.keys(api.body ?? {}).sort();
        expect(
          apiBodyKeys,
          `${spec.name}: api.body keys must match OpenAPI ${spec.method} ${spec.openApiPath} properties`,
        ).toStrictEqual(allowedBodyKeys);

        for (const reqProp of reqSchema.required ?? []) {
          const matchingExpect = expectParams.find((p) => p.name === reqProp);
          expect(
            matchingExpect?.required,
            `${spec.name}: required OpenAPI field "${reqProp}" must be required in expect.imljson`,
          ).toBe(true);
        }
      }

      // 3. Response interface + sample schema validation
      const raw200 = op.responses?.["200"]?.content?.["application/json"]?.schema;
      expect(raw200, `${spec.name}: missing 200 JSON schema`).toBeDefined();
      if (!raw200) continue;

      const resp200 = resolveRef(openApi, raw200);
      let expectedItemSchema: Record<string, unknown>;
      let expectedFields: string[];

      if (spec.name === "searchProfiles") {
        const itemSchema = resolveRef(openApi, resp200.properties?.data?.items ?? {});
        expectedItemSchema = inlineSchema(openApi, itemSchema);
        expectedFields = Object.keys(itemSchema.properties ?? {}).sort();
      } else if (spec.name === "upsertProfile") {
        const profileSchema = resolveRef(openApi, resp200.properties?.data ?? {});
        const inlinedProfile = inlineSchema(openApi, profileSchema);
        expectedItemSchema = {
          ...inlinedProfile,
          properties: {
            ...(inlinedProfile.properties as Record<string, unknown>),
            created: { type: "boolean" },
          },
          required: [...((inlinedProfile.required as string[]) ?? []), "created"],
        };
        expectedFields = [...Object.keys(profileSchema.properties ?? {}), "created"].sort();
      } else if (spec.name === "searchSocialAccounts") {
        const connSchema = resolveRef(
          openApi,
          (resp200.properties?.connections?.additionalProperties as OpenApiSchema) ?? {},
        );
        const inlinedConn = inlineSchema(openApi, connSchema);
        expectedItemSchema = {
          ...inlinedConn,
          properties: {
            ...(inlinedConn.properties as Record<string, unknown>),
            id: { type: "string", minLength: 1 },
          },
          required: [...((inlinedConn.required as string[]) ?? []), "id"],
        };
        expectedFields = [...Object.keys(connSchema.properties ?? {}), "id"].sort();
      } else {
        const dataSchema = resolveRef(openApi, resp200.properties?.data ?? {});
        expectedItemSchema = inlineSchema(openApi, dataSchema);
        expectedFields = Object.keys(dataSchema.properties ?? {}).sort();
      }

      const ifaceFields = iface.map((f) => f.name).sort();
      expect(
        ifaceFields,
        `${spec.name}: interface.imljson fields must match OpenAPI response fields verbatim`,
      ).toStrictEqual(expectedFields);

      const validateSample = ajv.compile(expectedItemSchema);
      const valid = validateSample(sample);
      expect(
        valid,
        `${spec.name}: samples.imljson failed OpenAPI validation: ${JSON.stringify(validateSample.errors)}`,
      ).toBe(true);
    }
  });

  it("executes searchSocialAccounts mapEntriesToList filtering, sorting, and null-body handling (KILL-4)", () => {
    const api = readModuleJson<ModuleApi>("searchSocialAccounts", "api.imljson");
    const runSearch = (body: unknown, parameters: Record<string, unknown>) => {
      const filtersSpec = (api.temp?.filters ?? {}) as Record<string, string>;
      const evaluatedFilters: Record<string, unknown> = {};
      for (const [k, expr] of Object.entries(filtersSpec)) {
        evaluatedFilters[k] = evalIml(expr, { parameters });
      }
      const list = evalIml(api.response.iterate ?? "", {
        body,
        parameters,
        temp: { filters: evaluatedFilters },
      });
      expect(Array.isArray(list)).toBe(true);
      return list as Record<string, unknown>[];
    };

    const workspaceBody = {
      connectLinks: {},
      connections: {
        sa_x_1: {
          displayName: "Northstar X",
          handle: "@northstar_x",
          platform: "x",
          profileId: "prof_northstar_us",
          status: "needsReconnect",
          tokenExpiresAt: null,
          xAnalyticsOptIn: true,
        },
        sa_bsky_1: {
          displayName: "Northstar Bluesky",
          handle: "northstar.bsky.social",
          platform: "bluesky",
          profileId: "prof_northstar_eu",
          status: "active",
          tokenExpiresAt: null,
          xAnalyticsOptIn: false,
        },
        sa_li_1: {
          displayName: "Northstar Europe",
          handle: "@northstar",
          platform: "linkedin",
          profileId: "prof_northstar_eu",
          status: "active",
          tokenExpiresAt: "2027-03-12T09:00:00.000Z",
          xAnalyticsOptIn: false,
        },
      },
    };

    // Unfiltered: sorted ascending by platform with injected id
    const all = runSearch(workspaceBody, {});
    expect(all.map((a) => `${String(a.platform)}:${String(a.id)}`)).toStrictEqual([
      "bluesky:sa_bsky_1",
      "linkedin:sa_li_1",
      "x:sa_x_1",
    ]);

    // Filter by profileId + status
    const euActive = runSearch(workspaceBody, {
      profileId: "prof_northstar_eu",
      status: "active",
    });
    expect(euActive.map((a) => a.id)).toStrictEqual(["sa_bsky_1", "sa_li_1"]);

    // Filter by platform
    const xOnly = runSearch(workspaceBody, { platform: "x" });
    expect(xOnly.map((a) => a.id)).toStrictEqual(["sa_x_1"]);

    // Null / empty body resilience
    expect(runSearch(null, {})).toStrictEqual([]);
    expect(runSearch({ connectLinks: {}, connections: {} }, {})).toStrictEqual([]);
  });

  it("evaluates createProfile and upsertProfile request bodies via buildProfileMetadata against OpenAPI schemas", () => {
    const openApi = loadOpenApi();
    const ajv = new Ajv({ allErrors: true, strict: false });

    const buildBody = (api: ModuleApi, parameters: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const [k, expr] of Object.entries(api.body ?? {})) {
        const val = typeof expr === "string" ? evalIml(expr, { parameters }) : expr;
        if (val !== undefined) out[k] = val;
      }
      return out;
    };

    const createApi = readModuleJson<ModuleApi>("createProfile", "api.imljson");
    const createSchema = inlineSchema(
      openApi,
      resolveRef(
        openApi,
        openApi.paths["/v1/profiles"]?.post?.requestBody?.content?.["application/json"]?.schema ??
          {},
      ),
    );
    const validateCreate = ajv.compile(createSchema);

    const createPayload = buildBody(createApi, {
      displayName: "Northstar Europe",
      externalId: "cust_northstar_eu",
      timeZone: "Europe/Paris",
      metadata: [
        { key: "region", value: "eu" },
        { key: "tier", value: "enterprise" },
      ],
    });
    expect(createPayload).toStrictEqual({
      displayName: "Northstar Europe",
      externalId: "cust_northstar_eu",
      timeZone: "Europe/Paris",
      metadata: { region: "eu", tier: "enterprise" },
    });
    expect(validateCreate(createPayload)).toBe(true);

    const createMinimal = buildBody(createApi, {
      displayName: "Northstar Minimal",
      externalId: "cust_minimal",
    });
    expect(createMinimal).toStrictEqual({
      displayName: "Northstar Minimal",
      externalId: "cust_minimal",
    });
    expect(validateCreate(createMinimal)).toBe(true);

    const upsertApi = readModuleJson<ModuleApi>("upsertProfile", "api.imljson");
    const upsertSchema = inlineSchema(
      openApi,
      resolveRef(
        openApi,
        openApi.paths["/v1/profiles/by-external/{externalId}"]?.put?.requestBody?.content?.[
          "application/json"
        ]?.schema ?? {},
      ),
    );
    const validateUpsert = ajv.compile(upsertSchema);

    // Passing null or [] (Make erase pill on array parameters) clears metadata to {}
    const upsertErase = buildBody(upsertApi, {
      displayName: "Northstar Cleared",
      metadata: null,
    });
    expect(upsertErase).toStrictEqual({
      displayName: "Northstar Cleared",
      metadata: {},
    });
    expect(validateUpsert(upsertErase)).toBe(true);

    const upsertEraseEmptyArray = buildBody(upsertApi, {
      displayName: "Northstar Cleared Via Erase Pill",
      metadata: [],
    });
    expect(upsertEraseEmptyArray).toStrictEqual({
      displayName: "Northstar Cleared Via Erase Pill",
      metadata: {},
    });
    expect(validateUpsert(upsertEraseEmptyArray)).toBe(true);

    // Omitting metadata (undefined) keeps metadata omitted from request body
    const upsertUntouched = buildBody(upsertApi, {
      displayName: "Northstar Untouched",
      metadata: undefined,
    });
    expect(upsertUntouched).toStrictEqual({
      displayName: "Northstar Untouched",
    });
    expect(validateUpsert(upsertUntouched)).toBe(true);
  });

  it("evaluates searchProfiles pagination and upsertProfile output spread cleanly", () => {
    const searchApi = readModuleJson<ModuleApi>("searchProfiles", "api.imljson");
    expect(searchApi.qs).toStrictEqual({
      externalId: "{{parameters.externalId}}",
      limit: 100,
    });
    expect(
      evalIml(searchApi.pagination?.condition ?? "false", {
        body: { data: [], pagination: { hasMore: true, nextCursor: "prof_0100" } },
      }),
    ).toBe(true);
    expect(
      evalIml(String(searchApi.pagination?.qs?.cursor ?? ""), {
        body: { data: [], pagination: { hasMore: true, nextCursor: "prof_0100" } },
      }),
    ).toBe("prof_0100");
    expect(
      evalIml(searchApi.pagination?.condition ?? "true", {
        body: { data: [], pagination: { hasMore: false, nextCursor: null } },
      }),
    ).toBe(false);

    const upsertApi = readModuleJson<ModuleApi>("upsertProfile", "api.imljson");
    expect(upsertApi.url).toBe("/v1/profiles/by-external/{{encodeURL(parameters.externalId)}}");
    expect(upsertApi.encodeUrl).toBe(false);
    expect(upsertApi.response.output).toStrictEqual({
      "{{...}}": "{{body.data}}",
      created: "{{body.created}}",
    });
  });
});
