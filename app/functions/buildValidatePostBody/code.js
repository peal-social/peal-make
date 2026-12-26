function buildValidatePostBody(parameters) {
  const params =
    parameters !== null && typeof parameters === "object" && !Array.isArray(parameters)
      ? parameters
      : {};

  function cleanValue(val) {
    if (val === undefined || val === null) return undefined;
    if (Array.isArray(val)) {
      const arr = [];
      for (let i = 0; i < val.length; i += 1) {
        const item = cleanValue(val[i]);
        if (item !== undefined) arr.push(item);
      }
      return arr;
    }
    if (typeof val === "object") {
      const out = {};
      const keys = Object.keys(val);
      let count = 0;
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const v = cleanValue(val[k]);
        if (v !== undefined) {
          out[k] = v;
          count += 1;
        }
      }
      return count > 0 ? out : undefined;
    }
    return val;
  }

  function cleanOptions(rawOptions, platform) {
    let source = rawOptions;
    if (typeof source === "string") {
      const trimmed = source.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          source = JSON.parse(trimmed);
        } catch (e) {
          return undefined;
        }
      } else {
        return undefined;
      }
    }
    if (source === null || typeof source !== "object" || Array.isArray(source)) {
      return undefined;
    }
    const cleaned = cleanValue(source);
    if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) {
      return undefined;
    }
    if (cleaned.platform === undefined && typeof platform === "string" && platform.trim() !== "") {
      cleaned.platform = platform.trim();
    }
    return cleaned;
  }

  const parts = [];
  if (Array.isArray(params.parts)) {
    for (let i = 0; i < params.parts.length; i += 1) {
      const p = params.parts[i];
      if (p === null || typeof p !== "object" || Array.isArray(p)) continue;

      const partObj = {
        text: typeof p.text === "string" ? p.text : "",
      };

      if (Array.isArray(p.media) && p.media.length > 0) {
        const mediaOut = [];
        for (let j = 0; j < p.media.length; j += 1) {
          const m = p.media[j];
          if (m === null || typeof m !== "object" || Array.isArray(m)) continue;

          const item = {};
          if (typeof m.byteSize === "number" && Number.isFinite(m.byteSize)) {
            item.byteSize = m.byteSize;
          }
          if (typeof m.contentType === "string" && m.contentType.trim() !== "") {
            item.contentType = m.contentType.trim();
          }
          if (typeof m.altText === "string" && m.altText !== "") {
            item.altText = m.altText;
          }
          if (typeof m.width === "number" && Number.isFinite(m.width)) {
            item.width = m.width;
          }
          if (typeof m.height === "number" && Number.isFinite(m.height)) {
            item.height = m.height;
          }
          if (typeof m.durationMs === "number" && Number.isFinite(m.durationMs)) {
            item.durationMs = m.durationMs;
          }
          if (Object.keys(item).length > 0) {
            mediaOut.push(item);
          }
        }
        if (mediaOut.length > 0) {
          partObj.media = mediaOut;
        }
      }

      parts.push(partObj);
    }
  }

  const targets = [];
  if (Array.isArray(params.targets)) {
    for (let i = 0; i < params.targets.length; i += 1) {
      const t = params.targets[i];
      if (t === null || typeof t !== "object" || Array.isArray(t)) continue;

      const targetId =
        typeof t.targetId === "string" && t.targetId.trim() !== ""
          ? t.targetId.trim()
          : "tgt_" + (i + 1);
      const platform = typeof t.platform === "string" ? t.platform.trim() : "";

      const targetObj = {
        targetId: targetId,
        platform: platform,
      };

      const opts = cleanOptions(t.options, platform);
      if (opts !== undefined) {
        targetObj.options = opts;
      }

      targets.push(targetObj);
    }
  }

  return {
    parts: parts,
    targets: targets,
  };
}
