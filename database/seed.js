/**
 * ============================================
 * ADIA v2.0 — Idempotent Database Seed
 * ============================================
 * Seeds a demo business tenant (demo@adia.app),
 * standard food & beverage products, open_days, and 14 days
 * of realistic orders (dine-in + delivery, including 3x$1.00 combos).
 *
 * Usage:
 *   DATABASE_URL=postgres://... node database/seed.js
 *   (or from backend/: npm run seed)
 */

const fs = require('fs');
const path = require('path');

function requireDep(name) {
  try {
    return require(name);
  } catch (err) {
    return require(path.join(__dirname, '../backend/node_modules', name));
  }
}

const dotenv = requireDep('dotenv');
dotenv.config({ path: path.join(__dirname, '../backend/.env') });
dotenv.config();

const { Pool } = requireDep('pg');
const bcrypt = requireDep('bcrypt');

function getElSalvadorDateString(offsetDays = 0) {
  const now = new Date();
  const svNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/El_Salvador' }));
  svNow.setDate(svNow.getDate() + offsetDays);
  const year = svNow.getFullYear();
  const month = String(svNow.getMonth() + 1).padStart(2, '0');
  const day = String(svNow.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calculateCrossItemSmallPromo(itemsWithProducts) {
  const smallUnits = [];
  const processed = itemsWithProducts.map((item) => ({
    ...item,
    unit_price: Number.parseFloat(item.price),
    line_total: 0
  }));

  processed.forEach((item, idx) => {
    if (item.is_small) {
      for (let i = 0; i < item.quantity; i++) {
        smallUnits.push({ idx, price: item.unit_price });
      }
    } else {
      item.line_total = Number((item.quantity * item.unit_price).toFixed(2));
    }
  });

  const totalSmall = smallUnits.length;
  const fullGroups = Math.floor(totalSmall / 3);
  const discountedCount = fullGroups * 3;

  // Allocate $1.00 per group of 3 proportionally (0.33, 0.33, 0.34 per trio)
  for (let i = 0; i < smallUnits.length; i++) {
    const { idx, price } = smallUnits[i];
    if (i < discountedCount) {
      const posInTrio = i % 3;
      const unitCharge = posInTrio === 2 ? 0.34 : 0.33;
      processed[idx].line_total = Number((processed[idx].line_total + unitCharge).toFixed(2));
    } else {
      processed[idx].line_total = Number((processed[idx].line_total + price).toFixed(2));
    }
  }

  return processed;
}

const DEMO_PRODUCTS = [
  // Productos pequeños (elegibles para promo 3x$1.00)
  { name: 'Snack Clásico', price: 0.40, is_small: true },
  { name: 'Bocado de Queso', price: 0.40, is_small: true },
  { name: 'Empanada Pequeña', price: 0.40, is_small: true },
  { name: 'Mini Taco Especial', price: 0.45, is_small: true },
  // Productos regulares / especiales
  { name: 'Combo Especial', price: 1.50, is_small: false },
  { name: 'Plato del Día', price: 2.50, is_small: false },
  // Bebidas
  { name: 'Refresco Natural', price: 1.00, is_small: false },
  { name: 'Café Americano', price: 0.75, is_small: false },
  { name: 'Bebida Lata', price: 1.25, is_small: false }
];

async function seed() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is required to run seed.');
  }

  const useSsl =
    process.env.DB_SSL === 'true' ||
    /sslmode=require|neon\.tech|render\.com/i.test(process.env.DATABASE_URL);

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : false
  });

  const client = await pool.connect();

  try {
    console.log('🌱 Running schema migration...');
    const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await client.query(schemaSql);

    await client.query('BEGIN');

    const demoEmail = 'demo@adia.app';
    const demoPassword = process.env.DEMO_USER_PASSWORD || 'DemoAdia2026!';
    const passwordHash = await bcrypt.hash(demoPassword, 10);

    // Upsert demo user idempotently
    let userRes = await client.query('SELECT id, email FROM users WHERE email = $1', [demoEmail]);
    let userId;

    if (userRes.rows.length === 0) {
      const insertUser = await client.query(
        `INSERT INTO users (email, password_hash, business_name, is_active, trial_ends_at)
         VALUES ($1, $2, $3, true, NOW() + INTERVAL '365 days')
         RETURNING id`,
        [demoEmail, passwordHash, 'ADIA Demo Business']
      );
      userId = insertUser.rows[0].id;
      console.log(`✅ Created demo tenant: ${demoEmail} (id=${userId})`);
    } else {
      userId = userRes.rows[0].id;
      console.log(`ℹ️  Demo tenant already exists: ${demoEmail} (id=${userId})`);
    }

    // Upsert products idempotently
    const productMap = [];
    for (const prod of DEMO_PRODUCTS) {
      const existing = await client.query(
        `SELECT id, name, price, is_small
         FROM products
         WHERE user_id = $1 AND LOWER(name) = LOWER($2)`,
        [userId, prod.name]
      );

      if (existing.rows.length === 0) {
        const inserted = await client.query(
          `INSERT INTO products (user_id, name, price, is_small)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, price, is_small`,
          [userId, prod.name, prod.price, prod.is_small]
        );
        productMap.push(inserted.rows[0]);
      } else {
        productMap.push(existing.rows[0]);
      }
    }
    console.log(`✅ Verified ${productMap.length} demo products.`);

    // Seed 14 days of open_days and orders only if user has no orders yet
    const existingOrders = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM orders WHERE user_id = $1',
      [userId]
    );

    if (existingOrders.rows[0].cnt === 0) {
      const snackClasico = productMap.find((p) => p.name === 'Snack Clásico');
      const bocadoQueso = productMap.find((p) => p.name === 'Bocado de Queso');
      const empanadaPequena = productMap.find((p) => p.name === 'Empanada Pequeña');
      const miniTaco = productMap.find((p) => p.name === 'Mini Taco Especial');
      const comboEspecial = productMap.find((p) => p.name === 'Combo Especial');
      const refrescoNatural = productMap.find((p) => p.name === 'Refresco Natural');
      const cafeAmericano = productMap.find((p) => p.name === 'Café Americano');

      let createdOrders = 0;

      for (let offset = -13; offset <= 0; offset++) {
        const dayStr = getElSalvadorDateString(offset);
        // Mark Monday (-7 or day-of-week == 1) as closed once for realistic calendar, except today
        const dayObj = new Date(`${dayStr}T12:00:00Z`);
        const isClosedDay = offset !== 0 && dayObj.getUTCDay() === 1;

        await client.query(
          `INSERT INTO open_days (user_id, date, is_open)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, date) DO NOTHING`,
          [userId, dayStr, !isClosedDay]
        );

        if (isClosedDay) {
          continue;
        }

        // Create 3 realistic orders per open day (mix of dine-in, delivery, and 3x$1.00 combos)
        const dailyTemplates = [
          {
            is_delivery: false,
            delivery_cost: 0,
            items: [
              { product: snackClasico, quantity: 2 },
              { product: bocadoQueso, quantity: 1 }, // 2 + 1 = 3 small -> $1.00 combo!
              { product: refrescoNatural, quantity: 1 }
            ]
          },
          {
            is_delivery: true,
            delivery_cost: 1.50,
            items: [
              { product: empanadaPequena, quantity: 3 },
              { product: miniTaco, quantity: 3 },
              { product: cafeAmericano, quantity: 2 }
            ]
          },
          {
            is_delivery: offset % 2 === 0,
            delivery_cost: offset % 2 === 0 ? 2.00 : 0,
            items: [
              { product: comboEspecial, quantity: 2 },
              { product: snackClasico, quantity: 3 },
              { product: refrescoNatural, quantity: 2 }
            ]
          }
        ];

        for (const tpl of dailyTemplates) {
          const pricedItems = calculateCrossItemSmallPromo(
            tpl.items.map((it) => ({
              product_id: it.product.id,
              quantity: it.quantity,
              price: it.product.price,
              is_small: it.product.is_small
            }))
          );

          const itemsSubtotal = pricedItems.reduce((acc, it) => acc + it.line_total, 0);
          const total = Number((itemsSubtotal + tpl.delivery_cost).toFixed(2));

          const orderInsert = await client.query(
            `INSERT INTO orders (user_id, business_day, is_delivery, delivery_cost, total)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [userId, dayStr, tpl.is_delivery, tpl.delivery_cost, total]
          );
          const orderId = orderInsert.rows[0].id;

          for (const item of pricedItems) {
            await client.query(
              `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
               VALUES ($1, $2, $3, $4, $5)`,
              [orderId, item.product_id, item.quantity, item.unit_price, item.line_total]
            );
          }
          createdOrders++;
        }
      }
      console.log(`✅ Seeded ${createdOrders} demo orders across 14 days.`);
    } else {
      console.log(`ℹ️  Orders already exist (${existingOrders.rows[0].cnt}); skipping order seed.`);
    }

    await client.query('COMMIT');
    console.log('🎉 ADIA seed completed successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  seed();
}

module.exports = { seed, calculateCrossItemSmallPromo };
