function formatPealError(statusCode, body) {
  const redact = (t) =>
    String(t)
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
      .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
      .replace(/peal_sk_[A-Za-z0-9_-]+/g, "peal_sk_[REDACTED]");

  const clean = (v) =>
    typeof v === "string"
      ? redact(v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      : "";

  const humanize = (tag) => {
    const s = String(tag)
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .trim()
      .toLowerCase();
    return s ? s[0].toUpperCase() + s.slice(1) : "Request rejected";
  };

  const fmt = (message, codeOrTag, hint) => {
    let prefix = "";
    if (typeof statusCode === "number" && Number.isFinite(statusCode) && statusCode > 0) {
      prefix = `[${Math.trunc(statusCode)}] `;
    } else if (typeof statusCode === "string" && /^\d+$/.test(statusCode.trim())) {
      const n = Number(statusCode.trim());
      if (Number.isFinite(n) && n > 0) prefix = `[${n}] `;
    }
    const msg = clean(message) || "Request failed";
    const code = clean(codeOrTag);
    const h = clean(hint);
    let out = prefix + msg;
    if (code && code !== msg && !msg.includes(`(${code})`)) out += ` (${code})`;
    if (h) out += (out.endsWith(".") ? " Hint: " : ". Hint: ") + h;
    return out.length > 500 ? out.slice(0, 497) + "..." : out;
  };

  let p = body;
  if (typeof p === "string") {
    const t = p.trim();
    if (t.startsWith("{") && t.endsWith("}")) {
      try {
        const obj = JSON.parse(t);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) p = obj;
      } catch (e) {}
    }
  }

  if (p && typeof p === "object" && !Array.isArray(p)) {
    const hint = clean(p.hint);
    // 1. REST envelope: { _tag?, error: { code, message, hint? } }
    if (p.error && typeof p.error === "object" && !Array.isArray(p.error)) {
      const e = p.error;
      return fmt(clean(e.message) || clean(e.code), clean(e.code) || clean(p._tag), clean(e.hint));
    }
    // 4. DomainSyncError: { error: "DomainSyncError", reason, commandName? }
    if (p.error === "DomainSyncError") {
      const reason = clean(p.reason);
      const cmd = clean(p.commandName);
      const msg = cmd && reason ? `${cmd}: ${reason}` : reason || (cmd ? `Domain sync failed for ${cmd}` : "Domain sync error");
      return fmt(msg, "DomainSyncError", hint);
    }
    // 2. Domain rejection: { _tag, reason?, action?, message? }
    if (typeof p._tag === "string" && p._tag.trim()) {
      const tag = p._tag.trim();
      const reason = clean(p.reason);
      const action = clean(p.action);
      const msg =
        tag === "HumanSessionRequired"
          ? action ? `Human session required to ${action}` : "Human session required"
          : reason || clean(p.message) || (action ? `${humanize(tag)}: ${action}` : humanize(tag));
      return fmt(msg, tag, hint);
    }
    // 3. Rate limiter / server busy: { code, error: string }
    if (typeof p.error === "string" && p.error.trim() && p.code != null && String(p.code).trim()) {
      return fmt(p.error, String(p.code), hint);
    }
    // 5. OAuth / Enterprise: { error_description?, error? }
    if (typeof p.error_description === "string" && p.error_description.trim()) {
      return fmt(p.error_description, typeof p.error === "string" ? p.error : "", hint);
    }
    if (typeof p.error === "string" && p.error.trim()) return fmt(p.error, "", hint);
    if (typeof p.message === "string" && p.message.trim()) {
      return fmt(p.message, p.code != null ? String(p.code) : "", hint);
    }
    return fmt("Request failed", "", "");
  }

  return fmt(typeof p === "string" ? clean(p) : "", "", "");
}
