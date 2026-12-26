function mapEntriesToList(record, idField, filters, sortField, sortDir) {
  if (record == null || typeof record !== "object" || Array.isArray(record)) return [];

  const keyField = typeof idField === "string" && idField.trim() ? idField.trim() : "id";

  const getPath = (obj, pathStr) => {
    if (obj == null || typeof obj !== "object") return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, pathStr)) return obj[pathStr];
    let cur = obj;
    for (const seg of pathStr.split(".")) {
      if (cur == null || typeof cur !== "object") return undefined;
      cur = cur[seg];
    }
    return cur;
  };

  const hasQuery = (val, needle) => {
    if (val == null) return false;
    if (typeof val === "string") return val.toLowerCase().includes(needle);
    if (typeof val === "number" || typeof val === "boolean") {
      return String(val).toLowerCase().includes(needle);
    }
    if (Array.isArray(val)) return val.some((x) => hasQuery(x, needle));
    if (typeof val === "object") return Object.values(val).some((x) => hasQuery(x, needle));
    return false;
  };

  let items = Object.keys(record).map((key) => {
    const val = record[key];
    if (val !== null && typeof val === "object" && !Array.isArray(val)) {
      return Object.assign({}, val, { [keyField]: key });
    }
    return { [keyField]: key, role: val };
  });

  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    const entries = Object.entries(filters);
    items = items.filter((item) => {
      for (const [fk, fv] of entries) {
        if (fv === undefined || fv === null || fv === "") continue;
        if (fk === "_query") {
          const q = String(fv).trim().toLowerCase();
          if (q && !hasQuery(item, q)) return false;
          continue;
        }
        const iv = getPath(item, fk);
        if (Array.isArray(fv)) {
          if (fv.length === 0) continue;
          if (Array.isArray(iv) ? !fv.some((x) => iv.includes(x)) : !fv.includes(iv)) return false;
        } else if (Array.isArray(iv)) {
          if (!iv.includes(fv)) return false;
        } else if (iv !== fv) {
          return false;
        }
      }
      return true;
    });
  }

  const sf = typeof sortField === "string" && sortField.trim() ? sortField.trim() : "";
  if (sf) {
    const dir = sortDir === "desc" ? -1 : 1;
    const iso = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})/;
    const tie = (a, b) => {
      const ka = String(a[keyField]);
      const kb = String(b[keyField]);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    };
    items.sort((a, b) => {
      const va = getPath(a, sf);
      const vb = getPath(b, sf);
      if (va == null && vb == null) return tie(a, b);
      if (va == null) return 1;
      if (vb == null) return -1;

      let cmp = 0;
      if (typeof va === "number" && typeof vb === "number") {
        cmp = va < vb ? -1 : va > vb ? 1 : 0;
      } else if (typeof va === "boolean" && typeof vb === "boolean") {
        cmp = (va ? 1 : 0) - (vb ? 1 : 0);
      } else if (typeof va === "string" && typeof vb === "string") {
        const ta = iso.test(va) && iso.test(vb) ? Date.parse(va) : NaN;
        const tb = Number.isFinite(ta) ? Date.parse(vb) : NaN;
        cmp = Number.isFinite(ta) && Number.isFinite(tb)
          ? (ta < tb ? -1 : ta > tb ? 1 : 0)
          : (va < vb ? -1 : va > vb ? 1 : 0);
      } else {
        const sa = String(va);
        const sb = String(vb);
        cmp = sa < sb ? -1 : sa > sb ? 1 : 0;
      }
      return cmp !== 0 ? cmp * dir : tie(a, b);
    });
  }

  return items;
}
