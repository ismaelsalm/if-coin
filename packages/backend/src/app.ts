import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { IfcoinRepository } from './repositories/types.js';
import { registerApiRoutes } from './routes/api.js';

export function buildApp(repo: IfcoinRepository) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  });

  registerApiRoutes(app, repo);
  return app;
}
