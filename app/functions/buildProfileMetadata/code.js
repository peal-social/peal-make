function buildProfileMetadata(entries) {
  if (entries === undefined) return undefined;
  if (entries === null) return {};

  const out = {};
  let count = 0;

  function setEntry(rawKey, rawVal) {
    if (typeof rawKey !== "string") return;
    const k = rawKey.trim();
    if (k === "" || k === "__proto__" || k === "constructor" || k === "prototype") return;

    let valStr;
    if (rawVal === undefined || rawVal === null) {
      valStr = "";
    } else if (typeof rawVal === "string") {
      valStr = rawVal;
    } else if (typeof rawVal === "number" || typeof rawVal === "boolean") {
      valStr = String(rawVal);
    } else {
      valStr = JSON.stringify(rawVal);
    }

    if (!Object.prototype.hasOwnProperty.call(out, k)) {
      count += 1;
    }
    out[k] = valStr;
  }

  if (Array.isArray(entries)) {
    if (entries.length === 0) return {};
    for (let i = 0; i < entries.length; i += 1) {
      const item = entries[i];
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      setEntry(item.key, item.value);
    }
    return count > 0 ? out : undefined;
  }

  if (typeof entries === "object") {
    const keys = Object.keys(entries);
    for (let i = 0; i < keys.length; i += 1) {
      setEntry(keys[i], entries[keys[i]]);
    }
    return count > 0 ? out : undefined;
  }

  return undefined;
}
