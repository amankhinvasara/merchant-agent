import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const dataDir = path.join(__dirname, '..', '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'psp.sqlite');
const db = new Database(dbPath);

// Enable WAL mode and foreign keys
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export const initDatabase = () => {
  // Create vault_tokens table
  // Stores payment method details securely with vault token ID
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_tokens (
      id TEXT PRIMARY KEY,
      created TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      allowance TEXT NOT NULL,
      billing_address TEXT,
      risk_signals TEXT NOT NULL,
      metadata TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      request_id TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Create idempotency_store table
  // Ensures idempotent request handling
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_store (
      idempotency_key TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Create payment_intents table
  // Tracks payment processing and completion
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_intents (
      id TEXT PRIMARY KEY,
      vault_token_id TEXT NOT NULL REFERENCES vault_tokens(id),
      status TEXT NOT NULL DEFAULT 'pending',
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL,
      merchant_id TEXT,
      metadata TEXT,
      created TEXT NOT NULL,
      completed_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  console.log('Database tables initialized successfully');
};

export default db;
