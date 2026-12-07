CREATE TABLE IF NOT EXISTS packages (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, description TEXT NOT NULL
);
INSERT OR IGNORE INTO packages VALUES
('regular','Regular',850,'Regular betting tips membership'),
('vip','VIP',1050,'Enhanced betting tips membership'),
('vvip','VVIP',1550,'Premium betting tips membership');

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO settings VALUES ('mpesa_phone','+254119682932');
INSERT OR IGNORE INTO settings VALUES ('whatsapp_group_link','');
INSERT OR IGNORE INTO settings VALUES ('whatsapp_support_link','https://wa.me/message/ALWPI6S4AYACB1');

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, customer_name TEXT NOT NULL, phone TEXT NOT NULL,
  package_id TEXT NOT NULL, amount INTEGER NOT NULL, transaction_code TEXT,
  proof_key TEXT, status TEXT NOT NULL DEFAULT 'pending',
  ticket_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tips (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
  body TEXT NOT NULL, tier TEXT NOT NULL DEFAULT 'regular',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
);
