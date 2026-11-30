# Registration growth administration

## Current campaign requirement

?Like dan repost campaign? replaces Instagram Story sharing and mention. Follow and the configured Like/tag task remain available. Participant `checklist.repost` attests to both liking and reposting the campaign. Administrators independently confirm Like and Repost; a Like check is required if either enabled task requires it, and is shown once. The mention control, requirement and rejection option are retired.

The shared config uses `items.repost`; disabled legacy `items.story` and `mentionRequired=false` are retained only for older clients. They never grant repost eligibility. Existing pending Story attestations/checks are not converted into evidence: the transition clears the changed action, increments revisions and archives the original state. Approved participants retain their access and original history. Existing per-tryout enabled/required choices carry over to the replacement action.

Apply Main DB `20261130000200_campaign_repost_config`, `20261130000300_campaign_repost_rules`, then `20261130000400_campaign_repost_transition` in **one PostgreSQL transaction**, before deploying the applications. These replace shared functions and normalize private configuration; use reviewed SQL on the current unbaselined database, not Prisma reset/deploy. `jitu-backend/test/campaign-repost.test.cjs` covers the old-to-new transition and independent verification; student and Team growth tests cover the visible controls and registration flow.


The existing Control Center uses its Main DB management connection for Owner/Admin configuration and private registration review. Every growth request checks fresh Team membership. Member and Affiliator cannot read submissions, review, edit configuration or change the global link. Actor IDs always come from authenticated membership.

Routes under `/api/team/control-center`:

- GET `/tryout-growth/defaults`
- GET/PATCH `/tryout-growth/settings`: global communityUrl and revision.
- GET/PATCH `/tryouts/:id/growth`
- GET `/tryouts/:id/growth/analytics`
- GET `/tryouts/:id/registrations`
- GET `/tryouts/:id/registrations/:registrationId`
- POST `/tryouts/:id/registrations/:registrationId/review`

New free registrations always require personal data and Instagram. Blank campaign means follow plus join community; a campaign enables its configured tasks, with follow mandatory. Configuration cannot disable this default flow or mandatory follow. Personal contact data is private and shown to administrators for review. Email search covers login and registration email. Queue status/WIB date filters, oldest-first ordering, optional Story priority, pagination, partial progress, decisions, reasons, next participant and audit remain supported.

The global WhatsApp destination lives in Main `TryoutGrowthSettings`, with revision and trusted actor/time attribution. PATCH validates HTTPS and compare-and-swap revisions. Current URL is resolved for every tryout/default and pending detail; no per-tryout URL override or JITU_COMMUNITY_URL environment setting is used. The UI can save this global setting independently from the tryout form.

Deploy the seven Main DB growth migrations from jitu-backend first; no Team DB migration is needed. Existing server-only JITU_CONTROL_CENTER_DATABASE_URL must use a role permitted to access the private tables/functions. Never grant these operations to browser Supabase roles. Prisma 6 integer function arguments are explicitly cast.

`npm run test:growth` builds and runs real Prisma 6/local PostgreSQL tests for fresh role authorization, configuration/URL validation and revisions, filters, partial progress, review concurrency, trusted actors, history, atomic tryout create/edit, and global link propagation/stale updates. Fixtures reject remote URLs and are supplied by adjacent jitu-backend or GROWTH_FIXTURE_ROOT. Existing auth/controller tests also cover adjacent behavior.

Verification remains manual. Community membership and Instagram activity are not inferred from clicks/declarations. Story expiry never automatically rejects users. See Main backend documentation for data/migrations/analytics and `registration-growth-files.md` for source inventory.

The existing GET `/tryouts` catalog includes `pendingVerificationCount`, grouped from pending registration records independently of latest-attempt counts. Both counts exclude sandbox users. The query lives in `tryout-catalog.ts`; `node --test test/tryout-catalog.test.cjs` verifies the real PostgreSQL query over read-only synthetic relations, including pending registrations without attempts and zero-count tryouts. The Team bulk review UI calls the existing review endpoint separately for each selected submission, preserving its role, version and checklist validation and individual audit entries. No additional migration or bulk bypass endpoint is required.

## Remove a participant registration

Owner/Admin can use **Hapus pendaftaran** from either the participant results table or the verification queue. The confirmation names the participant and explains removal of their enrollment, verification and all progress for this tryout. Existing purchased discussion rights remain; no coins are refunded. The participant can submit a new registration if the opening gate still permits it.

`DELETE /api/team/control-center/tryouts/:id/participants/:userId/registration` requires either `attemptId` or `verificationId` plus `version` in the query. The server checks fresh active administration, locks the student and lifecycle, verifies the displayed revision and removes only that student's enrollment for that tryout. A stale row returns 409; a missing enrollment returns 404. Concurrent approval cannot recreate a successfully removed enrollment. Final ranking or prize records block removal with 409.

The atomic transaction preserves verification history by detaching its live foreign key, and records the authenticated actor and a minimal previous-state snapshot in lifecycle/registration audit. Purchased unlocks, coin balance, payment journals, other participants and other tryouts are preserved. No database migration is required on the current Main DB schema. `npm run test:registration-removal` validates deletion, rollback, races and permissions against an isolated localhost database using the adjacent jitu-backend fixture.

## Leaderboard highlights

Siklus Tryout ? Leaderboard configures how many national top ranks are highlighted. Set 5 or 10, use another integer up to 100, or set 0 to disable. This setting does not enable prizes, change prize winners or alter rankings. It remains editable after final result publication and uses the existing revision/audit rules. Requires Main DB `20261130000100_leaderboard_highlight` before deploying the apps.
