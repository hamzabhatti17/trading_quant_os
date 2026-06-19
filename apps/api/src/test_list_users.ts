import { db, pool } from './db/client';
import { users } from './db/schema';

async function listUsers() {
  console.log('Querying all users...');
  try {
    const list = await db.select().from(users);
    console.log('Users in DB:');
    console.table(list.map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role, is_active: u.is_active })));
  } catch (error) {
    console.error('Error listing users:', error);
  } finally {
    await pool.end();
  }
}

listUsers();
