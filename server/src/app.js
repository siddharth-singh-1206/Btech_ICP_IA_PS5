import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { isDbConnected } from './config/db.js';
import { createAuthRouter } from './middlewares/auth.middleware.js';
import { errorHandler, notFoundHandler, sendSuccess } from './middlewares/error.middleware.js';
import dispatchRoutes from './routes/dispatch.routes.js';

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (req, res) => {
  return sendSuccess(
    res,
    {
      status: 'ok',
      db: isDbConnected() ? 'connected' : 'disconnected',
      uptimeSec: Math.floor(process.uptime()),
    },
    'Rapido-lite server is healthy'
  );
});

// Person 1 owned routes (mounted at /api and /api/v1)
const authRouter = createAuthRouter();
app.use('/api/auth', authRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/dispatch', dispatchRoutes);
app.use('/api/v1/dispatch', dispatchRoutes);

// Integration mount points for Person 2 & Person 4 (mounted dynamically when present)
export async function mountTeammateRoutes() {
  const optionalMounts = [
    { prefix: '/api/rides', v1Prefix: '/api/v1/rides', file: './routes/ride.routes.js' },
    { prefix: '/api/wallet', v1Prefix: '/api/v1/wallet', file: './routes/wallet.routes.js' },
    { prefix: '/api/captains', v1Prefix: '/api/v1/captains', file: './routes/captain.routes.js' },
    { prefix: '/api/admin', v1Prefix: '/api/v1/admin', file: './routes/admin.routes.js' },
  ];

  for (const mount of optionalMounts) {
    try {
      const mod = await import(mount.file);
      if (mod?.default) {
        app.use(mount.prefix, mod.default);
        app.use(mount.v1Prefix, mod.default);
        console.log(`[App] Mounted ${mount.prefix} and ${mount.v1Prefix} from ${mount.file}`);
      }
    } catch {
      // Teammate route file not yet created — skip cleanly
    }
  }
}

export function finalizeAppErrorHandlers() {
  app.use(notFoundHandler);
  app.use(errorHandler);
}

export default app;
