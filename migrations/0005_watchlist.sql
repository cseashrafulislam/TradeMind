CREATE TABLE watchlist (
 symbol TEXT PRIMARY KEY CHECK(length(symbol) BETWEEN 6 AND 34 AND symbol NOT GLOB '*[^A-Z0-9]*' AND substr(symbol,-4)='USDT'),
 created_at INTEGER NOT NULL CHECK(created_at>=0)
);
