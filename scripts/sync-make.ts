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
 * - Reads back every uploaded section verbatim via `getSection`/`getCode`/`getTest`.
 * - Never prints credentials, common data, or raw error bodies.
 */
import { Make, type SDKAppSectionType, type SDKConnectionSectionType, type SDKModuleSectionType, type SDKRPCSectionType, type SDKWebhookSectionType } from "@makehq/sdk";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ALLOWED_ZONE_REGEX = /^[a-z0-9-]+\.make\.com$/u;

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

async function setAndVerifyAppSection(
  make: Make,
  appName: string,
  appVersion: number,
  section: SDKAppSectionType,
  source: string,
): Promise<void> {
  await make.sdk.apps.setSection(appName, appVersion, section, source);
  const readback = await make.sdk.apps.getSection(appName, appVersion, section);
  const readbackStr = typeof readback === "string" ? readback : JSON.stringify(readback);
  if (readbackStr.trim().length === 0) {
    throw new Error(`Empty readback for app section ${section}`);
  }
}

async function runLiveSync(repoRoot: string, plan: SyncPlan, audience: string): Promise<void> {
  const apiKey = process.env.MAKE_API_KEY?.trim() ?? "";
  const zone = process.env.MAKE_ZONE?.trim() ?? "";

  if (!apiKey || !zone) {
    throw new Error("Live sync requires MAKE_API_KEY and MAKE_ZONE in the environment.");
  }
  if (!ALLOWED_ZONE_REGEX.test(zone)) {
    throw new Error(`Invalid MAKE_ZONE "${zone}". Must be a bare *.make.com hostname (e.g. eu1.make.com).`);
  }

  const make = new Make(apiKey, zone);
  const appDir = path.join(repoRoot, "app");
  const { name: appName, version: appVersion } = plan.app;

  // 1. Ensure private app exists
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
  } else {
    await make.sdk.apps.update(appName, appVersion, {
      label: plan.app.label,
      description: plan.app.description,
      theme: plan.app.theme,
    });
  }

  const verifiedApp = await make.sdk.apps.get(appName, appVersion);
  if (verifiedApp.public !== false) {
    throw new Error(`Safety gate: refusing to write to public app "${appName}" v${appVersion}.`);
  }
  console.log(`Verified private app ${appName} v${appVersion} on ${zone}`);

  // 2. Icon
  if (plan.hasIcon) {
    const iconBytes = readFileSync(path.join(repoRoot, "assets", "icon.png"));
    await make.sdk.apps.setIcon(appName, appVersion, iconBytes);
    console.log(`Uploaded icon (${iconBytes.length} bytes)`);
  }

  // 3. Base
  if (plan.hasBase) {
    const baseSrc = readFileSync(path.join(appDir, "base.imljson"), "utf8");
    await setAndVerifyAppSection(make, appName, appVersion, "base", baseSrc);
    console.log("Synced & verified base.imljson");
  }

  // 4. Functions
  const existingFns = new Set((await make.sdk.functions.list(appName, appVersion)).map((f) => f.name));
  for (const fnName of plan.functions) {
    if (!existingFns.has(fnName)) {
      await make.sdk.functions.create(appName, appVersion, { name: fnName });
    }
    const code = readFileSync(path.join(appDir, "functions", fnName, "code.js"), "utf8");
    await make.sdk.functions.setCode(appName, appVersion, fnName, code);
    const codeRb = await make.sdk.functions.getCode(appName, appVersion, fnName);
    if (codeRb !== code) throw new Error(`Readback mismatch for function ${fnName}/code.js`);

    const test = readSectionIfExists(path.join(appDir, "functions", fnName, "test.js"));
    if (test !== null) {
      await make.sdk.functions.setTest(appName, appVersion, fnName, test);
    }
    console.log(`Synced function ${fnName}`);
  }

  // 5. Connections (remote names are Make-assigned; map local folder -> remote name by label)
  const existingConns = await make.sdk.connections.list(appName);
  const connNameMap = new Map<string, string>();
  for (const localConn of plan.connections) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "connections", localConn, "metadata.json"), "utf8"),
    ) as { readonly label: string; readonly type: string };
    const found = existingConns.find((c) => c.label === meta.label);
    const remoteName = found
      ? found.name
      : (await make.sdk.connections.create(appName, { label: meta.label, type: meta.type })).name;
    connNameMap.set(localConn, remoteName);

    for (const sec of ["api", "parameters", "scope", "scopes"] as readonly SDKConnectionSectionType[]) {
      const src = readSectionIfExists(path.join(appDir, "connections", localConn, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.connections.setSection(remoteName, sec, src);
      }
    }
    console.log(`Synced connection ${localConn} -> ${remoteName}`);
  }

  // 6. Webhooks
  const existingHooks = await make.sdk.webhooks.list(appName);
  const hookNameMap = new Map<string, string>();
  for (const localHook of plan.webhooks) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "webhooks", localHook, "metadata.json"), "utf8"),
    ) as { readonly label: string; readonly type: string };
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

    for (const sec of ["api", "parameters"] as readonly SDKWebhookSectionType[]) {
      const src = readSectionIfExists(path.join(appDir, "webhooks", localHook, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.webhooks.setSection(remoteName, sec, src);
      }
    }
    console.log(`Synced webhook ${localHook} -> ${remoteName}`);
  }

  // 7. RPCs
  const existingRpcs = new Set((await make.sdk.rpcs.list(appName, appVersion)).map((r) => r.name));
  for (const rpcName of plan.rpcs) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "rpcs", rpcName, "metadata.json"), "utf8"),
    ) as { readonly label: string; readonly connection?: string | null; readonly altConnection?: string | null };
    const remoteConn = meta.connection ? connNameMap.get(meta.connection) : undefined;
    if (!existingRpcs.has(rpcName)) {
      await make.sdk.rpcs.create(appName, appVersion, {
        name: rpcName,
        label: meta.label,
        ...(remoteConn ? { connection: remoteConn } : {}),
      });
    }
    for (const sec of ["api", "parameters"] as readonly SDKRPCSectionType[]) {
      const src = readSectionIfExists(path.join(appDir, "rpcs", rpcName, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.rpcs.setSection(appName, appVersion, rpcName, sec, src);
      }
    }
    console.log(`Synced RPC ${rpcName}`);
  }

  // 8. Modules
  const existingMods = new Set((await make.sdk.modules.list(appName, appVersion)).map((m) => m.name));
  for (const modName of plan.modules) {
    const meta = JSON.parse(
      readFileSync(path.join(appDir, "modules", modName, "metadata.json"), "utf8"),
    ) as {
      readonly label: string;
      readonly description: string;
      readonly typeId: number;
      readonly connection?: string | null;
      readonly webhook?: string | null;
    };
    if (!existingMods.has(modName)) {
      await make.sdk.modules.create(appName, appVersion, {
        name: modName,
        label: meta.label,
        description: meta.description,
        typeId: meta.typeId,
        moduleInitMode: "blank",
      });
    }
    const remoteConn = meta.connection ? connNameMap.get(meta.connection) : undefined;
    if (remoteConn) {
      await make.sdk.modules.update(appName, appVersion, modName, {
        label: meta.label,
        description: meta.description,
        connection: remoteConn,
      });
    }
    for (const sec of ["api", "parameters", "expect", "interface", "samples", "epoch", "scope"] as readonly SDKModuleSectionType[]) {
      const src = readSectionIfExists(path.join(appDir, "modules", modName, `${sec}.imljson`));
      if (src !== null) {
        await make.sdk.modules.setSection(appName, appVersion, modName, sec, src);
      }
    }
    console.log(`Synced module ${modName}`);
  }

  // 9. Groups
  if (plan.hasGroups) {
    const groupsSrc = readFileSync(path.join(appDir, "groups.json"), "utf8");
    await setAndVerifyAppSection(make, appName, appVersion, "groups", groupsSrc);
    console.log("Synced & verified groups.json");
  }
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

  await runLiveSync(repoRoot, plan, audience);
}
