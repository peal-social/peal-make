# Peal for Make.com

Official Apache-2.0 Make.com Custom App for [Peal](https://peal.social) (API v2).

## Overview

Automate social media publishing, media uploads, client review approvals, profile & account onboarding, organic and paid analytics, paid ad change-sheet proposals, and Standard Webhooks triggers in Make scenarios.

- **API Base URL**: `https://api.peal.social`
- **Authentication**: API key (`peal_sk_...`) or OAuth 2.1 with PKCE (`S256`)
- **Documentation**: https://peal.social/docs
- **License**: Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE))

## Development

```bash
bun install --frozen-lockfile
bun run typecheck
bun run validate
bun run test:iml
bun test
```
