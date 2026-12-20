# Releasing

1. `cd apihub && npm ci && npm run check && npm run build && npm run test:e2e` (and `npm run test:sql` if migrations changed). Do not release on a red run.
2. Move the `[Unreleased]` entries in `CHANGELOG.md` under a new version heading with the date.
3. Bump `version` in `apihub/package.json`, commit, tag (`git tag vX.Y.Z`) and push the tag.
4. Frontend: Vercel deploys from `main` (Root Directory `apihub`). Confirm `VITE_*` variables in the Vercel project.
5. Backend, only if changed: `supabase db push` and `supabase functions deploy secure-proxy`; review `ALLOWED_ORIGINS` and the proxy rate-limit secrets.
6. Create a GitHub release from the tag using the changelog entry. Mention any catalog or migration changes.

Never commit `.env*` files or `dist/`.
