# UAT — Regression Suite Notes

This folder contains lightweight regression checks derived from bugs discovered during UAT. Each script is small, fast, and safe to run in CI.

## Scripts

### `legacy-assistant-refs.sh`
- **Prevents recurrence of:** BUG-UAT-01 through BUG-UAT-08
- **Runtime:** <1s
- **Exit code:** 0 if clean, 1 if any legacy assistant reference reappears anywhere in `/app/app`, `/app/packages`, or `/app/services`

Usage:
```bash
chmod +x /app/testing/regression/legacy-assistant-refs.sh
/app/testing/regression/legacy-assistant-refs.sh
```

### Recommended additional guards to add over time
- `nova-auth-boundary.sh` — grep-based check that `<NovaAssistant>` is rendered from only one file (`Shell.jsx`).
- `dead-nav-links.sh` — walk every `href` in `NAV_GROUPS` and Spotlight items; assert the corresponding page file exists.
- `pdf-magic-bytes.sh` — hit the PDF download endpoint (auth-required, run under a signed session) and assert the response starts with `%PDF-`.

Each of these can be added incrementally.
