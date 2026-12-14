import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fonts = resolve(here, 'fonts');

/** The Google Fonts stylesheet link in the app's source index.html. */
const fontLink = readFile(resolve(here, '../src/index.html'), 'utf8').then((html) => {
  const link = html.match(/<link href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]*" rel="stylesheet">/)?.[0];
  if (!link) throw new Error('No Google Fonts link in src/index.html');
  return link;
});

/**
 * The production build inlines Google Fonts' stylesheet, fetched from Google at build time, so the
 * font URLs in the built page are whatever Google answered then (sometimes /l/font?kit=… links that
 * no saved copy matches). Put the stylesheet link back, so the page asks for the saved copy instead.
 */
export const unInlineFonts = (html, link) =>
  html.replace(/<style[^>]*>(?:(?!<\/style>)[\s\S])*?fonts\.gstatic\.com[\s\S]*?<\/style>/, link);

/** The saved file name for one Google Fonts query string. */
export const fontKey = (query) => createHash('sha256').update(query).digest('hex').slice(0, 16);

/** Answers the page's Google Fonts requests from the copies fetch-fonts.mjs saved, and fails on any it has not. */
export async function serveFonts(page) {
  const link = await fontLink;
  await page.route('**', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, body: unInlineFonts(await response.text(), link) });
  });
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
