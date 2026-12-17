-- Quantum Forge Labs Recruitment Platform — Least-Privilege PostgreSQL Roles
-- Run as a privileged DBA user when provisioning Neon / PostgreSQL in production.
-- Do NOT run migrations using the runtime application role.

-- 1. Application runtime role (DML only — NO superuser, NO DROP/ALTER/CREATE, NO pg_read_file)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qfl_app_runtime') THEN
    CREATE ROLE qfl_app_runtime LOGIN PASSWORD 'CHANGE_ME_STRONG_APP_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM qfl_app_runtime;
GRANT USAGE ON SCHEMA public TO qfl_app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qfl_app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qfl_app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qfl_app_runtime;

-- Prevent application role from deleting append-only security/audit ledgers
REVOKE DELETE ON TABLE security_events FROM qfl_app_runtime;
REVOKE DELETE ON TABLE audit_log FROM qfl_app_runtime;
REVOKE DELETE ON TABLE ai_usage_events FROM qfl_app_runtime;

-- 2. Read-only analytics & AI reporting role (SELECT on safe views ONLY — base tables off-limits)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qfl_analytics_ro') THEN
    CREATE ROLE qfl_analytics_ro LOGIN PASSWORD 'CHANGE_ME_STRONG_RO_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM qfl_analytics_ro;
GRANT USAGE ON SCHEMA public TO qfl_analytics_ro;
GRANT SELECT ON v_ai_requisitions, v_ai_applications, v_ai_role_profiles TO qfl_analytics_ro;
ALTER ROLE qfl_analytics_ro SET default_transaction_read_only = on;
ALTER ROLE qfl_analytics_ro SET statement_timeout = '5000';
