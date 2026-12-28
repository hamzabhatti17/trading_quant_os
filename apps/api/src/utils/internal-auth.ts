import { timingSafeEqual } from 'crypto';

import { FastifyRequest } from 'fastify';

import { config } from '../config';

/** True when the caller sent the shared key our own services use (x-internal-key). */
export function hasValidInternalKey(request: FastifyRequest): boolean {
  const provided = request.headers['x-internal-key'];
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(config.INTERNAL_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}
