-- KAREN database ROLES (role DDL only). Grants live in grants.sql (54-2, T-01).
--
-- Who runs it: an OPERATOR holding CREATEROLE (on RDS: the master user, a member of
-- rds_superuser) — never the migration role, never an application. Idempotent; run once per
-- database cluster and whenever a role is added here:
--     psql "$ROLE_ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f infra/database/roles.sql
-- Then the MIGRATION role (the owner of every schema/table/function) runs grants.sql. The split
-- exists because only an object's owner (or a superuser) can GRANT on it: a CREATEROLE
-- NOSUPERUSER master gets "permission denied" granting on migration-owned objects (verified,
-- PHASE_03_FINAL_REVIEW.md 54-2), and the migration role must not hold CREATEROLE.
-- Locally `pnpm db:roles` runs both files (the local `karen` superuser is both actors).
--
-- Model
--   <operator>          : CREATEROLE; creates/hardens the group roles below and the login users.
--   <owner>             : the migration role (runs `prisma migrate deploy` and grants.sql); owns
--                         all objects. In AWS a dedicated NOSUPERUSER NOBYPASSRLS NOCREATEROLE
--                         role, NOT the RDS master user (ADR-0037).
--   karen_api_runtime   : NOLOGIN group role for the API. No ownership, no DDL, no BYPASSRLS.
--   karen_staff_runtime : NOLOGIN group role for the API's staff-realm pool (ADR-0017).
--   login users         : created per environment by the operator and granted a group, e.g.
--                           CREATE ROLE karen_api LOGIN PASSWORD :'pw' IN ROLE karen_api_runtime;
--                         (password from Secrets Manager, or RDS IAM auth via GRANT rds_iam).
-- Other services (temporal-worker, provider-worker, ai-service) have NO PostgreSQL access
-- today; they reach business state through the API. Add a role here only with a feature that
-- needs one.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karen_api_runtime') THEN
    CREATE ROLE karen_api_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karen_staff_runtime') THEN
    CREATE ROLE karen_staff_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

-- Hard guarantees even if someone altered a role by hand.
ALTER ROLE karen_api_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE karen_staff_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
