import { db } from './src/db/client';
import { aiStrategyDrafts, strategies } from './src/db/schema';
import { eq } from 'drizzle-orm';

async function testApprove() {
  const id = '00864bfb-2941-4b1e-b02c-07e1da15e21c';
  console.log(`Testing approval for draft ID: ${id}`);

  try {
    const [draft] = await db
      .select()
      .from(aiStrategyDrafts)
      .where(eq(aiStrategyDrafts.id, id));

    if (!draft) {
      console.error('Draft not found!');
      return;
    }

    console.log('Draft found:', draft.name);

    console.log('Inserting into strategies table...');
    const [newStrategy] = await db
      .insert(strategies)
      .values({
        name: draft.name,
        description: draft.hypothesis,
        version: 1,
        status: 'draft',
        rules_json: draft.rules_json_draft,
        asset_classes: ['crypto'],
        supported_pairs: draft.pair_recommendation || [],
        sessions: draft.session_recommendation || [],
        min_rr_to_generate: draft.expected_rr,
        preferred_rr: draft.expected_rr,
        notes: draft.reasoning,
      })
      .returning();

    console.log('Strategy created successfully:', newStrategy.id);

    console.log('Updating strategy draft...');
    await db
      .update(aiStrategyDrafts)
      .set({
        is_approved: true,
        generated_strategy_id: newStrategy.id,
        reviewed_at: new Date(),
      })
      .where(eq(aiStrategyDrafts.id, id));

    console.log('Draft updated successfully!');
  } catch (err: any) {
    console.error('Database Error during approval:', err.message);
    if (err.detail) console.error('DB Detail:', err.detail);
    if (err.hint) console.error('DB Hint:', err.hint);
    console.error(err);
  }
}

testApprove();
