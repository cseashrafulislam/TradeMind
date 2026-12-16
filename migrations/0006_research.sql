CREATE TABLE candle_archive (
 symbol TEXT NOT NULL CHECK(length(symbol) BETWEEN 6 AND 34 AND symbol NOT GLOB '*[^A-Z0-9]*' AND substr(symbol,-4)='USDT'),
 ts INTEGER NOT NULL CHECK(ts>=0 AND ts%60000=0),
 open REAL NOT NULL CHECK(open>0), high REAL NOT NULL CHECK(high>=open), low REAL NOT NULL CHECK(low>0 AND low<=open),
 close REAL NOT NULL CHECK(close>0 AND close<=high AND close>=low), volume REAL NOT NULL CHECK(volume>=0),
 PRIMARY KEY(symbol,ts)
) WITHOUT ROWID;
CREATE INDEX candle_archive_expiry ON candle_archive(ts);
CREATE TABLE price_alerts (
 id TEXT PRIMARY KEY, symbol TEXT NOT NULL CHECK(length(symbol) BETWEEN 6 AND 34 AND symbol NOT GLOB '*[^A-Z0-9]*' AND substr(symbol,-4)='USDT'),
 direction TEXT NOT NULL CHECK(direction IN ('ABOVE','BELOW')), target TEXT NOT NULL,
 created_at INTEGER NOT NULL, triggered_at INTEGER, triggered_price TEXT,
 cancelled_at INTEGER, CHECK((triggered_at IS NULL)=(triggered_price IS NULL)),
 CHECK(triggered_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX price_alert_active ON price_alerts(created_at) WHERE triggered_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX price_alert_history ON price_alerts(created_at DESC);
CREATE TABLE price_alert_outbox (
 id TEXT PRIMARY KEY REFERENCES price_alerts(id), attempts INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
 next_attempt INTEGER NOT NULL, lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX price_alert_pending ON price_alert_outbox(status,next_attempt);
CREATE TRIGGER alert_triggered AFTER UPDATE OF triggered_at ON price_alerts
 WHEN OLD.triggered_at IS NULL AND NEW.triggered_at IS NOT NULL BEGIN
 INSERT INTO price_alert_outbox(id,next_attempt) VALUES(NEW.id,NEW.triggered_at);
END;
