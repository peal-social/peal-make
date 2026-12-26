function prepareWebhookEvent(
  headers,
  body,
  domainEvents,
  selectedEvents,
  includeSynthetic,
  nowIso
) {
  if (headers === null || typeof headers !== "object" || Array.isArray(headers)) {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  if (typeof body.type !== "string" || body.type.trim() === "") {
    return null;
  }

  function getHeader(name) {
    const target = name.toLowerCase();
    const keys = Object.keys(headers);
    for (let i = 0; i < keys.length; i += 1) {
      if (keys[i].toLowerCase() === target) {
        const val = headers[keys[i]];
        if (Array.isArray(val)) return val.length > 0 ? val[0] : undefined;
        return val;
      }
    }
    return undefined;
  }

  const rawId = getHeader("webhook-id");
  const rawTs = getHeader("webhook-timestamp");
  const rawSig = getHeader("webhook-signature");

  const webhookId = typeof rawId === "string" ? rawId.trim() : "";
  if (webhookId === "") return null;

  let tsSec = NaN;
  if (typeof rawTs === "number" && Number.isSafeInteger(rawTs) && rawTs >= 0) {
    tsSec = rawTs;
  } else if (typeof rawTs === "string") {
    const trimmedTs = rawTs.trim();
    if (/^\d+$/.test(trimmedTs)) {
      const parsedTs = Number(trimmedTs);
      if (Number.isSafeInteger(parsedTs)) tsSec = parsedTs;
    }
  }
  if (!Number.isSafeInteger(tsSec)) return null;

  if (nowIso !== undefined && nowIso !== null && nowIso !== "") {
    let nowMs = NaN;
    if (
      nowIso instanceof Date ||
      (typeof nowIso === "object" && nowIso !== null && typeof nowIso.getTime === "function")
    ) {
      nowMs = nowIso.getTime();
    } else if (typeof nowIso === "number" && Number.isFinite(nowIso)) {
      nowMs = nowIso < 1e12 ? nowIso * 1000 : nowIso;
    } else if (typeof nowIso === "string") {
      nowMs = Date.parse(nowIso);
    }
    if (!Number.isFinite(nowMs)) return null;
    const nowSec = Math.floor(nowMs / 1000);
    if (Math.abs(nowSec - tsSec) > 300) return null;
  }

  const sigStr = typeof rawSig === "string" ? rawSig.trim() : "";
  if (sigStr === "") return null;
  const sigParts = sigStr.split(/\s+/);
  let hasValidSig = false;
  for (let i = 0; i < sigParts.length; i += 1) {
    if (/^v1,[A-Za-z0-9+/=]+$/.test(sigParts[i])) {
      hasValidSig = true;
      break;
    }
  }
  if (!hasValidSig) return null;

  const eventType = body.type.trim();
  const data =
    body.data !== null && typeof body.data === "object" && !Array.isArray(body.data)
      ? body.data
      : {};
  const isSynthetic = data.synthetic === true;
  if (isSynthetic && includeSynthetic !== true) {
    return null;
  }

  function normalizeEventList(list) {
    if (typeof list === "string") {
      const s = list.trim();
      return s === "" ? [] : [s];
    }
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      if (typeof list[i] === "string" && list[i].trim() !== "") {
        out.push(list[i].trim());
      }
    }
    return out;
  }

  const allowedDomain = normalizeEventList(domainEvents);
  if (allowedDomain.length > 0 && allowedDomain.indexOf(eventType) === -1) {
    return null;
  }

  const allowedSelected = normalizeEventList(selectedEvents);
  if (allowedSelected.length > 0 && allowedSelected.indexOf(eventType) === -1) {
    return null;
  }

  let eventId = webhookId;
  if (typeof body.event_id === "string" && body.event_id.trim() !== "") {
    eventId = body.event_id.trim();
  } else if (typeof body.eventId === "string" && body.eventId.trim() !== "") {
    eventId = body.eventId.trim();
  }

  const timestamp = body.timestamp !== undefined ? body.timestamp : null;
  let occurredAt = null;
  if (typeof body.occurredAt === "string" && body.occurredAt.trim() !== "") {
    occurredAt = body.occurredAt.trim();
  } else if (typeof body.timestamp === "number" && Number.isFinite(body.timestamp)) {
    occurredAt = new Date(body.timestamp * 1000).toISOString();
  }

  const workspaceId =
    typeof data.workspaceId === "string" && data.workspaceId.trim() !== ""
      ? data.workspaceId.trim()
      : null;

  return {
    webhookId: webhookId,
    eventId: eventId,
    type: eventType,
    timestamp: timestamp,
    occurredAt: occurredAt,
    workspaceId: workspaceId,
    synthetic: isSynthetic,
    data: data,
  };
}
