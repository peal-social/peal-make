it("formats REST error envelope with code, message, and hint", function () {
  const out = formatPealError(403, {
    _tag: "ApiForbiddenError",
    error: {
      code: "FORBIDDEN_SCOPE",
      message: "Missing required scope workspace:read",
      hint: "Generate an API key with workspace:read enabled.",
      retryable: false,
    },
  });
  assert.strictEqual(
    out,
    "[403] Missing required scope workspace:read (FORBIDDEN_SCOPE). Hint: Generate an API key with workspace:read enabled."
  );
});

it("formats REST error envelope without hint and avoids double periods", function () {
  const noHint = formatPealError(400, {
    error: { code: "INVALID_REQUEST", message: "Invalid payload" },
  });
  assert.strictEqual(noHint, "[400] Invalid payload (INVALID_REQUEST)");

  const trailingDot = formatPealError(400, {
    error: { message: "Title is too long.", hint: "Keep titles under 200 chars." },
  });
  assert.strictEqual(trailingDot, "[400] Title is too long. Hint: Keep titles under 200 chars.");
});

it("formats Domain rejection HumanSessionRequired with and without action", function () {
  assert.strictEqual(
    formatPealError(403, { _tag: "HumanSessionRequired", action: "register webhooks" }),
    "[403] Human session required to register webhooks (HumanSessionRequired)"
  );
  assert.strictEqual(
    formatPealError(403, { _tag: "HumanSessionRequired" }),
    "[403] Human session required (HumanSessionRequired)"
  );
});

it("formats Domain rejection with reason or bare tag", function () {
  assert.strictEqual(
    formatPealError(409, { _tag: "PostContentChanged", reason: "Revision mismatch", currentRevision: 3 }),
    "[409] Revision mismatch (PostContentChanged)"
  );
  assert.strictEqual(
    formatPealError(404, { _tag: "PostNotFound" }),
    "[404] Post not found (PostNotFound)"
  );
});

it("formats rate limiter / server busy error envelope", function () {
  assert.strictEqual(
    formatPealError(429, { code: "RATE_LIMITED", error: "Too many requests" }),
    "[429] Too many requests (RATE_LIMITED)"
  );
  assert.strictEqual(
    formatPealError(503, { code: 0, error: "Server busy" }),
    "[503] Server busy (0)"
  );
});

it("formats DomainSyncError with and without commandName", function () {
  assert.strictEqual(
    formatPealError(503, { error: "DomainSyncError", commandName: "CreatePost", reason: "Projection timed out" }),
    "[503] CreatePost: Projection timed out (DomainSyncError)"
  );
  assert.strictEqual(
    formatPealError(503, { error: "DomainSyncError", reason: "Cluster unavailable" }),
    "[503] Cluster unavailable (DomainSyncError)"
  );
});

it("formats OAuth / Enterprise error envelopes", function () {
  assert.strictEqual(
    formatPealError(401, { error: "invalid_client", error_description: "Client authentication failed" }),
    "[401] Client authentication failed (invalid_client)"
  );
  assert.strictEqual(
    formatPealError(400, { error: "invalid_grant" }),
    "[400] invalid_grant"
  );
});

it("parses JSON string error bodies and redacts leaked credentials", function () {
  const jsonBody = JSON.stringify({
    error: {
      code: "UNAUTHORIZED",
      message: "Rejected Bearer secret_tok_123 and peal_sk_synthetic_test_value",
    },
  });
  const out = formatPealError(401, jsonBody);
  assert.strictEqual(
    out,
    "[401] Rejected Bearer [REDACTED] and peal_sk_[REDACTED] (UNAUTHORIZED)"
  );
});

it("handles null, undefined, empty string, 0, false, and plain objects without [object Object] or undefined", function () {
  assert.strictEqual(formatPealError(500, null), "[500] Request failed");
  assert.strictEqual(formatPealError(500, undefined), "[500] Request failed");
  assert.strictEqual(formatPealError(502, ""), "[502] Request failed");
  assert.strictEqual(formatPealError(502, "   "), "[502] Request failed");
  assert.strictEqual(formatPealError(500, {}), "[500] Request failed");
  assert.strictEqual(formatPealError(500, []), "[500] Request failed");
  assert.strictEqual(formatPealError(0, "Network timeout"), "Network timeout");
  assert.strictEqual(formatPealError(undefined, false), "Request failed");
  assert.strictEqual(formatPealError("404", "<html><body>Not Found</body></html>"), "[404] Not Found");
});
