import type { RequestHandler, Request } from "express";
import { config } from "../../../config";
import { Failure } from "./http";
import { verifySigningIdentity } from "./bot";

type Transport =
  | { kind: "retained" }
  | {
      kind: "signed";
      identity: Awaited<ReturnType<typeof verifySigningIdentity>>;
    };
export const transports = new WeakMap<Request, Transport>();

// Only the synchronous endpoint supports these options. Never accept a
// client-supplied key id, internal session id or team on the scrape schema.
export const prepareTransport: RequestHandler = async (req, res, next) => {
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    !("retainBrowserSession" in body || "webBotAuth" in body)
  )
    return next();
  const { retainBrowserSession = false, webBotAuth = false } = body;
  delete body.retainBrowserSession;
  delete body.webBotAuth;
  try {
    if (
      typeof retainBrowserSession !== "boolean" ||
      typeof webBotAuth !== "boolean"
    )
      throw new Failure(400, "Expected boolean scrape options");
    if (!retainBrowserSession && !webBotAuth) return next();
    const team = req.caller?.teamId;
    if (!team || !config.SMARTCRAWL_API_KEYS_FILE)
      throw new Failure(403, "A keyed deployment is required");
    if (
      (retainBrowserSession && webBotAuth) ||
      body.lockdown ||
      body.skipTlsVerification ||
      body.headers ||
      body.__experimental_cache ||
      body.proxy ||
      body.fastMode ||
      body.onlyCleanContent ||
      body.storeInCache ||
      body.maxAge
    )
      throw new Failure(422, "Incompatible scrape transport options");
    if (retainBrowserSession) {
      if (body.zeroDataRetention || req.ctx?.zeroDataRetention)
        throw new Failure(
          422,
          "Browser retention is disabled for this request",
        );
      if (
        !config.PLAYWRIGHT_MICROSERVICE_URL ||
        !config.SMARTCRAWL_STORAGE_KEY ||
        (config.SMARTCRAWL_BROWSER_TOKEN?.length ?? 0) < 32
      )
        throw new Failure(
          503,
          "Browser retention unavailable",
          "BROWSER_UNAVAILABLE",
        );
      transports.set(req, { kind: "retained" });
    } else {
      if (
        typeof body.url !== "string" ||
        !/^https:\/\//i.test(body.url) ||
        body.actions ||
        body.waitFor ||
        body.location ||
        (body.formats &&
          (!Array.isArray(body.formats) ||
            !body.formats.every(
              (f: unknown) =>
                typeof f === "string" &&
                ["markdown", "html", "rawHtml", "links"].includes(f),
            )))
      )
        throw new Failure(
          422,
          "Web Bot Auth requires a direct HTTPS text scrape",
        );
      transports.set(req, {
        kind: "signed",
        identity: await verifySigningIdentity(team),
      });
    }
    body.skipTlsVerification = false;
    body.maxAge = 0;
    body.storeInCache = false;
  } catch (error) {
    const e =
      error instanceof Failure
        ? error
        : new Failure(
            503,
            "Scrape transport unavailable",
            "TRANSPORT_UNAVAILABLE",
          );
    res
      .status(e.status)
      .json({ success: false, error: e.message, code: e.code });
    return;
  }
  next();
};
