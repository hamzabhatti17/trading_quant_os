import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { DatabaseError } from 'pg';
import { ZodError } from 'zod';

import { AppError } from '../utils/typed-errors';

const errorHandlerPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    // Cast to Error for safe property access — Fastify guarantees Error-like objects
    const err = error as Error & Record<string, unknown>;

    // 1. AppError (typed errors)
    if (err instanceof AppError) {
      if (err.statusCode >= 500) {
        request.log.error(
          {
            err,
            context: err.context,
            requestId,
          },
          'Application error occurred'
        );
      }

      return reply.status(err.statusCode).send({
        success: false,
        error: err.code,
        message: err.message,
        statusCode: err.statusCode,
        requestId,
      });
    }

    // 2. ZodError (validation)
    if (err instanceof ZodError) {
      return reply.status(422).send({
        success: false,
        error: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: err.flatten().fieldErrors,
        requestId,
      });
    }

    // 3. DatabaseError / PostgresError
    // Detect pg DatabaseError by instance, name, or the presence of the
    // pg-specific `severity` field (e.g. 'ERROR', 'FATAL', 'PANIC').
    const isDatabaseError =
      err instanceof DatabaseError ||
      err.name === 'DatabaseError' ||
      err.name === 'PostgresError' ||
      (typeof err.severity === 'string' && typeof err.detail === 'string');

    if (isDatabaseError) {
      request.log.error(
        {
          err,
          db: {
            code: err.code,
            detail: err.detail,
            schema: err.schema,
            table: err.table,
            constraint: err.constraint,
          },
          requestId,
        },
        'Database error occurred'
      );

      return reply.status(500).send({
        success: false,
        error: 'DB_ERROR',
        message: 'Database error occurred',
        requestId,
      });
    }

    // 4. Generic Error — log full stack trace, never expose to client
    request.log.error(
      {
        err,
        requestId,
      },
      'Unhandled system error occurred'
    );

    return reply.status(500).send({
      success: false,
      error: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      requestId,
    });
  });
};

export default fp(errorHandlerPlugin, { name: 'error-handler-plugin' });
