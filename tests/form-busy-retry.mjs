/**
 * FormManager.submitAjax(): a 503 whose body says data.busy = true means the
 * server declined the request before doing anything (the sign-in waiting room,
 * Gcms\LoginGate). The form waits data.retry_after seconds, showing the
 * server's message with a countdown in its message area, and sends the same
 * data again with an X-Retry-Attempt header and the queue ticket it was given
 * (data.ticket) in X-Retry-Ticket. Any other 503 is an error as
 * before and is not sent again.
 *
 * Runs the real built bundle in a real browser.
 */

import http from 'node:http';
import {readFileSync} from 'node:fs';
import puppeteer from '../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';

const CORE = '../Now/dist/now.core.min.js';
const CSS = '../Now/dist/now.core.min.css';
const BUSY = 'Many people are signing in. You will be signed in automatically in a moment';

const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/core.css"></head><body>
<form data-form="t" id="f" action="/save" method="post" data-ajax-submit="true">
  <p class="login-message" id="msg">Welcome</p>
  <input type="text" id="username" name="username" value="student1">
  <button type="submit" id="save">save</button>
</form>
<form data-form="t2" id="f2" action="/plain503" method="post" data-ajax-submit="true">
  <p class="form-message" id="msg2"></p>
  <input type="text" name="x" value="1">
  <button type="submit" id="save2">save</button>
</form>
<script src="/core.js"></script>
<script>
window.__ready = Now.init({environment: 'production', allowEval: false, auth: {enabled: false}});
</script>
</body></html>`;

const posts = [];
let plainPosts = 0;
let busyLeft = 2;
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    return res.end(page);
  }
  if (req.url === '/core.js' || req.url === '/core.css') {
    res.writeHead(200, {'Content-Type': req.url.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css'});
    return res.end(readFileSync(new URL(req.url === '/core.js' ? CORE : CSS, import.meta.url), 'utf8'));
  }
  if (req.url.startsWith('/save')) {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      posts.push({at: Date.now(), attempt: req.headers['x-retry-attempt'] || '', ticket: req.headers['x-retry-ticket'] || '', body});
      if (busyLeft > 0) {
        busyLeft--;
        res.writeHead(503, {'Content-Type': 'application/json', 'Retry-After': '2'});
        return res.end(JSON.stringify({success: false, message: BUSY, code: 503, data: {busy: true, retry_after: 1.2, ticket: 41}}));
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({success: true, message: 'Login successful', data: null}));
    });
    return;
  }
  if (req.url.startsWith('/plain503')) {
    req.resume();
    req.on('end', () => {
      plainPosts++;
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({success: false, message: 'Service unavailable', code: 503, data: null}));
    });
    return;
  }
  res.writeHead(204);
  res.end();
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

const results = [];
const check = (name, pass, detail) => {
  results.push({name, pass});
  console.log(`${pass ? '  ✔' : '  ✘'} ${name}${detail ? '  — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const tab = await browser.newPage();
const errors = [];
tab.on('pageerror', e => errors.push(String(e)));
await tab.goto(base, {waitUntil: 'networkidle0'});
await tab.evaluate(() => window.__ready);

const started = Date.now();
await tab.click('#save');
await sleep(500);
const during = await tab.evaluate(() => ({
  text: document.getElementById('msg').textContent,
  locked: document.getElementById('save').disabled
}));
check('while waiting the message area shows the server message with a countdown', during.text.startsWith(BUSY) && /\(\d+\)$/.test(during.text), during.text);
check('the submit button stays locked while waiting', during.locked === true);
await tab.waitForFunction(() => !document.getElementById('save').disabled, {timeout: 10000}).catch(() => {});
await sleep(200);
const after = await tab.evaluate(() => document.getElementById('msg').textContent);
check('sent three times: busy, busy, then accepted', posts.length === 3, String(posts.length));
check('X-Retry-Attempt counts the resends (none, 1, 2)', posts.map(p => p.attempt).join(',') === ',1,2', posts.map(p => p.attempt).join(','));
check('the queue ticket of the busy answer goes back as X-Retry-Ticket', posts.map(p => p.ticket).join(',') === ',41,41', posts.map(p => p.ticket).join(','));
check('the same data is sent each time', posts.every(p => p.body === posts[0].body) && posts[0].body.includes('student1'));
const gap1 = posts[1]?.at - posts[0]?.at;
const gap2 = posts[2]?.at - posts[1]?.at;
check('each resend waits retry_after (1.2 s) or a little more', gap1 >= 1150 && gap1 < 2500 && gap2 >= 1150 && gap2 < 2500, `${gap1} ms, ${gap2} ms`);
check('the countdown is gone once the request is accepted', !after.includes(BUSY), after);
check('whole round under 5 s', Date.now() - started < 5000);

await tab.click('#save2');
await sleep(1500);
check('a 503 without data.busy is not sent again', plainPosts === 1, String(plainPosts));
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
server.close();

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
