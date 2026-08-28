# 04 · Admin Gap Audit

What is already Admin-editable vs. what should be Admin-editable. Everything
lives inside `systemConfigService` (backed by the `system_config` collection)
and ships with sensible defaults, so *turning any of these into an admin
form* is a UI-only change.

## Already Admin-Editable

| Capability                        | Admin API                                    | Backing key(s)                                         |
|-----------------------------------|----------------------------------------------|--------------------------------------------------------|
| Feature registry                  | `GET /api/admin/entitlements/features`       | `feature_registry`                                     |
| Plans & quotas                    | `GET/POST /api/admin/pricing`                | `pricing_plans`, `PLAN_PRICING_EDITABLE`               |
| ATS engine weights                | `GET/POST /api/admin/ats/engine/weights`     | `ats_engine_weights`                                   |
| ATS cache                          | `POST /api/admin/ats/engine/cache/purge`     | `ats_report_cache`                                     |
| Salary market dataset             | `POST /api/admin/career/salary-dataset`      | `salary_market_dataset`                                |
| Razorpay drift & env              | `GET /api/admin/razorpay/*`                  | Razorpay live keys                                     |
| System config (raw KV)            | `GET /api/admin/config`                      | Any `system_config` key                                |
| Users / roles                      | `GET/POST /api/admin/users/*`                | `admin_users`                                          |
| Beta waitlist                     | `GET /api/admin/beta/waitlist`               | `beta_waitlist`                                        |
| SEO taxonomy                      | `GET/POST /api/admin/seo/*`                  | `seo_pages`                                            |
| Notifications broadcast           | `POST /api/admin/notifications/broadcast`    | `notifications`                                        |

## Should Become Admin-Editable (Gap)

All of the below **already exist as config keys** — they simply lack an
Admin surface. Fixing each is a `page.jsx` + a call to the existing raw
`/api/admin/config` KV form (no new backend work).

| Capability                                | Config Key                                   | Recommended Admin Page              |
|-------------------------------------------|----------------------------------------------|-------------------------------------|
| Interview categories                       | `interview_categories`                       | `/admin/interview-config`            |
| Interview rubric weights                   | `interview_rubric_weights`                   | `/admin/interview-config`            |
| Interview readiness weights                | `interview_readiness_weights`                | `/admin/interview-config`            |
| Interview priority thresholds              | `interview_priority_thresholds`              | `/admin/interview-config`            |
| Interview prep hours                       | `interview_prep_hours`                       | `/admin/interview-config`            |
| Application stages                         | `application_stages`                         | `/admin/applications-config`         |
| Application transitions                    | `application_transitions`                    | `/admin/applications-config`         |
| Application reminder rules                 | `application_reminder_rules`                 | `/admin/applications-config`         |
| Application analytics thresholds           | `application_analytics_thresholds`           | `/admin/applications-config`         |
| Application document kinds                 | `application_document_kinds`                 | `/admin/applications-config`         |
| Offer statuses                             | `offer_statuses`                             | `/admin/offers-config`               |
| Offer comparison dimensions & weights      | `offer_comparison_weights`                   | `/admin/offers-config`               |
| Offer readiness weights                    | `offer_readiness_weights`                    | `/admin/offers-config`               |
| Offer negotiation templates                | `offer_negotiation_templates`                | `/admin/offers-config`               |
| Offer financial thresholds                 | `offer_financial_thresholds`                 | `/admin/offers-config`               |
| Offer FX rates                             | `offer_fx_rates`                             | `/admin/offers-config`               |

## Recommendation

Build **three consolidated admin pages**:

1. `/admin/interview-config` — one form, six sections.
2. `/admin/applications-config` — one form, five sections.
3. `/admin/offers-config` — one form, six sections.

Each page reads via `GET /api/interview/config`, `/api/applications/config`,
`/api/offers/config` and writes via the raw `POST /api/admin/config` KV
endpoint. Zero new backend work.
