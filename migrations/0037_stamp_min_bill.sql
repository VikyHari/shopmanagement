-- A phone order earns a stamp only when its bill is at least this much (GST included). 0 turns the rule off.
ALTER TABLE guest_config ADD COLUMN min_bill_paise INTEGER NOT NULL DEFAULT 9900 CHECK (min_bill_paise >= 0);
