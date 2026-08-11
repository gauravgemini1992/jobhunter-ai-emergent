# RC1 Code Freeze

**Effective**: June 2026
**Current build**: **RC1.1** (greeting timezone fix)
**Scope**: All feature development.

## Allowed changes during code freeze
- ✅ Critical bug fixes (server errors, data loss, auth failures, payment failures)
- ✅ Security patches
- ✅ Performance improvements
- ✅ UX improvements (loading states, error copy, empty states)
- ✅ Copy edits
- ✅ Docs

## Not allowed during code freeze
- ❌ New AI modules
- ❌ New dashboards
- ❌ New admin pages
- ❌ New API endpoints (except bug fixes)
- ❌ Schema changes to existing collections
- ❌ Third-party integrations that were not already planned

## Exit criteria (unfreeze)
We unfreeze feature development when **all of the following** are true:
1. 100+ beta users onboarded
2. `/admin/business` shows ≥ 30 days of DAU/WAU/MAU data
3. `/admin/ai-feedback` ≥ 200 rated responses with ≥ 70% approval
4. ≥ 5 interview success stories from real users
5. ≥ 3 subscription conversions (post-beta)
6. Zero critical bugs open for > 48 hours

## Escalation
If you believe an item is critical enough to bypass freeze, open an issue tagged `freeze-exception` with:
- Impact on beta users
- Fix complexity
- Rollback plan
- Sign-off from founder
