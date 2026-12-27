import { ApiResponse } from '@quant-os/shared-types';
import { FastifyReply, FastifyRequest } from 'fastify';

import { config } from '../config';

export const QUANT_TIMEOUT_MS = 30_000;

/** The engine answers only callers that send this shared key (except /health). */
export function engineAuthHeaders(): Record<string, string> {
  return { 'x-internal-key': config.INTERNAL_API_KEY };
}

/** fetch() against the quant engine: adds the shared key and a timeout. */
export async function engineFetch(
  url: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
  timeoutMs: number = QUANT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers, ...engineAuthHeaders() },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonOrText(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Forward a request to the engine and wrap the answer in the standard envelope. */
export async function proxyJson(
  path: string,
  request: FastifyRequest,
  reply: FastifyReply,
  method: 'GET' | 'POST',
  action: string
): Promise<ApiResponse<unknown>> {
  try {
    const response = await engineFetch(`${config.QUANT_ENGINE_URL}${path}`, { method });
    const payload = await readJsonOrText(response);

    if (!response.ok) {
      request.log.warn(
        { action: `${action}_error`, status: response.status, body: payload },
        'Quant engine returned a non-OK response'
      );
      // An engine 401 means our shared key is wrong, not that the user's session
      // expired; passing it through would make the dashboard log the user out.
      reply.status(response.status === 401 ? 502 : response.status);
      return {
        success: false,
        data: null,
        error:
          typeof payload === 'string'
            ? payload
            : (payload as { detail?: string } | null)?.detail ??
              `Quant engine error: HTTP ${response.status}`,
        requestId: request.id,
      };
    }

    return { success: true, data: payload, requestId: request.id };
  } catch (error: unknown) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? `Quant engine request timed out after ${QUANT_TIMEOUT_MS}ms`
      : error instanceof Error ? error.message : 'Failed to reach quant engine';
    request.log.error({ err: error, action: `${action}_failure` }, message);
    reply.status(isAbort ? 504 : 502);
    return { success: false, data: null, error: message, requestId: request.id };
  }
}
