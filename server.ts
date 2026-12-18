// AZRE DealDesk Server Entry
import express from "express";
import path from "path";

async function mountFrontendRoutes(frontendRouter: express.Router) {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    frontendRouter.use(vite.middlewares);
    return vite;
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    frontendRouter.use(express.static(distPath));
    frontendRouter.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    return null;
  }
}

function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((arg === '--port' || arg === '-p') && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg.startsWith('--port=') || arg.startsWith('-p=')) {
      const parsed = Number(arg.split('=')[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (/^\d{2,5}$/.test(arg) && (i === 0 || !args[i - 1].startsWith('-'))) {
      const parsed = Number(arg);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const npmPort = Number(process.env.npm_config_port);
  if (Number.isFinite(npmPort) && npmPort > 0) return npmPort;
  if (process.env.NODE_ENV === 'production') {
    const envPort = Number(process.env.PORT);
    if (Number.isFinite(envPort) && envPort > 0) return envPort;
  }
  return 3000;
}

async function startServer() {
  const app = express();
  const PORT = resolveServerPort();

  // Set Permissions-Policy header to allow Geolocation
  app.use((_req, res, next) => {
    res.setHeader("Permissions-Policy", "geolocation=(self)");
    next();
  });

  // Middleware to parse JSON bodies
  app.use(express.json({ limit: "50mb" }));

  const apiRouter = express.Router();
  const frontendRouter = express.Router();

  let apiReadyPromise: Promise<void> | null = null;
  const ensureApiReady = () => {
    if (!apiReadyPromise) {
      apiReadyPromise = import("./backend/apiRoutes")
        .then(({ mountApiRoutes }) => mountApiRoutes(apiRouter))
        .catch((err) => {
          console.error("Failed to initialize API routes:", err);
          apiReadyPromise = null;
          throw err;
        });
    }
    return apiReadyPromise;
  };

  let viteServer: { close: () => Promise<void> } | null = null;
  const frontendReadyPromise = mountFrontendRoutes(frontendRouter)
    .then((vite) => {
      viteServer = vite;
    })
    .catch((err) => {
      console.error("Failed to initialize frontend middleware:", err);
      throw err;
    });

  // Warm API routes in the background after initial page requests settle so cold Vite startup stays uncontended
  frontendReadyPromise.finally(() => {
    const timer = setTimeout(() => {
      ensureApiReady().catch(() => {});
    }, 15000);
    timer.unref?.();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use(async (req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path === '/api' ||
      req.path.startsWith('/.well-known/') ||
      req.path === '/auth/callback'
    ) {
      try {
        await ensureApiReady();
      } catch (err: any) {
        return res.status(500).json({ status: 'error', message: err?.message || 'API initialization failed' });
      }
    }
    next();
  });
  app.use(apiRouter);

  app.use(async (_req, res, next) => {
    try {
      await frontendReadyPromise;
    } catch (err: any) {
      return res.status(500).send(err?.message || 'Frontend initialization failed');
    }
    next();
  });
  app.use(frontendRouter);

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  httpServer.on('error', (err) => {
    console.error(`Server failed to listen on port ${PORT}:`, err);
    process.exit(1);
  });

  const shutdown = () => {
    try {
      httpServer.closeAllConnections?.();
      httpServer.close(() => {});
      viteServer?.close().catch(() => {});
    } finally {
      setTimeout(() => process.exit(0), 150);
    }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
