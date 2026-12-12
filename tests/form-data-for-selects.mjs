/**
 * Selects made by a nested data-for inside a loaded form (the member category
 * fields of the adminframework profile: department stays a field of its own,
 * the other types come as rows of at most two).
 *
 *   <div data-for="row in categoryRows"><template>
 *     <div class="form-group" data-for="field in row"><template>
 *       <div class="width50">
 *         <label for="{{field.name}}" data-text="field.label"></label>
 *         <select id="{{field.name}}" name="{{field.name}}" data-options-key="category_{{field.name}}"
 *                 data-attr="value:field.value,disabled:!isAdmin"></select>
 *
 * What must hold: one .form-group per row with two fields side by side, the
 * options of each select from options.category_<name>, the held value
 * selected, the outer state (isAdmin) reaching the inner loop, and the values
 * posted by the form under each field's name.
 *
 * Runs the real built bundle in a real browser.
 */

import http from 'node:http';
import {readFileSync} from 'node:fs';
import puppeteer from '../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';

const CORE = '../Now/dist/now.core.min.js';
const CSS = '../Now/dist/now.core.min.css';

let isAdmin = true;
const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/core.css"></head><body style="width:900px">
<form data-form="t" action="/save" method="post" data-ajax-submit="true" data-load-api="/load">
  <div class="form-group">
    <div class="width50"><label for="name">Name</label><span class="form-control"><input type="text" id="name" name="name" data-attr="value:name"></span></div>
    <div class="width50"><label for="department">Department</label><span class="form-control">
      <select id="department" name="department" data-attr="value:metas['department'][0],disabled:!isAdmin" data-options-key="department"></select></span></div>
  </div>
  <div data-for="row in categoryRows" id="rows">
    <template>
      <div class="form-group" data-for="field in row">
        <template>
          <div class="width50">
            <label for="{{field.name}}" data-text="field.label"></label>
            <span class="form-control">
              <select id="{{field.name}}" name="{{field.name}}" data-options-key="category_{{field.name}}" data-attr="value:field.value,disabled:!isAdmin"></select>
            </span>
          </div>
        </template>
      </div>
    </template>
  </div>
  <button type="submit" id="save">save</button>
</form>
<script src="/core.js"></script>
<script>
window.__ready = Now.init({environment: 'production', allowEval: false, auth: {enabled: false}});
</script>
</body></html>`;

const option = (value, text) => ({value, text});
const notSpecified = option('', 'Not specified');
let posted = null;
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    return res.end(page);
  }
  if (req.url === '/core.js' || req.url === '/core.css') {
    res.writeHead(200, {'Content-Type': req.url.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css'});
    return res.end(readFileSync(new URL(req.url === '/core.js' ? CORE : CSS, import.meta.url), 'utf8'));
  }
  if (req.url.startsWith('/load')) {
    res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
    return res.end(JSON.stringify({success: true, data: {
      data: {
        name: 'Arisa', isAdmin, metas: {department: ['2'], position: ['1'], level: ['3']},
        categoryRows: [
          [{name: 'position', label: 'Position', value: '1'}, {name: 'level', label: 'Level', value: '3'}],
          [{name: 'division', label: 'Division', value: ''}]
        ]
      },
      options: {
        department: [notSpecified, option('1', 'Admin'), option('2', 'Sales')],
        category_position: [notSpecified, option('1', 'Director'), option('2', 'Teacher')],
        category_level: [notSpecified, option('3', 'Senior'), option('4', 'Junior')],
        category_division: [notSpecified, option('5', 'North')]
      }
    }}));
  }
  if (req.url.startsWith('/save')) {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      posted = body;
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({success: true, data: null}));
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

const open = async () => {
  const tab = await browser.newPage();
  const errors = [];
  tab.on('pageerror', e => errors.push(String(e)));
  await tab.goto(base, {waitUntil: 'networkidle0'});
  await tab.evaluate(() => window.__ready);
  await tab.waitForFunction(() => document.querySelector('select[name="division"]'), {timeout: 5000}).catch(() => {});
  await sleep(300);
  return {tab, errors};
};

let {tab, errors} = await open();
const view = await tab.evaluate(() => {
  const groups = [...document.querySelectorAll('#rows .form-group')];
  const box = name => document.querySelector(`select[name="${name}"]`)?.closest('.width50')?.getBoundingClientRect();
  const [p, l, d] = ['position', 'level', 'division'].map(box);
  const select = name => {
    const s = document.querySelector(`select[name="${name}"]`);
    return s ? {value: s.value, disabled: s.disabled, options: [...s.options].map(o => o.value).join(','),
      label: document.querySelector(`label[for="${s.id}"]`)?.textContent} : null;
  };
  return {
    rows: groups.map(g => g.querySelectorAll('select').length),
    sideBySide: !!(p && l && Math.abs(p.top - l.top) < 2 && l.left > p.left),
    nextRow: !!(p && d && d.top > p.top + 10),
    position: select('position'), level: select('level'), division: select('division'), department: select('department')
  };
});
check('one .form-group per row, at most two fields each', JSON.stringify(view.rows) === '[2,1]', JSON.stringify(view.rows));
check('two fields of a row side by side, the third on the next row', view.sideBySide && view.nextRow);
check('each select gets options.category_<name> and its label', view.position?.options === ',1,2' && view.level?.options === ',3,4'
  && view.division?.options === ',5' && view.position?.label === 'Position', JSON.stringify([view.position, view.division]));
check('the held values are selected (field.value)', view.position?.value === '1' && view.level?.value === '3' && view.division?.value === '',
  JSON.stringify([view.position?.value, view.level?.value, view.division?.value]));
check('the fixed department field keeps working beside them', view.department?.value === '2' && view.department?.options === ',1,2');
check('isAdmin from the outer state reaches the inner loop (enabled)', view.position?.disabled === false && view.division?.disabled === false);

await tab.select('select[name="division"]', '5');
await tab.select('select[name="position"]', '2');
await tab.click('#save');
await sleep(800);
let sent = {};
try {
  sent = JSON.parse(posted || '{}');
} catch {
  sent = Object.fromEntries(new URLSearchParams(posted || ''));
}
check('the form posts each generated select under its name', sent.position === '2' && sent.level === '3'
  && sent.division === '5' && sent.department === '2', posted);
check('no page errors', errors.length === 0, errors.join(' | '));
await tab.close();

isAdmin = false;
({tab, errors} = await open());
const disabled = await tab.evaluate(() => ['position', 'level', 'division', 'department'].map(n => document.querySelector(`select[name="${n}"]`)?.disabled));
check('isAdmin false disables the generated selects too', disabled.every(Boolean), JSON.stringify(disabled));

await browser.close();
server.close();

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
