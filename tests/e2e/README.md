# UI end-to-end test (local only)

Runs the real app against a local Postgres with a tiny Supabase stand-in (`gw.js`: auth + private storage) in front of PostgREST.

1. Load a database `crewv_e2e` with `supabase/schema.sql`, `supabase/upgrade-roles.sql`, the private seeds, `ci-001`, the private `ci-002`, and auth users for the test emails.
2. Start PostgREST with `pgrst.conf`, then `node gw.js <path-to-public> crewv_e2e`, after building with `SUPABASE_URL=http://localhost:8080`.
3. `node flow.js` prints PASS/FAIL for each step and exits with the number of failures.

The JWT secret here is a throwaway value for local testing only.
