it("builds a complete CreatePostRequest with auto-generated IDs and media/altText conversion", function () {
  const res = buildCreatePostBody(
    "ws_123",
    {
      title: "Spring Launch",
      commandId: "cmd_1",
      consistency: "strong",
      parts: [
        {
          text: "Hello world",
          media: [
            { mediaId: "med_1", altText: "Hero banner" },
            { mediaId: "med_2", altText: "" },
          ],
        },
        {
          text: "Second part with no media",
        },
      ],
      targets: [
        {
          socialAccountId: "acc_ig_1",
          platform: "instagram",
          firstComment: "Link in bio!",
          options: {
            shareToFeed: false,
            thumbOffsetMs: 0,
            audioName: undefined,
            coverMediaId: null,
          },
        },
      ],
    },
    "abc-123"
  );

  assert.deepStrictEqual(res, {
    commandId: "cmd_1",
    consistency: "strong",
    input: {
      workspaceId: "ws_123",
      postId: "post_abc-123",
      idempotencyKey: "idem_abc-123",
      title: "Spring Launch",
      parts: [
        {
          text: "Hello world",
          mediaIds: ["med_1", "med_2"],
          altTextByMediaId: { med_1: "Hero banner" },
        },
        {
          text: "Second part with no media",
          mediaIds: [],
        },
      ],
      targets: [
        {
          targetId: "tgt_1",
          socialAccountId: "acc_ig_1",
          platform: "instagram",
          firstComment: "Link in bio!",
          options: {
            shareToFeed: false,
            thumbOffsetMs: 0,
            platform: "instagram",
          },
        },
      ],
    },
  });
});

it("respects explicit postId, idempotencyKey, targetId, mediaIds, and overrideParts", function () {
  const res = buildCreatePostBody(
    "ws_1",
    {
      postId: "custom_post_99",
      idempotencyKey: "idem_custom_99",
      parts: [{ text: "Default", mediaIds: ["med_a"] }],
      targets: [
        {
          targetId: "tgt_x",
          socialAccountId: "acc_x",
          platform: "x",
          overrideParts: [{ text: "Short X copy", media: [{ mediaId: "med_b", altText: "Chart" }] }],
          options: { platform: "x", madeWithAi: false, paidPartnership: true },
        },
      ],
    },
    "ignored"
  );

  assert.strictEqual(res.input.postId, "custom_post_99");
  assert.strictEqual(res.input.idempotencyKey, "idem_custom_99");
  assert.strictEqual("title" in res.input, false);
  assert.strictEqual("commandId" in res, false);
  assert.strictEqual("consistency" in res, false);
  assert.deepStrictEqual(res.input.targets[0], {
    targetId: "tgt_x",
    socialAccountId: "acc_x",
    platform: "x",
    options: { platform: "x", madeWithAi: false, paidPartnership: true },
    overrideParts: [
      {
        text: "Short X copy",
        mediaIds: ["med_b"],
        altTextByMediaId: { med_b: "Chart" },
      },
    ],
  });
});

it("omits empty options objects and handles null/undefined parameters safely", function () {
  const res = buildCreatePostBody("ws_1", {
    title: null,
    parts: [{ text: "", media: [] }],
    targets: [
      { socialAccountId: "acc_1", platform: "linkedin", options: { linkTitle: undefined, linkUrl: null } },
      { socialAccountId: "acc_2", platform: "bluesky", options: {} },
    ],
  }, "fb_1");

  assert.strictEqual("title" in res.input, false);
  assert.deepStrictEqual(res.input.parts, [{ text: "", mediaIds: [] }]);
  assert.deepStrictEqual(res.input.targets, [
    { targetId: "tgt_1", socialAccountId: "acc_1", platform: "linkedin" },
    { targetId: "tgt_2", socialAccountId: "acc_2", platform: "bluesky" },
  ]);

  const empty = buildCreatePostBody("ws_1", null, undefined);
  assert.strictEqual(empty.input.postId, "post_auto");
  assert.strictEqual(empty.input.idempotencyKey, "idem_auto");
  assert.deepStrictEqual(empty.input.parts, []);
  assert.deepStrictEqual(empty.input.targets, []);
});
