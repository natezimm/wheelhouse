import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fonts = resolve(here, 'fonts');

/** The saved file name for one Google Fonts query string. */
export const fontKey = (query) => createHash('sha256').update(query).digest('hex').slice(0, 16);

/**
 * Answers the page's Google Fonts requests (the themes other than Daylight, whose fonts the app
 * serves itself) from the copies fetch-fonts.mjs saved, and fails on any it has not.
 */
export async function serveFonts(page) {
  await page.route('https://fonts.googleapis.com/css2?*', async (route) => {
    const query = new URL(route.request().url()).search.slice(1);
    const body = await readFile(resolve(fonts, `${fontKey(decodeURIComponent(query))}.css`), 'utf8').catch(() => null);
    if (body === null) throw new Error(`No saved fonts for ${query}: run node e2e-visual/fetch-fonts.mjs`);
    await route.fulfill({ status: 200, contentType: 'text/css', body });
  });
  await page.route('https://fonts.gstatic.com/**', async (route) => {
    const file = new URL(route.request().url()).pathname.slice(1).replaceAll('/', '_');
    await route.fulfill({ status: 200, contentType: 'font/woff2', body: await readFile(resolve(fonts, file)) });
  });
}
