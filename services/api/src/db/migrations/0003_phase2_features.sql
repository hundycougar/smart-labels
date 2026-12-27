-- Phase 2: Item valuation (insurance/moving), check-in/out loan tracking
ALTER TABLE items ADD COLUMN IF NOT EXISTS estimated_value_cents INTEGER CHECK (estimated_value_cents IS NULL OR estimated_value_cents >= 0);
ALTER TABLE items ADD COLUMN IF NOT EXISTS purchase_date DATE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS serial_number TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS checked_out_to TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS checked_out_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS items_checked_out_idx ON items (workspace_id) WHERE checked_out_to IS NOT NULL;
