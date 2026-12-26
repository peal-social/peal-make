import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { buildSyncPlan } from "../scripts/sync-make.ts";
import { stripJsonComments, validateApp } from "../scripts/validate.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const OPENAPI_PATH = path.join(REPO_ROOT, "contracts", "openapi.json");

const ALL_23_SUBSCRIBABLE_EVENTS = [
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  "post.partial",
  "post.finished",
  "review.batch_created",
  "review.decision_recorded",
  "social_account.connected",
  "social_account.disconnected",
  "social_account.reconnect_required",
  "connection.connected",
  "connection.revoked",
  "connection.reauth_required",
  "media.ready",
  "ad_change.proposed",
  "ad_change.updated",
  "ad_change.approved",
  "ad_change.verified",
  "ad_change.failed",
  "ad_change.rejected",
  "ad_change.rolled_back",
  "analytics.synced",
] as const;

const WEBHOOK_SPECS = [
  {
    name: "pealEventsWebhook",
    label: "Peal events webhook",
    triggerName: "watchEvents",
    triggerLabel: "Watch events",
    triggerDescription: "Triggers when a selected Peal workspace event occurs.",
    domainEvents: [] as readonly string[],
    optionValues: ALL_23_SUBSCRIBABLE_EVENTS as readonly string[],
  },
  {
    name: "pealPostEventsWebhook",
    label: "Peal post events webhook",
    triggerName: "watchPostEvents",
    triggerLabel: "Watch post events",
    triggerDescription:
      "Triggers when a post is scheduled, published, failed, unconfirmed, partially published, or finished.",
    domainEvents: [
      "post.scheduled",
      "post.published",
      "post.failed",
      "post.unconfirmed",
      "post.partial",
      "post.finished",
    ] as readonly string[],
    optionValues: [
      "post.scheduled",
      "post.published",
      "post.failed",
      "post.unconfirmed",
      "post.partial",
      "post.finished",
    ] as readonly string[],
  },
  {
    name: "pealReviewEventsWebhook",
    label: "Peal review events webhook",
    triggerName: "watchReviewEvents",
    triggerLabel: "Watch review events",
    triggerDescription: "Triggers when a review batch is created or a review decision is recorded.",
    domainEvents: ["review.batch_created", "review.decision_recorded"] as readonly string[],
    optionValues: ["review.batch_created", "review.decision_recorded"] as readonly string[],
  },
  {
    name: "pealConnectionEventsWebhook",
    label: "Peal social account events webhook",
    triggerName: "watchConnectionEvents",
    triggerLabel: "Watch social account events",
    triggerDescription:
      "Triggers when a social account is connected, disconnected, or requires reconnection.",
    domainEvents: [
      "social_account.connected",
      "social_account.disconnected",
      "social_account.reconnect_required",
      "connection.connected",
      "connection.revoked",
      "connection.reauth_required",
    ] as readonly string[],
    optionValues: [
      "social_account.connected",
      "social_account.disconnected",
      "social_account.reconnect_required",
      "connection.connected",
      "connection.revoked",
      "connection.reauth_required",
    ] as readonly string[],
  },
  {
    name: "pealAdChangeEventsWebhook",
    label: "Peal ad change events webhook",
    triggerName: "watchAdChangeEvents",
    triggerLabel: "Watch ad change events",
    triggerDescription:
      "Triggers when a paid ad change sheet is proposed, approved, verified, failed, rejected, or rolled back.",
    domainEvents: [
      "ad_change.proposed",
      "ad_change.updated",
      "ad_change.approved",
      "ad_change.verified",
      "ad_change.failed",
      "ad_change.rejected",
      "ad_change.rolled_back",
    ] as readonly string[],
    optionValues: [
      "ad_change.proposed",
      "ad_change.updated",
      "ad_change.approved",
      "ad_change.verified",
      "ad_change.failed",
      "ad_change.rejected",
      "ad_change.rolled_back",
    ] as readonly string[],
  },
] as const;

interface ParameterDef {
  readonly name?: string;
  readonly type: string;
  readonly label?: string;
  readonly help?: string;
  readonly required?: boolean;
  readonly default?: unknown;
  readonly advanced?: boolean;
  readonly multiple?: boolean;
  readonly title?: string;
  readonly text?: string;
  readonly theme?: string;
  readonly options?: readonly { readonly label: string; readonly value: string }[];
  readonly validate?: { readonly min?: number; readonly max?: number };
  readonly spec?: readonly ParameterDef[] | ParameterDef;
}

interface WebhookApiDef {
  readonly condition: string;
  readonly respond: {
    readonly status: number;
    readonly type: string;
    readonly body: Record<string, unknown>;
  };
  readonly output: string;
}

interface PollingApiDef {
  readonly url: string;
  readonly method: string;
  readonly qs: Record<string, unknown>;
  readonly response: {
    readonly iterate: string;
    readonly output: string;
    readonly limit: string;
    readonly trigger: {
      readonly id: string;
      readonly date?: string;
      readonly type: string;
      readonly order: string;
    };
  };
  readonly pagination: {
    readonly qs: Record<string, string>;
    readonly condition: string;
  };
}

interface EpochDef {
  readonly qs?: Record<string, unknown>;
  readonly response: {
    readonly limit: number;
    readonly output: {
      readonly label: string;
      readonly date: string;
    };
  };
}

function readAppJson<T>(relPath: string): T {
  const raw = readFileSync(path.join(APP_DIR, relPath), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

/**
 * Evaluates a webhook api.imljson whole-expression template (`{{...}}`)
 * using Make built-in `emptyarray`, `split()`, and a faithful reference
 * `prepareWebhookEvent` matching PR #2's contract.
 */
function evalWebhookIml(
  expr: string,
  ctx: {
    readonly headers: Record<string, string>;
    readonly body: Record<string, unknown>;
    readonly parameters: { readonly eventTypes?: readonly string[]; readonly includeSynthetic?: boolean };
    readonly now: string;
  },
): unknown {
  const match = /^\{\{([\s\S]+)\}\}$/u.exec(expr);
  if (!match?.[1]) {
    throw new Error(`Expected whole IML expression, got: ${expr}`);
  }

  const prepareWebhookEvent = (
    headers: Record<string, string>,
    body: Record<string, unknown>,
    domainEvents: readonly string[],
    selectedEvents: readonly string[] | undefined,
    includeSynthetic: boolean | undefined,
    nowIso: string,
  ): Record<string, unknown> | null => {
    const lowerHeaders = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const webhookId = lowerHeaders["webhook-id"]?.trim() ?? "";
    const rawTs = lowerHeaders["webhook-timestamp"]?.trim() ?? "";
    const sig = lowerHeaders["webhook-signature"]?.trim() ?? "";
    if (!webhookId || !/^\d+$/u.test(rawTs)) return null;
    const tsSec = Number(rawTs);
    const nowSec = Math.floor(Date.parse(nowIso) / 1000);
    if (Math.abs(nowSec - tsSec) > 300) return null;
    if (!sig.split(/\s+/u).some((part) => /^v1,[A-Za-z0-9+/=]+$/u.test(part))) return null;

    const eventType = typeof body.type === "string" ? body.type.trim() : "";
    if (!eventType) return null;
    const data =
      typeof body.data === "object" && body.data !== null && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : {};
    const synthetic = data.synthetic === true;
    if (synthetic && includeSynthetic !== true) return null;

    if (domainEvents.length > 0 && !domainEvents.includes(eventType)) return null;
    if (selectedEvents && selectedEvents.length > 0 && !selectedEvents.includes(eventType)) {
      return null;
    }

    return {
      webhookId,
      eventId: typeof body.event_id === "string" ? body.event_id : webhookId,
      type: eventType,
      timestamp: typeof body.timestamp === "number" ? body.timestamp : null,
      occurredAt:
        typeof body.timestamp === "number" ? new Date(body.timestamp * 1000).toISOString() : null,
      workspaceId: typeof data.workspaceId === "string" ? data.workspaceId : null,
      synthetic,
      data,
    };
  };

  const sandbox = {
    headers: ctx.headers,
    body: ctx.body,
    parameters: ctx.parameters,
    now: ctx.now,
    emptyarray: [] as string[],
    split: (str: string, sep: string): string[] => str.split(sep),
    prepareWebhookEvent,
  };

  return vm.runInNewContext(`(${match[1]})`, sandbox, { timeout: 250 });
}

function getInterfaceFieldNames(fields: readonly ParameterDef[]): Set<string> {
  return new Set(fields.map((f) => f.name).filter((n): n is string => typeof n === "string"));
}

describe("Webhooks, Instant Triggers & Polling Triggers (PR #11)", () => {
  it("passes validateApp with 0 errors and 0 warnings and registers all 5 webhooks and 7 triggers", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);
    expect(report.warnings).toStrictEqual([]);
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(4);

    const plan = buildSyncPlan(REPO_ROOT);
    expect(plan.webhooks).toStrictEqual(
      WEBHOOK_SPECS.map((w) => w.name).sort(),
    );
    const expectedTriggers = [
      "watchAdChangeEvents",
      "watchAnalyticsDelta",
      "watchConnectionEvents",
      "watchEvents",
      "watchNewProfiles",
      "watchPostEvents",
      "watchReviewEvents",
    ];
    for (const triggerName of expectedTriggers) {
      expect(plan.modules).toContain(triggerName);
    }
  });

  it("defines 5 dedicated non-attached manual webhooks covering all 23 SubscribableEventType values without human-only endpoints", () => {
    const nowIso = "2027-01-12T09:00:00.000Z";
    const nowSec = Math.floor(Date.parse(nowIso) / 1000);
    const validHeaders = {
      "Webhook-Id": "wh_northstar_test_01",
      "Webhook-Timestamp": String(nowSec - 15),
      "Webhook-Signature": "v1,dGVzdHNpZ25hdHVyZQ==",
    };

    for (const spec of WEBHOOK_SPECS) {
      const hookDir = path.join(APP_DIR, "webhooks", spec.name);
      expect(existsSync(path.join(hookDir, "attach.imljson"))).toBe(false);
      expect(existsSync(path.join(hookDir, "detach.imljson"))).toBe(false);

      const meta = readAppJson<Record<string, unknown>>(`webhooks/${spec.name}/metadata.json`);
      expect(meta).toStrictEqual({
        name: spec.name,
        label: spec.label,
        type: "web",
      });
      expect("connection" in meta).toBe(false);
      expect("altConnection" in meta).toBe(false);

      const apiRaw = readFileSync(path.join(hookDir, "api.imljson"), "utf8");
      expect(apiRaw).not.toContain("RegisterWebhookEndpoint");
      expect(apiRaw).not.toContain("RevokeWebhookEndpoint");
      expect(apiRaw).not.toMatch(/,\s*timestamp\s*\)/u);
      expect(apiRaw).toContain("prepareWebhookEvent(");
      expect(apiRaw).toContain(", now)");

      const api = readAppJson<WebhookApiDef>(`webhooks/${spec.name}/api.imljson`);
      expect(api.respond).toStrictEqual({
        status: 200,
        type: "json",
        body: { received: true },
      });

      const params = readAppJson<readonly ParameterDef[]>(
        `webhooks/${spec.name}/parameters.imljson`,
      );
      expect(params).toHaveLength(2);

      const eventTypesParam = params[0];
      expect(eventTypesParam?.name).toBe("eventTypes");
      expect(eventTypesParam?.type).toBe("select");
      expect(eventTypesParam?.multiple).toBe(true);
      expect(eventTypesParam?.required).toBe(false);
      expect(eventTypesParam?.options?.map((o) => o.value)).toStrictEqual([...spec.optionValues]);

      const syntheticParam = params[1];
      expect(syntheticParam?.name).toBe("includeSynthetic");
      expect(syntheticParam?.type).toBe("boolean");
      expect(syntheticParam?.default).toBe(false);
      expect(syntheticParam?.advanced).toBe(true);

      // Behavioral evaluation of condition & output expressions
      const sampleEvent = spec.optionValues[0] ?? "post.published";
      const matchingBody = {
        type: sampleEvent,
        event_id: "evt_northstar_01",
        timestamp: nowSec - 15,
        data: { workspaceId: "ws_northstar" },
      };

      expect(
        evalWebhookIml(api.condition, {
          headers: validHeaders,
          body: matchingBody,
          parameters: { eventTypes: [], includeSynthetic: false },
          now: nowIso,
        }),
      ).toBe(true);

      const output = evalWebhookIml(api.output, {
        headers: validHeaders,
        body: matchingBody,
        parameters: { eventTypes: [], includeSynthetic: false },
        now: nowIso,
      }) as Record<string, unknown>;
      expect(output.type).toBe(sampleEvent);
      expect(output.workspaceId).toBe("ws_northstar");
      expect(output.synthetic).toBe(false);

      // Synthetic events rejected by default, accepted when includeSynthetic === true
      const syntheticBody = {
        type: sampleEvent,
        event_id: "whd_test_01",
        timestamp: nowSec - 15,
        data: { workspaceId: "ws_northstar", synthetic: true },
      };
      expect(
        evalWebhookIml(api.condition, {
          headers: validHeaders,
          body: syntheticBody,
          parameters: { eventTypes: [], includeSynthetic: false },
          now: nowIso,
        }),
      ).toBe(false);
      expect(
        evalWebhookIml(api.condition, {
          headers: validHeaders,
          body: syntheticBody,
          parameters: { eventTypes: [], includeSynthetic: true },
          now: nowIso,
        }),
      ).toBe(true);

      // Domain-scoped webhooks must reject out-of-domain events even when eventTypes is empty
      if (spec.domainEvents.length > 0) {
        const outOfDomainEvent = ALL_23_SUBSCRIBABLE_EVENTS.find(
          (e) => !spec.domainEvents.includes(e),
        );
        expect(outOfDomainEvent).toBeDefined();
        expect(
          evalWebhookIml(api.condition, {
            headers: validHeaders,
            body: {
              type: outOfDomainEvent,
              event_id: "evt_wrong_domain",
              timestamp: nowSec - 15,
              data: { workspaceId: "ws_northstar" },
            },
            parameters: { eventTypes: [], includeSynthetic: false },
            now: nowIso,
          }),
        ).toBe(false);
      } else {
        // Generic pealEventsWebhook accepts all 23 SubscribableEventType values
        for (const eventType of ALL_23_SUBSCRIBABLE_EVENTS) {
          expect(
            evalWebhookIml(api.condition, {
              headers: validHeaders,
              body: {
                type: eventType,
                event_id: `evt_${eventType}`,
                timestamp: nowSec - 15,
                data: { workspaceId: "ws_northstar" },
              },
              parameters: { eventTypes: [], includeSynthetic: false },
              now: nowIso,
            }),
            `pealEventsWebhook must accept ${eventType}`,
          ).toBe(true);
        }
      }
    }

    // All 23 SubscribableEventType values are uniquely represented in pealEventsWebhook
    const allHookParams = readAppJson<readonly ParameterDef[]>(
      "webhooks/pealEventsWebhook/parameters.imljson",
    );
    const values = allHookParams[0]?.options?.map((o) => o.value) ?? [];
    expect(values).toHaveLength(23);
    expect(new Set(values).size).toBe(23);
    expect(values).toStrictEqual([...ALL_23_SUBSCRIBABLE_EVENTS]);
  });

  it("defines 5 instant trigger modules bound 1-to-1 to manual webhooks with valid info banners, typed interfaces, and Northstar samples", () => {
    const requiredTopLevelFields = [
      "webhookId",
      "eventId",
      "type",
      "timestamp",
      "occurredAt",
      "workspaceId",
      "synthetic",
      "data",
    ];

    for (const spec of WEBHOOK_SPECS) {
      const meta = readAppJson<Record<string, unknown>>(
        `modules/${spec.triggerName}/metadata.json`,
      );
      expect(meta).toStrictEqual({
        name: spec.triggerName,
        label: spec.triggerLabel,
        description: spec.triggerDescription,
        typeId: 10,
        webhook: spec.name,
      });

      const api = readAppJson<Record<string, unknown>>(`modules/${spec.triggerName}/api.imljson`);
      expect(api).toStrictEqual({});

      const expectParams = readAppJson<readonly unknown[]>(
        `modules/${spec.triggerName}/expect.imljson`,
      );
      expect(expectParams).toStrictEqual([]);

      const staticParams = readAppJson<readonly ParameterDef[]>(
        `modules/${spec.triggerName}/parameters.imljson`,
      );
      expect(staticParams).toHaveLength(1);
      const banner = staticParams[0];
      expect(banner?.type).toBe("banner");
      expect(banner?.theme).toBe("info");
      const bannerText = banner?.text ?? "";
      expect(bannerText.length).toBeGreaterThanOrEqual(50);
      expect(bannerText.length).toBeLessThanOrEqual(256);
      expect(bannerText).toContain("Settings > Webhooks");
      expect(bannerText).toContain("Standard Webhooks");
      expect(bannerText.toLowerCase()).not.toContain("hmac");

      const iface = readAppJson<readonly ParameterDef[]>(
        `modules/${spec.triggerName}/interface.imljson`,
      );
      const topNames = getInterfaceFieldNames(iface);
      for (const key of requiredTopLevelFields) {
        expect(topNames.has(key), `${spec.triggerName} interface missing ${key}`).toBe(true);
      }

      const dataField = iface.find((f) => f.name === "data");
      expect(dataField?.type).toBe("collection");
      expect(Array.isArray(dataField?.spec)).toBe(true);
      const dataFieldNames = getInterfaceFieldNames(
        Array.isArray(dataField?.spec) ? dataField.spec : [],
      );

      if (spec.triggerName === "watchEvents") {
        // Catch-all watchEvents data.spec must cover every field exposed by the 4 domain triggers
        for (const domainTrigger of [
          "watchPostEvents",
          "watchReviewEvents",
          "watchConnectionEvents",
          "watchAdChangeEvents",
        ]) {
          const domainIface = readAppJson<readonly ParameterDef[]>(
            `modules/${domainTrigger}/interface.imljson`,
          );
          const domainData = domainIface.find((f) => f.name === "data");
          const domainFields = Array.isArray(domainData?.spec) ? domainData.spec : [];
          for (const field of domainFields) {
            expect(
              dataFieldNames.has(field.name),
              `watchEvents data.spec missing field "${field.name}" from ${domainTrigger}`,
            ).toBe(true);
          }
        }
        // Date-only window.since and window.until must be typed as text (YYYY-MM-DD)
        const windowField = (Array.isArray(dataField?.spec) ? dataField.spec : []).find(
          (f) => f.name === "window",
        );
        const windowSpec: readonly ParameterDef[] = Array.isArray(windowField?.spec)
          ? windowField.spec
          : [];
        expect(windowSpec.find((f) => f.name === "since")?.type).toBe("text");
        expect(windowSpec.find((f) => f.name === "until")?.type).toBe("text");
      }

      const sample = readAppJson<Record<string, unknown>>(
        `modules/${spec.triggerName}/samples.imljson`,
      );
      for (const sampleKey of Object.keys(sample)) {
        expect(
          topNames.has(sampleKey),
          `${spec.triggerName} sample key "${sampleKey}" must exist in interface`,
        ).toBe(true);
      }
      expect(sample.workspaceId).toBe("ws_northstar");
      expect(spec.optionValues).toContain(String(sample.type));

      const sampleData = sample.data as Record<string, unknown>;
      for (const dataKey of Object.keys(sampleData)) {
        expect(
          dataFieldNames.has(dataKey),
          `${spec.triggerName} sample data.${dataKey} must exist in interface data.spec`,
        ).toBe(true);
      }
    }
  });

  it("configures watchNewProfiles with order: unordered (KILL-3), keyset pagination, epoch, and exact OpenAPI Profile parity", () => {
    const meta = readAppJson<Record<string, unknown>>("modules/watchNewProfiles/metadata.json");
    expect(meta).toStrictEqual({
      name: "watchNewProfiles",
      label: "Watch new profiles",
      description: "Triggers when a new profile is created.",
      typeId: 1,
      connection: "pealApiKey",
      altConnection: "pealOAuth2",
    });

    const scope = readAppJson<readonly string[]>("modules/watchNewProfiles/scope.imljson");
    expect(scope).toStrictEqual(["workspace:read"]);

    const expectParams = readAppJson<readonly unknown[]>("modules/watchNewProfiles/expect.imljson");
    expect(expectParams).toStrictEqual([]);

    const params = readAppJson<readonly ParameterDef[]>(
      "modules/watchNewProfiles/parameters.imljson",
    );
    expect(params).toHaveLength(1);
    expect(params[0]).toStrictEqual({
      name: "limit",
      type: "uinteger",
      label: "Limit",
      help: "Maximum number of results to return. For information about setting limits, see our Help Center.",
      default: 10,
      required: true,
      validate: { min: 1, max: 100 },
    });

    const api = readAppJson<PollingApiDef>("modules/watchNewProfiles/api.imljson");
    expect(api.url).toBe("/v1/profiles");
    expect(api.method).toBe("GET");
    expect(api.qs).toStrictEqual({ limit: 100 });
    expect(api.response).toStrictEqual({
      iterate: "{{body.data}}",
      output: "{{item}}",
      limit: "{{parameters.limit}}",
      trigger: {
        id: "{{item.id}}",
        date: "{{item.createdAt}}",
        type: "date",
        order: "unordered",
      },
    });
    expect(api.pagination).toStrictEqual({
      qs: { cursor: "{{body.pagination.nextCursor}}" },
      condition: "{{body.pagination.hasMore}}",
    });

    const epoch = readAppJson<EpochDef>("modules/watchNewProfiles/epoch.imljson");
    expect(epoch).toStrictEqual({
      response: {
        limit: 300,
        output: {
          label: "{{item.displayName}}",
          date: "{{item.createdAt}}",
        },
      },
    });

    // Exact OpenAPI Profile schema parity
    const openApi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      readonly components: {
        readonly schemas: {
          readonly Profile: { readonly properties: Record<string, unknown> };
        };
      };
    };
    const profileSchemaKeys = Object.keys(openApi.components.schemas.Profile.properties).sort();

    const iface = readAppJson<readonly ParameterDef[]>(
      "modules/watchNewProfiles/interface.imljson",
    );
    expect([...getInterfaceFieldNames(iface)].sort()).toStrictEqual(profileSchemaKeys);

    const sample = readAppJson<Record<string, unknown>>(
      "modules/watchNewProfiles/samples.imljson",
    );
    expect(Object.keys(sample).sort()).toStrictEqual(profileSchemaKeys);
  });

  it("configures watchAnalyticsDelta with type: id, order: asc, qs.since: data.lastId (KILL-3), flattenAnalyticsDelta, and OpenAPI parity", () => {
    const meta = readAppJson<Record<string, unknown>>("modules/watchAnalyticsDelta/metadata.json");
    expect(meta).toStrictEqual({
      name: "watchAnalyticsDelta",
      label: "Watch analytics updates",
      description: "Triggers when new organic or paid analytics updates arrive.",
      typeId: 1,
      connection: "pealApiKey",
      altConnection: "pealOAuth2",
    });

    const scope = readAppJson<readonly string[]>("modules/watchAnalyticsDelta/scope.imljson");
    expect(scope).toStrictEqual(["workspace:read"]);

    const expectParams = readAppJson<readonly unknown[]>(
      "modules/watchAnalyticsDelta/expect.imljson",
    );
    expect(expectParams).toStrictEqual([]);

    const params = readAppJson<readonly ParameterDef[]>(
      "modules/watchAnalyticsDelta/parameters.imljson",
    );
    expect(params.map((p) => p.name)).toStrictEqual([
      "profileId",
      "connectionId",
      "adAccountId",
      "limit",
    ]);
    for (const filterParam of params.slice(0, 3)) {
      expect(filterParam.type).toBe("text");
      expect(filterParam.required).toBe(false);
    }
    expect(params.some((p) => (p.help ?? "").includes("ads:read"))).toBe(true);
    expect(params[3]).toStrictEqual({
      name: "limit",
      type: "uinteger",
      label: "Limit",
      help: "Maximum number of results to return. For information about setting limits, see our Help Center.",
      default: 10,
      required: true,
      validate: { min: 1, max: 200 },
    });

    const api = readAppJson<PollingApiDef>("modules/watchAnalyticsDelta/api.imljson");
    expect(api.url).toBe("/v1/analytics/delta");
    expect(api.method).toBe("GET");
    expect(api.qs).toStrictEqual({
      since: "{{data.lastId}}",
      limit: 200,
      profileId: "{{parameters.profileId}}",
      connectionId: "{{parameters.connectionId}}",
      adAccountId: "{{parameters.adAccountId}}",
    });
    expect(api.response).toStrictEqual({
      iterate: "{{flattenAnalyticsDelta(body.data)}}",
      output: "{{item}}",
      limit: "{{parameters.limit}}",
      trigger: {
        id: "{{item.deltaSeq}}",
        type: "id",
        order: "asc",
      },
    });
    expect(api.pagination).toStrictEqual({
      qs: { since: "{{body.data.nextCursor}}" },
      condition: "{{body.data.hasMore}}",
    });

    const epoch = readAppJson<EpochDef>("modules/watchAnalyticsDelta/epoch.imljson");
    expect(epoch).toStrictEqual({
      qs: {
        since: "{{undefined}}",
      },
      response: {
        limit: 200,
        output: {
          label: "#{{item.deltaSeq}} — {{item.kind}}",
          date: "{{item.syncedAt}}",
        },
      },
    });

    // Exact OpenAPI schema parity for all 3 flattened analytics sub-collections
    const openApi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      readonly components: {
        readonly schemas: {
          readonly OrganicAccountMetricSnapshot: { readonly properties: Record<string, unknown> };
          readonly OrganicPostMetricSnapshot: { readonly properties: Record<string, unknown> };
          readonly PaidAdDailyMetric: { readonly properties: Record<string, unknown> };
        };
      };
    };

    const iface = readAppJson<readonly ParameterDef[]>(
      "modules/watchAnalyticsDelta/interface.imljson",
    );
    expect([...getInterfaceFieldNames(iface)].sort()).toStrictEqual([
      "deltaSeq",
      "kind",
      "organicAccount",
      "organicPost",
      "paidAd",
      "syncedAt",
    ]);

    const subChecks = [
      ["organicAccount", openApi.components.schemas.OrganicAccountMetricSnapshot.properties],
      ["organicPost", openApi.components.schemas.OrganicPostMetricSnapshot.properties],
      ["paidAd", openApi.components.schemas.PaidAdDailyMetric.properties],
    ] as const;

    for (const [fieldName, openApiProps] of subChecks) {
      const col = iface.find((f) => f.name === fieldName);
      expect(col?.type).toBe("collection");
      const subSpec = Array.isArray(col?.spec) ? col.spec : [];
      expect([...getInterfaceFieldNames(subSpec)].sort()).toStrictEqual(
        Object.keys(openApiProps).sort(),
      );

      // Date-only fields must be typed as text, ISO UTC syncedAt as date
      const dateOnlyField = subSpec.find((f) => f.name === "snapshotDate" || f.name === "day");
      expect(dateOnlyField?.type).toBe("text");
      const syncedAtField = subSpec.find((f) => f.name === "syncedAt");
      expect(syncedAtField?.type).toBe("date");
    }

    const sample = readAppJson<Record<string, unknown>>(
      "modules/watchAnalyticsDelta/samples.imljson",
    );
    expect(Object.keys(sample).sort()).toStrictEqual([
      "deltaSeq",
      "kind",
      "organicAccount",
      "organicPost",
      "paidAd",
      "syncedAt",
    ]);
    expect(sample.kind).toBe("organicPost");
    expect(sample.organicAccount).toBeNull();
    expect(sample.paidAd).toBeNull();
    const sampleOrganicPost = sample.organicPost as Record<string, unknown>;
    expect(sampleOrganicPost).toBeDefined();
    expect(Object.keys(sampleOrganicPost).sort()).toStrictEqual(
      Object.keys(openApi.components.schemas.OrganicPostMetricSnapshot.properties).sort(),
    );

    // LOW #1: adAccountId help explicitly guides OAuth 2.0 Additional scopes
    const adAccountParam = params.find((p) => p.name === "adAccountId");
    expect(adAccountParam?.help).toContain("Additional scopes");
    expect(adAccountParam?.help).toContain("ads:read");
  });

  it("handles cross-realm host Date objects for `now` inside a node:vm sandbox in prepareWebhookEvent", () => {
    const code = readFileSync(
      path.join(APP_DIR, "functions", "prepareWebhookEvent", "code.js"),
      "utf8",
    );
    const sandbox: Record<string, unknown> = {};
    const context = vm.createContext(sandbox);
    vm.runInContext(code, context, { filename: "prepareWebhookEvent/code.js", timeout: 2000 });

    const prepareWebhookEvent = sandbox.prepareWebhookEvent as (
      headers: Record<string, string>,
      body: Record<string, unknown>,
      domainEvents: readonly string[],
      selectedEvents: readonly string[],
      includeSynthetic: boolean,
      now: unknown,
    ) => Record<string, unknown> | null;
    expect(typeof prepareWebhookEvent).toBe("function");

    // Prove genuine cross-realm Date boundary (host Date fails instanceof VM Date)
    const hostNow = new Date("2027-01-12T09:00:00.000Z");
    const isInstanceInsideVm = vm.runInContext("(d) => d instanceof Date", context) as (
      d: unknown,
    ) => boolean;
    expect(isInstanceInsideVm(hostNow)).toBe(false);

    const nowSec = Math.floor(hostNow.getTime() / 1000);
    const headers = {
      "Webhook-Id": "wh_cross_realm_01",
      "Webhook-Timestamp": String(nowSec - 20),
      "Webhook-Signature": "v1,dGVzdHNpZ25hdHVyZQ==",
    };
    const body = {
      event_id: "evt_cross_realm_01",
      type: "post.published",
      timestamp: nowSec - 20,
      data: { workspaceId: "ws_northstar", postId: "post_01", synthetic: false },
    };

    // Fresh host-realm Date returns normalized event bundle (not null)
    const accepted = prepareWebhookEvent(
      headers,
      body,
      ["post.published"],
      [],
      false,
      hostNow,
    );
    expect(accepted).toStrictEqual({
      webhookId: "wh_cross_realm_01",
      eventId: "evt_cross_realm_01",
      type: "post.published",
      timestamp: nowSec - 20,
      occurredAt: new Date((nowSec - 20) * 1000).toISOString(),
      workspaceId: "ws_northstar",
      synthetic: false,
      data: { workspaceId: "ws_northstar", postId: "post_01", synthetic: false },
    });

    // Stale host-realm Date outside +/-300s is rejected
    const staleHostNow = new Date((nowSec + 301) * 1000);
    expect(
      prepareWebhookEvent(headers, body, ["post.published"], [], false, staleHostNow),
    ).toBeNull();

    // Invalid host-realm Date (NaN) is rejected
    expect(
      prepareWebhookEvent(headers, body, ["post.published"], [], false, new Date(Number.NaN)),
    ).toBeNull();
  });
});
