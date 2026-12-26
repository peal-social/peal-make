function mergePostForUpdate(existingPost, workspaceId, parameters) {
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const existing = isObj(existingPost) ? existingPost : {};
  const params = isObj(parameters) ? parameters : {};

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
    if (!isObj(src)) return undefined;
    const cleaned = cleanVal(src);
    if (!isObj(cleaned)) return undefined;
    if (cleaned.platform === undefined && platform) cleaned.platform = platform;
    return cleaned;
  };

  const normParts = (raw) => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw) {
      if (!isObj(p)) continue;
      const mediaIds = [];
      const seen = {};
      const alt = {};
      let hasAlt = false;
      const addId = (s) => {
        const id = str(s);
        if (id && !seen[id]) { seen[id] = true; mediaIds.push(id); }
        return id;
      };
      if (Array.isArray(p.media)) {
        for (const m of p.media) {
          if (typeof m === "string") addId(m);
          else if (isObj(m)) {
            const id = addId(m.mediaId);
            if (id && typeof m.altText === "string" && m.altText !== "") {
              alt[id] = m.altText;
              hasAlt = true;
            }
          }
        }
      }
      if (Array.isArray(p.mediaIds)) p.mediaIds.forEach(addId);
      if (isObj(p.altTextByMediaId)) {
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

  // Copies ONLY UpdatePostInput target keys; strips status/permalink/failureReason/liveVerification.
  const normTargets = (raw) => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (let i = 0; i < raw.length; i += 1) {
      const t = raw[i];
      if (!isObj(t)) continue;
      const platform = str(t.platform);
      const obj = {
        targetId: str(t.targetId) || `tgt_${i + 1}`,
        socialAccountId: str(t.socialAccountId),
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

  const input = {
    workspaceId: str(workspaceId),
    postId: str(params.postId) || str(existing.id) || str(existing.postId),
    parts: normParts(Array.isArray(params.parts) && params.parts.length ? params.parts : existing.parts),
    targets: normTargets(Array.isArray(params.targets) && params.targets.length ? params.targets : existing.targets),
  };

  // Peal PostTitle is non-nullable string: null (Make erase) -> ""; undefined -> omit.
  if (params.title === null) input.title = "";
  else if (typeof params.title === "string") input.title = params.title;

  const body = { input };
  if (str(params.commandId)) body.commandId = str(params.commandId);
  if (str(params.consistency)) body.consistency = str(params.consistency);
  return body;
}
