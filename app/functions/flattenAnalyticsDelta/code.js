function flattenAnalyticsDelta(delta) {
  if (delta === null || typeof delta !== "object" || Array.isArray(delta)) {
    return [];
  }

  const page =
    delta.data !== null &&
    typeof delta.data === "object" &&
    !Array.isArray(delta.data) &&
    !Array.isArray(delta.organicAccounts) &&
    !Array.isArray(delta.organicPosts) &&
    !Array.isArray(delta.paidAds)
      ? delta.data
      : delta;

  const entries = [];
  let order = 0;

  function pushGroup(list, kind, rank) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const seq =
        typeof item.deltaSeq === "number" && Number.isFinite(item.deltaSeq)
          ? item.deltaSeq
          : null;
      const syncedAt = typeof item.syncedAt === "string" ? item.syncedAt : null;

      entries.push({
        _rank: rank,
        _order: order,
        bundle: {
          deltaSeq: seq,
          kind: kind,
          syncedAt: syncedAt,
          organicAccount: kind === "organicAccount" ? item : null,
          organicPost: kind === "organicPost" ? item : null,
          paidAd: kind === "paidAd" ? item : null,
        },
      });
      order += 1;
    }
  }

  pushGroup(page.organicAccounts, "organicAccount", 0);
  pushGroup(page.organicPosts, "organicPost", 1);
  pushGroup(page.paidAds, "paidAd", 2);

  entries.sort(function (a, b) {
    const sa = a.bundle.deltaSeq;
    const sb = b.bundle.deltaSeq;
    const aNull = sa === null;
    const bNull = sb === null;

    if (aNull && !bNull) return 1;
    if (!aNull && bNull) return -1;
    if (!aNull && !bNull && sa !== sb) return sa - sb;

    const ta = a.bundle.syncedAt;
    const tb = b.bundle.syncedAt;
    if (ta !== tb) {
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta < tb ? -1 : 1;
    }

    if (a._rank !== b._rank) return a._rank - b._rank;
    return a._order - b._order;
  });

  const result = [];
  for (let i = 0; i < entries.length; i += 1) {
    result.push(entries[i].bundle);
  }
  return result;
}
