import type { Db } from './db.ts';

/** A made-up pottery shop. sku, name, category, baht, stock, description. The pictures were drawn for it. */
const POTS: [string, string, string, number, number, string][] = [
  ['CUP-CEL', 'Celadon cup', 'Cups', 320, 24, 'Thin wall, pale green glaze with fine crackle. Holds 180 ml.'],
  ['CUP-TEN', 'Tenmoku cup', 'Cups', 340, 18, 'Dark iron glaze that breaks to rust at the rim. Holds 200 ml.'],
  ['MUG-OAT', 'Oat mug', 'Cups', 420, 30, 'Speckled stoneware with a handle for three fingers. Holds 350 ml.'],
  ['MUG-IND', 'Indigo mug', 'Cups', 450, 3, 'Deep blue outside, white inside. Holds 350 ml.'],
  ['BWL-RIC', 'Rice bowl', 'Bowls', 280, 40, 'Small bowl with a high foot that stays cool in the hand. 12 cm.'],
  ['BWL-NDL', 'Noodle bowl', 'Bowls', 590, 16, 'Wide and deep enough for soup, noodles and an egg. 20 cm.'],
  ['BWL-MIX', 'Mixing bowl', 'Bowls', 890, 7, 'Heavy base, lip for pouring. 26 cm.'],
  ['PLT-SID', 'Side plate', 'Plates', 360, 28, 'Flat plate with a turned edge. 18 cm.'],
  ['PLT-DIN', 'Dinner plate', 'Plates', 640, 20, 'Matt white with a bare clay rim. 27 cm.'],
  ['PLT-FSH', 'Serving plate', 'Plates', 780, 0, 'Large and slightly curved, for a whole fish. 34 cm.'],
  ['VAS-BUD', 'Bud vase', 'Vases', 380, 22, 'For one stem. Narrow neck, round belly. 12 cm.'],
  ['VAS-TAL', 'Tall vase', 'Vases', 1290, 5, 'Slim shoulder vase for branches. 38 cm.'],
  ['VAS-MOO', 'Moon jar', 'Vases', 2450, 2, 'Two bowls joined into one round jar, never quite even. 28 cm.'],
  ['TEA-SML', 'Small teapot', 'Teapots', 1150, 9, 'Side handle, built-in strainer. Two cups, 300 ml.'],
  ['TEA-FAM', 'Family teapot', 'Teapots', 1690, 6, 'Overhead cane handle. Six cups, 1.1 l.'],
];

/** Only for an empty shop. Otherwise a product that was taken out would be back after every restart. */
export function seed(db: Db): void {
  if (db.prepare('SELECT 1 FROM products LIMIT 1').get()) return;
  const insert = db.prepare(
    'INSERT INTO products (sku, name, category, price, stock, description, image) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (const [sku, name, category, baht, stock, description] of POTS) {
    insert.run(sku, name, category, baht * 100, stock, description, `/images/${sku.toLowerCase()}.png`);
  }
}
