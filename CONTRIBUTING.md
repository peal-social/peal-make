# Contributing to Peal for Make

Bug reports, documentation fixes, and pull requests are welcome.

## Local setup

You need [Bun](https://bun.sh) 1.4 or newer (see [`.bun-version`](.bun-version)).

```bash
bun install --frozen-lockfile
```

## Checks to run before opening a pull request

```bash
bun run verify          # TypeScript check, Make schema & OpenAPI validator, IML sandbox tests, Bun test suite
bun run sync:dry-run    # Offline Make deployment plan check (zero network calls)
```

You can also run each step on its own:

```bash
bun run typecheck       # tsc --noEmit
bun run validate        # Make draft-07 editor JSON schemas, App Review lint, group coverage, OpenAPI 3.1.0 parity
bun run test:iml        # Offline node:vm sandbox tests for all 8 custom IML functions
bun test                # Full unit and integration test suite
bun run icon:generate   # Deterministically regenerate assets/icon.png (512x512 RGBA PNG)
```

## Guidelines

- Pin every dependency in `package.json` to an exact version (no `^` or `~`).
- Keep every Make component valid against the Make draft-07 editor JSON schemas and OpenAPI 3.1.0 contract checked by `bun run validate`.
- Never add inline lint or TypeScript suppressions (`oxlint-disable`, `@ts-ignore`, `@ts-expect-error`, `as any`).
- Keep every custom IML function (`app/functions/*/code.js`) pure ES6 with zero Node built-ins (`require`, `crypto`, `fetch`), under 5,000 UTF-16 code units, and covered by exact `test.js` assertions for `0`, `false`, `""`, `null`, `undefined`, and empty collections.
- Use synthetic **Northstar Coffee Roasters** fixtures in all tests, samples, and docs. Never commit real accounts, customer data, secrets, or competitor names.
- Never publish the Make app publicly or submit Make App Review without explicit owner approval.
- Update `README.md`, `MARKETPLACE.md`, and `CHANGELOG.md` whenever user-facing behavior changes.

## License

This repository is licensed under the [Apache License, Version 2.0](LICENSE) (see also [NOTICE](NOTICE)).

There is no contributor license agreement to sign. Keep this legal notice intact in your pull request description:

> I retain all rights, title and interest in and to my contributions, and by keeping this boilerplate intact I confirm that Peal can use, modify, copy, and redistribute my contributions, under Peal's choice of terms. That includes this repository's open source licences and the commercial licences Peal sells.
