function buildCreatePostBody(workspaceId, parameters, fallbackId) {
  const params =
    parameters && typeof parameters === "object" && !Array.isArray(parameters) ? parameters : {};

  const cleanVal = (v) => {
    if (v === undefined || v === null) return undefined;
    if (Array.isArray(v)) return v.map(cleanVal).filter((x) => x !== undefined);
    if (typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const cv = cleanVal(v[k]);
        if (cv !== undefined) out[k] = cv;
      }
      return Object.keys(out).length ? out : undefined;
    }
    return v;
  };

  const cleanOpts = (raw, platform) => {
    let src = raw;
    if (typeof src === "string") {
      const t = src.trim();
      if (!t.startsWith("{") || !t.endsWith("}")) return undefined;
      try { src = JSON.parse(t); } catch (e) { return undefined; }
    }
    if (!src || typeof src !== "object" || Array.isArray(src)) return undefined;
    const cleaned = cleanVal(src);
    if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) return undefined;
    if (cleaned.platform === undefined && typeof platform === "string" && platform.trim()) {
      cleaned.platform = platform.trim();
    }
    return cleaned;
  };

  const normParts = (raw) => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw) {
      if (!p || typeof p !== "object" || Array.isArray(p)) continue;
      const mediaIds = [];
      const seen = {};
      const alt = {};
      let hasAlt = false;
      const addId = (s) => {
        const id = typeof s === "string" ? s.trim() : "";
        if (id && !seen[id]) { seen[id] = true; mediaIds.push(id); }
        return id;
      };
      if (Array.isArray(p.media)) {
        for (const m of p.media) {
          if (typeof m === "string") addId(m);
          else if (m && typeof m === "object") {
            const id = addId(m.mediaId);
            if (id && typeof m.altText === "string" && m.altText !== "") {
              alt[id] = m.altText;
              hasAlt = true;
            }
          }
        }
      }
      if (Array.isArray(p.mediaIds)) p.mediaIds.forEach(addId);
      if (p.altTextByMediaId && typeof p.altTextByMediaId === "object" && !Array.isArray(p.altTextByMediaId)) {
        for (const [k, v] of Object.entries(p.altTextByMediaId)) {
          if (k && typeof v === "string" && v !== "") { alt[k] = v; hasAlt = true; }
        }
      }
      const part = { text: typeof p.text === "string" ? p.text : "", mediaIds };
      if (hasAlt) part.altTextByMediaId = alt;
      out.push(part);
    }
    return out;
  };

  const normTargets = (raw) => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (let i = 0; i < raw.length; i += 1) {
      const t = raw[i];
      if (!t || typeof t !== "object" || Array.isArray(t)) continue;
      const platform = typeof t.platform === "string" ? t.platform.trim() : "";
      const obj = {
        targetId: typeof t.targetId === "string" && t.targetId.trim() ? t.targetId.trim() : `tgt_${i + 1}`,
        socialAccountId: typeof t.socialAccountId === "string" ? t.socialAccountId.trim() : "",
        platform,
      };
      const opts = cleanOpts(t.options, platform);
      if (opts !== undefined) obj.options = opts;
      if (typeof t.firstComment === "string" && t.firstComment !== "") obj.firstComment = t.firstComment;
      if (Array.isArray(t.overrideParts) && t.overrideParts.length) obj.overrideParts = normParts(t.overrideParts);
      out.push(obj);
    }
    return out;
  };

  const fb = (typeof fallbackId === "string" ? fallbackId.trim() : "").replace(/[^A-Za-z0-9_-]/g, "_") || "auto";
  const input = {
    workspaceId: typeof workspaceId === "string" ? workspaceId.trim() : "",
    postId: typeof params.postId === "string" && params.postId.trim() ? params.postId.trim() : `post_${fb}`,
    idempotencyKey: typeof params.idempotencyKey === "string" && params.idempotencyKey.trim() ? params.idempotencyKey.trim() : `idem_${fb}`,
    parts: normParts(params.parts),
    targets: normTargets(params.targets),
  };
  if (typeof params.title === "string") input.title = params.title;

  const body = { input };
  if (typeof params.commandId === "string" && params.commandId.trim()) body.commandId = params.commandId.trim();
  if (typeof params.consistency === "string" && params.consistency.trim()) body.consistency = params.consistency.trim();
  return body;
}
