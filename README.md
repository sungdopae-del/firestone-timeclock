# Firestone Staff Time Clock

iPad kiosk (PWA) + owner admin page on Supabase. Plain HTML/JS, no build step.

- `app/` — static site. `index.html` kiosk, `admin.html` owner page, `calc.js` hours/flags, `sw.js` offline cache. Set `app/config.js`.
- `sql/` — run in order in Supabase SQL Editor: `01_schema.sql`, `02_storage.sql`, `03_weekly_export.sql` (needs pg_cron).
- `tests/` — `node tests/calc.test.js`; `tests/10_test.sql` (against a Postgres with `tests/00_stub.sql`); `tests/mock.js` + `tests/e2e.js` (Playwright, local Supabase stand-in).
- Setup guide (Korean): `SETUP_KO.md`.

Key rules: punches/corrections are append-only (DB triggers + no UPDATE/DELETE grants); kiosk can only call `kiosk_employees` / `kiosk_punch` with the kiosk key; all reads require an `app_admins` user; no rounding; Pacific time for reporting.
When app files change, bump `VERSION` in `app/sw.js`.

## Controlled drug log
`cs.html` (linked from the time clock name screen): per-drug running log for the owner's DEA registration, same kiosk key and PINs. `admin.html` → Controlled drugs: view, print, CSV, who has access. Database: `sql/11_cs_log.sql` (append-only; corrections are new lines).

## Staff documents (e-sign)
`docs.html` (iPad, linked from the time clock name screen) lets staff read and sign onboarding documents with their PIN, typed name and finger signature. `admin.html` → Documents tab sends documents, shows signed records (print / PDF), checks fingerprints and exports everything as a ZIP. Database: `sql/05_esign.sql` in the project files. Starter document texts: `esign-templates.js` (published as version 1 the first time the Documents tab opens).
