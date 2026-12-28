import { hostGuard, scopedHeaders, type Rules } from './helpers/policy';
import express, { Request, Response } from 'express';
import {
  chromium,
  Browser,
  BrowserContext,
  Route,
  Request as PlaywrightRequest,
  Page,
} from 'playwright';
import dotenv from 'dotenv';
import { mountSessions, authorizedSession, adoptPage } from './helpers/sessions';
import { capture, runActions, type Action, type Capture } from './helpers/actions';
import UserAgent from 'user-agents';
import { getError } from './helpers/get_error';
import { Server } from 'proxy-chain';
import { isInternalHost, ssrfPrepareRequest } from './helpers/ssrf';

dotenv.config();

const app = express();
const port = process.env.PORT || 3003;

app.use(express.json());

const BLOCK_MEDIA =
  (process.env.BLOCK_MEDIA || 'False').toUpperCase() === 'TRUE';
const MAX_CONCURRENT_PAGES = Math.max(
  1,
  Number.parseInt(process.env.MAX_CONCURRENT_PAGES ?? '10', 10) || 10,
);
const ALLOW_LOCAL_WEBHOOKS =
  (process.env.ALLOW_LOCAL_WEBHOOKS || 'False').toUpperCase() === 'TRUE';

const PROXY_SERVER = process.env.PROXY_SERVER || null;
const PROXY_USERNAME = process.env.PROXY_USERNAME || null;
const PROXY_PASSWORD = process.env.PROXY_PASSWORD || null;

class InsecureConnectionError extends Error {
  constructor(
    public readonly blockedUrl: string,
    reason: string,
  ) {
    super(`Blocked insecure target URL "${blockedUrl}": ${reason}`);
    this.name = 'InsecureConnectionError';
  }
}

const assertSafeTargetUrl = async (urlString: string): Promise<void> => {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlString);
  } catch {
    throw new InsecureConnectionError(urlString, 'URL is invalid');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new InsecureConnectionError(
      urlString,
      `unsupported protocol "${parsedUrl.protocol}"`,
    );
  }
  if (!ALLOW_LOCAL_WEBHOOKS && (await isInternalHost(parsedUrl.hostname))) {
    throw new InsecureConnectionError(
      urlString,
      'resolves to a private/internal address',
    );
  }
};

const buildUpstreamProxyUrl = (): string | undefined => {
  if (!PROXY_SERVER) return undefined;
  const server = PROXY_SERVER.includes('://')
    ? PROXY_SERVER
    : `http://${PROXY_SERVER}`;
  const url = new URL(server);
  if (PROXY_USERNAME) url.username = PROXY_USERNAME;
  if (PROXY_PASSWORD) url.password = PROXY_PASSWORD;
  return url.toString();
};

const startSSRFProxy = async (permit?:(name:string)=>boolean) => {
  const server = new Server({
    port: 0,
    host: '127.0.0.1',
    prepareRequestFunction: ssrfPrepareRequest({
      allowLocal: ALLOW_LOCAL_WEBHOOKS, permit,
      upstreamProxyUrl: buildUpstreamProxyUrl(),
    }),
  });
  await server.listen();
  return server;
};

let ssrfProxyPort: number;

type ContextSecurityState = {
  blockedNavigationRequestUrl: string | null;
};
class Semaphore {
  private permits: number;
  private queue: (() => void)[] = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits--;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    this.permits++;
    if (this.queue.length > 0) {
      const nextResolve = this.queue.shift();
      if (nextResolve) {
        this.permits--;
        nextResolve();
      }
    }
  }

  getAvailablePermits(): number {
    return this.permits;
  }

  getQueueLength(): number {
    return this.queue.length;
  }
}
const pageSemaphore = new Semaphore(MAX_CONCURRENT_PAGES);

const AD_SERVING_DOMAINS = [
  'doubleclick.net',
  'adservice.google.com',
  'googlesyndication.com',
  'googletagservices.com',
  'googletagmanager.com',
  'google-analytics.com',
  'adsystem.com',
  'adservice.com',
  'adnxs.com',
  'ads-twitter.com',
  'facebook.net',
  'fbcdn.net',
  'amazon-adsystem.com',
];

interface UrlModel {
  targetRules?: Rules;
  screenshot?: Capture;
  actions?: Action[];
  url: string;
  wait_after_load?: number;
  timeout?: number;
  headers?: { [key: string]: string };
  check_selector?: string;
  skip_tls_verification?: boolean;
}

let browser: Browser;

const initializeBrowser = async () => {
  browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--disable-gpu',
    ],
  });
};

const createContext = async (
  skipTlsVerification: boolean = false,
  userAgentOverride?: string,
  storageState?: Awaited<ReturnType<BrowserContext['storageState']>>,
  targetRules?: Rules,
): Promise<{
  context: BrowserContext;
  securityState: ContextSecurityState;
}> => {
  const userAgent = userAgentOverride || new UserAgent().toString();
  const viewport = { width: 1280, height: 800 };
  const securityState: ContextSecurityState = {
    blockedNavigationRequestUrl: null,
  };

  const contextOptions: any = {
    storageState,
    acceptDownloads: false,
    userAgent,
    viewport,
    ignoreHTTPSErrors: skipTlsVerification,
    serviceWorkers: 'block',
  };

  const permit=hostGuard(targetRules);
  const scopedProxy=targetRules?await startSSRFProxy(permit):undefined;
  contextOptions.proxy = {
    server: `http://127.0.0.1:${scopedProxy?.port??ssrfProxyPort}`,
  };

  const newContext = await browser.newContext(contextOptions).catch(async e=>{
    await scopedProxy?.close(true);
    throw e;
  });
  if(scopedProxy)newContext.once('close',()=>{ void scopedProxy.close(true).catch(()=>{}); });

  if (BLOCK_MEDIA) {
    await newContext.route(
      '**/*.{png,jpg,jpeg,gif,svg,mp3,mp4,avi,flac,ogg,wav,webm}',
      async (route: Route, request: PlaywrightRequest) => {
        await route.abort();
      },
    );
  }

  // Intercept all requests to avoid loading ads
  await newContext.route(
    '**/*',
    async (route: Route, request: PlaywrightRequest) => {
      const requestUrlString = request.url();
      try {
        if(!permit(new URL(requestUrlString).hostname))throw new InsecureConnectionError(requestUrlString,'Blocked by destination policy');
        await assertSafeTargetUrl(requestUrlString);
      } catch (error) {
        if (error instanceof InsecureConnectionError) {
          if (request.isNavigationRequest()) {
            securityState.blockedNavigationRequestUrl = requestUrlString;
          }
          console.warn('Blocked browser request');
          return route.abort('blockedbyclient');
        }
        throw error;
      }

      const hostname = new URL(requestUrlString).hostname.toLowerCase();

      if (AD_SERVING_DOMAINS.some((domain) => hostname.includes(domain))) {

        return route.abort();
      }
      return route.continue();
    },
  );

  return { context: newContext, securityState };
};

const shutdownBrowser = async () => {
  if (browser) {
    await browser.close();
  }
};

const isValidUrl = (urlString: string): boolean => {
  try {
    new URL(urlString);
    return true;
  } catch (_) {
    return false;
  }
};

const scrapePage = async (
  page: Page,
  url: string,
  waitUntil: 'load' | 'networkidle',
  waitAfterLoad: number,
  timeout: number,
  checkSelector: string | undefined,
  securityState: ContextSecurityState,
  actions?: Action[],
  screenshot?: Capture,
) => {

  let response;
  try {
    response = await page.goto(url, { waitUntil, timeout });
  } catch (error) {
    if (securityState.blockedNavigationRequestUrl) {
      throw new InsecureConnectionError(
        securityState.blockedNavigationRequestUrl,
        'navigation to private/internal resource is not allowed',
      );
    }
    throw error;
  }

  if (waitAfterLoad > 0) {
    await page.waitForTimeout(waitAfterLoad);
  }

  if (checkSelector) {
    try {
      await page.waitForSelector(checkSelector, { timeout });
    } catch (error) {
      throw new Error('Required selector not found');
    }
  }

  const actionResults = actions?.length ? await runActions(page, actions) : undefined;
  const image = screenshot ? await capture(page, screenshot) : undefined;
  let headers = null,
    content = await page.content(),
    landedUrl = page.url();
  let ct: string | undefined = undefined;
  let etag: string | undefined = undefined;
  if (response) {
    headers = await response.allHeaders();
    ct = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === 'content-type',
    )?.[1];
    const mediaType = ct?.split(';')[0]?.trim().toLowerCase();
    const rawEtag = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === 'etag',
    )?.[1];
    const trimmedEtag = rawEtag?.trim();
    if (trimmedEtag) {
      etag = trimmedEtag;
    }
    if (
      mediaType === 'application/json' ||
      mediaType === 'text/plain' ||
      mediaType === 'text/markdown' ||
      mediaType === 'text/x-markdown'
    ) {
      content = (await response.body()).toString('utf8'); // TODO: determine real encoding
      landedUrl = response.url();
    }
  }

  return {
    content,
    screenshot: image,
    actions: actionResults,
    retentionForbidden: !headers || !!headers['set-cookie'] || /no-store|private/i.test(headers['cache-control'] ?? ''),
    cacheable: !!headers && !headers['set-cookie'] && !/no-store|private|no-cache/i.test(headers['cache-control'] ?? ''),
    // Where the returned content came from: page.url() for rendered HTML
    // (covers HTTP 3xx and client-side redirects), response.url() for raw
    // JSON/text bodies, which come from the page.goto response.
    url: landedUrl,
    status: response ? response.status() : null,
    headers,
    contentType: ct,
    etag,
  };
};

app.get('/health', async (req: Request, res: Response) => {
  try {
    if (!browser) {
      await initializeBrowser();
    }

    const { context: testContext } = await createContext();
    const testPage = await testContext.newPage();
    await testPage.close();
    await testContext.close();

    res.status(200).json({
      status: 'healthy',
      maxConcurrentPages: MAX_CONCURRENT_PAGES,
      activePages: MAX_CONCURRENT_PAGES - pageSemaphore.getAvailablePermits(),
    });
  } catch (error) {
    console.error('Browser health check failed');
    res.status(503).json({
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error occurred',
    });
  }
});

app.post('/scrape', async (req: Request, res: Response) => {
  const {
    url,
    wait_after_load = 0,
    timeout = 15000,
    headers,
    check_selector,
    skip_tls_verification = false,
    screenshot,
    actions,
    targetRules,
  }: UrlModel = req.body;

  const retain=req.body.retain;
  if(retain){
    if(!authorizedSession(req.headers.authorization))return res.sendStatus(401);
    if(typeof retain.team!=="string"||typeof retain.id!=="string"||skip_tls_verification)return res.sendStatus(400);
  }
  if (!url) {
    return res.status(400).json({ error: 'URL is required' });
  }

  if (!isValidUrl(url)) {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  try {
    await assertSafeTargetUrl(url);
  } catch (error) {
    if (error instanceof InsecureConnectionError) {
      return res.json({
        content: '',
        pageStatusCode: 403,
        pageError: error.message,
      });
    }
    throw error;
  }

  if (!PROXY_SERVER) {
    console.warn(
      '⚠️ WARNING: No proxy server provided. Your IP address may be blocked.',
    );
  }

  if (!browser) {
    await initializeBrowser();
  }

  await pageSemaphore.acquire();

  let deadline: NodeJS.Timeout | undefined;
  let requestContext: BrowserContext | null = null;
  let securityState: ContextSecurityState | null = null;
  let page: Page | null = null;

  try {
    // Extract user-agent from request headers (case-insensitive) so it can
    // be applied at the context level.  Playwright ignores user-agent in
    // setExtraHTTPHeaders when the context already defines one (#2802).
    const userAgentOverride = headers
      ? Object.entries(headers).find(
          ([k]) => k.toLowerCase() === 'user-agent',
        )?.[1]
      : undefined;

    const contextBundle = await createContext(
      skip_tls_verification,
      userAgentOverride,
      undefined, targetRules,
    );
    requestContext = contextBundle.context;
    securityState = contextBundle.securityState;
    page = await requestContext.newPage();
    if (screenshot || actions?.length) {
      const budget = Math.min(Math.max(timeout || 15000, 1), 120000);
      page.setDefaultTimeout(budget);
      deadline = setTimeout(() => { void requestContext?.close().catch(() => {}); }, budget);
    }

    if (headers) {
      // Chromium applies global extra headers to redirected requests too.
      // Fetch interception changes only this hop and leaves browser cookies alone.
      const client = await requestContext.newCDPSession(page);
      await client.send('Fetch.enable', {patterns:[{urlPattern:'*',requestStage:'Request'}]});
      client.on('Fetch.requestPaused',event=>{
        const extra=scopedHeaders(url,event.request.url,headers);
        const fields:Record<string,string>={};
        for(const [k,v] of Object.entries(event.request.headers))fields[k.toLowerCase()]=String(v);
        for(const [k,v] of Object.entries(extra)){
          if(!/^(host|connection|content-length|transfer-encoding|proxy-authorization|user-agent)$/i.test(k))fields[k.toLowerCase()]=v;
        }
        void client.send('Fetch.continueRequest',{requestId:event.requestId,
          ...(Object.keys(extra).length?{headers:Object.entries(fields).map(([name,value])=>({name,value}))}:{})})
          .catch(()=>client.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Failed'}).catch(()=>{}));
      });
    }

    const result = await scrapePage(
      page,
      url,
      'load',
      wait_after_load,
      timeout,
      check_selector,
      securityState,
      actions,
      screenshot,
    );
    const pageError =
      result.status !== 200 ? getError(result.status) : undefined;

    if (!pageError) {
      console.log(`✅ Scrape successful!`);
    } else {
      console.log(
        `🚨 Scrape failed with status code: ${result.status} ${pageError}`,
      );
    }

    if(retain){
      if(pageError||result.retentionForbidden||res.destroyed)return res.sendStatus(422);
      if(!adoptPage(retain.team,retain.id,page,requestContext,targetRules,MAX_CONCURRENT_PAGES))return res.sendStatus(429);
      const retainedContext=requestContext;
      res.once("close",()=>{if(!res.writableFinished)void retainedContext.close().catch(()=>{});});
      page=null;
      requestContext=null;
    }
    res.json({
      retained:!!retain,
      content: result.content,
      screenshot: result.screenshot,
      actions: result.actions,
      cacheable: result.cacheable,
      retentionForbidden: result.retentionForbidden,
      pageStatusCode: result.status,
      contentType: result.contentType,
      url: result.url,
      ...(result.etag && { etag: result.etag }),
      ...(pageError && { pageError }),
    });
  } catch (error) {
    if (error instanceof InsecureConnectionError) {
      return res.json({
        content: '',
        pageStatusCode: 403,
        pageError: error.message,
      });
    }
    console.error('Scrape error', error instanceof Error?error.name:'unknown');
    res
      .status(500)
      .json({ error: 'An error occurred while fetching the page.' });
  } finally {
    clearTimeout(deadline);
    if (page) await page.close().catch(() => {});
    if (requestContext) await requestContext.close();
    pageSemaphore.release();
  }
});

mountSessions(app, (state,rules) => createContext(false, undefined, state, rules), assertSafeTargetUrl, MAX_CONCURRENT_PAGES);

const start = async () => {
  ssrfProxyPort = (await startSSRFProxy()).port;
  await initializeBrowser();
  app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
  });
};
start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

if (require.main === module) {
  process.on('SIGINT', () => {
    shutdownBrowser().then(() => {
      console.log('Browser closed');
      process.exit(0);
    });
  });
}
