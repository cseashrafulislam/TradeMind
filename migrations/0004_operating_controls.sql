CREATE TABLE operating_controls (
 id INTEGER PRIMARY KEY CHECK(id=1),
 paused INTEGER NOT NULL CHECK(paused IN (0,1)),
 risk_bps INTEGER NOT NULL CHECK(risk_bps BETWEEN 10 AND 100),
 daily_loss_bps INTEGER NOT NULL CHECK(daily_loss_bps BETWEEN risk_bps AND 200),
 min_score INTEGER NOT NULL CHECK(min_score BETWEEN 80 AND 100),
 revision INTEGER NOT NULL CHECK(revision>=1),
 updated_at INTEGER NOT NULL
);
INSERT INTO operating_controls VALUES(1,0,100,200,80,1,0);
CREATE TABLE control_audit (
 revision INTEGER PRIMARY KEY,
 paused INTEGER NOT NULL,
 risk_bps INTEGER NOT NULL,
 daily_loss_bps INTEGER NOT NULL,
 min_score INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
INSERT INTO control_audit SELECT revision,paused,risk_bps,daily_loss_bps,min_score,updated_at FROM operating_controls;
CREATE TRIGGER controls_audit AFTER UPDATE ON operating_controls BEGIN
 INSERT INTO control_audit VALUES(NEW.revision,NEW.paused,NEW.risk_bps,NEW.daily_loss_bps,NEW.min_score,NEW.updated_at);
END;
ALTER TABLE trades ADD COLUMN control_revision INTEGER REFERENCES control_audit(revision);
CREATE TRIGGER reject_paused_entry BEFORE INSERT ON trades
WHEN (SELECT paused FROM operating_controls WHERE id=1)=1
BEGIN SELECT RAISE(ABORT,'Paper entries paused'); END;
CREATE INDEX trade_history_cursor ON trades(opened_at DESC,id DESC);
