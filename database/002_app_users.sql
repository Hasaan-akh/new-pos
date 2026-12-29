-- =============================================================================
-- KIRYANA POS: APPLICATION LOGIN ACCOUNTS
-- =============================================================================
-- Run once, after kiryana_pos_schema.sql, as the SAME user that ran that script
-- (normally postgres), on the same database.
-- These are the people who log in to the app (not database logins). The backend
-- checks them with bcrypt password hashes; plain passwords are never stored.
-- Only role_admin may touch this table; the cashier role is denied.
-- =============================================================================

CREATE TYPE app_role AS ENUM ('ADMIN', 'CASHIER');

CREATE TABLE app_users (
    user_id       BIGSERIAL PRIMARY KEY,
    username      VARCHAR(50) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name     VARCHAR(150) NOT NULL,
    role          app_role NOT NULL,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

GRANT ALL PRIVILEGES ON app_users TO role_admin;
GRANT ALL PRIVILEGES ON SEQUENCE app_users_user_id_seq TO role_admin;
REVOKE ALL ON app_users FROM role_cashier;
REVOKE ALL ON SEQUENCE app_users_user_id_seq FROM role_cashier;
