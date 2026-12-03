-- KOLODA schema: 6 PostgreSQL enums, 13 domain tables, plus idempotency, jobs, and audit alerts.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename VARCHAR(255) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  CREATE TYPE admin_level_enum AS ENUM ('Moderator', 'Administrator', 'Super_Admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE listing_status_enum AS ENUM ('Active', 'Sold', 'Cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE escrow_status_enum AS ENUM ('Pre_Authorized', 'Funds_Locked', 'Settled', 'Refunded');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE shipping_status_enum AS ENUM ('Pending', 'On_The_Way', 'Delivered', 'Returned');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE report_reason_enum AS ENUM ('Spam', 'Prohibited_Item', 'Fraud_Suspicion', 'Falsified_Condition');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE card_condition_enum AS ENUM ('Mint', 'Lightly_Played', 'Heavily_Played', 'Damaged');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  password_hash VARCHAR(255) NOT NULL,
  role_type VARCHAR(32) NOT NULL CHECK (role_type IN ('RegisteredUser', 'Admin')),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  user_name VARCHAR(64) UNIQUE,
  total_sales_count INT NOT NULL DEFAULT 0 CHECK (total_sales_count >= 0),
  admin_level admin_level_enum,
  CONSTRAINT users_role_shape CHECK (
    (role_type = 'RegisteredUser' AND user_name IS NOT NULL AND admin_level IS NULL)
    OR
    (role_type = 'Admin' AND admin_level IS NOT NULL AND user_name IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS portfolios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS card_sets (
  set_code VARCHAR(32) PRIMARY KEY,
  set_name VARCHAR(255) NOT NULL,
  release_date DATE,
  total_cards_in_set INT NOT NULL DEFAULT 0 CHECK (total_cards_in_set >= 0)
);

CREATE TABLE IF NOT EXISTS cards (
  card_id VARCHAR(64) PRIMARY KEY,
  set_code VARCHAR(32) NOT NULL REFERENCES card_sets(set_code) ON DELETE CASCADE,
  card_name VARCHAR(255) NOT NULL,
  rarity VARCHAR(64),
  hit_points INT NOT NULL DEFAULT 0 CHECK (hit_points >= 0),
  mana_cost INT NOT NULL DEFAULT 0 CHECK (mana_cost >= 0),
  base_image_url TEXT,
  external_api_id VARCHAR(128)
);

CREATE INDEX IF NOT EXISTS cards_set_code_idx ON cards(set_code);
CREATE INDEX IF NOT EXISTS cards_name_trgm_idx ON cards USING GIN (card_name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS price_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id VARCHAR(64) NOT NULL REFERENCES cards(card_id) ON DELETE CASCADE,
  price_uah NUMERIC(12,2) NOT NULL CHECK (price_uah >= 0),
  recorded_at TIMESTAMPTZ NOT NULL,
  data_provider VARCHAR(64) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS price_history_snapshot_uidx
  ON price_history (card_id, recorded_at, data_provider);
CREATE INDEX IF NOT EXISTS price_history_card_recorded_idx
  ON price_history (card_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS portfolio_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  card_id VARCHAR(64) NOT NULL REFERENCES cards(card_id),
  condition card_condition_enum NOT NULL,
  is_graded BOOLEAN NOT NULL DEFAULT FALSE,
  photo_urls TEXT[] NOT NULL DEFAULT '{}',
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT portfolio_photo_limit CHECK (cardinality(photo_urls) <= 5)
);

CREATE INDEX IF NOT EXISTS portfolio_items_portfolio_idx ON portfolio_items(portfolio_id);
CREATE INDEX IF NOT EXISTS portfolio_items_card_idx ON portfolio_items(card_id);

CREATE TABLE IF NOT EXISTS listings (
  listing_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id),
  portfolio_item_id UUID NOT NULL UNIQUE REFERENCES portfolio_items(id),
  asking_price_uah NUMERIC(12,2) NOT NULL CHECK (asking_price_uah > 0),
  listed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status listing_status_enum NOT NULL DEFAULT 'Active',
  inspection_photos TEXT[] NOT NULL,
  CONSTRAINT inspection_photos_limit CHECK (cardinality(inspection_photos) BETWEEN 1 AND 4)
);

CREATE INDEX IF NOT EXISTS listings_status_idx ON listings(status);
CREATE INDEX IF NOT EXISTS listings_seller_idx ON listings(seller_id);

CREATE TABLE IF NOT EXISTS escrow_transactions (
  transaction_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID NOT NULL UNIQUE REFERENCES listings(listing_id),
  buyer_id UUID NOT NULL REFERENCES users(id),
  seller_id UUID NOT NULL REFERENCES users(id),
  escrow_status escrow_status_enum NOT NULL DEFAULT 'Pre_Authorized',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  CONSTRAINT escrow_no_self_buy CHECK (buyer_id <> seller_id)
);

CREATE INDEX IF NOT EXISTS escrow_buyer_idx ON escrow_transactions(buyer_id);
CREATE INDEX IF NOT EXISTS escrow_seller_idx ON escrow_transactions(seller_id);
CREATE INDEX IF NOT EXISTS escrow_status_idx ON escrow_transactions(escrow_status);

CREATE TABLE IF NOT EXISTS shipments (
  tracking_number VARCHAR(64) PRIMARY KEY,
  transaction_id UUID NOT NULL UNIQUE REFERENCES escrow_transactions(transaction_id),
  courier_name VARCHAR(64) NOT NULL DEFAULT 'Nova Poshta',
  shipping_status shipping_status_enum NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS shipments_status_idx ON shipments(shipping_status);

CREATE TABLE IF NOT EXISTS reports (
  report_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID NOT NULL REFERENCES listings(listing_id),
  reporter_id UUID NOT NULL REFERENCES users(id),
  resolved_by_admin_id UUID REFERENCES users(id),
  reason report_reason_enum NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS reports_open_idx ON reports(is_resolved, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_listing_idx ON reports(listing_id);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  idempotency_key VARCHAR(128) NOT NULL,
  actor_scope VARCHAR(128) NOT NULL,
  endpoint VARCHAR(255) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  status_code INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (actor_scope, endpoint, idempotency_key)
);

CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}',
  result JSONB,
  error TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS background_jobs_status_idx ON background_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS audit_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_type VARCHAR(64) NOT NULL,
  message TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schema_migrations (filename)
VALUES ('001_init_schema.sql')
ON CONFLICT (filename) DO NOTHING;
