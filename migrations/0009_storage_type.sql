-- 0009: where an item is stored: dry stock, chiller or freezer. NULL = not set yet (never guessed); the analysis page lists those items.
ALTER TABLE product ADD COLUMN storage_type TEXT CHECK (storage_type IS NULL OR storage_type IN ('dry','chiller','freezer'));
