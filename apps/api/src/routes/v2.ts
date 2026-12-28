import express from "express";
import multer from "multer";
import { ZodError, z } from "zod";
import { RateLimiterMode } from "../types";
import expressWs from "express-ws";
import { searchController } from "../controllers/v2/search";
import { prepareTransport } from "../controllers/v2/platform/scrape-transport";
import { scrapeController } from "../controllers/v2/scrape";
import {
  parseController,
  parseMultipartPayloadMiddleware,
} from "../controllers/v2/parse";
import {
  limitFileTransfers,
  parseLocalUploadController,
  parseLocalUploadStorageGuard,
  parseUploadRefPayloadMiddleware,
  parseUploadUrlController,
} from "../controllers/v2/parse-upload";
import { parseFormatsController } from "../controllers/v2/parse-formats";
import { batchScrapeController } from "../controllers/v2/batch-scrape";
import { crawlController } from "../controllers/v2/crawl";
import { crawlParamsPreviewController } from "../controllers/v2/crawl-params-preview";
import { crawlParamsPreviewDeprecationMiddleware } from "../lib/crawl-params-preview-deprecation";
import { crawlStatusController } from "../controllers/v2/crawl-status";
import { mapController } from "../controllers/v2/map";
import { crawlErrorsController } from "../controllers/v2/crawl-errors";
import { ongoingCrawlsController } from "../controllers/v2/crawl-ongoing";
import { scrapeStatusController } from "../controllers/v2/scrape-status";
import { crawlCancelController } from "../controllers/v2/crawl-cancel";
import { concurrencyCheckController } from "../controllers/v2/concurrency-check";
import { crawlStatusWSController } from "../controllers/v2/crawl-status-ws";
import {
  authMiddleware as sharedAuthMiddleware,
  checkCreditsMiddleware,
  restrictedOptionsCountryCheck,
  idempotencyMiddleware,
  requestTimingMiddleware,
  wrap,
  isValidJobId,
  validateJobIdParam,
} from "./shared";
import { queueStatusController } from "../controllers/v2/queue-status";
import { usageController } from "../services/local-usage";
import {
  activityController,
  feedbackController,
} from "../controllers/v2/local-activity";
import type { RequestWithAuth } from "../controllers/v2/types";
import { openRequest, resolveRequestContext, service } from "../service";

import {
  createMonitor,
  listMonitors,
  readMonitor,
  updateMonitor,
  deleteMonitor,
  triggerMonitor,
  listChecks,
  readCheck,
} from "../controllers/v2/platform/monitors";
import {
  createBrowser,
  listBrowsers,
  browserView,
  executeBrowser,
  stopBrowser,
  profiles,
  deleteProfile,
  scrapeInteract,
  stopScrapeInteract,
} from "../controllers/v2/platform/browsers";
import {
  createAgent,
  listAgents,
  agentStatus,
  cancelAgent,
  agentTrace,
  agentSnapshot,
} from "../controllers/v2/platform/agents";
import {
  searchDeveloper,
  developerDocument,
  searchGov,
  searchPapers,
  getPaper,
  similarPapers,
  lookupProtein,
} from "../controllers/v2/platform/indexes";
import {
  getBot,
  putBot,
  deleteBot,
  verifyBot,
} from "../controllers/v2/platform/bot";
import {
  getThreat,
  putThreat,
  protectTargets,
} from "../controllers/v2/platform/threat";
import { askSupport } from "../controllers/v2/platform/support";
const rawBodyRecordSchema = z.record(z.string(), z.unknown());

// Every v2 route opts in to hosted MCP rate-limit minimums; /v1 routes do not.
const authMiddleware: typeof sharedAuthMiddleware = (mode, options = {}) =>
  sharedAuthMiddleware(mode, { ...options, hostedMcpRateLimit: true });

export const v2Router = express.Router();
expressWs(express()).applyTo(v2Router);

const parseUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fields: 64,
    fieldSize: 128 * 1024,
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
});

const parseUploadMiddleware: express.RequestHandler = (req, res, next) => {
  const upload = parseUpload.single("file");

  upload(req, res, (err: unknown) => {
    if (!err) {
      return next();
    }

    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({
        success: false,
        code: "BAD_REQUEST",
        error: "Uploaded file exceeds maximum size of 50MB.",
      });
    }

    return res.status(400).json({
      success: false,
      code: "BAD_REQUEST",
      error:
        (err instanceof Error && err.message) ||
        "Invalid multipart form-data request.",
    });
  });
};

const parsePayloadMiddleware = (
  req: RequestWithAuth<express.Request["params"], unknown, unknown>,
  res: express.Response,
  next: express.NextFunction,
) => {
  const contentType = req.headers["content-type"] || "";
  if (
    typeof contentType === "string" &&
    contentType.includes("multipart/form-data")
  ) {
    return parseUploadMiddleware(req, res, (err?: unknown) => {
      if (err) {
        return next(err);
      }
      return parseMultipartPayloadMiddleware(req, res, next);
    });
  }

  const parsedUploadRefBody = rawBodyRecordSchema.safeParse(req.body);
  if (parsedUploadRefBody.success && "uploadRef" in parsedUploadRefBody.data) {
    parseUploadRefPayloadMiddleware(req, res, next).catch((error: unknown) =>
      next(error),
    );
    return;
  }

  return res.status(400).json({
    success: false,
    code: "BAD_REQUEST",
    error:
      "Missing file upload. Send multipart/form-data with a 'file' field, or JSON with an 'uploadRef'.",
  });
};
// Add timing middleware to all v2 routes
v2Router.use(requestTimingMiddleware("v2"));

v2Router.post(
  "/search",
  authMiddleware(RateLimiterMode.Search, {
    allowKeyless: true,
    allowAgentManagedKey: true,
  }),
  restrictedOptionsCountryCheck,
  openRequest("search", {
    authorizeState: { mcpCredits: true },
    parse: rawBody => {
      const parsed = rawBodyRecordSchema.safeParse(rawBody);
      if (parsed.success) {
        const {
          objective: _objective,
          clientModel: _clientModel,
          ...rest
        } = parsed.data;
        return service.schemas.search.parse(rest);
      }
      return service.schemas.search.parse(rawBody);
    },
    onParseError: (error, _req, res) => {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          error: "Invalid request body",
          details: error.issues,
        });
        return true;
      }
    },
  }),
  wrap(searchController),
);

v2Router.get(
  "/parse/formats",
  authMiddleware(RateLimiterMode.Account),
  wrap(parseFormatsController),
);

v2Router.post(
  "/parse/upload-url",
  authMiddleware(RateLimiterMode.Scrape, { allowKeyless: true }),
  restrictedOptionsCountryCheck,
  resolveRequestContext("parse-upload-url"),
  wrap(parseUploadUrlController),
);

v2Router.put(
  "/parse/upload/:uploadId",
  parseLocalUploadStorageGuard,
  limitFileTransfers,
  express.raw({ type: "*/*", limit: "50mb" }),
  wrap(parseLocalUploadController),
);

v2Router.post(
  "/parse",
  authMiddleware(RateLimiterMode.Scrape, { allowKeyless: true }),
  restrictedOptionsCountryCheck,
  limitFileTransfers,
  parsePayloadMiddleware,
  openRequest("parse", {
    units: 1,
    authorizeState: { mcpCredits: true },
    blocklist: "none",
  }),
  wrap(parseController),
);

v2Router.post(
  "/scrape",
  authMiddleware(RateLimiterMode.Scrape, {
    allowKeyless: true,
    allowAgentManagedKey: true,
  }),
  restrictedOptionsCountryCheck,
  protectTargets,
  prepareTransport,
  openRequest("scrape", {
    units: 1,
    authorizeState: { mcpCredits: true },
  }),
  wrap(scrapeController),
);

v2Router.get(
  "/scrape/:jobId",
  authMiddleware(RateLimiterMode.CrawlStatus),
  resolveRequestContext("scrape-status"),
  validateJobIdParam,
  wrap(scrapeStatusController),
);

v2Router.post(
  "/batch/scrape",
  authMiddleware(RateLimiterMode.Scrape, { allowAgentManagedKey: true }),
  restrictedOptionsCountryCheck,
  protectTargets,
  openRequest("batchScrape", {
    authorizeState: { mcpCredits: true },
    blocklist: "none",
  }),
  wrap(batchScrapeController),
);

v2Router.post(
  "/map",
  authMiddleware(RateLimiterMode.Map),
  protectTargets,
  openRequest("map", {
    authorizeState: { mcpCredits: true },
  }),
  wrap(mapController),
);

v2Router.post(
  "/crawl",
  authMiddleware(RateLimiterMode.Crawl),
  restrictedOptionsCountryCheck,
  protectTargets,
  openRequest("crawl", {
    authorizeState: { mcpCredits: true },
  }),
  idempotencyMiddleware,
  wrap(crawlController),
);

v2Router.post(
  "/crawl/params-preview",
  authMiddleware(RateLimiterMode.Crawl),
  crawlParamsPreviewDeprecationMiddleware,
  resolveRequestContext("crawl-params-preview"),
  checkCreditsMiddleware(),
  wrap(crawlParamsPreviewController),
);

v2Router.get(
  "/crawl/ongoing",
  authMiddleware(RateLimiterMode.CrawlStatus),
  wrap(ongoingCrawlsController),
);

v2Router.get(
  "/crawl/active",
  authMiddleware(RateLimiterMode.CrawlStatus),
  wrap(ongoingCrawlsController),
);

v2Router.get(
  "/crawl/:jobId",
  authMiddleware(RateLimiterMode.CrawlStatus),
  validateJobIdParam,
  wrap(crawlStatusController),
);

v2Router.delete(
  "/crawl/:jobId",
  authMiddleware(RateLimiterMode.CrawlStatus),
  validateJobIdParam,
  wrap(crawlCancelController),
);

const validateWsJobId: expressWs.WebsocketRequestHandler = (ws, req, next) => {
  const jobId = Array.isArray(req.params.jobId) ? undefined : req.params.jobId;

  if (!isValidJobId(jobId)) {
    ws.close(1008, "Invalid job ID");
    return;
  }
  next();
};

v2Router.ws(
  "/crawl/:jobId",
  validateWsJobId,
  (ws, req: Parameters<typeof crawlStatusWSController>[1], next) => {
    crawlStatusWSController(ws, req).catch((error: unknown) => next(error));
  },
);

v2Router.get(
  "/batch/scrape/:jobId",
  authMiddleware(RateLimiterMode.CrawlStatus, { allowAgentManagedKey: true }),
  validateJobIdParam,
  wrap(
    (
      req: Parameters<typeof crawlStatusController>[0],
      res: Parameters<typeof crawlStatusController>[1],
    ) => crawlStatusController(req, res, true),
  ),
);

v2Router.delete(
  "/batch/scrape/:jobId",
  authMiddleware(RateLimiterMode.CrawlStatus, { allowAgentManagedKey: true }),
  validateJobIdParam,
  wrap(crawlCancelController),
);

v2Router.get(
  "/batch/scrape/:jobId/errors",
  authMiddleware(RateLimiterMode.CrawlStatus),
  wrap(crawlErrorsController),
);

v2Router.get(
  "/crawl/:jobId/errors",
  authMiddleware(RateLimiterMode.CrawlStatus),
  validateJobIdParam,
  wrap(crawlErrorsController),
);

v2Router.get(
  "/concurrency-check",
  authMiddleware(RateLimiterMode.CrawlStatus),
  wrap(concurrencyCheckController),
);

v2Router.get(
  "/team/queue-status",
  authMiddleware(RateLimiterMode.Account),
  wrap(queueStatusController),
);

v2Router.get(
  "/team/activity",
  authMiddleware(RateLimiterMode.Account),
  wrap(activityController),
);
v2Router.post(
  "/feedback",
  authMiddleware(RateLimiterMode.Account),
  wrap(feedbackController),
);
v2Router.post(
  "/search/:jobId/feedback",
  authMiddleware(RateLimiterMode.Account),
  wrap(feedbackController),
);

v2Router.get(
  "/team/credit-usage",
  authMiddleware(RateLimiterMode.Account),
  wrap(usageController("credits")),
);
v2Router.get(
  "/team/token-usage",
  authMiddleware(RateLimiterMode.Account),
  wrap(usageController("tokens")),
);
v2Router.get(
  "/team/credit-usage/historical",
  authMiddleware(RateLimiterMode.Account),
  wrap(usageController("credits", true)),
);
v2Router.get(
  "/team/token-usage/historical",
  authMiddleware(RateLimiterMode.Account),
  wrap(usageController("tokens", true)),
);

v2Router.post(
  "/monitor",
  authMiddleware(RateLimiterMode.Account),
  createMonitor,
);
v2Router.get("/monitor", authMiddleware(RateLimiterMode.Account), listMonitors);
v2Router.get(
  "/monitor/:id",
  authMiddleware(RateLimiterMode.Account),
  readMonitor,
);
v2Router.patch(
  "/monitor/:id",
  authMiddleware(RateLimiterMode.Account),
  updateMonitor,
);
v2Router.delete(
  "/monitor/:id",
  authMiddleware(RateLimiterMode.Account),
  deleteMonitor,
);
v2Router.post(
  "/monitor/:id/run",
  authMiddleware(RateLimiterMode.Account),
  triggerMonitor,
);
v2Router.get(
  "/monitor/:id/checks",
  authMiddleware(RateLimiterMode.Account),
  listChecks,
);
v2Router.get(
  "/monitor/:id/checks/:checkId",
  authMiddleware(RateLimiterMode.Account),
  readCheck,
);

v2Router.post(
  "/interact",
  authMiddleware(RateLimiterMode.Account),
  createBrowser,
);
v2Router.get(
  "/interact",
  authMiddleware(RateLimiterMode.Account),
  listBrowsers,
);
v2Router.post(
  "/interact/:id/execute",
  authMiddleware(RateLimiterMode.Account),
  executeBrowser,
);
v2Router.delete(
  "/interact/:id",
  authMiddleware(RateLimiterMode.Account),
  stopBrowser,
);
v2Router.get(
  "/browser/profiles",
  authMiddleware(RateLimiterMode.Account),
  profiles,
);
v2Router.get(
  "/interact/profiles",
  authMiddleware(RateLimiterMode.Account),
  profiles,
);
v2Router.delete(
  "/interact/profiles/:name",
  authMiddleware(RateLimiterMode.Account),
  deleteProfile,
);
v2Router.post(
  "/browser",
  authMiddleware(RateLimiterMode.Account),
  createBrowser,
);
v2Router.get("/browser", authMiddleware(RateLimiterMode.Account), listBrowsers);
v2Router.get(
  "/browser/:id/view",
  authMiddleware(RateLimiterMode.Account),
  browserView,
);
v2Router.post(
  "/browser/:id/execute",
  authMiddleware(RateLimiterMode.Account),
  executeBrowser,
);
v2Router.delete(
  "/browser/:id",
  authMiddleware(RateLimiterMode.Account),
  stopBrowser,
);
v2Router.post(
  "/scrape/:id/interact",
  authMiddleware(RateLimiterMode.Account),
  scrapeInteract,
);
v2Router.delete(
  "/scrape/:id/interact",
  authMiddleware(RateLimiterMode.Account),
  stopScrapeInteract,
);

v2Router.post("/agent", authMiddleware(RateLimiterMode.Account), createAgent);
v2Router.get("/agent", authMiddleware(RateLimiterMode.Account), listAgents);
v2Router.get(
  "/agent/:id",
  authMiddleware(RateLimiterMode.Account),
  agentStatus,
);
v2Router.delete(
  "/agent/:id",
  authMiddleware(RateLimiterMode.Account),
  cancelAgent,
);
v2Router.get(
  "/agent/:id/trace",
  authMiddleware(RateLimiterMode.Account),
  agentTrace,
);
v2Router.get(
  "/agent/:id/snapshots/:snapshotId",
  authMiddleware(RateLimiterMode.Account),
  agentSnapshot,
);

v2Router.get(
  "/search/developer",
  authMiddleware(RateLimiterMode.Account),
  searchDeveloper,
);
v2Router.post(
  "/search/developer",
  authMiddleware(RateLimiterMode.Account),
  searchDeveloper,
);
v2Router.get(
  "/search/developer/documents/:id",
  authMiddleware(RateLimiterMode.Account),
  developerDocument,
);
v2Router.get("/search/gov", authMiddleware(RateLimiterMode.Account), searchGov);
v2Router.post(
  "/search/gov",
  authMiddleware(RateLimiterMode.Account),
  searchGov,
);
v2Router.get(
  "/search/research/papers",
  authMiddleware(RateLimiterMode.Account),
  searchPapers,
);
v2Router.get(
  "/search/research/papers/:id",
  authMiddleware(RateLimiterMode.Account),
  getPaper,
);
v2Router.get(
  "/search/research/papers/:id/similar",
  authMiddleware(RateLimiterMode.Account),
  similarPapers,
);
v2Router.get(
  "/search/research/proteins",
  authMiddleware(RateLimiterMode.Account),
  lookupProtein,
);

v2Router.get(
  "/team/web-bot-auth",
  authMiddleware(RateLimiterMode.Account),
  getBot,
);
v2Router.put(
  "/team/web-bot-auth",
  authMiddleware(RateLimiterMode.Account),
  putBot,
);
v2Router.delete(
  "/team/web-bot-auth",
  authMiddleware(RateLimiterMode.Account),
  deleteBot,
);
v2Router.post(
  "/team/web-bot-auth/verify",
  authMiddleware(RateLimiterMode.Account),
  verifyBot,
);

v2Router.get(
  "/team/threat-protection",
  authMiddleware(RateLimiterMode.Account),
  getThreat,
);
v2Router.put(
  "/team/threat-protection",
  authMiddleware(RateLimiterMode.Account),
  putThreat,
);

v2Router.post(
  "/support/ask",
  authMiddleware(RateLimiterMode.Account),
  askSupport,
);

const retiredExtract: express.RequestHandler = (_req, res) => {
  res.status(410).json({
    success: false,
    code: "ENDPOINT_REMOVED",
    error:
      "Extraction jobs have been retired. Use POST /v2/scrape with the json format and a configured AI provider.",
  });
};
v2Router.post("/extract", retiredExtract);
v2Router.get("/extract/:jobId", retiredExtract);
