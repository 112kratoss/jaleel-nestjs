
import postgres from 'postgres';
import * as dotenv from 'dotenv';
dotenv.config();

const connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/jaleel';
const sql = postgres(connectionString);

async function main() {
    console.log('Running migration to add site_code columns...');

    try {
        await sql`ALTER TABLE draft_orders ADD COLUMN IF NOT EXISTS site_code text;`;
        console.log('Added site_code to draft_orders.');
    } catch (e) {
        console.error('Error adding site_code to draft_orders:', e);
    }

    try {
        await sql`ALTER TABLE draft_orders ADD COLUMN IF NOT EXISTS customer_code text;`;
        console.log('Added customer_code to draft_orders.');
    } catch (e) {
        console.error('Error adding customer_code to draft_orders:', e);
    }

    try {
        await sql`ALTER TABLE confirmed_orders ADD COLUMN IF NOT EXISTS site_code text;`;
        console.log('Added site_code to confirmed_orders.');
    } catch (e) {
        console.error('Error adding site_code to confirmed_orders:', e);
    }

    await sql.end();
    console.log('Done.');
}

main();
