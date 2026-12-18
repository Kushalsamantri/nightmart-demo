import { Router, type Request, type Response } from "express";
import { db } from "../db/database.js";

export const healthRouter = Router();

type ComponentStatus = "healthy" | "unhealthy";

interface ComponentCheck {
  component: string;
  status: ComponentStatus;
  latencyMs: number;
  details?: string;
}

function checkTable(component: string, tableName: string): ComponentCheck {
  const start = Date.now();
  try {
    db.prepare(`SELECT 1 AS ok FROM ${tableName} LIMIT 1`).get();
    return {
      component,
      status: "healthy",
      latencyMs: Date.now() - start
    };
  } catch (error) {
    return {
      component,
      status: "unhealthy",
      latencyMs: Date.now() - start,
      details: error instanceof Error ? error.message : "Database check failed"
    };
  }
}

function checkDatabase(): ComponentCheck {
  const start = Date.now();
  try {
    const result = db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
    return {
      component: "database",
      status: result?.ok === 1 && db.open ? "healthy" : "unhealthy",
      latencyMs: Date.now() - start
    };
  } catch (error) {
    return {
      component: "database",
      status: "unhealthy",
      latencyMs: Date.now() - start,
      details: error instanceof Error ? error.message : "Database unreachable"
    };
  }
}

function runAllChecks(): ComponentCheck[] {
  return [
    { component: "backend", status: "healthy", latencyMs: 0 },
    checkDatabase(),
    checkTable("products", "products"),
    checkTable("auth", "users"),
    checkTable("cart", "carts"),
    checkTable("checkout", "orders")
  ];
}

healthRouter.get("/", (req: Request, res: Response) => {
  const checks = runAllChecks();
  const allHealthy = checks.every((c) => c.status === "healthy");

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? "healthy" : "degraded",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    components: checks,
    requestId: req.requestId
  });
});

healthRouter.get("/:component", (req: Request, res: Response) => {
  const component = String(req.params.component).toLowerCase();
  const checks = runAllChecks();
  const match = checks.find((c) => c.component === component);

  if (!match) {
    res.status(404).json({
      error: {
        code: "UNKNOWN_COMPONENT",
        message: `Unknown health component: ${component}`,
        available: checks.map((c) => c.component)
      },
      requestId: req.requestId
    });
    return;
  }

  res.status(match.status === "healthy" ? 200 : 503).json({
    ...match,
    timestamp: new Date().toISOString(),
    requestId: req.requestId
  });
});