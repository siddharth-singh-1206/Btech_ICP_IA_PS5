import http from 'http';
import app, { finalizeAppErrorHandlers, mountTeammateRoutes } from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { initSocketServer } from './realtime/socket.js';

async function bootstrap() {
  try {
    await connectDB();
  } catch (err) {
    console.warn(`[Server] MongoDB connection failed (${err.message}). Running in mock-contract mode where applicable.`);
  }

  await mountTeammateRoutes();
  finalizeAppErrorHandlers();

  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  httpServer.listen(env.port, () => {
    console.log(`[Server] Rapido-lite listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });
}

bootstrap();
