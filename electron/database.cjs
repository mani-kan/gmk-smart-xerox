
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

let db;

function initializeDatabase(userDataPath) {
  const dataDirectory = path.join(userDataPath, "GMK-SMART-XEROX");

  fs.mkdirSync(dataDirectory, { recursive: true });

  const databasePath = path.join(dataDirectory, "gmk-smart-xerox.db");

  db = new Database(databasePath);

  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      mobile TEXT,
      email TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_mobile
    ON customers(mobile)
    WHERE mobile IS NOT NULL AND mobile <> '';

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER,
      status TEXT NOT NULL DEFAULT 'Draft',
      subtotal_paise INTEGER NOT NULL DEFAULT 0,
      tax_paise INTEGER NOT NULL DEFAULT 0,
      total_paise INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      amount_paise INTEGER NOT NULL,
      method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      transaction_reference TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS pricing_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      service TEXT NOT NULL,
      paper_size TEXT NOT NULL,
      color_mode TEXT NOT NULL,
      sides TEXT NOT NULL,
      min_quantity INTEGER NOT NULL,
      max_quantity INTEGER,
      price_per_sheet_paise INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  createOrderTables();

  return {
    connected: true,
    databaseName: "gmk-smart-xerox.db"
  };
}

function getDatabaseStatus() {
  if (!db) return { connected: false };

  db.prepare("SELECT 1").get();

  return {
    connected: true,
    databaseName: "gmk-smart-xerox.db"
  };
}

function listCustomers(search = "") {
  const term = `%${search.trim()}%`;

  return db.prepare(`
    SELECT
      c.id,
      c.name,
      c.mobile,
      c.email,
      c.created_at,
      COUNT(o.id) AS total_orders
    FROM customers c
    LEFT JOIN orders o ON o.customer_id = c.id
    WHERE c.name LIKE ?
       OR COALESCE(c.mobile, '') LIKE ?
       OR COALESCE(c.email, '') LIKE ?
    GROUP BY c.id
    ORDER BY c.id DESC
  `).all(term, term, term);
}

function createCustomer(data) {
  const name = data.name.trim();
  const mobile = data.mobile || null;
  const email = data.email.trim() || null;

  const result = db.prepare(`
    INSERT INTO customers (name, mobile, email)
    VALUES (?, ?, ?)
  `).run(name, mobile, email);

  return db.prepare(`
    SELECT * FROM customers WHERE id = ?
  `).get(result.lastInsertRowid);
}

function updateCustomer(data) {
  db.prepare(`
    UPDATE customers
    SET name = ?, mobile = ?, email = ?
    WHERE id = ?
  `).run(
    data.name.trim(),
    data.mobile || null,
    data.email.trim() || null,
    data.id
  );

  return db.prepare(`
    SELECT * FROM customers WHERE id = ?
  `).get(data.id);
}

function getCustomerHistory(customerId) {
  return db.prepare(`
    SELECT
      id,
      order_number,
      status,
      total_paise,
      created_at
    FROM orders
    WHERE customer_id = ?
    ORDER BY id DESC
  `).all(customerId);
}
function createOrder(data) {
  if (!db) throw new Error("Database not initialized.");

  const customerId = data.customerId ? Number(data.customerId) : null;
  const subtotal = Number(data.subtotalPaise || 0);
  const tax = Number(data.taxPaise || 0);
  const total = Number(data.totalPaise || 0);

  if (customerId !== null) {
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      throw new Error("Invalid customer ID.");
    }

    const customer = db.prepare(
      "SELECT id FROM customers WHERE id = ?"
    ).get(customerId);

    if (!customer) throw new Error("Customer not found.");
  }

  for (const amount of [subtotal, tax, total]) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Invalid order amount.");
    }
  }

  if (subtotal + tax !== total) {
    throw new Error("Order total does not match subtotal and tax.");
  }

  const orderNumber =
    "GMK-" +
    new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14) +
    "-" +
    Math.floor(1000 + Math.random() * 9000);

  const result = db.prepare(`
    INSERT INTO orders (
      order_number,
      customer_id,
      status,
      subtotal_paise,
      tax_paise,
      total_paise
    )
    VALUES (?, ?, 'Draft', ?, ?, ?)
  `).run(orderNumber, customerId, subtotal, tax, total);

  return getOrderById(Number(result.lastInsertRowid));
}
function addOrderDocument(data) {
  const result = db.prepare(`
    INSERT INTO order_documents (
      order_id,
      original_name,
      stored_name,
      file_path,
      file_type,
      file_size
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    data.orderId,
    data.originalName,
    data.storedName,
    data.filePath,
    data.fileType,
    data.fileSize
  );

  return db.prepare(`
    SELECT * FROM order_documents WHERE id = ?
  `).get(result.lastInsertRowid);
}

function getOrders(search = "") {
  const term = `%$DIL0%`;

  return db.prepare(`
    SELECT
      o.id,
      o.order_number,
      o.customer_id,
      o.status,
      o.subtotal_paise,
      o.tax_paise,
      o.total_paise,
      o.created_at,
      c.name AS customer_name,
      c.mobile AS customer_mobile
    FROM orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.order_number LIKE ?
       OR COALESCE(c.name, '') LIKE ?
       OR COALESCE(c.mobile, '') LIKE ?
    ORDER BY o.id DESC
  `).all(term, term, term);
}

function getOrderById(id) {
  const orderId = Number(id);

  if (!Number.isSafeInteger(orderId) || orderId <= 0) {
    throw new Error("Invalid order ID.");
  }

  const order = db.prepare(`
    SELECT
      o.*,
      c.name AS customer_name,
      c.mobile AS customer_mobile,
      c.email AS customer_email
    FROM orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.id = ?
  `).get(orderId);

  if (!order) return null;

  order.documents = db.prepare(`
    SELECT * FROM order_documents
    WHERE order_id = ?
    ORDER BY id ASC
  `).all(orderId);

  order.items = db.prepare(`
    SELECT * FROM order_items
    WHERE order_id = ?
    ORDER BY id ASC
  `).all(orderId);

  return order;
}

function createOrderTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      document_id INTEGER NOT NULL,
      color_mode TEXT NOT NULL CHECK(color_mode IN ('bw', 'color')),
      sides TEXT NOT NULL CHECK(sides IN ('single', 'double')),
      paper_size TEXT NOT NULL,
      copies INTEGER NOT NULL DEFAULT 1,
      page_range TEXT,
      physical_sheets INTEGER NOT NULL DEFAULT 0,
      price_paise INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (document_id) REFERENCES order_documents(id)
    );
  `);
}

module.exports = {
  initializeDatabase,
  getDatabaseStatus,
  listCustomers,
  createCustomer,
  updateCustomer,
  getCustomerHistory,
  createOrder,
  getOrders,
  getOrderById,
  addOrderDocument
};

