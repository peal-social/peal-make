it("merges organicAccounts, organicPosts, and paidAds sorted ascending by deltaSeq without blending", function () {
  const delta = {
    cursor: "0",
    hasMore: false,
    nextCursor: "12",
    paidAdsIncluded: true,
    strictSeparationInvariant: "organic_and_paid_never_blended",
    organicAccounts: [
      {
        deltaSeq: 12,
        syncedAt: "2026-06-01T10:02:00.000Z",
        scope: "organic",
        connectionId: "conn_1",
        followersCount: 0,
        followersDelta: null,
        impressions: null,
        isFinalized: false,
        organizationId: "ws_1",
        platform: "instagram",
        profileId: null,
        profileViews: 0,
        reach: null,
        snapshotDate: "2026-06-01",
        views: null,
        websiteClicks: 0,
      },
    ],
    organicPosts: [
      {
        deltaSeq: 0,
        syncedAt: "2026-06-01T10:00:00.000Z",
        scope: "organic",
        connectionId: "conn_1",
        platform: "x",
        platformPostId: "x_1",
        postId: "post_1",
        profileId: null,
        granularity: "day",
        snapshotDate: "2026-06-01",
        isFinalized: true,
        organizationId: "ws_1",
        impressions: 0,
        reach: null,
        views: null,
        likes: 0,
        comments: null,
        shares: 0,
        saves: null,
        clicks: 0,
        quotes: null,
        watchTimeMs: null,
        avgWatchTimeMs: null,
        completionRate: null,
      },
    ],
    paidAds: [
      {
        deltaSeq: 5,
        syncedAt: "2026-06-01T10:01:00.000Z",
        scope: "paid",
        adAccountId: "ad_1",
        adId: null,
        adSetId: null,
        attributionWindow: "7d_click",
        campaignId: "cmp_1",
        clicks: 0,
        conversionAction: "purchase",
        conversionValueMinorUnits: null,
        conversions: 0,
        cpcMinorUnits: null,
        cpmMinorUnits: 0,
        ctr: null,
        currency: "USD",
        day: "2026-06-01",
        impressions: 100,
        isFinalized: false,
        linkedPostId: null,
        nativeBoostPostRef: null,
        network: "meta",
        organizationId: "ws_1",
        profileId: null,
        reach: null,
        roas: null,
        spendMinorUnits: 0,
      },
    ],
  };

  const out = flattenAnalyticsDelta(delta);
  assert.strictEqual(out.length, 3);
  assert.deepStrictEqual(
    out.map(function (x) { return [x.deltaSeq, x.kind]; }),
    [
      [0, "organicPost"],
      [5, "paidAd"],
      [12, "organicAccount"],
    ]
  );

  // Strict separation: only matching slot is populated
  assert.strictEqual(out[0].organicAccount, null);
  assert.strictEqual(out[0].paidAd, null);
  assert.strictEqual(out[0].organicPost.impressions, 0);
  assert.strictEqual(out[0].organicPost.reach, null);

  assert.strictEqual(out[1].organicAccount, null);
  assert.strictEqual(out[1].organicPost, null);
  assert.strictEqual(out[1].paidAd.spendMinorUnits, 0);
  assert.strictEqual(out[1].paidAd.roas, null);

  assert.strictEqual(out[2].organicPost, null);
  assert.strictEqual(out[2].paidAd, null);
  assert.strictEqual(out[2].organicAccount.followersCount, 0);
  assert.strictEqual(out[2].organicAccount.followersDelta, null);
});

it("unwraps { data: AnalyticsDeltaPage } envelope and sorts missing deltaSeq last", function () {
  const wrapped = {
    data: {
      organicAccounts: [{ syncedAt: "2026-06-01T10:00:00.000Z", followersCount: 10 }],
      organicPosts: [{ deltaSeq: 2, syncedAt: "2026-06-01T10:01:00.000Z", likes: 3 }],
      paidAds: [],
    },
  };
  const out = flattenAnalyticsDelta(wrapped);
  assert.deepStrictEqual(
    out.map(function (x) { return [x.deltaSeq, x.kind]; }),
    [
      [2, "organicPost"],
      [null, "organicAccount"],
    ]
  );
});

it("handles null, undefined, empty arrays, and non-object inputs", function () {
  assert.deepStrictEqual(flattenAnalyticsDelta(null), []);
  assert.deepStrictEqual(flattenAnalyticsDelta(undefined), []);
  assert.deepStrictEqual(flattenAnalyticsDelta({}), []);
  assert.deepStrictEqual(flattenAnalyticsDelta({ organicAccounts: [], organicPosts: [], paidAds: [] }), []);
  assert.deepStrictEqual(flattenAnalyticsDelta([]), []);
  assert.deepStrictEqual(flattenAnalyticsDelta(0), []);
  assert.deepStrictEqual(flattenAnalyticsDelta(false), []);
});
