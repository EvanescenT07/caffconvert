## Summary

<!-- Describe what changed and why. Reference the PRD, issue, or task ID if applicable. -->

## Change Type

- [ ] Feature
- [ ] Bug fix
- [ ] Refactor
- [ ] Configuration / tooling
- [ ] Documentation
- [ ] Security / authentication

## Affected Layers

- [ ] Root config and Prisma schema (`package.json`, `prisma/`, `.env.example`, `vercel.json`)
- [ ] Core libraries (`src/lib/`)
- [ ] API routes and proxy (`src/app/api/`, `src/proxy.ts`)
- [ ] Design system (`src/design-system/`)
- [ ] UI features and App Router pages (`src/features/`, `src/app/`)
- [ ] Python FastAPI worker (`worker/`)
- [ ] Documentation (`README.md`)

## Key Changes

- <!-- Concise bullet per layer or behavior change -->

## Database, Environment, and Deployment Notes

- [ ] Prisma schema changed (requires `bun run db:push` or `bun run db:migrate`)
- [ ] Seed script changed (requires `bun run db:seed`)
- [ ] Environment variables added or changed (`.env.example` / `worker/.env.example` updated)
- [ ] Vercel, Cloudflare R2, or Google OAuth configuration changes required

<!-- List exact rollout steps, SQL constraints, or env keys reviewers/deployers must apply. -->

## Verification

- [ ] `bun run typecheck` (`tsc --noEmit`)
- [ ] `bun run lint` (`eslint .`)
- [ ] `bun run build`
- [ ] `python -m py_compile` on changed `worker/app/**/*.py` files
- [ ] Manual / runtime verification (routes, themes, responsive states, error states)

<!-- Record observed command results or explain why any check was skipped. -->

## Security and Hygiene Checklist

- [ ] No secrets, tokens, cookies, or local `.env` files committed
- [ ] Auth, URL allowlist, SSRF, and rate-limit invariants preserved
- [ ] UI changes preserve light/dark WCAG AA contrast, keyboard navigation, and `prefers-reduced-motion`
- [ ] Documentation and UI copy match actual behavior with no fabricated metrics or claims

## Known Limitations and Follow-ups

- <!-- Leave blank or note explicit placeholders, deferred checks, or follow-up items -->
