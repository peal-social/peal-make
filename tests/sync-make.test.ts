import type {
  CreateSDKAppBody,
  CreateSDKConnectionBody,
  CreateSDKFunctionBody,
  CreateSDKRPCBody,
  CreateSDKWebhookBody,
  SDKAppSectionType,
  SDKConnection,
  SDKConnectionSectionType,
  SDKModule,
  SDKModuleSectionType,
  SDKRPC,
  SDKRPCSectionType,
  SDKWebhook,
  SDKWebhookSectionType,
  UpdateSDKAppBody,
  UpdateSDKModuleBody,
  UpdateSDKRPCBody,
} from "@makehq/sdk";
import { describe, expect, it } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  syncAppWithClient,
  type ExtendedCreateSDKModuleBody,
  type SyncMakeClient,
} from "../scripts/sync-make.ts";

const ALLOWED_MODULE_CREATE_KEYS = new Set([
  "name",
  "typeId",
  "label",
  "description",
  "moduleInitMode",
  "moduleInitSource",
  "connection",
  "webhook",
  "crud",
]);

const ALLOWED_MODULE_UPDATE_KEYS = new Set(["label", "description", "connection"]);

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const APP_DIR = path.join(REPO_ROOT, "app");

type SyncPhase =
  | "app"
  | "icon"
  | "base"
  | "functions"
  | "connections"
  | "webhooks"
  | "rpcs"
  | "modules"
  | "groups";

interface MockFaults {
  readonly appIsPublic?: boolean;
  readonly dropRpcAltConnection?: string;
  readonly dropModuleAltConnection?: string;
  readonly dropModuleWebhook?: string;
  readonly dropModuleCrud?: string;
  readonly corruptModuleSection?: { readonly modName: string; readonly section: SDKModuleSectionType };
  readonly emptyAppSection?: SDKAppSectionType;
}

interface StoredApp {
  name: string;
  version: number;
  label: string;
  description: string;
  theme: string;
  public: boolean;
}

interface MockMakeHarness {
  readonly client: SyncMakeClient;
  readonly phases: SyncPhase[];
  readonly apps: Map<string, StoredApp>;
  readonly appUpdateCalls: { readonly name: string; readonly version: number; readonly body: UpdateSDKAppBody }[];
  readonly appSections: Map<string, string>;
  readonly iconUploads: number[];
  readonly functions: Map<string, { code?: string; test?: string }>;
  readonly connections: Map<string, SDKConnection>;
  readonly connectionSections: Map<string, string>;
  readonly webhooks: Map<string, SDKWebhook>;
  readonly webhookSections: Map<string, string>;
  readonly rpcs: Map<string, SDKRPC>;
  readonly rpcCreateCalls: { readonly name: string; readonly body: CreateSDKRPCBody }[];
  readonly rpcUpdateCalls: { readonly name: string; readonly body: UpdateSDKRPCBody }[];
  readonly rpcSections: Map<string, string>;
  readonly modules: Map<string, SDKModule>;
  readonly moduleCreateCalls: { readonly name: string; readonly body: ExtendedCreateSDKModuleBody }[];
  readonly moduleUpdateCalls: { readonly name: string; readonly body: UpdateSDKModuleBody }[];
  readonly moduleSections: Map<string, string>;
}

function createMockMakeClient(faults: MockFaults = {}): MockMakeHarness {
  const phases: SyncPhase[] = [];
  const apps = new Map<string, StoredApp>();
  const appUpdateCalls: { readonly name: string; readonly version: number; readonly body: UpdateSDKAppBody }[] = [];
  const appSections = new Map<string, string>();
  const iconUploads: number[] = [];
  const functions = new Map<string, { code?: string; test?: string }>();
  const connections = new Map<string, SDKConnection>();
  const connectionSections = new Map<string, string>();
  const webhooks = new Map<string, SDKWebhook>();
  const webhookSections = new Map<string, string>();
  const rpcs = new Map<string, SDKRPC>();
  const rpcCreateCalls: { readonly name: string; readonly body: CreateSDKRPCBody }[] = [];
  const rpcUpdateCalls: { readonly name: string; readonly body: UpdateSDKRPCBody }[] = [];
  const rpcSections = new Map<string, string>();
  const modules = new Map<string, SDKModule>();
  const moduleCreateCalls: { readonly name: string; readonly body: ExtendedCreateSDKModuleBody }[] = [];
  const moduleUpdateCalls: { readonly name: string; readonly body: UpdateSDKModuleBody }[] = [];
  const moduleSections = new Map<string, string>();

  let connSeq = 0;
  let hookSeq = 0;

  const client: SyncMakeClient = {
    sdk: {
      apps: {
        async list() {
          phases.push("app");
          return [...apps.values()].map((a) => ({ name: a.name, version: a.version }));
        },
        async get(name: string, version: number) {
          phases.push("app");
          const stored = apps.get(`${name}@${version}`);
          if (!stored) throw new Error(`App ${name}@${version} not found`);
          return {
            name: stored.name,
            version: stored.version,
            public: faults.appIsPublic ?? stored.public,
          };
        },
        async create(body: CreateSDKAppBody) {
          phases.push("app");
          const stored: StoredApp = {
            name: body.name,
            version: 1,
            label: body.label,
            description: body.description ?? "",
            theme: body.theme ?? "#000000",
            public: body.private === false,
          };
          apps.set(`${stored.name}@${stored.version}`, stored);
          return stored;
        },
        async update(name: string, version: number, body: UpdateSDKAppBody) {
          phases.push("app");
          appUpdateCalls.push({ name, version, body });
          const stored = apps.get(`${name}@${version}`);
          if (!stored) throw new Error(`App ${name}@${version} not found`);
          if (body.label !== undefined) stored.label = body.label;
          if (body.description !== undefined) stored.description = body.description;
          if (body.theme !== undefined) stored.theme = body.theme;
          return stored;
        },
        async setIcon(_name: string, _version: number, iconData: Uint8Array | ArrayBuffer) {
          phases.push("icon");
          iconUploads.push(iconData.byteLength);
          return true;
        },
        async setSection(name: string, version: number, section: SDKAppSectionType, body: string) {
          phases.push(section === "groups" ? "groups" : "base");
          appSections.set(`${name}@${version}/${section}`, body);
        },
        async getSection(name: string, version: number, section: SDKAppSectionType) {
          phases.push(section === "groups" ? "groups" : "base");
          if (faults.emptyAppSection === section) return "";
          return appSections.get(`${name}@${version}/${section}`) ?? "";
        },
      },
      functions: {
        async list(_appName: string, _appVersion: number) {
          phases.push("functions");
          return [...functions.keys()].map((name) => ({ name }));
        },
        async create(_appName: string, _appVersion: number, body: CreateSDKFunctionBody) {
          phases.push("functions");
          functions.set(body.name, {});
          return { name: body.name };
        },
        async setCode(_appName: string, _appVersion: number, functionName: string, code: string) {
          phases.push("functions");
          const entry = functions.get(functionName) ?? {};
          entry.code = code;
          functions.set(functionName, entry);
        },
        async getCode(_appName: string, _appVersion: number, functionName: string) {
          phases.push("functions");
          return functions.get(functionName)?.code ?? "";
        },
        async setTest(_appName: string, _appVersion: number, functionName: string, test: string) {
          phases.push("functions");
          const entry = functions.get(functionName) ?? {};
          entry.test = test;
          functions.set(functionName, entry);
          return true;
        },
        async getTest(_appName: string, _appVersion: number, functionName: string) {
          phases.push("functions");
          return functions.get(functionName)?.test ?? "";
        },
      },
      connections: {
        async list(_appName: string) {
          phases.push("connections");
          return [...connections.values()];
        },
        async create(appName: string, body: CreateSDKConnectionBody) {
          phases.push("connections");
          connSeq += 1;
          const conn: SDKConnection = {
            name: `${appName}-conn-${connSeq}`,
            label: body.label,
            type: body.type,
          };
          connections.set(conn.name, conn);
          return conn;
        },
        async setSection(connectionName: string, section: SDKConnectionSectionType, body: string) {
          phases.push("connections");
          connectionSections.set(`${connectionName}/${section}`, body);
        },
        async getSection(connectionName: string, section: SDKConnectionSectionType) {
          phases.push("connections");
          return connectionSections.get(`${connectionName}/${section}`) ?? "";
        },
      },
      webhooks: {
        async list(_appName: string) {
          phases.push("webhooks");
          return [...webhooks.values()];
        },
        async create(appName: string, body: CreateSDKWebhookBody) {
          phases.push("webhooks");
          hookSeq += 1;
          const hook: SDKWebhook = {
            name: `${appName}-hook-${hookSeq}`,
            label: body.label,
            type: body.type,
          };
          webhooks.set(hook.name, hook);
          return { label: hook.label, type: hook.type };
        },
        async setSection(webhookName: string, section: SDKWebhookSectionType, body: string) {
          phases.push("webhooks");
          webhookSections.set(`${webhookName}/${section}`, body);
        },
        async getSection(webhookName: string, section: SDKWebhookSectionType) {
          phases.push("webhooks");
          return webhookSections.get(`${webhookName}/${section}`) ?? "";
        },
      },
      rpcs: {
        async list(_appName: string, _appVersion: number) {
          phases.push("rpcs");
          return [...rpcs.values()];
        },
        async get(_appName: string, _appVersion: number, rpcName: string) {
          phases.push("rpcs");
          const stored = rpcs.get(rpcName);
          if (!stored) throw new Error(`RPC ${rpcName} not found`);
          return {
            ...stored,
            altConnection:
              faults.dropRpcAltConnection === rpcName ? null : stored.altConnection,
          };
        },
        async create(_appName: string, _appVersion: number, body: CreateSDKRPCBody) {
          phases.push("rpcs");
          rpcCreateCalls.push({ name: body.name, body });
          const created: SDKRPC = {
            name: body.name,
            label: body.label,
            connection: null,
            altConnection: null,
          };
          rpcs.set(body.name, created);
          return { name: created.name, label: created.label };
        },
        async update(
          _appName: string,
          _appVersion: number,
          rpcName: string,
          body: UpdateSDKRPCBody,
        ) {
          phases.push("rpcs");
          rpcUpdateCalls.push({ name: rpcName, body });
          const stored = rpcs.get(rpcName);
          if (!stored) throw new Error(`RPC ${rpcName} not found`);
          const updated: SDKRPC = {
            name: stored.name,
            label: body.label ?? stored.label,
            connection: body.connection ?? stored.connection,
            altConnection: body.altConnection ?? stored.altConnection,
          };
          rpcs.set(rpcName, updated);
          return updated;
        },
        async setSection(
          _appName: string,
          _appVersion: number,
          rpcName: string,
          section: SDKRPCSectionType,
          body: string,
        ) {
          phases.push("rpcs");
          rpcSections.set(`${rpcName}/${section}`, body);
        },
        async getSection(
          _appName: string,
          _appVersion: number,
          rpcName: string,
          section: SDKRPCSectionType,
        ) {
          phases.push("rpcs");
          return rpcSections.get(`${rpcName}/${section}`) ?? "";
        },
      },
      modules: {
        async list(_appName: string, _appVersion: number) {
          phases.push("modules");
          return [...modules.values()];
        },
        async get(_appName: string, _appVersion: number, moduleName: string) {
          phases.push("modules");
          const stored = modules.get(moduleName);
          if (!stored) throw new Error(`Module ${moduleName} not found`);
          return {
            ...stored,
            altConnection:
              faults.dropModuleAltConnection === moduleName ? null : stored.altConnection,
            webhook: faults.dropModuleWebhook === moduleName ? null : stored.webhook,
            crud: faults.dropModuleCrud === moduleName ? null : stored.crud,
          };
        },
        async create(
          _appName: string,
          _appVersion: number,
          body: ExtendedCreateSDKModuleBody,
        ) {
          phases.push("modules");
          for (const key of Object.keys(body)) {
            if (!ALLOWED_MODULE_CREATE_KEYS.has(key)) {
              throw new Error(`400 Bad Request: disallowed field "${key}" in POST /modules`);
            }
          }
          moduleCreateCalls.push({ name: body.name, body });
          const created: SDKModule = {
            name: body.name,
            label: body.label,
            description: body.description,
            typeId: body.typeId,
            public: false,
            approved: false,
            crud: body.crud ?? null,
            connection: body.connection ?? null,
            altConnection: null,
            webhook: body.webhook ?? null,
          };
          modules.set(body.name, created);
          return created;
        },
        async update(
          _appName: string,
          _appVersion: number,
          moduleName: string,
          body: UpdateSDKModuleBody,
        ) {
          phases.push("modules");
          for (const key of Object.keys(body)) {
            if (!ALLOWED_MODULE_UPDATE_KEYS.has(key)) {
              throw new Error(`400 Bad Request: disallowed field "${key}" in PATCH /modules/${moduleName}`);
            }
          }
          moduleUpdateCalls.push({ name: moduleName, body });
          const stored = modules.get(moduleName);
          if (!stored) throw new Error(`Module ${moduleName} not found`);
          const updated: SDKModule = {
            ...stored,
            label: body.label ?? stored.label,
            description: body.description ?? stored.description,
            connection: body.connection ?? stored.connection,
          };
          modules.set(moduleName, updated);
          return updated;
        },
        async setSection(
          _appName: string,
          _appVersion: number,
          moduleName: string,
          section: SDKModuleSectionType,
          body: string,
        ) {
          phases.push("modules");
          moduleSections.set(`${moduleName}/${section}`, body);
        },
        async getSection(
          _appName: string,
          _appVersion: number,
          moduleName: string,
          section: SDKModuleSectionType,
        ) {
          phases.push("modules");
          if (
            faults.corruptModuleSection?.modName === moduleName &&
            faults.corruptModuleSection.section === section
          ) {
            return '{"corrupted":true}';
          }
          return moduleSections.get(`${moduleName}/${section}`) ?? "";
        },
      },
    },
  };

  return {
    client,
    phases,
    apps,
    appUpdateCalls,
    appSections,
    iconUploads,
    functions,
    connections,
    connectionSections,
    webhooks,
    webhookSections,
    rpcs,
    rpcCreateCalls,
    rpcUpdateCalls,
    rpcSections,
    modules,
    moduleCreateCalls,
    moduleUpdateCalls,
    moduleSections,
  };
}

describe("scripts/sync-make.ts full binding & readback sync", () => {
  it("syncs all components in strict dependency order with complete webhook, connection, altConnection, crud bindings and readback verification", async () => {
    const harness = createMockMakeClient();
    const result = await syncAppWithClient(REPO_ROOT, harness.client, {
      audience: "global",
      zone: "eu1.make.com",
      log: () => {},
    });

    // 1. Strict dependency order (phase transitions never go backwards)
    const expectedOrder: readonly SyncPhase[] = [
      "app",
      "icon",
      "base",
      "functions",
      "connections",
      "webhooks",
      "rpcs",
      "modules",
      "groups",
    ];
    const seenOrder: SyncPhase[] = [];
    for (const phase of harness.phases) {
      if (seenOrder[seenOrder.length - 1] !== phase) {
        seenOrder.push(phase);
      }
    }
    expect(seenOrder).toStrictEqual([...expectedOrder]);

    // 2. Exact component counts
    expect(harness.iconUploads).toHaveLength(1);
    expect(harness.appSections.has("peal@1/base")).toBe(true);
    expect(harness.appSections.has("peal@1/groups")).toBe(true);
    expect(harness.functions.size).toBe(8);
    expect(harness.connections.size).toBe(2);
    expect(harness.webhooks.size).toBe(5);
    expect(harness.rpcs.size).toBe(8);
    expect(harness.modules.size).toBe(48);
    expect(result.sectionsVerified).toBeGreaterThanOrEqual(300);

    const apiKeyRemote = result.connectionMap.get("pealApiKey");
    const oauthRemote = result.connectionMap.get("pealOAuth2");
    expect(apiKeyRemote).toBeDefined();
    expect(oauthRemote).toBeDefined();

    // 3. All 8 RPCs created cleanly with {name, label} then updated with BOTH mapped connections
    expect(harness.rpcCreateCalls).toHaveLength(8);
    expect(harness.rpcUpdateCalls).toHaveLength(8);
    for (const rpc of harness.rpcs.values()) {
      expect(rpc.connection).toBe(apiKeyRemote ?? null);
      expect(rpc.altConnection).toBe(oauthRemote ?? null);
    }

    // 4. All 48 modules: 5 instant triggers get mapped remote webhooks, 43 authenticated get primary connection
    //    and are reported in manualAltConnectionModules (Make API v2 rejects altConnection on module POST/PATCH),
    //    and all 25 CRUD modules get exact crud on create.
    let instantTriggerCount = 0;
    let authenticatedCount = 0;
    let crudCount = 0;

    for (const modName of result.plan.modules) {
      const diskMeta = JSON.parse(
        readFileSync(path.join(APP_DIR, "modules", modName, "metadata.json"), "utf8"),
      ) as {
        readonly typeId: number;
        readonly connection?: string;
        readonly altConnection?: string;
        readonly webhook?: string;
        readonly crud?: string;
      };
      const synced = harness.modules.get(modName);
      expect(synced).toBeDefined();
      if (!synced) continue;

      if (diskMeta.webhook) {
        instantTriggerCount += 1;
        const expectedRemoteHook = result.webhookMap.get(diskMeta.webhook);
        expect(expectedRemoteHook).toBeDefined();
        expect(synced.webhook).toBe(expectedRemoteHook ?? null);
        expect(synced.connection).toBeNull();
        expect(synced.altConnection).toBeNull();
      } else {
        authenticatedCount += 1;
        expect(synced.connection).toBe(apiKeyRemote ?? null);
        expect(synced.altConnection).toBeNull();
        expect(synced.webhook).toBeNull();
      }

      if (diskMeta.crud) {
        crudCount += 1;
        expect(synced.crud).toBe(diskMeta.crud);
      } else {
        expect(synced.crud).toBeNull();
      }
    }

    expect(instantTriggerCount).toBe(5);
    expect(authenticatedCount).toBe(43);
    expect(crudCount).toBe(25);
    expect(result.manualAltConnectionModules).toHaveLength(43);

    // First sync only calls create (not update) for brand-new modules
    expect(harness.moduleCreateCalls).toHaveLength(48);
    expect(harness.moduleUpdateCalls).toHaveLength(0);

    // 5. Idempotent re-sync updates existing entities with strictly documented PATCH fields
    const prevCreates = {
      rpcs: harness.rpcCreateCalls.length,
      modules: harness.moduleCreateCalls.length,
    };
    const logs: string[] = [];
    const secondResult = await syncAppWithClient(REPO_ROOT, harness.client, {
      audience: "global",
      zone: "eu1.make.com",
      log: (msg) => logs.push(msg),
    });
    expect(harness.rpcCreateCalls.length).toBe(prevCreates.rpcs);
    expect(harness.moduleCreateCalls.length).toBe(prevCreates.modules);
    expect(harness.rpcUpdateCalls.length).toBe(16);
    expect(harness.moduleUpdateCalls.length).toBe(48);
    expect(secondResult.manualAltConnectionModules).toHaveLength(43);
    expect(logs.some((l) => l.includes("[MANUAL CHECKLIST]") && l.includes("43 modules"))).toBe(true);
  });

  it("refuses to write to a public app (safety gate) without calling apps.update on existing public apps", async () => {
    const newHarness = createMockMakeClient({ appIsPublic: true });
    await expect(
      syncAppWithClient(REPO_ROOT, newHarness.client, { log: () => {} }),
    ).rejects.toThrow(/refusing to write to public app/u);

    const existingPublicHarness = createMockMakeClient();
    existingPublicHarness.apps.set("peal@1", {
      name: "peal",
      version: 1,
      label: "Peal Live",
      description: "Live published app",
      theme: "#000000",
      public: true,
    });
    await expect(
      syncAppWithClient(REPO_ROOT, existingPublicHarness.client, { log: () => {} }),
    ).rejects.toThrow(/refusing to write to public app/u);
    expect(existingPublicHarness.appUpdateCalls).toHaveLength(0);
    expect(existingPublicHarness.apps.get("peal@1")?.label).toBe("Peal Live");
    expect(existingPublicHarness.iconUploads).toHaveLength(0);
  });

  it("canonicalizes object key order on section readback so reordered JSON responses do not fail", async () => {
    const harness = createMockMakeClient();
    const originalGetSection = harness.client.sdk.apps.getSection;
    const reorderedClient: SyncMakeClient = {
      sdk: {
        ...harness.client.sdk,
        apps: {
          ...harness.client.sdk.apps,
          async getSection(name, version, section) {
            const raw = await originalGetSection(name, version, section);
            if (section === "base" && typeof raw === "string") {
              const parsed = JSON.parse(raw) as Record<string, unknown>;
              const reversed: Record<string, unknown> = {};
              for (const k of Object.keys(parsed).reverse()) {
                reversed[k] = parsed[k];
              }
              return reversed;
            }
            return raw;
          },
        },
      },
    };
    const result = await syncAppWithClient(REPO_ROOT, reorderedClient, { log: () => {} });
    expect(result.sectionsVerified).toBeGreaterThanOrEqual(300);
  });

  it("fails loudly with clear diagnostics on RPC altConnection, module altConnection/webhook/crud, or section readback mismatches", async () => {
    const rpcAltFault = createMockMakeClient({ dropRpcAltConnection: "rpcListPosts" });
    await expect(
      syncAppWithClient(REPO_ROOT, rpcAltFault.client, { log: () => {} }),
    ).rejects.toThrow(/RPC "rpcListPosts".*altConnection/u);

    const modHookFault = createMockMakeClient({ dropModuleWebhook: "watchPostEvents" });
    await expect(
      syncAppWithClient(REPO_ROOT, modHookFault.client, { log: () => {} }),
    ).rejects.toThrow(/module "watchPostEvents".*webhook/u);

    const modCrudFault = createMockMakeClient({ dropModuleCrud: "deleteMediaAsset" });
    await expect(
      syncAppWithClient(REPO_ROOT, modCrudFault.client, { log: () => {} }),
    ).rejects.toThrow(/module "deleteMediaAsset".*crud/u);

    const sectionCorruptFault = createMockMakeClient({
      corruptModuleSection: { modName: "getPost", section: "api" },
    });
    await expect(
      syncAppWithClient(REPO_ROOT, sectionCorruptFault.client, { log: () => {} }),
    ).rejects.toThrow(/Readback mismatch for module getPost\/api/u);

    const emptyBaseFault = createMockMakeClient({ emptyAppSection: "base" });
    await expect(
      syncAppWithClient(REPO_ROOT, emptyBaseFault.client, { log: () => {} }),
    ).rejects.toThrow(/Empty readback for app section base/u);
  });

  it("fails loudly when a module references a webhook missing from hookNameMap", async () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "peal-make-sync-test-"));
    try {
      cpSync(APP_DIR, path.join(tmpRoot, "app"), { recursive: true });
      cpSync(path.join(REPO_ROOT, "assets"), path.join(tmpRoot, "assets"), { recursive: true });

      const metaPath = path.join(tmpRoot, "app", "modules", "watchEvents", "metadata.json");
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
      meta.webhook = "nonExistentWebhook";
      writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

      const harness = createMockMakeClient();
      await expect(
        syncAppWithClient(tmpRoot, harness.client, { log: () => {} }),
      ).rejects.toThrow(/Unresolved webhook "nonExistentWebhook" referenced by module watchEvents/u);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
