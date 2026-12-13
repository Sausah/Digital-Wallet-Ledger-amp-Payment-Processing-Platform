-- Ensure pgcrypto and pgvector extensions exist on database initialization
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
