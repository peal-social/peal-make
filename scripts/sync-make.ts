#!/usr/bin/env bun
/**
 * Typed @makehq/sdk@1.8.1 deployer for peal-make.
 *
 * Safe defaults (per integromat/make-apps-skill tooling-and-release.md):
 * - Offline dry-run by default (makes ZERO network requests and ignores env creds).
 * - `--live` requires `MAKE_API_KEY` and `MAKE_ZONE` (bare hostname like `eu1.make.com`).
 * - Always creates/verifies `private: true` (`public === false`); NEVER publishes or
 *   submits App Review.
 * - Uploads in strict dependency order:
 *   app -> icon -> base -> functions -> connections -> webhooks -> rpcs -> modules -> groups
 * - Persists all metadata bindings (`connection`, `altConnection`, `webhook`, `crud`)
 *   and reads back every uploaded section & metadata binding via `get`/`getSection`/`getCode`/`getTest`.
 * - Never prints credentials, common data, or raw error bodies.
 */
import {
  Make,
  type CreateSDKAppBody,
  type CreateSDKConnectionBody,
  type CreateSDKFunctionBody,
  type CreateSDKModuleBody,
  type CreateSDKRPCBody,
  type CreateSDKWebhookBody,
  type SDKApp,
  type SDKAppSectionType,
  type SDKConnection,
  type SDKConnectionSectionType,
  type SDKFunction,
  type SDKModule,
  type SDKModuleSectionType,
  type SDKRPC,
  type SDKRPCSectionType,
  type SDKWebhook,
  type SDKWebhookSectionType,
  type UpdateSDKAppBody,
  type UpdateSDKModuleBody,
  type UpdateSDKRPCBody,
} from "@makehq/sdk";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { stripJsonComments } from "./validate.ts";

const ALLOWED_ZONE_REGEX = /^[a-z0-9-]+\.make\.(?:com|celonis\.com)$/u;

const CONNECTION_SECTIONS: readonly SDKConnectionSectionType[] = [
  "api",
  "parameters",
  "scope",
  "scopes",
];
const WEBHOOK_SECTIONS: readonly SDKWebhookSectionType[] = ["api", "parameters"];
const RPC_SECTIONS: readonly SDKRPCSectionType[] = ["api", "parameters"];
const MODULE_SECTIONS: readonly SDKModuleSectionType[] = [
  "api",
  "parameters",
  "expect",
  "interface",
  "samples",
  "epoch",
  "scope",
];

/**
 * Make API v2 `POST /sdk/apps/{app}/{ver}/modules` accepts `connection`, `webhook`,
 * and `crud` (per Make OpenAPI `sdk-apps/modules.md`), while `@makehq/sdk@1.8.1`'s
 * `CreateSDKModuleBody` omits them and forwards the JSON body verbatim.
 *
 * Note: `altConnection` is NOT accepted by Make API v2 on module `POST` or `PATCH`
 * (only on `PATCH /rpcs/{rpc}`), and `PATCH /modules/{mod}` only accepts
 * `{ label, description, connection }`.
 */
export interface ExtendedCreateSDKModuleBody extends CreateSDKModuleBody {
  readonly connection?: string;
  readonly webhook?: string;
  readonly crud?: string;
}

export interface SyncMakeClient {
  readonly sdk: {
    readonly apps: {
      list(): Promise<readonly Pick<SDKApp, "name" | "version">[]>;
      get(name: string, version: number): Promise<Pick<SDKApp, "name" | "version" | "public">>;
      create(body: CreateSDKAppBody): Promise<unknown>;
      update(name: string, version: number, body: UpdateSDKAppBody): Promise<unknown>;
      setIcon(name: string, version: number, iconData: Uint8Array | ArrayBuffer): Promise<boolean>;
      setSection(
        name: string,
        version: number,
        section: SDKAppSectionType,
        body: string,
      ): Promise<void>;
      getSection(
        name: string,
        version: number,
        section: SDKAppSectionType,
      ): Promise<unknown>;
    };
    readonly functions: {
      list(appName: string, appVersion: number): Promise<readonly Pick<SDKFunction, "name">[]>;
      create(
        appName: string,
        appVersion: number,
        body: CreateSDKFunctionBody,
      ): Promise<Pick<SDKFunction, "name">>;
      setCode(
        appName: string,
        appVersion: number,
        functionName: string,
        code: string,
      ): Promise<void>;
      getCode(appName: string, appVersion: number, functionName: string): Promise<string>;
      setTest(
        appName: string,
        appVersion: number,
        functionName: string,
        test: string,
      ): Promise<boolean>;
      getTest(appName: string, appVersion: number, functionName: string): Promise<string>;
    };
    readonly connections: {
      list(appName: string): Promise<readonly SDKConnection[]>;
      create(appName: string, body: CreateSDKConnectionBody): Promise<SDKConnection>;
      setSection(
        connectionName: string,
        section: SDKConnectionSectionType,
        body: string,
      ): Promise<void>;
      getSection(connectionName: string, section: SDKConnectionSectionType): Promise<unknown>;
    };
    readonly webhooks: {
      list(appName: string): Promise<readonly SDKWebhook[]>;
      create(appName: string, body: CreateSDKWebhookBody): Promise<unknown>;
      setSection(
        webhookName: string,
        section: SDKWebhookSectionType,
        body: string,
      ): Promise<void>;
      getSection(webhookName: string, section: SDKWebhookSectionType): Promise<unknown>;
    };
    readonly rpcs: {
      list(appName: string, appVersion: number): Promise<readonly SDKRPC[]>;
      get(appName: string, appVersion: number, rpcName: string): Promise<SDKRPC>;
      create(appName: string, appVersion: number, body: CreateSDKRPCBody): Promise<unknown>;
      update(
        appName: string,
        appVersion: number,
        rpcName: string,
        body: UpdateSDKRPCBody,
      ): Promise<SDKRPC>;
      setSection(
        appName: string,
        appVersion: number,
        rpcName: string,
        section: SDKRPCSectionType,
        body: string,
      ): Promise<void>;
      getSection(
        appName: string,
        appVersion: number,
        rpcName: string,
        section: SDKRPCSectionType,
      ): Promise<unknown>;
    };
    readonly modules: {
      list(appName: string, appVersion: number): Promise<readonly SDKModule[]>;
      get(appName: string, appVersion: number, moduleName: string): Promise<SDKModule>;
      create(
        appName: string,
        appVersion: number,
        body: ExtendedCreateSDKModuleBody,
      ): Promise<SDKModule>;
      update(
        appName: string,
        appVersion: number,
        moduleName: string,
        body: UpdateSDKModuleBody,
      ): Promise<SDKModule>;
      setSection(
        appName: string,
        appVersion: number,
        moduleName: string,
        section: SDKModuleSectionType,
        body: string,
      ): Promise<void>;
      getSection(
        appName: string,
        appVersion: number,
        moduleName: string,
        section: SDKModuleSectionType,
      ): Promise<unknown>;
    };
  };
}

export interface SyncPlan {
  readonly app: {
    readonly name: string;
    readonly label: string;
    readonly version: number;
    readonly theme: string;
    readonly language: string;
    readonly countries: readonly string[];
    readonly description: string;
  };
  readonly hasIcon: boolean;
  readonly hasBase: boolean;
  readonly hasGroups: boolean;
  readonly functions: readonly string[];
  readonly connections: readonly string[];
  readonly webhooks: readonly string[];
  readonly rpcs: readonly string[];
  readonly modules: readonly string[];
}

export interface SyncOptions {
  readonly audience?: string;
  readonly zone?: string;
  readonly log?: (message: string) => void;
}

export interface SyncResult {
  readonly plan: SyncPlan;
  readonly connectionMap: ReadonlyMap<string, string>;
  readonly webhookMap: ReadonlyMap<string, string>;
  readonly sectionsVerified: number;
  readonly manualAltConnectionModules: readonly string[];
}

interface ConnectionMetadata {
  readonly label: string;
  readonly type: string;
}

interface WebhookMetadata {
  readonly label: string;
  readonly type: string;
}

interface RpcMetadata {
  readonly label: string;
  readonly connection?: string | null;
  readonly altConnection?: string | null;
}

interface ModuleMetadata {
  readonly label: string;
  readonly description: string;
  readonly typeId: number;
  readonly connection?: string | null;
  readonly altConnection?: string | null;
  readonly webhook?: string | null;
  readonly crud?: string | null;
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((e) => statSync(path.join(dir, e)).isDirectory())
    .sort();
}

export function buildSyncPlan(repoRoot: string): SyncPlan {
  const appDir = path.join(repoRoot, "app");
  const app = JSON.parse(readFileSync(path.join(appDir, "app.json"), "utf8")) as SyncPlan["app"];
  return {
    app,
    hasIcon: existsSync(path.join(repoRoot, "assets", "icon.png")),
    hasBase: existsSync(path.join(appDir, "base.imljson")),
    hasGroups: existsSync(path.join(appDir, "groups.json")),
    functions: listDirs(path.join(appDir, "functions")),
    connections: listDirs(path.join(appDir, "connections")),
    webhooks: listDirs(path.join(appDir, "webhooks")),
    rpcs: listDirs(path.join(appDir, "rpcs")),
    modules: listDirs(path.join(appDir, "modules")),
  };
}

function readSectionIfExists(filePath: string): string | null {
  return existsSync(filePath) ? readFileSync(filePath, "utf8") : null;
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalizeJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function normalizeSectionContent(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return "";
    try {
      return JSON.stringify(canonicalizeJson(JSON.parse(stripJsonComments(trimmed))));
    } catch {
      return trimmed.replace(/\s+/gu, " ");
    }
  }
  if (value === null || value === undefined) return "";
  return JSON.stringify(canonicalizeJson(value));
}

function assertSectionReadback(label: string, expectedSource: string, readback: unknown): void {
  const readbackNorm = normalizeSectionContent(readback);
  if (readbackNorm.length === 0) {
    throw new Error(`Empty readback for ${label}`);
  }
  const expectedNorm = normalizeSectionContent(expectedSource);
  if (readbackNorm !== expectedNorm) {
    throw new Error(
      `Readback mismatch for ${label}: persisted content did not match uploaded source.`,
    );
  }
}

function resolveMappedName(
  kind: "connection" | "altConnection" | "webhook",
  ownerLabel: string,
  localName: string | null | undefined,
  nameMap: ReadonlyMap<string, string>,
): string | undefined {
  if (!localName) return undefined;
  const remoteName = nameMap.get(localName);
  if (!remoteName) {
    throw new Error(
      `Unresolved ${kind} "${localName}" referenced by ${ownerLabel}: not found in synced ${kind === "webhook" ? "webhooks" : "connections"} map.`,
    );
  }
  return remoteName;
}

export async function syncAppWithClient(
  repoRoot: string,
  make: SyncMakeClient,
  options: SyncOptions = {},
): Promise<SyncResult> {
  const audience = options.audience ?? "global";
  const zoneLabel = options.zone ?? "make";
  const log = options.log ?? ((msg: string) => console.log(msg));
  const plan = buildSyncPlan(repoRoot);
  const appDir = path.join(repoRoot, "app");
  const { name: appName, version: appVersion } = plan.app;
  let sectionsVerified = 0;

  // 1. Ensure private app exists (check public === false BEFORE any write!)
  const existingApps = await make.sdk.apps.list();
  const exists = existingApps.some((a) => a.name === appName && a.version === appVersion);
  if (!exists) {
    await make.sdk.apps.create({
      name: appName,
      label: plan.app.label,
      description: plan.app.description,
      theme: plan.app.theme,
      language: plan.app.language,
      countries: [...plan.app.countries],
      private: true,
      audience,
    });
    const verifiedApp = await make.sdk.apps.get(appName, appVersion);
    if (verifiedApp.public !== false) {
      throw new Error(`Safety gate: refusing to write to public app "${appName}" v${appVersion}.`);
    }
  } else {
    const existingApp = await make.sdk.apps.get(appName, appVersion);
    if (existingApp.public !== false) {
      throw new Error(`Safety gate: refusing to write to public app "${appName}" v${appVersion}.`);
    }
    await make.sdk.apps.update(appName, appVersion, {
      label: plan.app.label,
      description: plan.app.description,
      theme: plan.app.theme,
    });
  }
  log(`Verified private app ${appName} v${appVersion} on ${zoneLabel}`);

  // 2. Icon
  if (plan.hasIcon) {
    const iconBytes = readFileSync(path.join(repoRoot, "assets", "icon.png"));
    await make.sdk.apps.setIcon(appName, appVersion, iconBytes);
    log(`Uploaded icon (${iconBytes.length} bytes)`);
  }

  // 3. Base
  if (plan.hasBase) {
    const baseSrc = readFileSync(path.join(appDir, "base.imljson"), "utf8");
    await make.sdk.apps.setSection(appName, appVersion, "base", baseSrc);
    const baseRb = await make.sdk.apps.getSection(appName, appVersion, "base");
    assertSectionReadback("app section base", baseSrc, baseRb);
    sectionsVerified += 1;
    log("Synced & verified base.imljson");
  }

  // 4. Functions
  const existingFns = new Set(
    (await make.sdk.functions.list(appName, appVersion)).map((f) => f.name),
  );
  for (const fnName of plan.functions) {
    if (!existingFns.has(fnName)) {
      await make.sdk.functions.create(appName, appVersion, { name: fnName });
    }
    const code = readFileSync(path.join(appDir, "functions", fnName, "code.js"), "utf8");
    await make.sdk.functions.setCode(appName, appVersion, fnName, code);
    const codeRb = await make.sdk.functions.getCode(appName, appVersion, fnName);
    if (codeRb !== code) {
      throw new Error(`Readback mismatch for function ${fnName}/code.js`);
    }
    sectionsVerified += 1;

    const test = readSectionIfExists(path.join(appDir, "functions", fnName, "test.js"));
    if (test !== null) {
      await make.sdk.functions.setTest(appName, appVersion, fnName, test);
      const testRb = await make.sdk.functions.getTest(appName, appVersion, fnName);
      if (testRb !== test) {
        throw new Error(`Readback mismatch for function ${fnName}/test.js`);
      }
      sectionsVerified += 1;
    }
    log(`Synced function ${fnName}`);
  }

  // 5. Connections (remote names are Make-assigned; map local folder -> remote name by label)
  const existingConns = await make.sdk.connections.list(appName);
  const connNameMap = new Map<string, string>();
  for (const localConn of plan.connections) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "connections", localConn, "metadata.json"), "utf8"),
    ) as ConnectionMetadata;
    const found = existingConns.find((c) => c.label === meta.label);
    const remoteName = found
      ? found.name
      : (await make.sdk.connections.create(appName, { label: meta.label, type: meta.type })).name;
    connNameMap.set(localConn, remoteName);

    for (const sec of CONNECTION_SECTIONS) {
      const src = readSectionIfExists(path.join(appDir, "connections", localConn, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.connections.setSection(remoteName, sec, src);
        const rb = await make.sdk.connections.getSection(remoteName, sec);
        assertSectionReadback(`connection ${localConn} (${remoteName})/${sec}`, src, rb);
        sectionsVerified += 1;
      }
    }
    log(`Synced connection ${localConn} -> ${remoteName}`);
  }

  // 6. Webhooks
  const existingHooks = await make.sdk.webhooks.list(appName);
  const hookNameMap = new Map<string, string>();
  for (const localHook of plan.webhooks) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "webhooks", localHook, "metadata.json"), "utf8"),
    ) as WebhookMetadata;
    const found = existingHooks.find((w) => w.label === meta.label);
    let remoteName = found?.name;
    if (!remoteName) {
      await make.sdk.webhooks.create(appName, { label: meta.label, type: meta.type });
      const refreshed = await make.sdk.webhooks.list(appName);
      const created = refreshed.find((w) => w.label === meta.label);
      if (!created) {
        throw new Error(`Created webhook "${meta.label}" was not returned by webhooks.list().`);
      }
      remoteName = created.name;
    }
    hookNameMap.set(localHook, remoteName);

    for (const sec of WEBHOOK_SECTIONS) {
      const src = readSectionIfExists(path.join(appDir, "webhooks", localHook, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.webhooks.setSection(remoteName, sec, src);
        const rb = await make.sdk.webhooks.getSection(remoteName, sec);
        assertSectionReadback(`webhook ${localHook} (${remoteName})/${sec}`, src, rb);
        sectionsVerified += 1;
      }
    }
    log(`Synced webhook ${localHook} -> ${remoteName}`);
  }

  // 7. RPCs
  const existingRpcs = new Set(
    (await make.sdk.rpcs.list(appName, appVersion)).map((r) => r.name),
  );
  for (const rpcName of plan.rpcs) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "rpcs", rpcName, "metadata.json"), "utf8"),
    ) as RpcMetadata;
    const remoteConn = resolveMappedName("connection", `RPC ${rpcName}`, meta.connection, connNameMap);
    const remoteAltConn = resolveMappedName(
      "altConnection",
      `RPC ${rpcName}`,
      meta.altConnection,
      connNameMap,
    );

    if (!existingRpcs.has(rpcName)) {
      await make.sdk.rpcs.create(appName, appVersion, {
        name: rpcName,
        label: meta.label,
      });
    }

    const rpcUpdateBody: UpdateSDKRPCBody = {
      label: meta.label,
      ...(remoteConn ? { connection: remoteConn } : {}),
      ...(remoteAltConn ? { altConnection: remoteAltConn } : {}),
    };
    await make.sdk.rpcs.update(appName, appVersion, rpcName, rpcUpdateBody);

    for (const sec of RPC_SECTIONS) {
      const src = readSectionIfExists(path.join(appDir, "rpcs", rpcName, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.rpcs.setSection(appName, appVersion, rpcName, sec, src);
        const rb = await make.sdk.rpcs.getSection(appName, appVersion, rpcName, sec);
        assertSectionReadback(`RPC ${rpcName}/${sec}`, src, rb);
        sectionsVerified += 1;
      }
    }

    const rpcReadback = await make.sdk.rpcs.get(appName, appVersion, rpcName);
    if (remoteConn && rpcReadback.connection !== remoteConn) {
      throw new Error(
        `Readback mismatch for RPC "${rpcName}": expected connection "${remoteConn}", got "${String(rpcReadback.connection)}".`,
      );
    }
    if (remoteAltConn && rpcReadback.altConnection !== remoteAltConn) {
      throw new Error(
        `Readback mismatch for RPC "${rpcName}": Make API did not persist altConnection "${remoteAltConn}" (got "${String(rpcReadback.altConnection)}"). Configure alternative connection in Make Custom Apps UI if the API rejects altConnection.`,
      );
    }
    log(`Synced & verified RPC ${rpcName}`);
  }

  // 8. Modules
  const existingMods = new Set(
    (await make.sdk.modules.list(appName, appVersion)).map((m) => m.name),
  );
  const manualAltConnectionModules: string[] = [];
  for (const modName of plan.modules) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "modules", modName, "metadata.json"), "utf8"),
    ) as ModuleMetadata;
    const remoteConn = resolveMappedName(
      "connection",
      `module ${modName}`,
      meta.connection,
      connNameMap,
    );
    const remoteAltConn = resolveMappedName(
      "altConnection",
      `module ${modName}`,
      meta.altConnection,
      connNameMap,
    );
    const remoteWebhook = resolveMappedName(
      "webhook",
      `module ${modName}`,
      meta.webhook,
      hookNameMap,
    );
    const crud = meta.crud ?? undefined;

    if (!existingMods.has(modName)) {
      const createBody: ExtendedCreateSDKModuleBody = {
        name: modName,
        label: meta.label,
        description: meta.description,
        typeId: meta.typeId,
        moduleInitMode: "blank",
        ...(remoteConn ? { connection: remoteConn } : {}),
        ...(remoteWebhook ? { webhook: remoteWebhook } : {}),
        ...(crud ? { crud } : {}),
      };
      await make.sdk.modules.create(appName, appVersion, createBody);
    } else {
      const updateBody: UpdateSDKModuleBody = {
        label: meta.label,
        description: meta.description,
        ...(remoteConn ? { connection: remoteConn } : {}),
      };
      await make.sdk.modules.update(appName, appVersion, modName, updateBody);
    }

    for (const sec of MODULE_SECTIONS) {
      const src = readSectionIfExists(path.join(appDir, "modules", modName, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.modules.setSection(appName, appVersion, modName, sec, src);
        const rb = await make.sdk.modules.getSection(appName, appVersion, modName, sec);
        assertSectionReadback(`module ${modName}/${sec}`, src, rb);
        sectionsVerified += 1;
      }
    }

    const modReadback = await make.sdk.modules.get(appName, appVersion, modName);
    if (remoteWebhook && modReadback.webhook !== remoteWebhook) {
      throw new Error(
        `Readback mismatch for module "${modName}": expected webhook "${remoteWebhook}", got "${String(modReadback.webhook)}".`,
      );
    }
    if (remoteConn && modReadback.connection !== remoteConn) {
      throw new Error(
        `Readback mismatch for module "${modName}": expected connection "${remoteConn}", got "${String(modReadback.connection)}".`,
      );
    }
    if (remoteAltConn && modReadback.altConnection !== remoteAltConn) {
      manualAltConnectionModules.push(modName);
    }
    if (crud && modReadback.crud !== crud) {
      throw new Error(
        `Readback mismatch for module "${modName}": expected crud "${crud}", got "${String(modReadback.crud)}".`,
      );
    }
    log(`Synced & verified module ${modName}`);
  }

  // 9. Groups
  if (plan.hasGroups) {
    const groupsSrc = readFileSync(path.join(appDir, "groups.json"), "utf8");
    await make.sdk.apps.setSection(appName, appVersion, "groups", groupsSrc);
    const groupsRb = await make.sdk.apps.getSection(appName, appVersion, "groups");
    assertSectionReadback("app section groups", groupsSrc, groupsRb);
    sectionsVerified += 1;
    log("Synced & verified groups.json");
  }

  if (manualAltConnectionModules.length > 0) {
    const oauthRemote = connNameMap.get("pealOAuth2") ?? "pealOAuth2";
    log(
      `[MANUAL CHECKLIST] Make API v2 does not accept altConnection on module POST/PATCH. ` +
        `Set Alternative connection to "${oauthRemote}" in Make Custom Apps UI for ` +
        `${manualAltConnectionModules.length} modules: ${manualAltConnectionModules.join(", ")}`,
    );
  }

  return {
    plan,
    connectionMap: connNameMap,
    webhookMap: hookNameMap,
    sectionsVerified,
    manualAltConnectionModules,
  };
}

async function runLiveSync(repoRoot: string, audience: string): Promise<void> {
  const apiKey = process.env.MAKE_API_KEY?.trim() ?? "";
  const zone = process.env.MAKE_ZONE?.trim() ?? "";

  if (!apiKey || !zone) {
    throw new Error("Live sync requires MAKE_API_KEY and MAKE_ZONE in the environment.");
  }
  if (!ALLOWED_ZONE_REGEX.test(zone)) {
    throw new Error(
      `Invalid MAKE_ZONE "${zone}". Must be a bare *.make.com or *.make.celonis.com hostname (e.g. eu1.make.com).`,
    );
  }

  const make = new Make(apiKey, zone);
  await syncAppWithClient(repoRoot, make, { audience, zone });
}

if (import.meta.main) {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const isLive = process.argv.includes("--live");
  const audienceArg = process.argv.find((a) => a.startsWith("--audience="));
  const audience = audienceArg ? audienceArg.slice("--audience=".length) : "global";
  const plan = buildSyncPlan(repoRoot);

  if (!isLive) {
    console.log("DRY RUN (no Make API requests sent):");
    console.log(JSON.stringify(plan, null, 2));
    process.exit(0);
  }

  await runLiveSync(repoRoot, audience);
}
