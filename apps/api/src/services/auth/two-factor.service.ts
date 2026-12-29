import type { TwoFactorState } from '@quant-os/shared-types';
import { and, eq, isNull, lt, or } from 'drizzle-orm';

import { db } from '../../db/client';
import { users } from '../../db/schema';
import { AppError, ErrorCode } from '../../utils/typed-errors';
import { decrypt, encrypt, secretsAvailable } from '../secrets';

import { matchStep, newSecret } from './totp';

const MAX_WRONG = 5;
const LOCK_MS = 5 * 60_000;
const wrong = new Map<string, { count: number; until: number }>();
const purpose = (userId: string): string => `totp:${userId}`;

class TwoFactorService {
  private async user(id: string) {
    const [row] = await db.select().from(users).where(eq(users.id, id));
    if (!row) throw new AppError(ErrorCode.UNAUTHORIZED, 'User not found', 401);
    return row;
  }

  async state(id: string): Promise<TwoFactorState> {
    return { available: secretsAvailable(), enabled: (await this.user(id)).totp_enabled };
  }

  /** A new secret; it has no effect until `enable` is called with a code made from it. */
  async setup(id: string): Promise<{ secret: string; uri: string }> {
    const user = await this.user(id);
    if (user.totp_enabled) throw AppError.conflict('Two-step login is already on');
    const secret = newSecret();
    await db.update(users).set({ totp_secret_enc: encrypt(secret, purpose(id)) }).where(eq(users.id, id));
    const label = encodeURIComponent(`Quant OS:${user.email}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Quant%20OS` };
  }

  async enable(id: string, code: string): Promise<void> {
    await this.check(id, code);
    await db.update(users).set({ totp_enabled: true }).where(eq(users.id, id));
  }

  async disable(id: string, code: string): Promise<void> {
    await this.require(id, code);
    await db.update(users).set({ totp_enabled: false, totp_secret_enc: null }).where(eq(users.id, id));
  }

  /** For actions that are not possible without two-step login. */
  async require(id: string, code: string | undefined): Promise<void> {
    if (!(await this.user(id)).totp_enabled) {
      throw new AppError(ErrorCode.TOTP_REQUIRED, 'Turn on two-step login first', 403);
    }
    await this.check(id, code);
  }

  /** For actions that ask for a code only from users who turned two-step login on. */
  async requireIfEnabled(id: string, code: string | undefined): Promise<void> {
    if ((await this.user(id)).totp_enabled) await this.check(id, code);
  }

  private async check(id: string, code: string | undefined): Promise<void> {
    const fails = wrong.get(id);
    if (fails && fails.count >= MAX_WRONG) {
      if (Date.now() < fails.until) throw new AppError(ErrorCode.TOTP_INVALID, 'Too many wrong codes. Try again in 5 minutes.', 429);
      wrong.delete(id);
    }
    if (!code) throw new AppError(ErrorCode.TOTP_REQUIRED, 'Enter the code from your authenticator app', 403);

    const { totp_secret_enc } = await this.user(id);
    if (!totp_secret_enc) throw AppError.conflict('Start the two-step login setup first');
    const step = matchStep(decrypt(totp_secret_enc, purpose(id)), code, Date.now());
    if (step === null) {
      wrong.set(id, { count: (wrong.get(id)?.count ?? 0) + 1, until: Date.now() + LOCK_MS });
      throw new AppError(ErrorCode.TOTP_INVALID, 'The code is wrong', 403);
    }
    const used = await db
      .update(users)
      .set({ totp_last_step: step })
      .where(and(eq(users.id, id), or(isNull(users.totp_last_step), lt(users.totp_last_step, step))))
      .returning({ id: users.id });
    if (used.length === 0) throw new AppError(ErrorCode.TOTP_INVALID, 'This code was already used. Wait for the next one.', 403);
    wrong.delete(id);
  }
}

export const twoFactor = new TwoFactorService();
