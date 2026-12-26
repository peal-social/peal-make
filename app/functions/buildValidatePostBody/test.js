it("builds an unwrapped ValidatePostRequest with zero forbidden keys", function () {
  const res = buildValidatePostBody({
    workspaceId: "ws_forbidden",
    postId: "post_forbidden",
    title: "Forbidden Title",
    idempotencyKey: "idem_forbidden",
    parts: [
      {
        text: "Validating this post",
        mediaIds: ["med_forbidden"],
        altTextByMediaId: { med_forbidden: "nope" },
        media: [
          {
            byteSize: 102400,
            contentType: "video/mp4",
            altText: "Demo clip",
            width: 1080,
            height: 1920,
            durationMs: 0,
            mediaId: "med_forbidden",
          },
        ],
      },
      {
        text: "Text-only part",
        media: [],
      },
    ],
    targets: [
      {
        platform: "instagram",
        socialAccountId: "acc_forbidden",
        firstComment: "forbidden",
        options: {
          shareToFeed: false,
          thumbOffsetMs: 0,
          audioName: undefined,
        },
      },
      {
        targetId: "tgt_custom",
        platform: "x",
      },
    ],
  });

  assert.deepStrictEqual(res, {
    parts: [
      {
        text: "Validating this post",
        media: [
          {
            byteSize: 102400,
            contentType: "video/mp4",
            altText: "Demo clip",
            width: 1080,
            height: 1920,
            durationMs: 0,
          },
        ],
      },
      {
        text: "Text-only part",
      },
    ],
    targets: [
      {
        targetId: "tgt_1",
        platform: "instagram",
        options: {
          shareToFeed: false,
          thumbOffsetMs: 0,
          platform: "instagram",
        },
      },
      {
        targetId: "tgt_custom",
        platform: "x",
      },
    ],
  });
  assert.strictEqual("workspaceId" in res, false);
  assert.strictEqual("postId" in res, false);
  assert.strictEqual("title" in res, false);
  assert.strictEqual("idempotencyKey" in res, false);
  assert.strictEqual("socialAccountId" in res.targets[0], false);
  assert.strictEqual("mediaIds" in res.parts[0], false);
});

it("handles empty, null, and undefined inputs safely", function () {
  assert.deepStrictEqual(buildValidatePostBody(null), { parts: [], targets: [] });
  assert.deepStrictEqual(buildValidatePostBody(undefined), { parts: [], targets: [] });
  assert.deepStrictEqual(buildValidatePostBody({ parts: [{ text: "" }], targets: [{ platform: "threads", options: {} }] }), {
    parts: [{ text: "" }],
    targets: [{ targetId: "tgt_1", platform: "threads" }],
  });
});
