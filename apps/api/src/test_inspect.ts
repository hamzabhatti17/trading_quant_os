import { db, pool } from './db/client';

async function inspectForeignKeys() {
  console.log('Querying database foreign keys pointing to the "users" table...');
  try {
    const query = `
      SELECT
        tc.table_name AS foreign_table,
        kcu.column_name AS foreign_column,
        ccu.table_name AS referenced_table,
        ccu.column_name AS referenced_column,
        rc.delete_rule AS delete_rule
      FROM information_schema.table_constraints AS tc
      JOIN information_schema.key_column_usage AS kcu
        ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage AS ccu
        ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
      JOIN information_schema.referential_constraints AS rc
        ON rc.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND ccu.table_name = 'users';
    `;

    const result = await pool.query(query);
    console.log('Foreign key constraints found:');
    console.table(result.rows);

  } catch (error: any) {
    console.error('Error querying constraints:', error);
  } finally {
    await pool.end();
  }
}

inspectForeignKeys();
