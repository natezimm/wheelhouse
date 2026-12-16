// Saves every web font the app asks Google Fonts for (the themes beyond Daylight, whose fonts the
// app serves itself from public/fonts), so the screenshot checks draw real type without the
// network. Run it again (`node e2e-visual/fetch-fonts.mjs`) when a theme's fonts change; the
// checks fail on a font request they have no copy of.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontKey } from './fonts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '..');
const out = resolve(here, 'fonts');

/** The query strings the app sends to fonts.googleapis.com/css2, read from where the app keeps them. */
async function queries() {
  const index = await readFile(resolve(web, 'src/index.html'), 'utf8');
  const theme = await readFile(resolve(web, 'src/app/core/theme.ts'), 'utf8');
  const found = [...index.matchAll(/fonts\.googleapis\.com\/css2\?([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  const block = theme.match(/const FONTS[^{]*\{([\s\S]*?)\n\};/)[1];
  found.push(...[...block.matchAll(/'([^']+)'/g)].map((m) => `${m[1]}&display=swap`));
  // Only the characters a Google Fonts query uses, as public/boot.js also insists.
  for (const query of found) if (!/^[A-Za-z0-9+:;,.@&=_-]+$/.test(query)) throw new Error(`Unexpected font query: ${query}`);
  return found;
}

/** Where a font from fonts.gstatic.com is kept: its path flattened to one plain file name inside fonts/. */
function fontFile(url) {
  const { host, pathname } = new URL(url);
  const name = pathname.slice(1).replaceAll('/', '_');
  if (host !== 'fonts.gstatic.com' || !/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.woff2$/.test(name)) throw new Error(`Unexpected font address: ${url}`);
  return resolve(out, name);
}

const agent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

await mkdir(out, { recursive: true });
for (const query of await queries()) {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?${query}`, { headers: { 'User-Agent': agent } })).text();
  // Only the Latin faces: the app's words are English, and the other subsets would only add weight.
  const latin = css.split(/(?=\/\* )/).filter((block) => block.startsWith('/* latin */'));
  if (latin.length === 0) throw new Error(`No Latin faces for ${query}`);
  let saved = latin.join('');
  for (const [, url] of saved.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)) {
    await writeFile(fontFile(url), Buffer.from(await (await fetch(url)).arrayBuffer()));
  }
  await writeFile(resolve(out, `${fontKey(query)}.css`), `/* ${query} */\n${saved}`);
  console.log(fontKey(query), query);
}
