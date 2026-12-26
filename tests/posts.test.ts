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

const EXPECTED_POST_MODULES = [
  {
    name: "searchPosts",
    label: "Search posts",
    typeId: 9,
    crud: undefined,
    scopes: ["workspace:read"],
    endpoints: [{ method: "GET", openApiPath: "/v1/WorkspacePosts/{key}" }],
  },
  {
    name: "getPost",
    label: "Get a post",
    typeId: 4,
    crud: "read",
    scopes: ["workspace:read"],
    endpoints: [{ method: "GET", openApiPath: "/v1/WorkspacePosts/{key}" }],
  },
  {
    name: "validatePost",
    label: "Validate a post",
    typeId: 4,
    crud: undefined,
    scopes: ["workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/posts/validate" }],
  },
  {
    name: "createPost",
    label: "Create a post",
    typeId: 4,
    crud: "create",
    scopes: ["workspace:write", "workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/CreatePost" }],
  },
  {
    name: "updatePost",
    label: "Update a post",
    typeId: 4,
    crud: "update",
    scopes: ["workspace:write", "workspace:read"],
    endpoints: [
      { method: "GET", openApiPath: "/v1/WorkspacePosts/{key}" },
      { method: "POST", openApiPath: "/v1/UpdatePost" },
    ],
  },
  {
    name: "schedulePost",
    label: "Schedule a post",
    typeId: 4,
    crud: "update",
    scopes: ["workspace:publish", "workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/SchedulePost" }],
  },
  {
    name: "submitPostForReview",
    label: "Submit a post for review",
    typeId: 4,
    crud: "update",
    scopes: ["workspace:write", "workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/SubmitPostForReview" }],
  },
  {
    name: "retryPostTarget",
    label: "Retry a post target",
    typeId: 4,
    crud: "update",
    scopes: ["workspace:publish", "workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/posts/{postId}/targets/{targetId}/retry" }],
  },
  {
    name: "cancelPost",
    label: "Cancel a post",
    typeId: 4,
    crud: "delete",
    scopes: ["workspace:write", "workspace:read"],
    endpoints: [{ method: "POST", openApiPath: "/v1/CancelPost" }],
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
  readonly name?: string;
  readonly type: string;
  readonly label?: string;
  readonly mode?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly default?: unknown;
  readonly editable?: boolean | { readonly enabled: boolean };
  readonly help?: string;
  readonly options?:
    | string
    | readonly { readonly label: string; readonly value: string }[]
    | {
        readonly store?: string;
        readonly nested?: readonly ModuleParameter[];
      };
  readonly spec?: ModuleParameter | readonly ModuleParameter[];
}

interface ModuleRequest {
  readonly url: string;
  readonly method: string;
  readonly temp?: Record<string, unknown>;
  readonly body?: unknown;
  readonly response?: {
    readonly valid?: { readonly condition: string; readonly message: string };
    readonly temp?: Record<string, unknown>;
    readonly iterate?: string;
    readonly output?: unknown;
    readonly limit?: number | string;
  };
}

type ImlCallable = (...args: unknown[]) => unknown;

function readModuleJson<T>(modName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "modules", modName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

function readRpcMetadata(rpcName: string): {
  readonly connection: string;
  readonly altConnection: string;
} {
  const raw = readFileSync(path.join(APP_DIR, "rpcs", rpcName, "metadata.json"), "utf8");
  return JSON.parse(raw) as { readonly connection: string; readonly altConnection: string };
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
  readonly spec: {
    readonly paths: Record<string, Record<string, unknown>>;
    readonly components: { readonly schemas: Record<string, Record<string, unknown>> };
  };
  readonly validateSchema: (schemaName: string, payload: unknown) => readonly string[];
} {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
    readonly paths: Record<string, Record<string, unknown>>;
    readonly components: { readonly schemas: Record<string, Record<string, unknown>> };
  };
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
        (err) => `${err.instancePath || "/"}: ${err.message ?? "invalid"} ${JSON.stringify(err.params)}`,
      );
    },
  };
}

function getValueByDotPath(obj: unknown, dotPath: string): unknown {
  if (obj === null || obj === undefined || typeof obj !== "object") return undefined;
  let current: unknown = obj;
  for (const segment of dotPath.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

interface ImlContext {
  readonly connection?: Record<string, unknown>;
  readonly parameters?: Record<string, unknown>;
  readonly body?: unknown;
  readonly item?: unknown;
  readonly temp?: Record<string, unknown>;
  readonly uuid?: string;
}

function evalIml(template: unknown, ctx: ImlContext): unknown {
  if (template === null || template === undefined) return template;
  if (Array.isArray(template)) return template.map((entry) => evalIml(entry, ctx));
  if (typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
      if (k === "{{...}}") {
        const spreadVal = evalIml(v, ctx);
        if (spreadVal && typeof spreadVal === "object" && !Array.isArray(spreadVal)) {
          Object.assign(out, spreadVal);
        }
        continue;
      }
      const evaluated = evalIml(v, ctx);
      if (evaluated !== undefined) {
        out[k] = evaluated;
      }
    }
    return out;
  }
  if (typeof template !== "string") return template;

  const sandbox = {
    connection: ctx.connection ?? {},
    parameters: ctx.parameters ?? {},
    body: ctx.body,
    item: ctx.item,
    temp: ctx.temp ?? {},
    uuid: ctx.uuid ?? "00000000-0000-4000-8000-000000000001",
    emptyarray: [] as unknown[],
    imlIf: (cond: unknown, thenVal: unknown, elseVal: unknown): unknown =>
      Boolean(cond) ? thenVal : elseVal,
    ifempty: (val: unknown, fallback: unknown): unknown => {
      if (val === undefined || val === null || val === "") return fallback;
      if (Array.isArray(val) && val.length === 0) return fallback;
      return val;
    },
    get: (source: unknown, dotPath: string): unknown => getValueByDotPath(source, String(dotPath)),
    formatDate: (val: unknown, _fmt: string): string => new Date(String(val)).toISOString(),
    mapEntriesToList: loadImlFunction("mapEntriesToList"),
    buildCreatePostBody: loadImlFunction("buildCreatePostBody"),
    mergePostForUpdate: loadImlFunction("mergePostForUpdate"),
    buildValidatePostBody: loadImlFunction("buildValidatePostBody"),
  };

  const evalSingleExpr = (expr: string): unknown => {
    const jsExpr = expr.replace(/\bif\s*\(/gu, "imlIf(");
    return vm.runInNewContext(`(${jsExpr})`, sandbox, { timeout: 500 });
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

function isOptionsObject(
  options: ModuleParameter["options"],
): options is { readonly store?: string; readonly nested?: readonly ModuleParameter[] } {
  return typeof options === "object" && options !== null && !Array.isArray(options);
}

function collectAllParams(params: readonly ModuleParameter[]): ModuleParameter[] {
  const collected: ModuleParameter[] = [];
  const walk = (node: ModuleParameter): void => {
    collected.push(node);
    if (node.spec) {
      if (Array.isArray(node.spec)) {
        for (const child of node.spec) walk(child);
      } else {
        walk(node.spec as ModuleParameter);
      }
    }
    if (isOptionsObject(node.options) && Array.isArray(node.options.nested)) {
      for (const nested of node.options.nested) walk(nested);
    }
  };
  for (const p of params) walk(p);
  return collected;
}

function normalizeUrlToOpenApi(urlStr: string): string {
  return urlStr.replace(/\{\{[^}]+\}\}/gu, "{param}");
}

function openApiPathToRegex(templatePath: string): RegExp {
  const escaped = templatePath
    .replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
    .replace(/\\\{[^}]+\\\}/gu, "[^/]+");
  return new RegExp(`^${escaped}$`, "u");
}

describe("Posts module group (PR #6)", () => {
  const { spec, validateSchema } = createOpenApiValidator();

  it("passes validateApp with 0 errors and 0 warnings and registers all 9 modules in sync plan", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    // 2 connections + 8 RPCs + 10 Posts requests (updatePost is 2-step) = 20 OpenAPI calls
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(20);

    const plan = buildSyncPlan(REPO_ROOT);
    const expectedNames = EXPECTED_POST_MODULES.map((m) => m.name).sort();
    for (const name of expectedNames) {
      expect(plan.modules).toContain(name);
    }
  });

  it("enforces metadata, connections, scopes, empty static params, and OpenAPI parity on all 9 modules", () => {
    for (const mod of EXPECTED_POST_MODULES) {
      const meta = readModuleJson<ModuleMetadata>(mod.name, "metadata.json");
      const params = readModuleJson<readonly unknown[]>(mod.name, "parameters.imljson");
      const scopes = readModuleJson<readonly string[]>(mod.name, "scope.imljson");
      const rawApi = readModuleJson<ModuleRequest | readonly ModuleRequest[]>(
        mod.name,
        "api.imljson",
      );
      const requests: readonly ModuleRequest[] = Array.isArray(rawApi)
        ? rawApi
        : [rawApi as ModuleRequest];

      expect(meta.name).toBe(mod.name);
      expect(meta.label).toBe(mod.label);
      expect(meta.typeId).toBe(mod.typeId);
      expect(meta.crud).toBe(mod.crud);
      expect(meta.connection).toBe("pealApiKey");
      expect(meta.altConnection).toBe("pealOAuth2");
      expect(meta.description.endsWith(".")).toBe(true);

      // Static parameters.imljson must be empty [] (triggers-only in Make)
      expect(params).toStrictEqual([]);
      expect(scopes).toStrictEqual([...mod.scopes]);

      // OpenAPI method + path parity
      expect(requests).toHaveLength(mod.endpoints.length);
      for (let i = 0; i < mod.endpoints.length; i += 1) {
        const req = requests[i];
        const expected = mod.endpoints[i];
        expect(req).toBeDefined();
        expect(expected).toBeDefined();
        if (!req || !expected) continue;

        expect(req.method).toBe(expected.method);
        const regex = openApiPathToRegex(expected.openApiPath);
        expect(regex.test(normalizeUrlToOpenApi(req.url))).toBe(true);
        expect(spec.paths[expected.openApiPath]?.[expected.method.toLowerCase()]).toBeDefined();
      }
    }

    // Irreversible delete action warning (FIX-8)
    const cancelMeta = readModuleJson<ModuleMetadata>("cancelPost", "metadata.json");
    expect(cancelMeta.description).toContain("This action cannot be undone.");
  });

  it("enforces RPC connection matching, mode:edit ID labels, and OpenAPI enums across expect.imljson (FIX-3 & FIX-8)", () => {
    const openApiPlatforms = (
      spec.components.schemas.SocialPlatform as { readonly enum: readonly string[] }
    ).enum;
    const openApiConsistency = (
      spec.components.schemas.ConsistencyMode as { readonly enum: readonly string[] }
    ).enum;
    const workspacePostsGet = spec.paths["/v1/WorkspacePosts/{key}"]?.get as {
      readonly responses: {
        readonly "200": {
          readonly content: {
            readonly "application/json": {
              readonly schema: {
                readonly anyOf: readonly {
                  readonly properties?: {
                    readonly posts?: {
                      readonly additionalProperties?: {
                        readonly properties?: {
                          readonly status?: { readonly enum: readonly string[] };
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
    const openApiStatuses =
      workspacePostsGet.responses["200"].content["application/json"].schema.anyOf[0]?.properties
        ?.posts?.additionalProperties?.properties?.status?.enum ?? [];

    for (const mod of EXPECTED_POST_MODULES) {
      const expectParams = readModuleJson<readonly ModuleParameter[]>(mod.name, "expect.imljson");
      const allParams = collectAllParams(expectParams);

      for (const p of allParams) {
        if (p.type === "select") {
          const label = p.label ?? "";
          if (p.mode === "edit") {
            expect(label, `${mod.name}.${p.name}: mode=edit label must contain "ID"`).toContain(
              "ID",
            );
          } else {
            expect(
              label,
              `${mod.name}.${p.name}: choose-mode select label must NOT contain "ID"`,
            ).not.toContain("ID");
          }
        }

        // Verify any RPC references match pealApiKey + pealOAuth2
        const rpcRefs: string[] = [];
        if (typeof p.options === "string" && p.options.startsWith("rpc://")) {
          rpcRefs.push(p.options.slice("rpc://".length));
        } else if (
          isOptionsObject(p.options) &&
          typeof p.options.store === "string" &&
          p.options.store.startsWith("rpc://")
        ) {
          rpcRefs.push(p.options.store.slice("rpc://".length));
        }
        for (const rpcName of rpcRefs) {
          const rpcMeta = readRpcMetadata(rpcName);
          expect(rpcMeta.connection).toBe("pealApiKey");
          expect(rpcMeta.altConnection).toBe("pealOAuth2");
        }

        // Verify select enums match OpenAPI
        if (p.name === "platform" && Array.isArray(p.options)) {
          expect(p.options.map((o) => o.value)).toStrictEqual([...openApiPlatforms]);
        }
        if (p.name === "status" && Array.isArray(p.options)) {
          expect(p.options.map((o) => o.value)).toStrictEqual([...openApiStatuses]);
        }
        if (p.name === "consistency" && Array.isArray(p.options)) {
          expect(p.options.map((o) => o.value)).toStrictEqual([...openApiConsistency]);
        }
      }
    }
  });

  it("enforces dependent options.store/nested RPC and explicit body:{} on retryPostTarget (FIX-5 & FIX-8)", () => {
    const api = readModuleJson<ModuleRequest>("retryPostTarget", "api.imljson");
    expect(api.method).toBe("POST");
    expect(api.url).toBe("/v1/posts/{{parameters.postId}}/targets/{{parameters.targetId}}/retry");
    expect(api.body).toStrictEqual({});
    expect(api.response?.output).toBe("{{body.data}}");

    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "retryPostTarget",
      "expect.imljson",
    );
    expect(expectParams).toHaveLength(1);
    const postIdField = expectParams[0];
    expect(postIdField?.name).toBe("postId");
    expect(postIdField?.type).toBe("select");
    expect(postIdField?.mode).toBe("edit");
    expect(postIdField?.label).toBe("Post ID");
    expect(postIdField?.required).toBe(true);

    const opts = postIdField?.options as {
      readonly store?: string;
      readonly nested?: readonly ModuleParameter[];
    };
    expect(opts.store).toBe("rpc://rpcListPosts");
    expect(opts.nested).toHaveLength(1);
    const targetIdField = opts.nested?.[0];
    expect(targetIdField?.name).toBe("targetId");
    expect(targetIdField?.type).toBe("select");
    expect(targetIdField?.mode).toBe("edit");
    expect(targetIdField?.label).toBe("Target ID");
    expect(targetIdField?.options).toBe("rpc://rpcListPostTargets");
    expect(targetIdField?.required).toBe(true);
  });

  it("evaluates searchPosts with temp.filters (no emptyobject/inline objects) and enforces limit rules (KILL-4 & FIX-8)", () => {
    const rawApiText = readFileSync(
      path.join(APP_DIR, "modules", "searchPosts", "api.imljson"),
      "utf8",
    );
    expect(rawApiText).not.toContain("emptyobject");

    const api = readModuleJson<ModuleRequest>("searchPosts", "api.imljson");
    expect(api.temp).toStrictEqual({
      filters: {
        status: "{{parameters.status}}",
        _query: "{{parameters.query}}",
      },
    });

    const expectParams = readModuleJson<readonly ModuleParameter[]>(
      "searchPosts",
      "expect.imljson",
    );
    const lastParam = expectParams[expectParams.length - 1];
    expect(lastParam?.name).toBe("limit");
    expect(lastParam?.type).toBe("uinteger");
    expect(lastParam?.default).toBe(10);
    expect(lastParam?.required).toBe(false);
    expect(lastParam?.advanced).toBe(false);
    expect(lastParam?.help).toBe(
      "Maximum number of results to return and work with during one execution cycle. For information about setting limits, see our Help Center.",
    );

    const sampleWorkspaceBody = {
      posts: {
        post_b: {
          title: "Beta Launch",
          status: "scheduled",
          previewText: "Beta launch announcement for Northstar",
          partCount: 1,
          targetCount: 1,
          scheduledAt: "2027-02-01T10:00:00.000Z",
          publishedAt: null,
        },
        post_a: {
          title: "Alpha Draft",
          status: "draft",
          previewText: "Internal draft notes",
          partCount: 1,
          targetCount: 1,
          scheduledAt: null,
          publishedAt: null,
        },
        post_c: {
          title: "Winter Campaign",
          status: "scheduled",
          previewText: "Winter campaign recap",
          partCount: 1,
          targetCount: 2,
          scheduledAt: "2027-03-01T12:00:00.000Z",
          publishedAt: null,
        },
      },
    };

    const runSearch = (body: unknown, parameters: Record<string, unknown>) => {
      const temp = evalIml(api.temp, { parameters }) as Record<string, unknown>;
      return evalIml(api.response?.iterate, { body, parameters, temp }) as readonly Record<
        string,
        unknown
      >[];
    };

    // Unfiltered: sorted desc by scheduledAt (nulls last)
    expect(runSearch(sampleWorkspaceBody, {}).map((p) => p.id)).toStrictEqual([
      "post_c",
      "post_b",
      "post_a",
    ]);

    // Status + query filter
    expect(
      runSearch(sampleWorkspaceBody, { status: "scheduled", query: "northstar" }).map((p) => p.id),
    ).toStrictEqual(["post_b"]);

    // Null workspace body returns empty list cleanly
    expect(runSearch(null, { status: "draft" })).toStrictEqual([]);
  });

  it("evaluates getPost response.valid and spreads PostSummary with injected id (KILL-4)", () => {
    const api = readModuleJson<ModuleRequest>("getPost", "api.imljson");
    const wsBody = {
      posts: {
        post_northstar_1: {
          title: "Northstar Launch",
          status: "draft",
          previewText: "Hello from Northstar",
          partCount: 1,
          targetCount: 1,
          scheduledAt: null,
        },
      },
    };

    expect(
      Boolean(
        evalIml(api.response?.valid?.condition, {
          body: wsBody,
          parameters: { postId: "post_northstar_1" },
        }),
      ),
    ).toBe(true);
    expect(
      Boolean(
        evalIml(api.response?.valid?.condition, {
          body: wsBody,
          parameters: { postId: "post_missing" },
        }),
      ),
    ).toBe(false);
    expect(
      Boolean(
        evalIml(api.response?.valid?.condition, {
          body: null,
          parameters: { postId: "post_northstar_1" },
        }),
      ),
    ).toBe(false);

    const output = evalIml(api.response?.output, {
      body: wsBody,
      parameters: { postId: "post_northstar_1" },
    });
    expect(output).toStrictEqual({
      id: "post_northstar_1",
      title: "Northstar Launch",
      status: "draft",
      previewText: "Hello from Northstar",
      partCount: 1,
      targetCount: 1,
      scheduledAt: null,
    });
  });

  it("produces OpenAPI-valid request bodies across validatePost, createPost, updatePost, schedulePost, submitPostForReview, and cancelPost (KILL-6)", () => {
    // 1. validatePost
    const validateApi = readModuleJson<ModuleRequest>("validatePost", "api.imljson");
    const validateReq = evalIml(validateApi.body, {
      parameters: {
        parts: [
          {
            text: "Northstar launch thread",
            media: [{ byteSize: 512000, contentType: "image/png", width: 1200, height: 675 }],
          },
        ],
        targets: [{ platform: "linkedin", options: '{"visibility":"public"}' }],
      },
    });
    expect(validateSchema("ValidatePostRequest", validateReq)).toStrictEqual([]);

    // 2. createPost
    const createApi = readModuleJson<ModuleRequest>("createPost", "api.imljson");
    const createReq = evalIml(createApi.body, {
      connection: { workspaceId: "ws_northstar" },
      uuid: "11111111-2222-4333-8444-555555555555",
      parameters: {
        title: "Q4 Announcement",
        parts: [
          {
            text: "Launching Northstar 2.0",
            media: [{ mediaId: "med_01", altText: "Launch banner" }],
          },
        ],
        targets: [
          {
            socialAccountId: "sa_northstar_li",
            platform: "linkedin",
            firstComment: "Full details in our docs.",
          },
        ],
        consistency: "strong",
      },
    });
    expect(validateSchema("CreatePostRequest", createReq)).toStrictEqual([]);

    const createOut = evalIml(createApi.response?.output, {
      parameters: {},
      body: {
        stream: "post:ws_northstar:post_1111",
        version: 1,
        sig: null,
        commits: [{ stream: "post:ws_northstar:post_1111", version: 1, sig: null }],
        reply: { postId: "post_1111" },
      },
    }) as Record<string, unknown>;
    expect(createOut.postId).toBe("post_1111");

    // 3. updatePost (2-step Read-Merge-Write)
    const updateSteps = readModuleJson<readonly ModuleRequest[]>("updatePost", "api.imljson");
    expect(updateSteps).toHaveLength(2);
    const step1 = updateSteps[0];
    const step2 = updateSteps[1];
    expect(step1).toBeDefined();
    expect(step2).toBeDefined();
    if (!step1 || !step2) throw new Error("Expected 2 steps on updatePost");

    const wsBody = {
      posts: {
        post_northstar_1: {
          title: "Old title",
          status: "scheduled",
          previewText: "Old copy",
          partCount: 1,
          targetCount: 1,
          scheduledAt: "2027-01-15T14:00:00.000Z",
          parts: [{ text: "Old copy", mediaIds: ["med_01"] }],
          targets: [
            {
              targetId: "tgt_1",
              socialAccountId: "sa_northstar_li",
              platform: "linkedin",
              status: "pending",
            },
          ],
        },
      },
    };

    const step1Valid = Boolean(
      evalIml(step1.response?.valid?.condition, {
        body: wsBody,
        parameters: { postId: "post_northstar_1" },
      }),
    );
    expect(step1Valid).toBe(true);
    const step1Temp = evalIml(step1.response?.temp, {
      body: wsBody,
      parameters: { postId: "post_northstar_1" },
    }) as Record<string, unknown>;

    const updateReqErased = evalIml(step2.body, {
      connection: { workspaceId: "ws_northstar" },
      temp: step1Temp,
      parameters: { postId: "post_northstar_1", title: null },
    }) as { readonly input: Record<string, unknown> };
    expect(validateSchema("UpdatePostRequest", updateReqErased)).toStrictEqual([]);
    expect(updateReqErased.input.title).toBe("");

    // 4. schedulePost
    const scheduleApi = readModuleJson<ModuleRequest>("schedulePost", "api.imljson");
    const scheduleExpect = readModuleJson<readonly ModuleParameter[]>(
      "schedulePost",
      "expect.imljson",
    );
    expect(scheduleExpect.find((p) => p.name === "scheduledAt")?.type).toBe("date");
    const tzParam = scheduleExpect.find((p) => p.name === "timeZone");
    expect(tzParam?.type).toBe("timezone");
    expect(tzParam?.editable).toBe(true);

    const scheduleReq = evalIml(scheduleApi.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        postId: "post_northstar_1",
        scheduledAt: "2027-01-15T14:00:00.000Z",
        timeZone: "America/New_York",
        revision: 1,
      },
    });
    expect(validateSchema("SchedulePostRequest", scheduleReq)).toStrictEqual([]);

    // 5. submitPostForReview
    const submitApi = readModuleJson<ModuleRequest>("submitPostForReview", "api.imljson");
    const submitReq = evalIml(submitApi.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: { postId: "post_northstar_1", consistency: "strong" },
    });
    expect(validateSchema("SubmitPostForReviewRequest", submitReq)).toStrictEqual([]);

    // 6. cancelPost
    const cancelApi = readModuleJson<ModuleRequest>("cancelPost", "api.imljson");
    const cancelReq = evalIml(cancelApi.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: { postId: "post_northstar_1", commandId: "cmd_cancel_1" },
    });
    expect(validateSchema("CancelPostRequest", cancelReq)).toStrictEqual([]);

    // 7. Media-only posts (omitted parts[].text + non-empty mediaIds) across createPost, updatePost, validatePost
    for (const modName of ["createPost", "updatePost", "validatePost"] as const) {
      const modExpect = readModuleJson<readonly ModuleParameter[]>(modName, "expect.imljson");
      const partsParam = modExpect.find((p) => p.name === "parts");
      const partSpec = (partsParam?.spec as ModuleParameter | undefined)?.spec as
        | readonly ModuleParameter[]
        | undefined;
      const textParam = partSpec?.find((f) => f.name === "text");
      expect(textParam?.required, `${modName} parts[].text must be optional for media-only posts`).toBe(false);
    }

    const mediaOnlyCreate = evalIml(createApi.body, {
      connection: { workspaceId: "ws_northstar" },
      uuid: "22222222-3333-4444-8555-666666666666",
      parameters: {
        parts: [{ mediaIds: ["med_northstar_story_01"] }],
        targets: [{ socialAccountId: "sa_northstar_ig", platform: "instagram" }],
      },
    }) as { readonly input: { readonly parts: readonly { readonly text: string; readonly mediaIds: readonly string[] }[] } };
    expect(mediaOnlyCreate.input.parts).toStrictEqual([
      { text: "", mediaIds: ["med_northstar_story_01"] },
    ]);
    expect(validateSchema("CreatePostRequest", mediaOnlyCreate)).toStrictEqual([]);

    const mediaOnlyUpdate = evalIml(step2.body, {
      connection: { workspaceId: "ws_northstar" },
      temp: step1Temp,
      parameters: {
        postId: "post_northstar_1",
        parts: [{ mediaIds: ["med_northstar_story_02"] }],
      },
    }) as { readonly input: { readonly parts: readonly { readonly text: string; readonly mediaIds: readonly string[] }[] } };
    expect(mediaOnlyUpdate.input.parts).toStrictEqual([
      { text: "", mediaIds: ["med_northstar_story_02"] },
    ]);
    expect(validateSchema("UpdatePostRequest", mediaOnlyUpdate)).toStrictEqual([]);

    const mediaOnlyValidate = evalIml(validateApi.body, {
      parameters: {
        parts: [
          {
            media: [{ byteSize: 320_000, contentType: "image/jpeg", width: 1080, height: 1920 }],
          },
        ],
        targets: [{ platform: "instagram" }],
      },
    }) as { readonly parts: readonly { readonly text: string }[] };
    expect(mediaOnlyValidate.parts[0]?.text).toBe("");
    expect(validateSchema("ValidatePostRequest", mediaOnlyValidate)).toStrictEqual([]);
  });

  it("verifies interface date types and samples parity against OpenAPI response schemas for all 9 modules", () => {
    for (const mod of EXPECTED_POST_MODULES) {
      const iface = readModuleJson<readonly ModuleParameter[]>(mod.name, "interface.imljson");
      const sample = readModuleJson<Record<string, unknown>>(mod.name, "samples.imljson");

      const ifaceNames = new Set(iface.map((f) => f.name).filter((n): n is string => Boolean(n)));
      expect(ifaceNames.size).toBeGreaterThan(0);

      // Every top-level sample key must be declared in interface.imljson
      for (const key of Object.keys(sample)) {
        expect(
          ifaceNames.has(key),
          `${mod.name}/samples.imljson key "${key}" missing from interface.imljson`,
        ).toBe(true);
      }

      // Every timestamp field in interface must use Make's date type
      for (const field of iface) {
        if (field.name === "scheduledAt" || field.name === "publishedAt") {
          expect(field.type).toBe("date");
        }
      }
    }

    // Validate samples directly against OpenAPI response schemas
    expect(
      validateSchema("ValidatePostResponse", readModuleJson("validatePost", "samples.imljson")),
    ).toStrictEqual([]);
    expect(
      validateSchema("UpdatePostResponse", readModuleJson("updatePost", "samples.imljson")),
    ).toStrictEqual([]);
    expect(
      validateSchema("CommandReceipt", readModuleJson("schedulePost", "samples.imljson")),
    ).toStrictEqual([]);
    expect(
      validateSchema("CommandReceipt", readModuleJson("submitPostForReview", "samples.imljson")),
    ).toStrictEqual([]);
    expect(
      validateSchema("CommandReceipt", readModuleJson("cancelPost", "samples.imljson")),
    ).toStrictEqual([]);
    expect(
      validateSchema(
        "RetryPostTargetResponse",
        readModuleJson("retryPostTarget", "samples.imljson"),
      ),
    ).toStrictEqual([]);

    // createPost sample contains convenience top-level postId plus full CreatePostResponse fields
    const { postId: _convenienceId, ...createReceipt } = readModuleJson<Record<string, unknown>>(
      "createPost",
      "samples.imljson",
    );
    expect(validateSchema("CreatePostResponse", createReceipt)).toStrictEqual([]);

    // searchPosts and getPost samples match WorkspacePosts PostSummary schema once injected `id` is stripped
    const ajv = new Ajv({ allErrors: true, strict: false, unicodeRegExp: false });
    ajv.addSchema(spec, "peal-openapi-wp");
    const validateWorkspacePosts = ajv.getSchema(
      "peal-openapi-wp#/paths/~1v1~1WorkspacePosts~1{key}/get/responses/200/content/application~1json/schema",
    );
    expect(validateWorkspacePosts).toBeDefined();
    for (const modName of ["searchPosts", "getPost"] as const) {
      const { id, ...summary } = readModuleJson<Record<string, unknown>>(
        modName,
        "samples.imljson",
      );
      expect(typeof id).toBe("string");
      const wrapped = { posts: { [String(id)]: summary } };
      const ok = validateWorkspacePosts?.(wrapped);
      expect(ok, `${modName} sample failed WorkspacePosts schema: ${JSON.stringify(validateWorkspacePosts?.errors)}`).toBe(true);
    }
  });
});
