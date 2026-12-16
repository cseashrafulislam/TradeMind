CREATE TABLE assistant_config(id INTEGER PRIMARY KEY CHECK(id=1), capital TEXT NOT NULL, fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 0 AND 100), paused INTEGER NOT NULL CHECK(paused IN(0,1)), revision INTEGER NOT NULL);
INSERT INTO assistant_config VALUES(1,'10',10,0,1);
CREATE TABLE assistant_scan(id INTEGER PRIMARY KEY CHECK(id=1), scanned_at INTEGER NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL);
CREATE TABLE manual_positions(
 id TEXT PRIMARY KEY, symbol TEXT NOT NULL CHECK(length(symbol) BETWEEN 6 AND 34 AND symbol NOT GLOB '*[^A-Z0-9]*' AND substr(symbol,-4)='USDT'),
 bought_at INTEGER NOT NULL, entry_price TEXT NOT NULL, quantity TEXT NOT NULL, entry_fee TEXT NOT NULL, entry_estimated INTEGER NOT NULL CHECK(entry_estimated IN (0,1)),
 fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 0 AND 100), stop_bid TEXT NOT NULL, target_bid TEXT NOT NULL, plan_source TEXT NOT NULL CHECK(plan_source IN ('SETUP','DEFAULT')),
 peak_bid TEXT,last_bid TEXT,last_size TEXT,quote_ts INTEGER,state TEXT NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','HOLD','TARGET','STOP','TRAIL','LOW_DEPTH')),
 sold_at INTEGER,exit_price TEXT,exit_fee TEXT,exit_estimated INTEGER,
 CHECK((sold_at IS NULL AND exit_price IS NULL AND exit_fee IS NULL AND exit_estimated IS NULL) OR (sold_at>=bought_at AND exit_price IS NOT NULL AND exit_fee IS NOT NULL AND exit_estimated IN (0,1)))
);
CREATE UNIQUE INDEX manual_open_symbol ON manual_positions(symbol) WHERE sold_at IS NULL;
CREATE INDEX manual_closed ON manual_positions(sold_at DESC,id DESC);
CREATE TABLE assistant_outbox(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('BUY','TARGET','STOP','TRAIL')),symbol TEXT NOT NULL,position_id TEXT REFERENCES manual_positions(id),created_at INTEGER NOT NULL,expires_at INTEGER,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','expired','failed')),attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL);
CREATE INDEX assistant_pending ON assistant_outbox(status,next_attempt);
CREATE INDEX assistant_recent ON assistant_outbox(created_at DESC);
CREATE TRIGGER assistant_exit AFTER UPDATE OF state ON manual_positions
 WHEN NEW.sold_at IS NULL AND NEW.state IN ('TARGET','STOP','TRAIL') AND NEW.state<>OLD.state BEGIN
 INSERT OR IGNORE INTO assistant_outbox(id,kind,symbol,position_id,created_at,message,next_attempt)
 VALUES(NEW.id||':'||NEW.state,NEW.state,NEW.symbol,NEW.id,NEW.quote_ts,'Exit condition reached',NEW.quote_ts);
 UPDATE assistant_outbox SET status='pending',next_attempt=NEW.quote_ts,attempts=0 WHERE id=NEW.id||':'||NEW.state AND status='expired';
END;
