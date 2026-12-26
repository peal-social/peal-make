it("converts Make key-value array into a plain string metadata object preserving empty, 0, and false values", function () {
  const out = buildProfileMetadata([
    { key: "  tier  ", value: "enterprise" },
    { key: "emptyVal", value: "" },
    { key: "zeroStr", value: "0" },
    { key: "falseStr", value: "false" },
    { key: "zeroNum", value: 0 },
    { key: "falseBool", value: false },
    { key: "", value: "skipped" },
    { key: "   ", value: "also skipped" },
    { key: "__proto__", value: "blocked" },
  ]);

  assert.deepStrictEqual(out, {
    tier: "enterprise",
    emptyVal: "",
    zeroStr: "0",
    falseStr: "false",
    zeroNum: "0",
    falseBool: "false",
  });
});

it("returns {} for null and [] (Make erase pill on array parameters) and undefined for undefined or blank-only arrays", function () {
  assert.deepStrictEqual(buildProfileMetadata(null), {});
  assert.deepStrictEqual(buildProfileMetadata([]), {});
  assert.strictEqual(buildProfileMetadata(undefined), undefined);
  assert.strictEqual(buildProfileMetadata([{ key: "   ", value: "x" }, null]), undefined);
});

it("handles plain object inputs and null/undefined entry values cleanly", function () {
  assert.deepStrictEqual(
    buildProfileMetadata({ " region ": "eu", count: 0, active: false, empty: null }),
    { region: "eu", count: "0", active: "false", empty: "" }
  );
  assert.strictEqual(buildProfileMetadata({}), undefined);
});
