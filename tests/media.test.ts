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

const NINETY_MIB = 94_371_840;

const EXPECTED_MEDIA_MODULES = [
  "deleteMediaAsset",
  "uploadMediaFile",
  "uploadMediaFromUrl",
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

interface SelectOption {
  readonly label: string;
  readonly value: string;
}

interface ParameterSpec {
  readonly name: string;
  readonly type: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly advanced?: boolean;
  readonly semantic?: string;
  readonly help?: string;
  readonly options?: string | readonly SelectOption[];
  readonly spec?: {
    readonly type: string;
    readonly spec?: readonly ParameterSpec[];
  };
}

interface ApiRequest {
  readonly url?: string;
  readonly method?: string;
  readonly type?: string;
  readonly headers?: string | Record<string, unknown>;
  readonly body?: unknown;
  readonly response?: {
    readonly valid?: {
      readonly condition: string;
      readonly type?: string;
      readonly message?: string;
    };
    readonly temp?: Record<string, string>;
    readonly output?: string;
  };
}

interface ImlContext {
  readonly connection?: Record<string, unknown>;
  readonly parameters?: Record<string, unknown>;
  readonly temp?: Record<string, unknown>;
  readonly body?: unknown;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

function readModuleJson<T>(moduleName: string, fileName: string): T {
  const raw = readFileSync(path.join(APP_DIR, "modules", moduleName, fileName), "utf8");
  return JSON.parse(stripJsonComments(raw)) as T;
}

function evalIml(template: string, ctx: ImlContext): unknown {
  const sandbox = {
    connection: ctx.connection ?? {},
    parameters: ctx.parameters ?? {},
    temp: ctx.temp ?? {},
    body: ctx.body,
    ifempty: (val: unknown, fallback: unknown): unknown => {
      if (val === undefined || val === null || val === "") return fallback;
      if (Array.isArray(val) && val.length === 0) return fallback;
      return val;
    },
    length: (val: unknown): number => {
      if (Buffer.isBuffer(val)) return val.byteLength;
      if (Array.isArray(val) || typeof val === "string") return val.length;
      return 0;
    },
    mime: (fileName: unknown): string => {
      const ext = path.extname(String(fileName ?? "")).toLowerCase();
      return MIME_BY_EXT[ext] ?? "application/octet-stream";
    },
  };

  const evalSingleExpr = (expr: string): unknown =>
    vm.runInNewContext(`(${expr})`, sandbox, { timeout: 250 });

  const wholeMatch = /^\{\{([\s\S]+)\}\}$/u.exec(template);
  if (wholeMatch?.[1] && !wholeMatch[1].includes("{{")) {
    return evalSingleExpr(wholeMatch[1]);
  }

  return template.replace(/\{\{([\s\S]+?)\}\}/gu, (_full, inner: string) => {
    const val = evalSingleExpr(inner);
    return val === undefined || val === null ? "" : String(val);
  });
}

function resolveTemplateObject(value: unknown, ctx: ImlContext): unknown {
  if (typeof value === "string" && value.includes("{{") && value.includes("}}")) {
    return evalIml(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplateObject(item, ctx));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const resolved = resolveTemplateObject(v, ctx);
      if (resolved !== undefined) {
        out[k] = resolved;
      }
    }
    return out;
  }
  return value;
}

function createOpenApiValidator(): {
  readonly spec: {
    readonly components: {
      readonly schemas: Record<string, { readonly enum?: readonly string[] } & Record<string, unknown>>;
    };
  };
  readonly validateSchema: (schemaName: string, payload: unknown) => readonly string[];
} {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
    readonly components: {
      readonly schemas: Record<string, { readonly enum?: readonly string[] } & Record<string, unknown>>;
    };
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

describe("Media modules (PR #7)", () => {
  const { spec: openApiSpec, validateSchema } = createOpenApiValidator();
  const allowedMediaTypes = [...(openApiSpec.components.schemas.MediaType?.enum ?? [])].sort();

  it("validates all 3 Media modules with 0 errors and ONLY the documented whole-expression headers warning on uploadMediaFile step 2", () => {
    const report = validateApp(REPO_ROOT);
    expect(report.errors).toStrictEqual([]);

    const mediaWarnings = report.warnings.filter((w) =>
      EXPECTED_MEDIA_MODULES.some((m) => w.file.startsWith(`app/modules/${m}/`)),
    );
    expect(mediaWarnings).toHaveLength(1);
    expect(mediaWarnings[0]).toStrictEqual({
      file: "app/modules/uploadMediaFile/api.imljson",
      rule: "editor-schema-iml-expr",
      severity: "warning",
      message: "Documented IML expression schema exception at /2/headers: must be object",
    });

    // 2 connection calls + 8 RPC calls + 4 Media calls = 14+
    expect(report.openApiCallsChecked).toBeGreaterThanOrEqual(14);

    const plan = buildSyncPlan(REPO_ROOT);
    for (const modName of EXPECTED_MEDIA_MODULES) {
      expect(plan.modules).toContain(modName);
    }
  });

  it("binds pealApiKey + pealOAuth2, empty static parameters, valid scopes (FIX-3), and Make App Review labels (FIX-8)", () => {
    const expectedSpecs: Record<
      (typeof EXPECTED_MEDIA_MODULES)[number],
      {
        readonly label: string;
        readonly description: string;
        readonly crud: string;
        readonly scopes: readonly string[];
      }
    > = {
      uploadMediaFromUrl: {
        label: "Upload media from a URL",
        description:
          "Ingests an image, video, or PDF from a public HTTPS URL into Peal media storage.",
        crud: "create",
        scopes: ["workspace:write", "workspace:read"],
      },
      uploadMediaFile: {
        label: "Upload a media file",
        description:
          "Uploads a binary image, video, or PDF file up to 90 MiB directly to Peal media storage.",
        crud: "create",
        scopes: ["workspace:write", "workspace:read"],
      },
      deleteMediaAsset: {
        label: "Delete a media asset",
        description:
          "Deletes a media asset from the workspace library permanently. This action cannot be undone.",
        crud: "delete",
        scopes: ["workspace:write"],
      },
    };

    for (const modName of EXPECTED_MEDIA_MODULES) {
      const expected = expectedSpecs[modName];
      const meta = readModuleJson<ModuleMetadata>(modName, "metadata.json");
      const staticParams = readModuleJson<readonly unknown[]>(modName, "parameters.imljson");
      const scopes = readModuleJson<readonly string[]>(modName, "scope.imljson");

      expect(meta).toStrictEqual({
        name: modName,
        label: expected.label,
        description: expected.description,
        typeId: 4,
        crud: expected.crud,
        connection: "pealApiKey",
        altConnection: "pealOAuth2",
      });
      expect(staticParams).toStrictEqual([]);
      expect(scopes).toStrictEqual(expected.scopes);
    }
  });

  it("uploadMediaFromUrl matches OpenAPI IngestMediaFromUrlRequest & MediaUploadStatus and merges Idempotency-Key with Base auth", () => {
    const api = readModuleJson<ApiRequest>("uploadMediaFromUrl", "api.imljson");
    const expectParams = readModuleJson<readonly ParameterSpec[]>("uploadMediaFromUrl", "expect.imljson");
    const iface = readModuleJson<readonly ParameterSpec[]>("uploadMediaFromUrl", "interface.imljson");
    const sample = readModuleJson<Record<string, unknown>>("uploadMediaFromUrl", "samples.imljson");

    expect(api.url).toBe("/v1/media/from-url");
    expect(api.method).toBe("POST");
    // Object headers merges with Base Authorization (never drops it)
    expect(api.headers).toStrictEqual({
      "idempotency-key": "{{parameters.idempotencyKey}}",
    });
    expect(api.response?.output).toBe("{{body.data}}");

    const byName = new Map(expectParams.map((p) => [p.name, p]));
    expect(byName.get("sourceUrl")?.type).toBe("url");
    expect(byName.get("sourceUrl")?.required).toBe(true);
    expect(byName.get("fileName")?.type).toBe("filename");
    expect(byName.get("fileName")?.required).toBe(true);

    const mimeOptions = (byName.get("mimeType")?.options as readonly SelectOption[]).map((o) => o.value).sort();
    expect(mimeOptions).toStrictEqual(allowedMediaTypes);
    expect(byName.get("mimeType")?.required).toBe(false);

    // Choose-mode RPC select must NOT contain "ID" in its label (FIX-8)
    expect(byName.get("profileId")?.label).toBe("Profile");
    expect(byName.get("profileId")?.options).toBe("rpc://rpcListProfiles");
    expect(byName.get("profileId")?.required).toBe(false);

    expect(byName.get("idempotencyKey")?.type).toBe("text");
    expect(byName.get("idempotencyKey")?.advanced).toBe(true);
    expect(byName.get("idempotencyKey")?.required).toBe(false);

    // Evaluate request body with all fields and with only required fields
    const fullPayload = resolveTemplateObject(api.body, {
      parameters: {
        sourceUrl: "https://cdn.northstar.example/assets/q4-launch.png",
        fileName: "northstar-q4-launch.png",
        mimeType: "image/png",
        profileId: "prof_northstar_01",
      },
    });
    expect(validateSchema("IngestMediaFromUrlRequest", fullPayload)).toStrictEqual([]);

    const minimalPayload = resolveTemplateObject(api.body, {
      parameters: {
        sourceUrl: "https://cdn.northstar.example/assets/q4-launch.png",
        fileName: "northstar-q4-launch.png",
      },
    });
    expect(validateSchema("IngestMediaFromUrlRequest", minimalPayload)).toStrictEqual([]);

    // Interface & sample parity against OpenAPI MediaUploadStatus
    expect(validateSchema("MediaUploadStatus", sample)).toStrictEqual([]);
    expect(iface.map((f) => f.name).sort()).toStrictEqual(Object.keys(sample).sort());
    expect(
      evalIml(api.response?.output ?? "", { body: { data: sample } }),
    ).toStrictEqual(sample);
  });

  it("uploadMediaFile enforces KILL-7 (90 MiB guard, whole-expression headers on PUT), FIX-5 (body: {} on complete), and file:name/file:data semantics", () => {
    const steps = readModuleJson<readonly ApiRequest[]>("uploadMediaFile", "api.imljson");
    const expectParams = readModuleJson<readonly ParameterSpec[]>("uploadMediaFile", "expect.imljson");
    const iface = readModuleJson<readonly ParameterSpec[]>("uploadMediaFile", "interface.imljson");
    const sample = readModuleJson<Record<string, unknown>>("uploadMediaFile", "samples.imljson");

    // Expect parameters: semantic file:name + file:data, 7 allowed MIME types, rpcListProfiles
    const byName = new Map(expectParams.map((p) => [p.name, p]));
    expect(byName.get("fileName")?.type).toBe("filename");
    expect(byName.get("fileName")?.semantic).toBe("file:name");
    expect(byName.get("fileName")?.required).toBe(true);

    expect(byName.get("fileData")?.type).toBe("buffer");
    expect(byName.get("fileData")?.semantic).toBe("file:data");
    expect(byName.get("fileData")?.required).toBe(true);
    expect(byName.get("fileData")?.help).toContain("90 MiB");
    expect(byName.get("fileData")?.help).toContain("Upload media from a URL");

    const mimeOptions = (byName.get("mimeType")?.options as readonly SelectOption[]).map((o) => o.value).sort();
    expect(mimeOptions).toStrictEqual(allowedMediaTypes);
    expect(byName.get("mimeType")?.required).toBe(false);
    expect(byName.get("mimeType")?.help).toContain("mime(");

    expect(byName.get("profileId")?.label).toBe("Profile");
    expect(byName.get("profileId")?.options).toBe("rpc://rpcListProfiles");
    expect(byName.get("profileId")?.required).toBe(false);

    // 4-step Communication array
    expect(steps).toHaveLength(4);
    const [step0, step1, step2, step3] = steps;
    if (!step0 || !step1 || !step2 || !step3) {
      throw new Error("Expected 4 communication steps in uploadMediaFile");
    }

    // Step 0: Request-less 90 MiB guard
    expect(step0.url).toBeUndefined();
    expect(step0.method).toBeUndefined();
    expect(step0.response?.valid?.type).toBe("DataError");
    expect(step0.response?.valid?.message).toBe(
      "File must be between 1 byte and 90 MiB (94,371,840 bytes). For larger videos, use Upload media from a URL.",
    );
    const guardCond = step0.response?.valid?.condition ?? "";
    expect(evalIml(guardCond, { parameters: { fileData: Buffer.alloc(0) } })).toBe(false);
    expect(evalIml(guardCond, { parameters: { fileData: undefined } })).toBe(false);
    expect(evalIml(guardCond, { parameters: { fileData: Buffer.alloc(1) } })).toBe(true);
    expect(
      evalIml(guardCond, {
        parameters: { fileData: { length: NINETY_MIB } },
      }),
    ).toBe(false);
    expect(evalIml(guardCond, { parameters: { fileData: Buffer.alloc(1024) } })).toBe(true);
    expect(evalIml(guardCond, { parameters: { fileData: "x".repeat(NINETY_MIB) } })).toBe(true);
    expect(evalIml(guardCond, { parameters: { fileData: "x".repeat(NINETY_MIB + 1) } })).toBe(false);

    // Step 1: POST /v1/media/uploads
    expect(step1.url).toBe("/v1/media/uploads");
    expect(step1.method).toBe("POST");

    const sampleBuf = Buffer.from("synthetic-png-bytes");
    const initBodyAutoMime = resolveTemplateObject(step1.body, {
      parameters: {
        fileName: "northstar-banner.png",
        fileData: sampleBuf,
        profileId: "prof_northstar_01",
      },
    }) as Record<string, unknown>;
    expect(initBodyAutoMime).toStrictEqual({
      fileName: "northstar-banner.png",
      mimeType: "image/png",
      byteSize: sampleBuf.byteLength,
      multipart: false,
      profileId: "prof_northstar_01",
    });
    expect(validateSchema("InitiateMediaUploadRequest", initBodyAutoMime)).toStrictEqual([]);

    const initBodyExplicitMime = resolveTemplateObject(step1.body, {
      parameters: {
        fileName: "northstar-reel.mov",
        fileData: sampleBuf,
        mimeType: "video/quicktime",
      },
    }) as Record<string, unknown>;
    expect(initBodyExplicitMime).toStrictEqual({
      fileName: "northstar-reel.mov",
      mimeType: "video/quicktime",
      byteSize: sampleBuf.byteLength,
      multipart: false,
    });
    expect(validateSchema("InitiateMediaUploadRequest", initBodyExplicitMime)).toStrictEqual([]);

    // Step 1 response.valid + response.temp against OpenAPI InitiateMediaUploadResponse
    const singlePutResponse = {
      bucket: "peal-media-synthetic",
      expiresInSeconds: 900,
      headers: {
        "content-type": "image/png",
        "x-amz-checksum-crc32": "synthetic",
      },
      mediaId: "med_northstar_reel_01",
      objectKey: "workspaces/ws_northstar/media/med_northstar_reel_01/northstar-banner.png",
      publicUrl: "https://media.peal.social/workspaces/ws_northstar/media/med_northstar_reel_01/northstar-banner.png",
      uploadMode: "single_put",
      uploadUrl: "https://storage.example.test/presigned-put?X-Amz-Signature=synthetic",
      zeroRecompression: true,
    };
    expect(validateSchema("InitiateMediaUploadResponse", singlePutResponse)).toStrictEqual([]);

    const multipartResponse = {
      bucket: "peal-media-synthetic",
      expiresInSeconds: 900,
      mediaId: "med_northstar_big_01",
      objectKey: "workspaces/ws_northstar/media/med_northstar_big_01/large-video.mp4",
      partSizeBytes: 10_485_760,
      parts: [{ partNumber: 1, uploadUrl: "https://storage.example.test/part1" }],
      publicUrl: "https://media.peal.social/workspaces/ws_northstar/media/med_northstar_big_01/large-video.mp4",
      uploadId: "up_multipart_01",
      uploadMode: "s3_multipart",
      zeroRecompression: true,
    };
    expect(validateSchema("InitiateMediaUploadResponse", multipartResponse)).toStrictEqual([]);

    const step1ValidCond = step1.response?.valid?.condition ?? "";
    expect(step1.response?.valid?.type).toBe("DataError");
    expect(Boolean(evalIml(step1ValidCond, { body: { data: singlePutResponse } }))).toBe(true);
    expect(Boolean(evalIml(step1ValidCond, { body: { data: multipartResponse } }))).toBe(false);
    expect(Boolean(evalIml(step1ValidCond, { body: {} }))).toBe(false);

    const extractedTemp = resolveTemplateObject(step1.response?.temp, {
      body: { data: singlePutResponse },
    }) as Record<string, unknown>;
    expect(extractedTemp).toStrictEqual({
      mediaId: singlePutResponse.mediaId,
      uploadUrl: singlePutResponse.uploadUrl,
      uploadHeaders: singlePutResponse.headers,
    });

    // Step 2: Presigned S3/R2 PUT — CRITICAL KILL-7 whole-expression headers override
    expect(step2.url).toBe("{{temp.uploadUrl}}");
    expect(step2.method).toBe("PUT");
    expect(typeof step2.headers).toBe("string");
    expect(step2.headers).toBe("{{temp.uploadHeaders}}");
    expect(step2.type).toBe("binary");
    expect(step2.body).toBe("{{parameters.fileData}}");

    // Verify step 2 evaluates to ONLY presigned headers (zero Authorization header leak)
    const putHeaders = evalIml(String(step2.headers), { temp: extractedTemp }) as Record<string, string>;
    expect(putHeaders).toStrictEqual(singlePutResponse.headers);
    expect("authorization" in putHeaders).toBe(false);
    expect("Authorization" in putHeaders).toBe(false);

    // Step 3: Complete upload — FIX-5 explicit empty object body
    expect(step3.url).toBe("/v1/media/uploads/{{temp.mediaId}}/complete");
    expect(step3.method).toBe("POST");
    expect(step3.body).toStrictEqual({});
    expect(validateSchema("CompleteMediaUploadRequest", step3.body)).toStrictEqual([]);
    expect(step3.response?.output).toBe("{{body.data}}");
    expect(
      evalIml(step3.url ?? "", { temp: extractedTemp }),
    ).toBe(`/v1/media/uploads/${singlePutResponse.mediaId}/complete`);

    // Interface & sample parity against OpenAPI MediaUploadStatus
    expect(validateSchema("MediaUploadStatus", sample)).toStrictEqual([]);
    expect(iface.map((f) => f.name).sort()).toStrictEqual(Object.keys(sample).sort());
    expect(
      evalIml(step3.response?.output ?? "", { body: { data: sample } }),
    ).toStrictEqual(sample);
  });

  it("deleteMediaAsset matches OpenAPI DeleteMediaAssetRequest, DeleteMediaAssetInput, and CommandReceipt", () => {
    const api = readModuleJson<ApiRequest>("deleteMediaAsset", "api.imljson");
    const expectParams = readModuleJson<readonly ParameterSpec[]>("deleteMediaAsset", "expect.imljson");
    const iface = readModuleJson<readonly ParameterSpec[]>("deleteMediaAsset", "interface.imljson");
    const sample = readModuleJson<Record<string, unknown>>("deleteMediaAsset", "samples.imljson");

    expect(api.url).toBe("/v1/DeleteMediaAsset");
    expect(api.method).toBe("POST");
    expect(api.response?.output).toBe("{{body}}");

    const byName = new Map(expectParams.map((p) => [p.name, p]));
    expect(byName.get("mediaId")?.type).toBe("text");
    expect(byName.get("mediaId")?.label).toBe("Media ID");
    expect(byName.get("mediaId")?.required).toBe(true);

    expect(byName.get("commandId")?.type).toBe("text");
    expect(byName.get("commandId")?.advanced).toBe(true);
    expect(byName.get("commandId")?.required).toBe(false);

    expect(byName.get("consistency")?.type).toBe("select");
    expect(byName.get("consistency")?.advanced).toBe(true);
    expect(byName.get("consistency")?.required).toBe(false);
    const consistencyValues = (byName.get("consistency")?.options as readonly SelectOption[])
      .map((o) => o.value)
      .sort();
    const openApiConsistency = [
      ...(openApiSpec.components.schemas.ConsistencyMode?.enum ?? []),
    ].sort();
    expect(consistencyValues).toStrictEqual(openApiConsistency);

    // Evaluate request body with minimal required fields and with advanced fields
    const minimalReq = resolveTemplateObject(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: { mediaId: "med_northstar_launch_01" },
    });
    expect(minimalReq).toStrictEqual({
      input: {
        workspaceId: "ws_northstar",
        mediaId: "med_northstar_launch_01",
      },
    });
    expect(validateSchema("DeleteMediaAssetRequest", minimalReq)).toStrictEqual([]);

    const fullReq = resolveTemplateObject(api.body, {
      connection: { workspaceId: "ws_northstar" },
      parameters: {
        mediaId: "med_northstar_launch_01",
        commandId: "cmd_delete_media_01",
        consistency: "strong",
      },
    });
    expect(fullReq).toStrictEqual({
      commandId: "cmd_delete_media_01",
      consistency: "strong",
      input: {
        workspaceId: "ws_northstar",
        mediaId: "med_northstar_launch_01",
      },
    });
    expect(validateSchema("DeleteMediaAssetRequest", fullReq)).toStrictEqual([]);

    // Interface & sample parity against OpenAPI CommandReceipt
    expect(validateSchema("CommandReceipt", sample)).toStrictEqual([]);
    expect(iface.map((f) => f.name).sort()).toStrictEqual(Object.keys(sample).sort());

    const commitsField = iface.find((f) => f.name === "commits");
    expect(commitsField?.type).toBe("array");
    expect(commitsField?.spec?.type).toBe("collection");
    expect(commitsField?.spec?.spec?.map((f) => f.name).sort()).toStrictEqual([
      "sig",
      "stream",
      "version",
    ]);
  });
});
