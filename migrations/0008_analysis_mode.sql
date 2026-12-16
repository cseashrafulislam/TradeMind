ALTER TABLE assistant_config ADD COLUMN analysis_mode TEXT NOT NULL DEFAULT 'AUTO' CHECK(analysis_mode IN ('BUY_ONLY','SELL_ONLY','AUTO'));
