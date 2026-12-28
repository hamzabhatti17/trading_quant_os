import { randomBytes } from 'crypto';

import { eq } from 'drizzle-orm';

import { config } from '../config';
import { db } from '../db/client';
import { riskState } from '../db/schema';
import { AppError, ErrorCode } from '../utils/typed-errors';
import { logger } from '../utils/logger';

/**
 * Alerts through a Telegram bot. The bot's token comes from TELEGRAM_BOT_TOKEN;
 * the chat is linked from the Risk page with a one-time code, so nobody else who
 * finds the bot can receive the alerts. The token is part of the request address:
 * never log that address.
 */

const LINK_TTL_MS = 10 * 60_000;

interface TelegramReply<T> {
  ok: boolean;
  result?: T;
  description?: string;
  parameters?: { retry_after?: number };
}
interface Update {
  message?: { text?: string; chat: { id: number; title?: string; first_name?: string; username?: string } };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

class TelegramService {
  /** undefined until read from the database; kept so alerts still go out when it is down. */
  private chatId: string | null | undefined;
  private link: { code: string; expires: number } | null = null;

  get configured(): boolean {
    return !!config.TELEGRAM_BOT_TOKEN;
  }

  private async call<T>(method: string, body: Record<string, unknown> = {}): Promise<TelegramReply<T>> {
    try {
      const response = await fetch(`https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      return (await response.json()) as TelegramReply<T>;
    } catch {
      return { ok: false, description: 'Telegram could not be reached' };
    }
  }

  private async getChatId(): Promise<string | null> {
    if (this.chatId === undefined) {
      const [row] = await db.select({ id: riskState.telegram_chat_id }).from(riskState).where(eq(riskState.id, 1));
      this.chatId = row?.id ?? null;
    }
    return this.chatId;
  }

  /** Returns null when the message was delivered, otherwise what went wrong. */
  async send(text: string): Promise<string | null> {
    if (!this.configured) return 'TELEGRAM_BOT_TOKEN is not set';
    const chat_id = await this.getChatId();
    if (!chat_id) return 'No chat is linked';

    let problem = '';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const reply = await this.call('sendMessage', { chat_id, text, disable_web_page_preview: true });
      if (reply.ok) return null;
      problem = reply.description ?? 'unknown error';
      if (attempt < 2) await sleep(Math.min(reply.parameters?.retry_after ?? 2 ** attempt, 30) * 1000);
    }
    return problem;
  }

  /** Send without making the caller wait or fail. */
  alert(text: string): void {
    this.send(text)
      .then((problem) => {
        if (problem) logger.warn({ problem }, 'Telegram alert was not delivered');
      })
      .catch((err: unknown) => logger.error({ err }, 'Telegram alert failed'));
  }

  /** Start linking: the user opens this address in Telegram and presses Start. */
  async startLink(): Promise<{ url: string }> {
    if (!this.configured) throw AppError.conflict('TELEGRAM_BOT_TOKEN is not set on the server');
    const me = await this.call<{ username: string }>('getMe');
    if (!me.ok || !me.result) {
      throw new AppError(ErrorCode.CONFLICT, `Telegram refused the bot token: ${me.description}`, 409);
    }
    this.link = { code: randomBytes(16).toString('hex'), expires: Date.now() + LINK_TTL_MS };
    return { url: `https://t.me/${me.result.username}?start=${this.link.code}` };
  }

  /** Finish linking: find the chat that sent the code. */
  async finishLink(): Promise<{ chat_name: string }> {
    if (!this.link || this.link.expires < Date.now()) throw AppError.conflict('The link expired. Start again.');
    const updates = await this.call<Update[]>('getUpdates', { timeout: 0, allowed_updates: ['message'] });
    if (!updates.ok) throw AppError.conflict(`Telegram: ${updates.description}`);

    const wanted = `/start ${this.link.code}`;
    const chat = updates.result?.find((u) => u.message?.text === wanted)?.message?.chat;
    if (!chat) throw AppError.conflict('No message from you yet. Open the bot in Telegram and press Start.');

    const chat_name = chat.title ?? chat.username ?? chat.first_name ?? String(chat.id);
    await this.saveChat(String(chat.id), chat_name);
    this.link = null;
    return { chat_name };
  }

  async unlink(): Promise<void> {
    await this.saveChat(null, null);
  }

  private async saveChat(id: string | null, name: string | null): Promise<void> {
    const values = { telegram_chat_id: id, telegram_chat_name: name };
    await db.insert(riskState).values({ id: 1, ...values }).onConflictDoUpdate({ target: riskState.id, set: values });
    this.chatId = id;
  }
}

export const telegram = new TelegramService();
