# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use GitHub's private
[Report a vulnerability](https://github.com/rheillunio2-byte/APIHub/security/advisories/new) form on this repository.
Include the affected file or endpoint, steps to reproduce and the impact. Do not include real credentials.

This is a volunteer-maintained project: there is no guaranteed response time, but reports are read and credited if you wish.

## Scope

In scope: `apihub/supabase/functions/secure-proxy`, `_shared/ssrf.ts`, the SQL migrations and RLS policies, request-history redaction, and anything that could leak a credential.
Out of scope: availability or behavior of third-party APIs listed in the catalog.

## Known limitations

See "Security architecture" and "Known limitations" in the README (DNS rebinding window, per-isolate rate limiter).

## Secrets

Never commit credentials. Supabase service-role keys must never appear in browser code or `VITE_*` variables.
