-- Migration 001: Extensions, Schema Migrations Tracking, Auth, Roles, Profiles & Security Tokens

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL CHECK (
        role IN (
            'CUSTOMER',
            'SUPPORT_AGENT',
            'OPERATIONS_ANALYST',
            'FINANCE_ADMIN',
            'PLATFORM_ADMIN'
        )
    ),
    status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (
        status IN ('ACTIVE', 'LOCKED', 'SUSPENDED', 'DEACTIVATED')
    ),
    mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_secret_sim VARCHAR(64),
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    full_name VARCHAR(150) NOT NULL,
    phone_number VARCHAR(32),
    kyc_tier VARCHAR(24) NOT NULL DEFAULT 'TIER_1' CHECK (
        kyc_tier IN ('TIER_1', 'TIER_2', 'TIER_3')
    ),
    kyc_status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED' CHECK (
        kyc_status IN ('PENDING', 'VERIFIED', 'REJECTED')
    ),
    country_code CHAR(2) NOT NULL DEFAULT 'US',
    address_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    family_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    replaced_by_token_id UUID REFERENCES refresh_tokens(id),
    ip_address VARCHAR(64),
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family_id ON refresh_tokens(family_id);

CREATE TABLE IF NOT EXISTS sensitive_action_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action_scope VARCHAR(64) NOT NULL,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensitive_action_tokens_user ON sensitive_action_tokens(user_id);
