-- NULL is automatic. Manual bits: 1=buy, 2=normal sell. Stop protection is independent.
ALTER TABLE assistant_config ADD COLUMN manual_flags INTEGER CHECK(manual_flags IS NULL OR manual_flags IN (0,1,2,3));
UPDATE assistant_config SET manual_flags=CASE analysis_mode WHEN 'BUY_ONLY' THEN 1 WHEN 'SELL_ONLY' THEN 2 ELSE NULL END;
