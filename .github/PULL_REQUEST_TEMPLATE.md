<!--
  Thanks for contributing to peal-make!
  Please use Conventional Commits for the PR title, for example:
  "feat(modules): add schedulePost timezone validation".
-->

## Summary

<!-- What does this change, and why? Give reviewers the context they need. -->

## Related issues

<!-- "Closes #123" closes the issue when this merges. "Refs #123" only links it. -->

Closes #

## Verification

- [ ] `bun run verify` passes locally (`typecheck`, `validate`, `test:iml`, `bun test`)
- [ ] `bun run sync:dry-run` succeeds and produces the expected sync plan
- [ ] If `assets/icon.png` or `scripts/generate-icon.ts` changed, `bun run icon:generate && git diff --exit-code assets/icon.png` is clean
- [ ] All dependencies remain pinned to exact versions (no `^` or `~`)
- [ ] No secrets, real accounts, personal data, or inline lint/type suppressions (`@ts-ignore`, `@ts-expect-error`, `as any`)

<!--

  Peal's maintainers can delete or ignore the following.

-->

### Legal Boilerplate

Look, I get it. Peal, the copyright holder named in this repository's notices, is gonna need some rights from me in order to utilize my contributions in this here PR. So here's the deal: I retain all rights, title and interest in and to my contributions, and by keeping this boilerplate intact I confirm that Peal can use, modify, copy, and redistribute my contributions, under Peal's choice of terms. That includes this repository's open source licences and the commercial licences Peal sells.

<!--
  A coding agent that writes this description ends it here with the agent's note:
  https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md#ai-assisted-contributions
-->
