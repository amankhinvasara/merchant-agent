/**
 * Database connection and configuration — SQLite via better-sqlite3
 */

import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import productsJson from '../data/products.json';
import { negotiationProducts } from '../data/products';

const DB_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'merchant.sqlite');

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    // Ensure data directory exists
    fs.mkdirSync(DB_DIR, { recursive: true });

    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

/** Backwards-compat shim: callers that used pg Pool can use this wrapper */
export function getPool(): ReturnType<typeof getDb> {
  return getDb();
}

export async function seedProducts(): Promise<void> {
  const db = getDb();
  const products = productsJson as any[];

  const upsert = db.prepare(`
    INSERT INTO products (
      id, name, description, base_price, available_quantity, requires_shipping,
      category, brand, weight, image_url, additional_images, condition,
      material, gtin, mpn, review_count, review_rating, shipping_info
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      base_price = excluded.base_price,
      available_quantity = excluded.available_quantity,
      requires_shipping = excluded.requires_shipping,
      category = excluded.category,
      brand = excluded.brand,
      weight = excluded.weight,
      image_url = excluded.image_url,
      additional_images = excluded.additional_images,
      condition = excluded.condition,
      material = excluded.material,
      gtin = excluded.gtin,
      mpn = excluded.mpn,
      review_count = excluded.review_count,
      review_rating = excluded.review_rating,
      shipping_info = excluded.shipping_info,
      updated_at = datetime('now')
  `);

  const insertMany = db.transaction((items: any[]) => {
    for (const p of items) {
      upsert.run(
        p.id,
        p.name,
        p.description,
        p.base_price,
        p.available_quantity,
        p.requires_shipping ? 1 : 0,
        p.category,
        p.brand,
        p.weight || null,
        p.image_url,
        p.additional_images ? JSON.stringify(p.additional_images) : null,
        p.condition || null,
        p.material || null,
        p.gtin || null,
        p.mpn || null,
        p.review_count || 0,
        p.review_rating || null,
        p.shipping_info || null,
      );
    }
  });

  insertMany(products);

  // Also seed negotiation products into the main catalog so checkout works
  const negProducts = negotiationProducts.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    base_price: p.listing_price,
    available_quantity: p.available_quantity,
    requires_shipping: true,
    category: p.category,
    brand: p.brand,
    weight: null,
    image_url: p.image_url,
    additional_images: null,
    condition: 'new',
    material: null,
    gtin: null,
    mpn: null,
    review_count: p.review_count,
    review_rating: p.review_rating,
    shipping_info: null,
  }));
  insertMany(negProducts);

  console.log(`Seeded ${products.length + negProducts.length} products into database`);
}

export async function initializeDatabase(): Promise<void> {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      base_price INTEGER NOT NULL,
      available_quantity INTEGER NOT NULL,
      requires_shipping INTEGER NOT NULL DEFAULT 1,
      category TEXT,
      brand TEXT,
      weight TEXT,
      image_url TEXT,
      additional_images TEXT,
      condition TEXT,
      material TEXT,
      gtin TEXT,
      mpn TEXT,
      review_count INTEGER DEFAULT 0,
      review_rating REAL,
      shipping_info TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS checkout_sessions (
      id TEXT PRIMARY KEY,
      buyer_first_name TEXT,
      buyer_last_name TEXT,
      buyer_email TEXT,
      buyer_phone_number TEXT,
      status TEXT NOT NULL,
      currency TEXT NOT NULL,
      fulfillment_address TEXT,
      fulfillment_option_id TEXT,
      order_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS line_items (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES checkout_sessions(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL,
      base_amount INTEGER NOT NULL,
      discount INTEGER NOT NULL DEFAULT 0,
      subtotal INTEGER NOT NULL,
      tax INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      checkout_session_id TEXT NOT NULL REFERENCES checkout_sessions(id),
      permalink_url TEXT NOT NULL,
      payment_token TEXT NOT NULL,
      payment_provider TEXT NOT NULL,
      billing_address TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
    CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);
    CREATE INDEX IF NOT EXISTS idx_line_items_session_id ON line_items(session_id);
    CREATE INDEX IF NOT EXISTS idx_line_items_item_id ON line_items(item_id);
    CREATE INDEX IF NOT EXISTS idx_orders_session_id ON orders(checkout_session_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON checkout_sessions(status);
    CREATE INDEX IF NOT EXISTS idx_sessions_email ON checkout_sessions(buyer_email);
  `);

  console.log('Database schema initialized successfully');
  await seedProducts();
}

export async function closeDatabase(): Promise<void> {
  if (db) {
    db.close();
    db = null;
  }
}
