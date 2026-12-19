import { Hono } from 'hono';

export default new Hono().get('/ping', (c) => c.text('pong'));
