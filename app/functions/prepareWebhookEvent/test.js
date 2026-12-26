it("normalizes a valid Standard Webhooks delivery with case-insensitive headers", function () {
  const nowIso = "2026-06-01T12:00:00.000Z";
  const ts = Math.floor(Date.parse(nowIso) / 1000) - 120;
  const res = prepareWebhookEvent(
    {
      "Webhook-Id": "msg_01",
      "WEBHOOK-TIMESTAMP": String(ts),
      "Webhook-Signature": "v1,dGVzdHNpZw==",
    },
    {
      event_id: "evt_01",
      type: "post.published",
      timestamp: ts,
      data: { workspaceId: "ws_1", postId: "post_1", synthetic: false },
    },
    ["post.scheduled", "post.published"],
    ["post.published"],
    false,
    nowIso
  );

  assert.deepStrictEqual(res, {
    webhookId: "msg_01",
    eventId: "evt_01",
    type: "post.published",
    timestamp: ts,
    occurredAt: new Date(ts * 1000).toISOString(),
    workspaceId: "ws_1",
    synthetic: false,
    data: { workspaceId: "ws_1", postId: "post_1", synthetic: false },
  });
});

it("accepts space-separated rotated signatures and exact +-300s timestamp boundary", function () {
  const nowIso = "2026-06-01T12:00:00.000Z";
  const nowSec = Math.floor(Date.parse(nowIso) / 1000);

  const exactPast = prepareWebhookEvent(
    {
      "webhook-id": "msg_past",
      "webhook-timestamp": String(nowSec - 300),
      "webhook-signature": "v0,old v1,YWJjMTIz+/==",
    },
    { type: "post.finished", timestamp: 0, data: {} },
    [],
    [],
    false,
    nowIso
  );
  assert.strictEqual(exactPast.webhookId, "msg_past");
  assert.strictEqual(exactPast.eventId, "msg_past");
  assert.strictEqual(exactPast.timestamp, 0);
  assert.strictEqual(exactPast.occurredAt, "1970-01-01T00:00:00.000Z");
  assert.strictEqual(exactPast.workspaceId, null);

  const exactFuture = prepareWebhookEvent(
    {
      "webhook-id": "msg_future",
      "webhook-timestamp": String(nowSec + 300),
      "webhook-signature": "v1,YWJj",
    },
    { eventId: "evt_camel", type: "post.finished", occurredAt: "2026-06-01T12:05:00.000Z", data: { workspaceId: "ws_2" } },
    null,
    null,
    false,
    nowIso
  );
  assert.strictEqual(exactFuture.eventId, "evt_camel");
  assert.strictEqual(exactFuture.occurredAt, "2026-06-01T12:05:00.000Z");
  assert.strictEqual(exactFuture.timestamp, null);
});

it("rejects stale, future-skewed, missing, or malformed webhook headers", function () {
  const nowIso = "2026-06-01T12:00:00.000Z";
  const nowSec = Math.floor(Date.parse(nowIso) / 1000);
  const body = { type: "post.published", timestamp: nowSec, data: { workspaceId: "ws_1" } };

  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": String(nowSec - 301), "webhook-signature": "v1,abc=" }, body, [], [], false, nowIso),
    null
  );
  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": String(nowSec + 301), "webhook-signature": "v1,abc=" }, body, [], [], false, nowIso),
    null
  );
  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "", "webhook-timestamp": String(nowSec), "webhook-signature": "v1,abc=" }, body, [], [], false, nowIso),
    null
  );
  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": "123.45", "webhook-signature": "v1,abc=" }, body, [], [], false, nowIso),
    null
  );
  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": String(nowSec), "webhook-signature": "v2,abc=" }, body, [], [], false, nowIso),
    null
  );
  assert.strictEqual(
    prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": String(nowSec), "webhook-signature": "v1," }, body, [], [], false, nowIso),
    null
  );
});

it("filters synthetic test events and enforces domainEvents and selectedEvents", function () {
  const headers = { "webhook-id": "m_syn", "webhook-timestamp": "1780315200", "webhook-signature": "v1,YWJj" };
  const syntheticBody = { type: "post.published", timestamp: 1780315200, data: { workspaceId: "ws_1", synthetic: true } };

  assert.strictEqual(prepareWebhookEvent(headers, syntheticBody, ["post.published"], [], false, null), null);
  assert.strictEqual(prepareWebhookEvent(headers, syntheticBody, ["post.published"], [], undefined, null), null);

  const allowedSyn = prepareWebhookEvent(headers, syntheticBody, ["post.published"], [], true, null);
  assert.strictEqual(allowedSyn.synthetic, true);

  assert.strictEqual(prepareWebhookEvent(headers, syntheticBody, ["ad_change.proposed"], [], true, null), null);
  assert.strictEqual(prepareWebhookEvent(headers, syntheticBody, ["post.published"], ["post.failed"], true, null), null);
});

it("returns null on null, undefined, empty, or non-object headers and bodies", function () {
  assert.strictEqual(prepareWebhookEvent(null, { type: "post.published" }), null);
  assert.strictEqual(prepareWebhookEvent(undefined, undefined), null);
  assert.strictEqual(prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": "1700000000", "webhook-signature": "v1,abc" }, null), null);
  assert.strictEqual(prepareWebhookEvent({ "webhook-id": "m1", "webhook-timestamp": "1700000000", "webhook-signature": "v1,abc" }, { type: "" }), null);
});

it("accepts Date instances and cross-realm Date-like objects for now", function () {
  const nowDate = new Date("2026-06-01T12:00:00.000Z");
  const nowSec = Math.floor(nowDate.getTime() / 1000);
  const headers = {
    "webhook-id": "msg_date",
    "webhook-timestamp": String(nowSec - 30),
    "webhook-signature": "v1,dGVzdHNpZw==",
  };
  const body = { type: "post.published", timestamp: nowSec - 30, data: { workspaceId: "ws_1" } };

  const fromDate = prepareWebhookEvent(headers, body, ["post.published"], [], false, nowDate);
  assert.strictEqual(fromDate.webhookId, "msg_date");

  const dateLike = { getTime: function () { return nowDate.getTime(); } };
  const fromDateLike = prepareWebhookEvent(headers, body, ["post.published"], [], false, dateLike);
  assert.strictEqual(fromDateLike.webhookId, "msg_date");

  const staleDateLike = { getTime: function () { return (nowSec + 600) * 1000; } };
  assert.strictEqual(prepareWebhookEvent(headers, body, ["post.published"], [], false, staleDateLike), null);
});
