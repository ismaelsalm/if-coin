import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import type { IfcoinRepository } from './repositories/types.js';
import { registerApiRoutes } from './routes/api.js';

export function buildApp(repo: IfcoinRepository) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.register(multipart, {
    limits: {
      files: 1,
      fields: 10,
      fileSize: 15 * 1024 * 1024,
    },
  });

  registerApiRoutes(app, repo);
  return app;
}
