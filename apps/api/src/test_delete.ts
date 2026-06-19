import { db, pool } from './db/client';
import { users } from './db/schema';
import { eq } from 'drizzle-orm';

async function testDelete() {
  console.log('Attempting to delete user "testing@mail.com" (ID: 5d6f22d3-04b5-46d3-ab0f-5dbf63be6411)...');
  try {
    const id = '5d6f22d3-04b5-46d3-ab0f-5dbf63be6411';
    
    // Check if user exists
    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!user) {
      console.log('User testing@mail.com does not exist in DB.');
      return;
    }

    console.log(`Found user: ${user.name} (${user.email}). Attempting delete...`);
    await db.delete(users).where(eq(users.id, id));
    console.log('SUCCESS: User deleted successfully from database!');

  } catch (error: any) {
    console.error('FAILED: Database threw an error during deletion:');
    console.error(error);
  } finally {
    await pool.end();
  }
}

testDelete();
