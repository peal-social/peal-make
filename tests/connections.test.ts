import { describe, expect, it } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");

function readJsonFile<T>(relPath: string): T {
  const raw = readFileSync(path.join(APP_DIR, relPath), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

interface ImlContext {
  readonly connection?: Record<string, unknown>;
  readonly parameters?: Record<string, unknown>;
  readonly common?: Record<string, unknown>;
  readonly oauth?: Record<string, unknown>;
  readonly temp?: Record<string, unknown>;
  readonly data?: Record<string, unknown>;
  readonly body?: Record<string, unknown>;
  readonly uuid?: string;
}

/**
 * Evaluates Make.com built-in IML expressions (including whole-expression `{{...}}`
 * and interpolated string templates) using Make's documented built-in semantics.
 */
function evalIml(template: string, ctx: ImlContext): unknown {
  const sandbox = {
    connection: ctx.connection ?? {},
    parameters: ctx.parameters ?? {},
    common: ctx.common ?? {},
    oauth: ctx.oauth ?? {},
    temp: ctx.temp ?? {},
    data: ctx.data ?? {},
    body: ctx.body ?? {},
    emptyarray: [] as unknown[],
    get uuid(): string {
      return ctx.uuid ?? randomUUID();
    },
    imlIf: (cond: unknown, thenVal: unknown, elseVal: unknown): unknown =>
      Boolean(cond) ? thenVal : elseVal,
    ifempty: (val: unknown, fallback: unknown): unknown => {
      if (val === undefined || val === null || val === "") return fallback;
      if (Array.isArray(val) && val.length === 0) return fallback;
      return val;
    },
    base64: (input: string): string => Buffer.from(String(input), "utf8").toString("base64"),
    sha256: (input: string, encoding: "hex" | "base64" = "hex"): string =>
      createHash("sha256").update(String(input), "utf8").digest(encoding),
    replace: (str: string, search: string, replacement: string): string =>
      String(str).split(search).join(replacement),
    merge: (...arrays: unknown[][]): unknown[] => arrays.flat(),
    distinct: (arr: unknown[]): unknown[] => Array.from(new Set(arr)),
    join: (arr: unknown[], sep: string): string => arr.map(String).join(sep),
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

interface ErrorBlock {
  readonly message: string;
  readonly type?: string;
  readonly "401"?: { readonly type?: string; readonly message: string };
  readonly "429"?: { readonly type?: string; readonly message: string };
}

interface RequestBlock {
  readonly url?: string;
  readonly baseUrl?: string;
  readonly method?: string;
  readonly type?: string;
  readonly condition?: string;
  readonly temp?: Record<string, string>;
  readonly headers?: Record<string, string>;
  readonly qs?: Record<string, string>;
  readonly body?: Record<string, string>;
  readonly response?: {
    readonly valid?: { readonly condition: string; readonly message: string };
    readonly data?: Record<string, string>;
    readonly expires?: string;
    readonly metadata?: { readonly type: string; readonly value: string };
    readonly uid?: string;
    readonly error?: ErrorBlock;
  };
  readonly log?: { readonly sanitize?: readonly string[] };
}

interface OAuthApi {
  readonly authorize: RequestBlock;
  readonly token: RequestBlock;
  readonly refresh: RequestBlock;
  readonly info: RequestBlock;
  readonly invalidate: RequestBlock;
}

describe("Base & Connections (PR #3)", () => {
  it("validates Base and both connections with 0 errors and 0 warnings", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    const connectionWarnings = report.warnings.filter(
      (w) => w.file === "app/base.imljson" || w.file.startsWith("app/connections/"),
    );
    expect(connectionWarnings).toStrictEqual([]);
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(2);
    expect(report.filesValidated).toBeGreaterThanOrEqual(8);

    const plan = buildSyncPlan(REPO_ROOT);
    expect(plan.hasBase).toBe(true);
    expect(plan.connections).toStrictEqual(["pealApiKey", "pealOAuth2"]);
  });

  it("configures app/base.imljson with strict origin lock, dual-auth bearer, preserved 429/5xx types, and auth sanitization", () => {
    const base = readJsonFile<RequestBlock>("base.imljson");

    expect(base.baseUrl).toBe("https://api.peal.social");
    expect(base.baseUrl?.endsWith("/v1")).toBe(false);

    const authExpr = base.headers?.authorization ?? "";
    expect(
      evalIml(authExpr, {
        connection: { accessToken: "tok_oauth_synthetic", apiKey: "sk_test_synthetic_unused" },
      }),
    ).toBe("Bearer tok_oauth_synthetic");
    expect(
      evalIml(authExpr, {
        connection: { apiKey: "sk_test_synthetic_key" },
      }),
    ).toBe("Bearer sk_test_synthetic_key");

    expect(base.response?.error?.["401"]?.type).toBe("InvalidAccessTokenError");
    expect(base.response?.error?.["401"]?.message).toBe("{{formatPealError(statusCode, body)}}");
    expect(base.response?.error?.["429"]?.type).toBeUndefined();
    expect(base.response?.error?.["429"]?.message).toBe("{{formatPealError(statusCode, body)}}");
    expect(base.response?.error?.type).toBeUndefined();
    expect(base.response?.error?.message).toBe("{{formatPealError(statusCode, body)}}");

    expect(base.log?.sanitize).toContain("request.headers.authorization");
  });

  it("configures pealApiKey (basic) connection with full /v1/usage validation, error handling, and sanitization", () => {
    const meta = readJsonFile<{ name: string; label: string; type: string }>(
      "connections/pealApiKey/metadata.json",
    );
    const params = readJsonFile<
      readonly {
        name: string;
        type: string;
        label: string;
        required?: boolean;
        editable?: boolean;
        help?: string;
      }[]
    >("connections/pealApiKey/parameters.imljson");
    const api = readJsonFile<RequestBlock>("connections/pealApiKey/api.imljson");

    expect(meta).toStrictEqual({
      name: "pealApiKey",
      label: "Peal (API key)",
      type: "basic",
    });

    expect(params).toHaveLength(1);
    expect(params[0]?.name).toBe("apiKey");
    expect(params[0]?.type).toBe("password");
    expect(params[0]?.required).toBe(true);
    expect(params[0]?.editable).toBe(true);
    expect(params[0]?.help).toContain("workspace:read");

    expect(api.url).toBe("https://api.peal.social/v1/usage");
    expect(api.method).toBe("GET");
    expect(api.headers?.authorization).toBe("Bearer {{parameters.apiKey}}");
    expect(api.response?.valid?.condition).toBe("{{statusCode === 200 && body.data.workspaceId}}");
    expect(api.response?.data).toStrictEqual({
      workspaceId: "{{body.data.workspaceId}}",
      planTier: "{{body.data.planTier}}",
    });
    expect(api.response?.metadata).toStrictEqual({
      type: "text",
      value: "{{body.data.workspaceId}} ({{body.data.planTier}})",
    });
    expect(api.response?.uid).toBe("{{body.data.workspaceId}}");
    expect(api.response?.error?.["401"]?.type).toBe("InvalidAccessTokenError");
    expect(api.response?.error?.["429"]?.type).toBeUndefined();
    expect(api.response?.error?.type).toBeUndefined();
    expect(api.log?.sanitize).toContain("request.headers.authorization");
  });

  it("configures pealOAuth2 metadata, 5 default scopes, all 9 documented Peal scopes, and advanced parameters", () => {
    const meta = readJsonFile<{ name: string; label: string; type: string }>(
      "connections/pealOAuth2/metadata.json",
    );
    const defaultScopes = readJsonFile<readonly string[]>("connections/pealOAuth2/scope.imljson");
    const allScopes = readJsonFile<Record<string, string>>("connections/pealOAuth2/scopes.imljson");
    const params = readJsonFile<
      readonly {
        name: string;
        type: string;
        advanced?: boolean;
        editable?: boolean;
      }[]
    >("connections/pealOAuth2/parameters.imljson");

    expect(meta).toStrictEqual({
      name: "pealOAuth2",
      label: "Peal (OAuth 2.0)",
      type: "oauth",
    });

    expect(defaultScopes).toStrictEqual([
      "openid",
      "profile",
      "email",
      "offline_access",
      "workspace:read",
    ]);

    const expectedScopeKeys = [
      "openid",
      "profile",
      "email",
      "offline_access",
      "workspace:read",
      "workspace:write",
      "workspace:publish",
      "ads:read",
      "ads:propose",
    ];
    expect(Object.keys(allScopes).sort()).toStrictEqual([...expectedScopeKeys].sort());
    for (const desc of Object.values(allScopes)) {
      expect(desc.length).toBeGreaterThan(10);
      expect(desc.endsWith(".")).toBe(true);
      expect(/^[A-Z]/u.test(desc)).toBe(true);
    }

    const byName = new Map(params.map((p) => [p.name, p]));
    expect(byName.get("additionalScopes")?.type).toBe("array");
    expect(byName.get("additionalScopes")?.advanced).toBe(true);
    expect(byName.get("clientId")?.type).toBe("text");
    expect(byName.get("clientId")?.advanced).toBe(true);
    expect(byName.get("clientSecret")?.type).toBe("password");
    expect(byName.get("clientSecret")?.advanced).toBe(true);
  });

  it("computes exact RFC 7636 PKCE S256 code_challenge using built-in IML only (no base64url)", () => {
    const rawApi = readFileSync(path.join(APP_DIR, "connections/pealOAuth2/api.imljson"), "utf8");
    expect(rawApi).not.toContain("base64url(");

    const api = readJsonFile<OAuthApi>("connections/pealOAuth2/api.imljson");
    expect(api.authorize.qs?.code_challenge_method).toBe("S256");
    expect(api.authorize.qs?.redirect_uri).toBe("{{oauth.localRedirectUri}}");

    // 1. Verify {{uuid}}.{{uuid}} produces an RFC 7636 compliant 73-char verifier
    const generatedVerifier = String(
      evalIml(api.authorize.temp?.code_verifier ?? "", {}),
    );
    expect(generatedVerifier).toHaveLength(73);
    expect(/^[A-Za-z0-9._~-]{43,128}$/u.test(generatedVerifier)).toBe(true);

    const challengeExpr = api.authorize.qs?.code_challenge ?? "";

    // 2. Verify RFC 7636 Appendix B test vector
    const rfc7636Verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const rfc7636Expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(evalIml(challengeExpr, { temp: { code_verifier: rfc7636Verifier } })).toBe(
      rfc7636Expected,
    );

    // 3. Find a synthetic verifier whose raw base64 SHA-256 contains '+', '/', AND '='
    //    to prove all three nested replace() calls execute globally.
    let vectorWithAllSpecialChars = "";
    for (let i = 0; i < 500; i += 1) {
      const candidate = `peal-pkce-vector-${i}-0123456789abcdef0123456789abcdef`;
      const b64 = createHash("sha256").update(candidate, "utf8").digest("base64");
      if (b64.includes("+") && b64.includes("/") && b64.includes("=")) {
        vectorWithAllSpecialChars = candidate;
        break;
      }
    }
    expect(vectorWithAllSpecialChars.length).toBeGreaterThan(42);
    const expectedDigest = createHash("sha256")
      .update(vectorWithAllSpecialChars, "utf8")
      .digest("base64url");
    expect(
      evalIml(challengeExpr, { temp: { code_verifier: vectorWithAllSpecialChars } }),
    ).toBe(expectedDigest);

    // 4. Verify scope merging & deduplication
    const scopeExpr = api.authorize.qs?.scope ?? "";
    const defaultScopes = readJsonFile<readonly string[]>("connections/pealOAuth2/scope.imljson");
    expect(
      evalIml(scopeExpr, {
        oauth: { scope: defaultScopes },
        parameters: {},
      }),
    ).toBe("openid profile email offline_access workspace:read");
    expect(
      evalIml(scopeExpr, {
        oauth: { scope: defaultScopes },
        parameters: { additionalScopes: ["workspace:read", "ads:read"] },
      }),
    ).toBe("openid profile email offline_access workspace:read ads:read");
  });

  it("enforces conditional client_secret_basic vs none auth across token, refresh, and invalidate without leaking common.clientSecret", () => {
    const api = readJsonFile<OAuthApi>("connections/pealOAuth2/api.imljson");
    const steps: readonly [string, RequestBlock][] = [
      ["token", api.token],
      ["refresh", api.refresh],
      ["invalidate", api.invalidate],
    ];

    const scenarios = [
      {
        name: "default confidential client uses Basic auth and omits body.client_id",
        parameters: {},
        common: { clientId: "default_conf_id", clientSecret: "sec_default_synthetic" },
        expectedAuth: `Basic ${Buffer.from("default_conf_id:sec_default_synthetic").toString("base64")}`,
        expectedBodyClientId: undefined,
      },
      {
        name: "default public PKCE client omits Basic auth and sends body.client_id",
        parameters: {},
        common: { clientId: "default_pub_id", clientSecret: "" },
        expectedAuth: undefined,
        expectedBodyClientId: "default_pub_id",
      },
      {
        name: "custom public PKCE client NEVER inherits common.clientSecret from confidential default",
        parameters: { clientId: "custom_pub_id", clientSecret: "" },
        common: { clientId: "default_conf_id", clientSecret: "sec_default_synthetic" },
        expectedAuth: undefined,
        expectedBodyClientId: "custom_pub_id",
      },
      {
        name: "custom confidential client uses custom Basic auth and omits body.client_id",
        parameters: { clientId: "custom_conf_id", clientSecret: "sec_custom_synthetic" },
        common: { clientId: "default_conf_id", clientSecret: "sec_default_synthetic" },
        expectedAuth: `Basic ${Buffer.from("custom_conf_id:sec_custom_synthetic").toString("base64")}`,
        expectedBodyClientId: undefined,
      },
    ];

    for (const [stepName, step] of steps) {
      expect(step.method, `${stepName} must use POST`).toBe("POST");
      expect(step.type, `${stepName} must use urlencoded`).toBe("urlencoded");
      expect(step.body && "client_secret" in step.body, `${stepName} must never send client_secret in body`).toBe(false);

      const authExpr = step.headers?.authorization ?? "";
      const clientIdExpr = step.body?.client_id ?? "";

      for (const s of scenarios) {
        const ctx: ImlContext = { parameters: s.parameters, common: s.common };
        const actualAuth = evalIml(authExpr, ctx);
        const actualClientId = evalIml(clientIdExpr, ctx);

        expect(actualAuth, `${stepName}: ${s.name} (authorization)`).toBe(s.expectedAuth);
        expect(actualClientId, `${stepName}: ${s.name} (body.client_id)`).toBe(
          s.expectedBodyClientId,
        );
      }
    }
  });

  it("preserves refresh token rotation, dual expiry tracking, info validation, and complete secret sanitization", () => {
    const api = readJsonFile<OAuthApi>("connections/pealOAuth2/api.imljson");

    // Token & refresh expiry + refresh token rotation
    expect(api.token.response?.data?.expires).toBe("{{addSeconds(now, ifempty(body.expires_in, 3600))}}");
    expect(api.token.response?.expires).toBe("{{addDays(now, 30)}}");
    expect(api.refresh.condition).toBe("{{data.expires < addMinutes(now, 10)}}");
    expect(api.refresh.response?.data?.expires).toBe("{{addSeconds(now, ifempty(body.expires_in, 3600))}}");
    expect(api.refresh.response?.expires).toBe("{{addDays(now, 30)}}");

    const refreshTokenExpr = api.refresh.response?.data?.refreshToken ?? "";
    expect(
      evalIml(refreshTokenExpr, {
        body: { refresh_token: "rt_rotated_synthetic" },
        data: { refreshToken: "rt_previous_synthetic" },
      }),
    ).toBe("rt_rotated_synthetic");
    expect(
      evalIml(refreshTokenExpr, {
        body: {},
        data: { refreshToken: "rt_previous_synthetic" },
      }),
    ).toBe("rt_previous_synthetic");

    // Info step validation & error handling (connections do not inherit Base)
    expect(api.info.url).toBe("https://api.peal.social/v1/usage");
    expect(api.info.method).toBe("GET");
    expect(api.info.headers?.authorization).toBe("Bearer {{connection.accessToken}}");
    expect(api.info.response?.valid?.condition).toBe("{{statusCode === 200 && body.data.workspaceId}}");
    expect(api.info.response?.error?.["401"]?.type).toBe("InvalidAccessTokenError");
    expect(api.info.response?.error?.["429"]?.type).toBeUndefined();
    expect(api.info.response?.error?.type).toBeUndefined();

    // Complete secret path sanitization across all OAuth requests
    expect(api.token.log?.sanitize).toStrictEqual([
      "request.headers.authorization",
      "request.body.code",
      "request.body.code_verifier",
      "response.body.access_token",
      "response.body.refresh_token",
      "response.body.id_token",
    ]);
    expect(api.refresh.log?.sanitize).toStrictEqual([
      "request.headers.authorization",
      "request.body.refresh_token",
      "response.body.access_token",
      "response.body.refresh_token",
      "response.body.id_token",
    ]);
    expect(api.info.log?.sanitize).toStrictEqual(["request.headers.authorization"]);
    expect(api.invalidate.log?.sanitize).toStrictEqual([
      "request.headers.authorization",
      "request.body.token",
    ]);
  });
});
