/**
 * Proof that the AI writer's design mode keeps the AI's <style> and classes,
 * limits every CSS rule to the wrapper class, still removes scripts and
 * handlers, previews the design inside the editor, and that the plain mode
 * still strips styles and unknown classes.
 *
 * The aiwriter endpoint is answered from a fixture (by default a real AI answer
 * saved by the server side, AI_FIXTURE=<file.json> with {scope, html}).
 *
 * Runs the real built bundle (RTE_DIST, default ../Now/dist) in a real browser.
 */

import http from 'node:http';
import {readFileSync, existsSync} from 'node:fs';
import puppeteer from '../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';

const DIST = process.env.RTE_DIST || '../Now/dist';
const JS = `${DIST}/richtext-editor.min.js`;
const CSS = `${DIST}/richtext-editor.min.css`;
const SHOT = process.env.SHOT || '';

const SCOPE = 'ai-a1b2c3';
const fallback = {
  scope: SCOPE,
  html: `<style>body{margin:40px}.${SCOPE}{--c:#0f766e;background:#eef;padding:20px}.${SCOPE}-card{border-radius:12px;background:#fff}h2{color:red}@media(max-width:760px){.${SCOPE}-grid{display:block}}@keyframes ${SCOPE}-in{from{opacity:0}to{opacity:1}}</style>`
    + `<div class="${SCOPE}"><h2 class="${SCOPE}-title" onclick="alert(1)">หัวข้อ</h2><div class="${SCOPE}-grid"><div class="${SCOPE}-card"><p>การ์ด</p></div></div><script>window.pwned=1</script><a href="javascript:alert(1)">x</a></div>`
};
const fixture = process.env.AI_FIXTURE && existsSync(process.env.AI_FIXTURE)
  ? JSON.parse(readFileSync(process.env.AI_FIXTURE, 'utf8'))
  : fallback;

const page = `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><title>t</title>
<link rel="stylesheet" href="/editor.css"></head><body style="width:900px">
<h2 id="outside">outside heading</h2>
<textarea id="body"></textarea>
<script>window.WEB_URL = '/';</script>
<script src="/editor.js"></script>
<script>
window.editor = new RichTextEditor('#body', {plugins: ['aiWriter', 'contentCleanup']});
</script>
</body></html>`;

const requests = [];
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/') {
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    return res.end(page);
  }
  if (path === '/editor.js' || path === '/editor.css') {
    res.writeHead(200, {'Content-Type': path.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8'});
    return res.end(readFileSync(path.endsWith('.js') ? JS : CSS, 'utf8'));
  }
  if (path.startsWith('/api/index/aiwriter/')) {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      requests.push({path, payload});
      res.writeHead(200, {'Content-Type': 'application/json'});
      const html = payload.design ? fixture.html : `<h2 class="fancy" style="color:red">Plain</h2><p>text</p>`;
      res.end(JSON.stringify({success: true, message: 'ok', data: {html, scope: payload.design ? fixture.scope : '', model: 'fixture', tokens: 1}}));
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const tab = await browser.newPage();
await tab.setViewport({width: 1000, height: 1400});
const errors = [];
tab.on('pageerror', e => errors.push(String(e)));
tab.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });
await tab.goto(base, {waitUntil: 'networkidle0'});

const results = [];
const check = (name, pass, detail) => {
  results.push({name, pass});
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : `  -> ${detail}`}`);
};

const runGenerate = async (design) => {
  await tab.evaluate(() => window.editor.getPlugin('aiWriter').openGenerateDialog());
  await tab.waitForSelector('#rte-ai-generate-design', {visible: true});
  await tab.evaluate((design) => {
    document.querySelector('#rte-ai-generate-prompt').value = 'brief';
    document.querySelector('#rte-ai-generate-target').value = 'replaceDocument';
    document.querySelector('#rte-ai-generate-design').checked = design;
  }, design);
  const dialog = await tab.evaluateHandle(() => document.querySelector('#rte-ai-generate-prompt').closest('.rte-dialog, [role="dialog"]') || document);
  await tab.evaluate(() => window.editor.getPlugin('aiWriter').generateDialog.handleConfirm());
  await new Promise(r => setTimeout(r, 400));
  return dialog;
};

// 1. design mode
await runGenerate(true);
const scope = fixture.scope;
const out = await tab.evaluate(() => window.editor.getContent());
check('request carries design: true', requests.at(-1)?.payload.design === true, JSON.stringify(requests.at(-1)?.payload));
check('content keeps a <style>', /<style[\s>]/.test(out), out.slice(0, 200));
check('content keeps the wrapper class', out.includes(`class="${scope}"`), out.slice(0, 300));
check('content keeps the AI classes', out.includes(`${scope}-`), out.slice(0, 300));
const css = await tab.evaluate(() => {
  const t = document.createElement('template');
  t.innerHTML = window.editor.getContent();
  return Array.from(t.content.querySelectorAll('style'), s => s.textContent).join('\n');
});
const selectors = await tab.evaluate((css) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const list = [];
  const walk = rules => Array.from(rules).forEach(r => {
    if (r instanceof CSSStyleRule) list.push(r.selectorText);
    else if (r.cssRules && !(r instanceof CSSKeyframesRule)) walk(r.cssRules);
  });
  walk(sheet.cssRules);
  return list;
}, css);
const unscoped = selectors.flatMap(s => s.split(',')).map(s => s.trim()).filter(s => !s.startsWith(`.${scope}`));
check(`every CSS selector starts with .${scope} (${selectors.length} rules)`, selectors.length > 0 && unscoped.length === 0, unscoped.join(' | '));
check('no <script> left', !/<script/i.test(out), out.match(/<script[^>]*>/i)?.[0]);
check('no on* handler left', !/\son[a-z]+\s*=/i.test(out), out.match(/\son[a-z]+\s*=[^>]*/i)?.[0]);
check('no javascript: URL left', !/javascript:/i.test(out), 'javascript: found');
check('script did not run', await tab.evaluate(() => window.pwned === undefined), 'pwned');
const outsideColor = await tab.evaluate(() => getComputedStyle(document.querySelector('#outside')).color);
check('design CSS does not reach the page outside the editor', outsideColor !== 'rgb(255, 0, 0)', outsideColor);
const preview = await tab.evaluate((scope) => {
  const el = document.querySelector(`.rte-content .${scope}`);
  if (!el) return null;
  return {bg: getComputedStyle(el).backgroundColor, hasStyleTag: !!document.querySelector('.rte-content style')};
}, scope);
check('design is previewed inside the editor (wrapper has its background)', preview && preview.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(preview));
check('<style> is held as a placeholder, not live in the content area', preview && preview.hasStyleTag === false, JSON.stringify(preview));
if (SHOT) {
  const el = await tab.$('.rte-content');
  await el.screenshot({path: SHOT});
}

// 2. design choice is remembered for the next open
await tab.evaluate(() => window.editor.getPlugin('aiWriter').openGenerateDialog());
check('design checkbox remembered', await tab.evaluate(() => document.querySelector('#rte-ai-generate-design').checked === true), 'unchecked');
await tab.evaluate(() => window.editor.getPlugin('aiWriter').generateDialog.close());

// 3. plain mode unchanged
await runGenerate(false);
const plain = await tab.evaluate(() => window.editor.getContent());
check('plain request has design: false', requests.at(-1)?.payload.design === false, JSON.stringify(requests.at(-1)?.payload));
check('plain mode strips style and unknown class', !/style=|fancy/.test(plain) && /Plain/.test(plain), plain);

check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
server.close();
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
