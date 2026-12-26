it("converts WorkspacePosts map to sorted array with injected id field", function () {
  const posts = {
    post_b: { title: "Second", status: "scheduled", scheduledAt: "2026-05-02T10:00:00.000Z", revision: 1 },
    post_a: { title: "First", status: "draft", scheduledAt: null, revision: 0 },
    post_c: { title: "Third", status: "scheduled", scheduledAt: "2026-05-01T08:00:00.000Z", revision: 2 },
  };
  const result = mapEntriesToList(posts, "postId", null, "scheduledAt", "desc");
  assert.deepStrictEqual(
    result.map(function (r) { return r.postId; }),
    ["post_b", "post_c", "post_a"]
  );
  assert.strictEqual(result[2].scheduledAt, null);
});

it("handles primitive values such as WorkspaceMembers.members", function () {
  const members = {
    usr_2: "editor",
    usr_1: "owner",
    usr_3: "approver",
  };
  const result = mapEntriesToList(members, "userId", { role: "owner" }, "userId", "asc");
  assert.deepStrictEqual(result, [{ userId: "usr_1", role: "owner" }]);
});

it("preserves 0 and false as valid filter values while ignoring null, undefined, and empty string", function () {
  const map = {
    a: { revision: 0, enabled: false, status: "draft" },
    b: { revision: 1, enabled: true, status: "draft" },
    c: { revision: 0, enabled: true, status: "published" },
  };
  const zeroFilter = mapEntriesToList(map, "id", { revision: 0, status: "", ignored: undefined, nil: null }, "id", "asc");
  assert.deepStrictEqual(
    zeroFilter.map(function (r) { return r.id; }),
    ["a", "c"]
  );

  const falseFilter = mapEntriesToList(map, "id", { enabled: false }, "id", "asc");
  assert.deepStrictEqual(
    falseFilter.map(function (r) { return r.id; }),
    ["a"]
  );
});

it("supports case-insensitive _query substring search and array membership filters", function () {
  const webhooks = {
    wh_1: { url: "https://hooks.example.com/alpha", events: ["post.published", "post.failed"] },
    wh_2: { url: "https://hooks.example.com/beta", events: ["ad_change.proposed"] },
  };
  const byQuery = mapEntriesToList(webhooks, "endpointId", { _query: "ALPHA" }, "endpointId", "asc");
  assert.deepStrictEqual(byQuery.map(function (r) { return r.endpointId; }), ["wh_1"]);

  const byEvent = mapEntriesToList(webhooks, "endpointId", { events: "post.failed" }, "endpointId", "asc");
  assert.deepStrictEqual(byEvent.map(function (r) { return r.endpointId; }), ["wh_1"]);
});

it("sorts numbers, ISO timestamps with offsets, and puts nulls last in both asc and desc", function () {
  const map = {
    n1: { count: 10, at: "2026-05-01T12:00:00+02:00" },
    n2: { count: 0, at: "2026-05-01T11:00:00Z" },
    n3: { count: null, at: null },
  };
  const ascNum = mapEntriesToList(map, "id", null, "count", "asc");
  assert.deepStrictEqual(ascNum.map(function (r) { return r.id; }), ["n2", "n1", "n3"]);

  const descNum = mapEntriesToList(map, "id", null, "count", "desc");
  assert.deepStrictEqual(descNum.map(function (r) { return r.id; }), ["n1", "n2", "n3"]);

  // 12:00+02:00 == 10:00Z < 11:00Z
  const ascDate = mapEntriesToList(map, "id", null, "at", "asc");
  assert.deepStrictEqual(ascDate.map(function (r) { return r.id; }), ["n1", "n2", "n3"]);
});

it("returns empty array for null, undefined, empty object, arrays, and primitives", function () {
  assert.deepStrictEqual(mapEntriesToList(null, "id"), []);
  assert.deepStrictEqual(mapEntriesToList(undefined, "id"), []);
  assert.deepStrictEqual(mapEntriesToList({}, "id"), []);
  assert.deepStrictEqual(mapEntriesToList([], "id"), []);
  assert.deepStrictEqual(mapEntriesToList("not-an-object", "id"), []);
  assert.deepStrictEqual(mapEntriesToList(0, "id"), []);
  assert.deepStrictEqual(mapEntriesToList(false, "id"), []);
});

it("supports nested dot-path filters such as ceiling.currency", function () {
  const accounts = {
    ad_1: { displayName: "US Ads", ceiling: { currency: "USD" } },
    ad_2: { displayName: "EU Ads", ceiling: { currency: "EUR" } },
  };
  const res = mapEntriesToList(accounts, "adAccountId", { "ceiling.currency": "EUR" }, "adAccountId", "asc");
  assert.deepStrictEqual(res.map(function (r) { return r.adAccountId; }), ["ad_2"]);
});
