it("merges existing post while stripping read-only target fields and omitting idempotencyKey", function () {
  const existingPost = {
    title: "Old Title",
    status: "scheduled",
    revision: 2,
    parts: [
      { text: "Original text", mediaIds: ["med_1"], altTextByMediaId: { med_1: "Logo" } },
    ],
    targets: [
      {
        targetId: "tgt_1",
        socialAccountId: "acc_1",
        platform: "tiktok",
        status: "failed",
        permalink: "https://example.com/p/1",
        failureReason: "Timeout",
        liveVerification: { verified: false },
        options: { platform: "tiktok", disableComment: false, photoCoverIndex: 0 },
      },
    ],
  };

  const res = mergePostForUpdate(existingPost, "ws_123", {
    postId: "post_1",
    idempotencyKey: "should_never_be_included",
    commandId: "cmd_upd_1",
    consistency: "strong",
  });

  assert.deepStrictEqual(res, {
    commandId: "cmd_upd_1",
    consistency: "strong",
    input: {
      workspaceId: "ws_123",
      postId: "post_1",
      parts: [
        { text: "Original text", mediaIds: ["med_1"], altTextByMediaId: { med_1: "Logo" } },
      ],
      targets: [
        {
          targetId: "tgt_1",
          socialAccountId: "acc_1",
          platform: "tiktok",
          options: { platform: "tiktok", disableComment: false, photoCoverIndex: 0 },
        },
      ],
    },
  });
  assert.strictEqual("idempotencyKey" in res.input, false);
  assert.strictEqual("title" in res.input, false);
  assert.strictEqual("status" in res.input.targets[0], false);
  assert.strictEqual("permalink" in res.input.targets[0], false);
  assert.strictEqual("failureReason" in res.input.targets[0], false);
  assert.strictEqual("liveVerification" in res.input.targets[0], false);
});

it("maps Make erase pill (title === null) to empty string, omits title when undefined, and passes string title", function () {
  const existing = {
    parts: [{ text: "Keep me", mediaIds: [] }],
    targets: [{ targetId: "tgt_1", socialAccountId: "acc_1", platform: "x", status: "pending" }],
  };

  const erased = mergePostForUpdate(existing, "ws_1", { postId: "p1", title: null });
  assert.strictEqual(erased.input.title, "");

  const omitted = mergePostForUpdate(existing, "ws_1", { postId: "p1", title: undefined });
  assert.strictEqual("title" in omitted.input, false);

  const renamed = mergePostForUpdate(existing, "ws_1", { postId: "p1", title: "New Title" });
  assert.strictEqual(renamed.input.title, "New Title");
});

it("replaces parts or targets when provided in parameters while keeping the other from existingPost", function () {
  const existing = {
    parts: [{ text: "Old", mediaIds: [] }],
    targets: [{ targetId: "tgt_old", socialAccountId: "acc_old", platform: "linkedin", status: "pending" }],
  };

  const updatedPartsOnly = mergePostForUpdate(existing, "ws_1", {
    postId: "p1",
    parts: [{ text: "New copy", media: [{ mediaId: "med_9", altText: "New alt" }] }],
  });
  assert.deepStrictEqual(updatedPartsOnly.input.parts, [
    { text: "New copy", mediaIds: ["med_9"], altTextByMediaId: { med_9: "New alt" } },
  ]);
  assert.deepStrictEqual(updatedPartsOnly.input.targets, [
    { targetId: "tgt_old", socialAccountId: "acc_old", platform: "linkedin" },
  ]);

  const updatedTargetsOnly = mergePostForUpdate(existing, "ws_1", {
    postId: "p1",
    parts: [],
    targets: [{ socialAccountId: "acc_new", platform: "bluesky", options: { disableQuotes: false } }],
  });
  assert.deepStrictEqual(updatedTargetsOnly.input.parts, [{ text: "Old", mediaIds: [] }]);
  assert.deepStrictEqual(updatedTargetsOnly.input.targets, [
    {
      targetId: "tgt_1",
      socialAccountId: "acc_new",
      platform: "bluesky",
      options: { disableQuotes: false, platform: "bluesky" },
    },
  ]);
});

it("handles null or undefined existingPost and parameters gracefully", function () {
  const res = mergePostForUpdate(null, "ws_1", undefined);
  assert.deepStrictEqual(res, {
    input: {
      workspaceId: "ws_1",
      postId: "",
      parts: [],
      targets: [],
    },
  });
});
