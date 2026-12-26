import type { Page } from 'playwright';

export interface Capture {
  viewport?: { width: number; height: number };
  selector?: string;
  fullPage?: boolean;
  format?: 'png' | 'jpeg';
  quality?: number;
  clip?: { x: number; y: number; width: number; height: number };
  settleAnimations?: boolean;
}

export type Action =
  | ({ type: 'screenshot' } & Capture)
  | { type: 'scrape' }
  | { type: 'wait'; milliseconds?: number; selector?: string }
  | { type: 'click'; selector: string; all?: boolean }
  | { type: 'write'; text: string }
  | { type: 'press'; key: string }
  | { type: 'scroll'; direction: 'up' | 'down' | 'left' | 'right'; selector?: string; amount?: number | 'viewport' | 'max'; maxScrolls?: number };

function inBounds(width: number, height: number) {
  if (!(width > 0 && height > 0 && width * height <= 40_000_000 &&
        width <= 32767 && height <= 32767)) throw new Error('Screenshot exceeds pixel limit');
}

export async function capture(page: Page, options: Capture) {
  const original = page.viewportSize();
  const type = options.format ?? 'png';
  if (type !== 'png' && type !== 'jpeg') throw new Error('Unsupported screenshot format');
  try {
    if (options.viewport) {
      inBounds(options.viewport.width, options.viewport.height);
      await page.setViewportSize(options.viewport);
    }
    const element = options.selector ? page.locator(options.selector).first() : null;
    if (options.clip) inBounds(options.clip.width, options.clip.height);
    if (element) {
      await element.waitFor({ state: 'visible' });
      const box = await element.boundingBox();
      if (!box) throw new Error('No visible element to capture');
      inBounds(box.width, box.height);
    } else if (options.fullPage) {
      const size = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
      }));
      inBounds(size.width, size.height);
    }
    const config = {
      type, animations: options.settleAnimations === false ? 'allow' as const : 'disabled' as const,
      quality: type === 'jpeg' ? options.quality : undefined,
    };
    const bytes = element ? await element.screenshot(config) :
      await page.screenshot({...config, clip: options.clip, fullPage: options.fullPage});
    if (bytes.length > 12 * 1024 * 1024) throw new Error('Screenshot exceeds byte limit');
    return 'data:image/' + type + ';base64,' + bytes.toString('base64');
  } finally {
    if (original && options.viewport && !page.isClosed()) await page.setViewportSize(original);
  }
}

export async function runActions(page: Page, actions: Action[]) {
  if (!Array.isArray(actions) || actions.length > 50) throw new Error('Invalid actions');
  const screenshots: string[] = [];
  const scrapes: {url: string; html: string}[] = [];
  let bytes = 0;
  for (const action of actions) {
    switch (action.type) {
      case 'wait':
        if (action.selector) await page.waitForSelector(action.selector);
        else if (action.milliseconds && action.milliseconds > 0 && action.milliseconds <= 60000)
          await page.waitForTimeout(action.milliseconds);
        else throw new Error('Invalid wait');
        break;
      case 'screenshot': {
        const image = await capture(page, action);
        bytes += image.length;
        screenshots.push(image);
        break;
      }
      case 'scrape': {
        const html = await page.content();
        bytes += Buffer.byteLength(html);
        scrapes.push({url: page.url(), html});
        break;
      }
      case 'click': {
        const locator = page.locator(action.selector);
        if (!action.all) await locator.first().click();
        else {
          const matches = await locator.all();
          if (!matches.length || matches.length > 50) throw new Error('Invalid number of click targets');
          for (const match of matches) await match.click();
        }
        break;
      }
      case 'write': await page.keyboard.insertText(action.text); break;
      case 'press': await page.keyboard.press(action.key); break;
      case 'scroll': {
        const target = page.locator(action.selector || 'html').first();
        await target.evaluate((element, input) => {
          const horizontal = input.direction === 'left' || input.direction === 'right';
          const sign = input.direction === 'up' || input.direction === 'left' ? -1 : 1;
          const distance = typeof input.amount === 'number' ? input.amount :
            input.amount === 'max' ? (horizontal ? element.scrollWidth : element.scrollHeight) :
            (horizontal ? element.clientWidth : element.clientHeight);
          element.scrollBy(horizontal ? sign * distance : 0, horizontal ? 0 : sign * distance);
        }, action);
        break;
      }
      default: throw new Error('Unsupported browser action');
    }
    if (bytes > 20 * 1024 * 1024) throw new Error('Action output exceeds byte limit');
  }
  return {screenshots, scrapes, javascriptReturns: [], pdfs: []};
}
