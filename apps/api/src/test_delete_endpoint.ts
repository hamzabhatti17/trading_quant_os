import { db, pool } from './db/client';
import { users } from './db/schema';
import { eq } from 'drizzle-orm';
import * as jwt from 'jsonwebtoken';
import { config } from './config';

async function testDeleteEndpoint() {
  console.log('Starting endpoint delete test...');
  try {
    // 1. Get Admin user
    const [admin] = await db.select().from(users).where(eq(users.email, 'admin@quantos.local')).limit(1);
    if (!admin) {
      console.error('Admin user not found in DB!');
      return;
    }

    // 2. Create a dummy user to delete
    const [dummy] = await db.insert(users).values({
      name: 'Temp Delete Me',
      email: 'temp_del_endpoint@quantos.local',
      password_hash: 'dummyhash',
      role: 'viewer',
      is_active: true,
    }).returning();
    if (!dummy) {
      console.error('Failed to create dummy user');
      return;
    }
    console.log(`Created dummy user: ${dummy.id}`);

    // 3. Sign JWT for admin
    const token = jwt.sign(
      { id: admin.id, email: admin.email, role: admin.role },
      config.JWT_SECRET,
      { expiresIn: '15m' }
    );

    // 4. Send DELETE request to the running server
    const url = `http://localhost:4000/api/admin/users/${dummy.id}`;
    console.log(`Sending DELETE request to ${url}...`);
    
    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      }
    });

    console.log(`Response Status: ${response.status} ${response.statusText}`);
    const body = await response.text();
    console.log('Response Body:', body);

  } catch (error: any) {
    console.error('Request failed with error:', error);
  } finally {
    await pool.end();
  }
}

testDeleteEndpoint();
