import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const MODULES_DIR = path.join(APP_DIR, "modules");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");

const EXPECTED_LIMIT_HELP =
  "Maximum number of results to return and work with during one execution cycle. For information about setting limits, see our Help Center.";

const EXPECTED_MODULES = [
  {
    name: "listWebhookEndpoints",
    typeId: 9,
    label: "List webhook endpoints",
    scope: ["workspace:write"],
    method: "GET",
    openApiPath: "/v1/WorkspaceWebhooks/{key}",
  },
  {
    name: "sendTestWebhook",
    typeId: 4,
    label: "Send a test webhook",
    scope: ["workspace:write"],
    method: "POST",
    openApiPath: "/v1/webhooks/endpoints/{endpointId}/test",
  },
  {
    name: "replayWebhookDelivery",
    typeId: 4,
    label: "Replay a webhook delivery",
    scope: ["workspace:write"],
    method: "POST",
    openApiPath: "/v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  },
  {
    name: "listWorkspaceMembers",
    typeId: 9,
    label: "List workspace members",
    scope: ["workspace:read"],
    method: "GET",
    openApiPath: "/v1/WorkspaceMembers/{key}",
  },
  {
    name: "getWorkspaceUsage",
    typeId: 4,
    crud: "read",
    label: "Get workspace usage",
    scope: ["workspace:read"],
    method: "GET",
    openApiPath: "/v1/usage",
  },
  {
    name: "getWorkspaceEntitlements",
    typeId: 4,
    crud: "read",
    label: "Get workspace entitlements",
    scope: ["workspace:read"],
    method: "GET",
    openApiPath: "/v1/WorkspaceEntitlements/{key}",
  },
  {
    name: "makeApiCall",
    typeId: 12,
    label: "Make an API call",
    scope: ["workspace:read"],
    method: "{{parameters.method}}",
    openApiPath: null,
  },
] as const;

const REQUIRED_MODULE_FILES = [
  "metadata.json",
  "api.imljson",
  "parameters.imljson",
  "expect.imljson",
  "interface.imljson",
  "samples.imljson",
  "scope.imljson",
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
  readonly headers?: Record<string, unknown>;
  readonly qs?: Record<string, unknown>;
  readonly body?: unknown;
  readonly type?: string;
  readonly response?: {
    readonly valid?: {
      readonly condition: string;
      readonly message: string;
    };
    readonly iterate?: string;
    readonly output?: unknown;
    readonly limit?: string | number;
  };
}

interface ModuleParameter {
  readonly name?: string;
  readonly type: string;
  readonly label?: string;
  readonly mode?: string;
  readonly default?: unknown;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly help?: string;
  readonly text?: string;
  readonly theme?: string;
  readonly options?: string | readonly { readonly label: string; readonly value: string }[];
  readonly spec?: ModuleParameter | readonly ModuleParameter[];
}

interface OpenApiSchema {
  readonly $ref?: string;
  readonly type?: string;
  readonly enum?: readonly string[];
  readonly properties?: Record<string, OpenApiSchema>;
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
    >
  >;
  readonly components: {
    readonly schemas: Record<string, OpenApiSchema>;
  };
}

function readModuleJson<T>(moduleName: string, fileName: string): T {
  const raw = readFileSync(path.join(MODULES_DIR, moduleName, fileName), "utf8");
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
    const schemaName = current.$ref.replace(/^#\/components\/schemas\//u, "");
    const resolved = doc.components.schemas[schemaName];
    if (!resolved) {
      throw new Error(`Unresolvable OpenAPI $ref: ${current.$ref}`);
    }
    current = resolved;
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

type MapEntriesToListFn = (
  record: unknown,
  idField: string,
  filters: Record<string, unknown> | null,
  sortField: string | null,
  sortDir: string | null,
) => Record<string, unknown>[];

function loadMapEntriesToList(): MapEntriesToListFn {
  const code = readFileSync(path.join(APP_DIR, "functions", "mapEntriesToList", "code.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(code, context);
  const fn = (context as { mapEntriesToList?: unknown }).mapEntriesToList;
  if (typeof fn !== "function") {
    throw new Error("Failed to load mapEntriesToList custom IML function.");
  }
  return fn as MapEntriesToListFn;
}

describe("Webhooks, Workspace & Universal Make an API call modules (PR #11)", () => {
  const openApi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;
  const mapEntriesToList = loadMapEntriesToList();

  it("validates all 7 modules cleanly via validateApp with 0 errors and 0 warnings", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(16);

    const plan = buildSyncPlan(REPO_ROOT);
    for (const mod of EXPECTED_MODULES) {
      expect(plan.modules).toContain(mod.name);
    }
  });

  it("provides all 7 required section files, dual connection bindings, empty static parameters, and valid scopes", () => {
    for (const spec of EXPECTED_MODULES) {
      for (const fileName of REQUIRED_MODULE_FILES) {
        const filePath = path.join(MODULES_DIR, spec.name, fileName);
        expect(existsSync(filePath)).toBe(true);
      }

      const meta = readModuleJson<ModuleMetadata>(spec.name, "metadata.json");
      expect(meta.name).toBe(spec.name);
      expect(meta.typeId).toBe(spec.typeId);
      expect(meta.label).toBe(spec.label);
      expect(meta.connection).toBe("pealApiKey");
      expect(meta.altConnection).toBe("pealOAuth2");
      if ("crud" in spec) {
        expect(meta.crud).toBe(spec.crud);
      }

      const staticParams = readModuleJson<unknown[]>(spec.name, "parameters.imljson");
      expect(staticParams).toEqual([]);

      const scope = readModuleJson<string[]>(spec.name, "scope.imljson");
      expect(scope).toEqual([...spec.scope]);
    }
  });

  it("excludes getCapabilities (FIX-7) and exposes zero human-session-only (403) endpoints", () => {
    expect(existsSync(path.join(MODULES_DIR, "getCapabilities"))).toBe(false);

    const forbiddenPaths = [
      "/v1/capabilities",
      "/v1/RegisterWebhookEndpoint",
      "/v1/RevokeWebhookEndpoint",
      "/v1/InviteMember",
      "/v1/AcceptInvitation",
      "/v1/RevokeInvitation",
      "/v1/RemoveMember",
      "/v1/ChangeMemberRole",
      "/v1/CreateWorkspace",
      "/v1/RenameWorkspace",
      "/v1/EraseWorkspace",
      "/v1/CancelSubscription",
      "/v1/RemovePaymentMethod",
      "/v1/ConfigureXGuardrail",
      "/v1/IssueApiKey",
      "/v1/RevokeApiKey",
    ];

    for (const modName of readdirSync(MODULES_DIR)) {
      const apiRaw = readFileSync(path.join(MODULES_DIR, modName, "api.imljson"), "utf8");
      for (const forbidden of forbiddenPaths) {
        expect(apiRaw).not.toContain(forbidden);
      }
    }
  });

  it("enforces OpenAPI 3.1.0 parity for all 6 typed endpoints, interfaces, and Northstar samples", () => {
    // 1. listWebhookEndpoints -> GET /v1/WorkspaceWebhooks/{key}
    const webhooksResp = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/WorkspaceWebhooks/{key}"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema ?? {},
    );
    const endpointEntrySchema = resolveSchemaRef(
      openApi,
      (webhooksResp.properties?.endpoints?.additionalProperties as OpenApiSchema) ?? {},
    );
    const listWhInterface = readModuleJson<ModuleParameter[]>(
      "listWebhookEndpoints",
      "interface.imljson",
    );
    const listWhSample = readModuleJson<Record<string, unknown>>(
      "listWebhookEndpoints",
      "samples.imljson",
    );
    const expectedWhKeys = ["id", ...Object.keys(endpointEntrySchema.properties ?? {})].sort();
    expect(listWhInterface.map((f) => f.name).sort()).toEqual(expectedWhKeys);
    expect(Object.keys(listWhSample).sort()).toEqual(expectedWhKeys);

    // 2. sendTestWebhook -> POST /v1/webhooks/endpoints/{endpointId}/test
    const sendTestReqSchema = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/webhooks/endpoints/{endpointId}/test"]?.post?.requestBody?.content?.[
        "application/json"
      ]?.schema ?? {},
    );
    const sendTestRespEnvelope = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/webhooks/endpoints/{endpointId}/test"]?.post?.responses?.["200"]
        ?.content?.["application/json"]?.schema ?? {},
    );
    const sendTestRespData = resolveSchemaRef(
      openApi,
      sendTestRespEnvelope.properties?.data ?? {},
    );
    const sendTestApi = readModuleJson<ModuleApi>("sendTestWebhook", "api.imljson");
    const sendTestBodyKeys = Object.keys(sendTestApi.body as Record<string, unknown>);
    expect(sendTestBodyKeys).toEqual(Object.keys(sendTestReqSchema.properties ?? {}));

    const sendTestInterface = readModuleJson<ModuleParameter[]>(
      "sendTestWebhook",
      "interface.imljson",
    );
    const sendTestSample = readModuleJson<Record<string, unknown>>(
      "sendTestWebhook",
      "samples.imljson",
    );
    const expectedSendTestKeys = Object.keys(sendTestRespData.properties ?? {}).sort();
    expect(sendTestInterface.map((f) => f.name).sort()).toEqual(expectedSendTestKeys);
    expect(Object.keys(sendTestSample).sort()).toEqual(expectedSendTestKeys);

    // Verify all 23 SubscribableEventType options match OpenAPI verbatim
    const openApiEvents =
      openApi.components.schemas.RegisterWebhookEndpointInput?.properties?.events?.items?.enum ??
      [];
    expect(openApiEvents.length).toBe(23);
    const sendTestExpect = readModuleJson<ModuleParameter[]>("sendTestWebhook", "expect.imljson");
    const eventTypeParam = sendTestExpect.find((p) => p.name === "eventType");
    expect(eventTypeParam).toBeDefined();
    expect(eventTypeParam?.default).toBe("post.published");
    expect(eventTypeParam?.required).toBe(false);
    expect(Array.isArray(eventTypeParam?.options)).toBe(true);
    const optionValues = (
      eventTypeParam?.options as readonly { readonly label: string; readonly value: string }[]
    ).map((o) => o.value);
    expect(optionValues).toEqual([...openApiEvents]);

    // 3. replayWebhookDelivery -> POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay
    const replayRespEnvelope = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay"]?.post
        ?.responses?.["200"]?.content?.["application/json"]?.schema ?? {},
    );
    const replayRespData = resolveSchemaRef(openApi, replayRespEnvelope.properties?.data ?? {});
    const replayInterface = readModuleJson<ModuleParameter[]>(
      "replayWebhookDelivery",
      "interface.imljson",
    );
    const replaySample = readModuleJson<Record<string, unknown>>(
      "replayWebhookDelivery",
      "samples.imljson",
    );
    const expectedReplayKeys = Object.keys(replayRespData.properties ?? {}).sort();
    expect(replayInterface.map((f) => f.name).sort()).toEqual(expectedReplayKeys);
    expect(Object.keys(replaySample).sort()).toEqual(expectedReplayKeys);

    // 4. listWorkspaceMembers -> GET /v1/WorkspaceMembers/{key}
    const membersResp = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/WorkspaceMembers/{key}"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema ?? {},
    );
    const roleSchema = resolveSchemaRef(
      openApi,
      (membersResp.properties?.members?.additionalProperties as OpenApiSchema) ?? {},
    );
    expect(roleSchema.enum).toEqual(["owner", "editor", "approver"]);
    const membersInterface = readModuleJson<ModuleParameter[]>(
      "listWorkspaceMembers",
      "interface.imljson",
    );
    const membersSample = readModuleJson<Record<string, unknown>>(
      "listWorkspaceMembers",
      "samples.imljson",
    );
    expect(membersInterface.map((f) => f.name)).toEqual(["userId", "role"]);
    expect(Object.keys(membersSample).sort()).toEqual(["role", "userId"]);
    expect(roleSchema.enum).toContain(String(membersSample.role));

    // 5. getWorkspaceUsage -> GET /v1/usage
    const usageRespEnvelope = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/usage"]?.get?.responses?.["200"]?.content?.["application/json"]?.schema ??
        {},
    );
    const usageRespData = resolveSchemaRef(openApi, usageRespEnvelope.properties?.data ?? {});
    const usageInterface = readModuleJson<ModuleParameter[]>(
      "getWorkspaceUsage",
      "interface.imljson",
    );
    const usageSample = readModuleJson<Record<string, unknown>>(
      "getWorkspaceUsage",
      "samples.imljson",
    );
    const expectedUsageKeys = Object.keys(usageRespData.properties ?? {}).sort();
    expect(usageInterface.map((f) => f.name).sort()).toEqual(expectedUsageKeys);
    expect(Object.keys(usageSample).sort()).toEqual(expectedUsageKeys);

    // 6. getWorkspaceEntitlements -> GET /v1/WorkspaceEntitlements/{key}
    const entResp = resolveSchemaRef(
      openApi,
      openApi.paths["/v1/WorkspaceEntitlements/{key}"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema ?? {},
    );
    const entInterface = readModuleJson<ModuleParameter[]>(
      "getWorkspaceEntitlements",
      "interface.imljson",
    );
    const entSample = readModuleJson<Record<string, unknown>>(
      "getWorkspaceEntitlements",
      "samples.imljson",
    );
    const expectedEntKeys = Object.keys(entResp.properties ?? {}).sort();
    expect(entInterface.map((f) => f.name).sort()).toEqual(expectedEntKeys);
    expect(Object.keys(entSample).sort()).toEqual(expectedEntKeys);
  });

  it("handles WorkspaceWebhooks and WorkspaceMembers Record<id, value> maps and null bodies (KILL-4)", () => {
    const whApi = readModuleJson<ModuleApi>("listWebhookEndpoints", "api.imljson");
    expect(whApi.response?.iterate).toBe(
      "{{mapEntriesToList(if(body, body.endpoints, null), 'id', null, 'createdAt', 'desc')}}",
    );
    expect(whApi.response?.output).toBe("{{item}}");
    expect(whApi.response?.limit).toBe("{{parameters.limit}}");

    const endpointsList = mapEntriesToList(
      {
        wh_old: {
          url: "https://hooks.northstar.example/v1",
          events: ["post.published"],
          createdAt: "2026-01-10T08:00:00.000Z",
        },
        wh_new: {
          url: "https://hooks.northstar.example/v2",
          events: ["post.published", "post.failed"],
          createdAt: "2026-06-15T10:30:00.000Z",
        },
      },
      "id",
      null,
      "createdAt",
      "desc",
    );
    expect(endpointsList.map((e) => e.id)).toEqual(["wh_new", "wh_old"]);
    expect(mapEntriesToList(null, "id", null, "createdAt", "desc")).toEqual([]);
    expect(mapEntriesToList({}, "id", null, "createdAt", "desc")).toEqual([]);

    const membersApi = readModuleJson<ModuleApi>("listWorkspaceMembers", "api.imljson");
    expect(membersApi.response?.iterate).toBe(
      "{{mapEntriesToList(if(body, body.members, null), 'userId', null, 'role', 'asc')}}",
    );
    expect(membersApi.response?.output).toBe("{{item}}");
    expect(membersApi.response?.limit).toBe("{{parameters.limit}}");

    const membersList = mapEntriesToList(
      {
        usr_owner: "owner",
        usr_approver: "approver",
        usr_editor: "editor",
      },
      "userId",
      null,
      "role",
      "asc",
    );
    expect(membersList).toEqual([
      { userId: "usr_approver", role: "approver" },
      { userId: "usr_editor", role: "editor" },
      { userId: "usr_owner", role: "owner" },
    ]);
    expect(mapEntriesToList(null, "userId", null, "role", "asc")).toEqual([]);

    // getWorkspaceEntitlements guards null body cleanly
    const entApi = readModuleJson<ModuleApi>("getWorkspaceEntitlements", "api.imljson");
    expect(entApi.response?.valid).toEqual({
      condition: "{{!!body}}",
      message: "Workspace entitlements are not available for this workspace.",
    });
    expect(entApi.response?.output).toBe("{{body}}");
  });

  it("satisfies FIX-5 (explicit POST body), FIX-6 (mode:edit + Owner/Editor note on endpointId), and FIX-8 (List limit rules)", () => {
    // FIX-5: replayWebhookDelivery POST MUST include explicit empty body object
    const replayApi = readModuleJson<ModuleApi>("replayWebhookDelivery", "api.imljson");
    expect(replayApi.method).toBe("POST");
    expect(replayApi.body).toEqual({});
    expect(replayApi.response?.output).toBe("{{body.data}}");

    const sendTestApi = readModuleJson<ModuleApi>("sendTestWebhook", "api.imljson");
    expect(sendTestApi.method).toBe("POST");
    expect(sendTestApi.body).toEqual({ eventType: "{{parameters.eventType}}" });
    expect(sendTestApi.response?.output).toBe("{{body.data}}");

    // FIX-6: endpointId uses mode: "edit", label "Webhook endpoint ID", rpcListWebhookEndpoints, and Owner/Editor guidance
    for (const modName of ["sendTestWebhook", "replayWebhookDelivery"] as const) {
      const expectParams = readModuleJson<ModuleParameter[]>(modName, "expect.imljson");
      const endpointParam = expectParams.find((p) => p.name === "endpointId");
      expect(endpointParam).toBeDefined();
      expect(endpointParam?.type).toBe("select");
      expect(endpointParam?.mode).toBe("edit");
      expect(endpointParam?.label).toBe("Webhook endpoint ID");
      expect(endpointParam?.options).toBe("rpc://rpcListWebhookEndpoints");
      expect(endpointParam?.required).toBe(true);
      expect(endpointParam?.help).toContain("Owner");
      expect(endpointParam?.help).toContain("Editor");
    }

    const replayExpect = readModuleJson<ModuleParameter[]>(
      "replayWebhookDelivery",
      "expect.imljson",
    );
    const deliveryIdParam = replayExpect.find((p) => p.name === "deliveryId");
    expect(deliveryIdParam?.type).toBe("text");
    expect(deliveryIdParam?.label).toBe("Delivery ID");
    expect(deliveryIdParam?.required).toBe(true);
    expect(deliveryIdParam?.help).toContain("Settings > Logs");
    expect(deliveryIdParam?.help).toContain("whd_0123456789abcdef");

    // FIX-8: Zero-filter List modules expose ONLY optional non-advanced limit with exact Make Help Center text
    for (const modName of ["listWebhookEndpoints", "listWorkspaceMembers"] as const) {
      const expectParams = readModuleJson<ModuleParameter[]>(modName, "expect.imljson");
      expect(expectParams).toHaveLength(1);
      const limit = expectParams[0];
      expect(limit).toEqual({
        name: "limit",
        type: "uinteger",
        label: "Limit",
        default: 10,
        required: false,
        advanced: false,
        help: EXPECTED_LIMIT_HELP,
      });
    }

    // Read-only workspace getters take zero mappable inputs
    expect(readModuleJson<unknown[]>("getWorkspaceUsage", "expect.imljson")).toEqual([]);
    expect(readModuleJson<unknown[]>("getWorkspaceEntitlements", "expect.imljson")).toEqual([]);
  });

  it("satisfies FIX-9 & Make App Review compliance on universal makeApiCall module", () => {
    const meta = readModuleJson<ModuleMetadata>("makeApiCall", "metadata.json");
    expect(meta.typeId).toBe(12);
    expect(meta.label).toBe("Make an API call");
    expect(meta.description).toBe(
      "Sends a custom API call to Peal. You can use this to call endpoints that aren't covered by existing modules.",
    );

    const api = readModuleJson<ModuleApi>("makeApiCall", "api.imljson");
    expect(api).toEqual({
      url: "https://api.peal.social/{{parameters.url}}",
      method: "{{parameters.method}}",
      headers: {
        "{{...}}": "{{toCollection(parameters.headers, 'key', 'value')}}",
      },
      qs: {
        "{{...}}": "{{toCollection(parameters.qs, 'key', 'value')}}",
      },
      body: "{{parameters.body}}",
      type: "text",
      response: {
        output: {
          body: "{{body}}",
          headers: "{{headers}}",
          statusCode: "{{statusCode}}",
        },
      },
    });

    const expectParams = readModuleJson<ModuleParameter[]>("makeApiCall", "expect.imljson");
    const banner = expectParams[0];
    expect(banner?.type).toBe("banner");
    expect(banner?.theme).toBe("info");
    expect(typeof banner?.text).toBe("string");
    expect((banner?.text ?? "").length).toBeGreaterThanOrEqual(50);
    expect((banner?.text ?? "").length).toBeLessThanOrEqual(256);
    expect(banner?.text).toContain("Additional scopes");

    const urlParam = expectParams.find((p) => p.name === "url");
    expect(urlParam?.type).toBe("text");
    expect(urlParam?.label).toBe("URL");
    expect(urlParam?.required).toBe(true);
    expect(urlParam?.help).toBe(
      "Enter the part of the URL that comes after `https://api.peal.social`. For example, `/v1/usage`.",
    );

    const methodParam = expectParams.find((p) => p.name === "method");
    expect(methodParam?.type).toBe("select");
    expect(methodParam?.default).toBe("GET");
    expect(methodParam?.required).toBe(true);
    expect(
      (methodParam?.options as readonly { readonly value: string }[]).map((o) => o.value),
    ).toEqual(["GET", "POST", "PUT", "PATCH", "DELETE"]);

    const headersParam = expectParams.find((p) => p.name === "headers");
    expect(headersParam?.type).toBe("array");
    expect(headersParam?.default).toEqual([{ key: "Content-Type", value: "application/json" }]);
    expect(headersParam?.help).toBe(
      "You don't have to add authorization headers; we already did that for you.",
    );

    const qsParam = expectParams.find((p) => p.name === "qs");
    expect(qsParam?.type).toBe("array");
    expect(qsParam?.label).toBe("Query string");

    const bodyParam = expectParams.find((p) => p.name === "body");
    expect(bodyParam?.type).toBe("any");
    expect(bodyParam?.label).toBe("Body");

    const iface = readModuleJson<ModuleParameter[]>("makeApiCall", "interface.imljson");
    expect(iface).toEqual([
      { name: "body", type: "any", label: "Body" },
      { name: "headers", type: "collection", label: "Headers" },
      { name: "statusCode", type: "number", label: "Status code" },
    ]);

    const samples = readModuleJson<Record<string, unknown>>("makeApiCall", "samples.imljson");
    expect(samples).toEqual({});
  });
});
