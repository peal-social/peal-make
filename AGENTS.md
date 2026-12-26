# peal-make

Official Apache-2.0 Make.com Custom App for Peal v2 (`https://api.peal.social`).

- Keep all dependencies pinned to exact versions (no `^` or `~`).
- Never commit secrets, real accounts, or competitor names.
- Never add inline lint/type suppressions (`@ts-ignore`, `@ts-expect-error`, `as any`).
- Every Make component must pass `bun run validate` (official Make draft-07 editor JSON schemas + App Review checklist + OpenAPI 3.1.0 parity), `bun run test:iml`, `bun test`, and `bun run typecheck`.
- Every custom IML function (`app/functions/*/code.js`) must stay <= 5,000 UTF-16 code units, use zero Node built-ins (`require`, `crypto`, `fetch`), and have exact `test.js` assertions covering `0`, `false`, `""`, `null`, `undefined`, and empty collections.
- Never publish the Make app publicly or submit Make App Review without explicit owner approval.
