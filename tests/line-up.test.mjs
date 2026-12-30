import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { click, openLocalPage, setFiles, waitFor, withChrome } from './offline-browser.mjs';

const editor = pathToFileURL(resolve(process.env.LINE_UP_HTML || 'outputs/Branchbeam.html'));
const fixture = new URL('../examples/echo-base.sql', import.meta.url);
const report = 'Echo Base Evacuation Board';
const unrelated = 'Hangar Inventory';
const change = 'Require fuel and passenger boarding checks before counting a transport.';
const viewId = 'echobase.dbo.departurechecks';

async function openEditor(send, directory) {
  const opened = await openLocalPage(send, directory, editor);
  await waitFor(() => opened.evaluate("document.getElementById('start-project')?.disabled === false"), 'the Branchbeam editor');
  return opened;
}

async function submit(evaluate, id, fields) {
  await evaluate('(() => { for (const [id, value] of Object.entries(' + JSON.stringify(fields) +
    ')) document.getElementById(id).value = value;' +
    'document.getElementById(' + JSON.stringify(id) + ').requestSubmit(); })()');
}

async function closed(evaluate, id) {
  await waitFor(() => evaluate('(() => { const dialog = document.getElementById(' +
    JSON.stringify(id) + '); const error = dialog.querySelector(".error:not([hidden])");' +
    'if (error) throw new Error(error.textContent); return !dialog.open; })()'), id + ' to close');
}

async function downloaded(filename) {
  return waitFor(async () => {
    try {
      return await readFile(filename, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }, filename + ' to download');
}

async function addObject(evaluate, label, kind, description = '') {
  await click(evaluate, 'add-object');
  await chooseType(evaluate, kind);
  await submit(evaluate, 'object-form', { 'object-name': label });
  await closed(evaluate, 'object-dialog');
  if (description) {
    await evaluate("Array.from(document.querySelectorAll('#inspector-content button')).find(button => button.textContent === 'Edit object').click()");
    await submit(evaluate, 'object-form', { 'object-description': description });
    await closed(evaluate, 'object-dialog');
  }
  return evaluate('Array.from(document.querySelectorAll("[data-object-id]"))' +
    '.find(card => card.title === ' + JSON.stringify(label) + ').dataset.objectId');
}

async function chooseType(evaluate, kind) {
  await evaluate(`document.querySelector('#type-dialog [data-kind="${kind}"]').click()`);
  assert.equal(await evaluate('document.activeElement.id'), 'object-name');
}

const closePicker = evaluate => evaluate("document.querySelector('#type-dialog [data-close]').click()");

async function addLink(evaluate, source, target, evidence) {
  await click(evaluate, 'add-link');
  await submit(evaluate, 'link-form', { 'link-source': source, 'link-target': target, 'link-evidence': evidence });
  await closed(evaluate, 'link-dialog');
}

test('Branchbeam reopens the editable review and exports only the focused Echo Base lineage offline', () =>
  withChrome(async (send, directory) => {
    const { evaluate } = await openEditor(send, directory);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#project-menu, #save-status, #import-button, .canvas-tools'), node => node.getClientRects().length)"), [0, 0, 0, 0]);
    await click(evaluate, 'start-project');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#type-dialog [data-kind] strong'), label => label.textContent)"), ['Measure', 'Report', 'Business rule', 'Dataset']);
    assert.equal(await evaluate("document.querySelectorAll('#type-dialog [data-kind] small').length"), 4);
    await chooseType(evaluate, 'dataset');
    assert.equal(await evaluate("document.getElementById('edit-description').hidden"), true);
    await click(evaluate, 'back-to-types');
    await closePicker(evaluate);
    assert.equal(await evaluate("document.querySelector('dialog[open]')"), null);
    assert.equal(await evaluate("document.getElementById('empty-graph').hidden"), false);
    await click(evaluate, 'start-project');
    await click(evaluate, 'picker-import');
    const sql = await readFile(fixture, 'utf8');
    await submit(evaluate, 'import-form', { 'sql-text': sql });
    await closed(evaluate, 'import-dialog');
    assert.ok(await evaluate("document.getElementById('author-graph').textContent.includes('BoardingLog')"));

    const privateDescription = 'Internal note from the editable project';
    const ruleId = await addObject(evaluate, 'Departure eligibility', 'rule', privateDescription);
    const measureId = await addObject(evaluate, 'Transports ready to depart', 'measure');
    const reportId = await addObject(evaluate, report, 'report');
    const unrelatedId = await addObject(evaluate, unrelated, 'report');
    const datasetId = await addObject(evaluate, 'Launch schedule extract', 'dataset');
    await click(evaluate, 'rename-project');
    await submit(evaluate, 'rename-form', { 'rename-name': 'Evacuation analysis' });
    await closed(evaluate, 'rename-dialog');
    const note = 'DepartureChecks supplies both flags. Literal marker </script> stays plain text.';
    await addLink(evaluate, viewId, ruleId, note);
    await addLink(evaluate, ruleId, measureId, 'The measure counts transports that pass the rule.');
    await addLink(evaluate, measureId, reportId, 'The readiness card displays the measure.');
    await addLink(evaluate, viewId, unrelatedId, 'Hangar Inventory lists the transports in DepartureChecks.');
    await evaluate('Array.from(document.querySelectorAll("[data-object-id]")).find(card => card.dataset.objectId === ' +
      JSON.stringify(ruleId) + ').click()');
    assert.equal(await evaluate("document.getElementById('preview-button').hidden"), true);
    await evaluate('Array.from(document.querySelectorAll("#object-detail button")).find(button => button.textContent === "Trace impact").click()');
    await waitFor(() => evaluate("document.getElementById('change-summary') !== null"), 'the proposed change editor');
    await evaluate('(() => { const field = document.getElementById("change-summary"); field.value = ' +
      JSON.stringify(change) + '; field.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await click(evaluate, 'save-project');
    const filename = join(directory, 'Branchbeam.lineage.json');
    const saved = JSON.parse(await downloaded(filename));
    assert.equal(saved.line_up.links[0].evidence, note);
    assert.equal(saved.line_up.changedId, ruleId);
    assert.equal(saved.line_up.summary, change);
    assert.equal(saved.line_up.nodes.find(node => node.id === ruleId).description, privateDescription);
    assert.equal(saved.line_up.nodes.find(node => node.id === datasetId).kind, 'dataset');
    assert.equal(saved.name, 'Evacuation analysis');
    assert.ok(saved.definitions.some(item => item.sql.includes('create view')));

    const reopened = await openEditor(send, directory);
    await click(reopened.evaluate, 'start-project');
    assert.equal(await reopened.evaluate("document.getElementById('picker-open').textContent"), 'Open saved project');
    await closePicker(reopened.evaluate);
    await setFiles(reopened.page, '#project-file', [filename]);
    await waitFor(() => reopened.evaluate('document.querySelector(".card.changed")?.dataset.objectId === ' +
      JSON.stringify(ruleId) + ' && !document.getElementById("preview-button").disabled'), 'the saved Branchbeam review');
    await click(reopened.evaluate, 'inspect-trace');
    assert.equal(await reopened.evaluate("document.getElementById('change-summary').value"), change);
    assert.equal(await reopened.evaluate("document.getElementById('impact-summary').textContent"), '1 report to review');
    await click(reopened.evaluate, 'preview-button');
    await waitFor(() => reopened.evaluate("document.getElementById('preview-dialog').open"), 'the review preview');
    await click(reopened.evaluate, 'export-review');
    const exported = join(directory, 'Branchbeam-review.html');
    const html = await downloaded(exported);
    assert.ok(!html.includes(unrelated));
    assert.ok(!html.includes(privateDescription));
    assert.ok(!html.includes('create view dbo.DepartureChecks'));
    assert.ok(!html.includes('atlas-runtime-wasm'));
    assert.ok(html.includes('Branchbeam by Anton Prisiazhniuk'));
    assert.ok(html.includes('https://github.com/aprisyazhnyuk/Branchbeam'));
    const about = await evaluate("document.getElementById('about-dialog').textContent");
    for (const name of ['SQLGlot', 'Pyodide', 'CPython']) assert.ok(about.includes(name));

    const reader = await openLocalPage(send, directory, pathToFileURL(exported));
    assert.deepEqual(await reader.evaluate("Array.from(document.querySelectorAll('.report-list li'), node => node.textContent)"), [report]);
    assert.deepEqual(await reader.evaluate("Array.from(document.querySelectorAll('#review-content h2'), heading => heading.textContent)"),
      ['Proposed change', 'Reports to review', 'Dependencies to verify', 'Lineage', 'Dependency evidence']);
    assert.deepEqual(await reader.evaluate("Array.from(document.querySelectorAll('.map-legend span'), label => label.textContent)"),
      ['From SQL', 'Analyst link', 'Unresolved']);
    assert.match(await reader.evaluate("document.querySelector('.gap-notice').textContent"), /BoardingLog/);
    assert.equal(await reader.evaluate("document.querySelectorAll('#review-content input, #review-content button').length"), 0);
    assert.ok(await reader.evaluate("document.querySelector('.origin.sql') !== null && document.querySelector('.origin.gap') !== null"));
    assert.ok(await reader.evaluate("Array.from(document.querySelectorAll('.evidence p')).some(node => node.textContent === " +
      JSON.stringify(note) + ')'));
    assert.deepEqual(await reader.evaluate("performance.getEntriesByType('resource').map(entry => entry.name)"), []);
  }));

test('a new project starts with the named object and restores it on reload', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await click(evaluate, 'start-project');
  assert.ok(await evaluate("document.getElementById('picker-project-actions').getClientRects().length"));
  await chooseType(evaluate, 'report');
  assert.equal(await evaluate("document.getElementById('object-title').textContent"), 'Add report');
  await submit(evaluate, 'object-form', { 'object-name': 'Monthly operating review' });
  await closed(evaluate, 'object-dialog');
  assert.equal(await evaluate("document.querySelector('.card[aria-pressed=true]').title"), 'Monthly operating review');
  assert.equal(await evaluate("document.getElementById('project-name').textContent"), 'Untitled project');
  await page('Page.reload');
  await waitFor(() => evaluate("document.querySelector('.card')?.title === 'Monthly operating review'"), 'the autosaved report');
  await page('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await click(evaluate, 'add-menu-toggle');
  assert.ok(await evaluate("document.getElementById('add-object').getClientRects().length"));
  await click(evaluate, 'add-object');
  assert.equal(await evaluate("document.getElementById('picker-project-actions').hidden"), true);
  await closePicker(evaluate);
  assert.equal(await evaluate('document.activeElement.id'), 'add-menu-toggle');
}));

test('the full-screen Echo Base canvas keeps layout, inspection and impact independent', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate("document.querySelector('#empty-graph p').textContent"), 'Import T-SQL or add an object to begin');
  await click(evaluate, 'load-example');
  await waitFor(() => evaluate("(() => { const message = document.getElementById('message');" +
    "if (message.classList.contains('error')) throw new Error(message.textContent);" +
    "return !document.getElementById('example-guide').hidden && !document.getElementById('guide-next').disabled; })()"), 'the Echo Base sample');
  assert.ok(await evaluate("document.getElementById('share-map').hidden"));
  const positions = 'Array.from(document.querySelectorAll("[data-object-id]"), card => [card.title, card.style.left, card.style.top])';
  assert.deepEqual((await evaluate(positions)).map(([label]) => label), [report]);
  for (const count of [2, 3, 4]) {
    await click(evaluate, 'guide-next');
    assert.equal((await evaluate(positions)).length, count);
  }
  await page('Emulation.setDeviceMetricsOverride', { width: 390, height: 820, deviceScaleFactor: 1, mobile: false });
  await click(evaluate, 'guide-next');
  assert.equal((await evaluate(positions)).length, 7);
  assert.ok(await evaluate("parseFloat(document.getElementById('zoom-percent').textContent) > 65"));
  assert.equal(await evaluate("document.querySelectorAll('.object-pictogram').length"), 3);
  assert.equal(await evaluate("document.querySelectorAll('.kind-missing').length"), 0);
  await evaluate("Array.from(document.querySelectorAll('[data-link-index]')).find(edge => edge.getAttribute('aria-label').includes('FuelChecks')).dispatchEvent(new MouseEvent('click'))");
  assert.match(await evaluate("document.getElementById('inspector-content').textContent"), /supplies fueled/);
  assert.ok(await evaluate("document.getElementById('author-graph').getBoundingClientRect().bottom <= document.getElementById('object-detail').getBoundingClientRect().top"));
  await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await click(evaluate, 'guide-next');
  assert.equal(await evaluate("document.getElementById('guide-next').disabled"), true);
  await evaluate("Array.from(document.querySelectorAll('#inspector-content button')).find(button => button.textContent === 'Trace impact').click()");
  await waitFor(() => evaluate("document.getElementById('change-summary') !== null"), 'the proposed change editor');
  await evaluate('(() => { const field = document.getElementById("change-summary"); field.value = ' +
    JSON.stringify(change) + '; field.dispatchEvent(new Event("input", { bubbles: true })); })()');
  assert.equal(await evaluate("document.querySelector('.card.subdued').title"), unrelated);
  await click(evaluate, 'guide-next');
  await click(evaluate, 'guide-preview');
  await waitFor(() => evaluate("document.getElementById('preview-dialog').open"), 'the guided review preview');
  await click(evaluate, 'export-review');
  assert.match(await downloaded(join(directory, 'Branchbeam-review.html')), /Echo Base Evacuation Board/);
  await evaluate("document.querySelector('#preview-dialog [data-close]').click()");
  await click(evaluate, 'guide-next');
  assert.equal(await evaluate("document.getElementById('example-guide').hidden"), true);
  const initial = await evaluate(positions);
  const rank = name => parseInt(initial.find(([label]) => label.includes(name))[1]);
  assert.ok(rank('TransportStatus') < rank('DepartureChecks'));
  assert.ok(rank('DepartureChecks') < rank('Departure eligibility'));
  assert.equal(rank('Departure eligibility'), rank('Hangar Inventory'));
  assert.ok(rank('Departure eligibility') < rank(report));
  assert.ok(await evaluate("document.getElementById('author-graph').getBoundingClientRect().height / window.innerHeight > .85"));
  const transform = "document.querySelector('.graph-world').style.transform";
  const before = await evaluate(transform);
  await click(evaluate, 'zoom-in');
  assert.notEqual(await evaluate(transform), before);
  assert.deepEqual(await evaluate(positions), initial);
  const afterZoom = await evaluate(transform);
  await page('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, x: 200, y: 150, clickCount: 1 });
  await page('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: 260, y: 190 });
  await page('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: 260, y: 190, clickCount: 1 });
  assert.notEqual(await evaluate(transform), afterZoom);
  await evaluate("document.querySelector('#zoom-menu summary').click()");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#zoom-menu .menu-items button'), button => button.textContent)"),
    ['Fit all', 'Reset to 100%']);
  await click(evaluate, 'fit-all');
  assert.equal(await evaluate(transform), before);
  const edge = "Array.from(document.querySelectorAll('[data-link-index]')).find(edge => edge.getAttribute('aria-label').includes('Transports ready to depart → Echo Base Evacuation Board'))";
  const arrowGeometry = edge + ".querySelector('.arrow').getAttribute('d')";
  const head = await evaluate(arrowGeometry);
  const points = head.match(/-?[\d.]+/g).map(Number);
  assert.equal(points[2] - points[0], 11);
  assert.equal(points[5] - points[1], 8);
  assert.equal(await evaluate(edge + ".querySelector('.edge-stem').getAttribute('d').split(' ').at(-1) - " + points[0]), .25);
  assert.equal(await evaluate('getComputedStyle(' + edge + ".querySelector('.edge')).strokeWidth"), '2.25px');
  await evaluate(edge + ".dispatchEvent(new MouseEvent('click'))");
  assert.equal(await evaluate(arrowGeometry), head);
  assert.equal(await evaluate('getComputedStyle(' + edge + ".querySelector('.edge')).strokeWidth"), '3.5px');
  assert.match(await evaluate("document.getElementById('inspector-content').textContent"), /displays this measure/);
  assert.ok(await evaluate("document.getElementById('author-graph').getBoundingClientRect().right <= document.getElementById('object-detail').getBoundingClientRect().left"));
  assert.equal(await evaluate("document.querySelector('.card.changed').title"), 'Departure eligibility');
  assert.deepEqual(await evaluate(positions), initial);
  await click(evaluate, 'close-inspector');
  assert.equal(await evaluate("document.getElementById('object-detail').hidden"), true);
  await page('Emulation.setDeviceMetricsOverride', { width: 390, height: 820, deviceScaleFactor: 1, mobile: false });
  await click(evaluate, 'inspect-trace');
  assert.ok(await evaluate("(() => { const control = document.querySelector('#zoom-menu summary');" +
    "const bounds = control.getBoundingClientRect();" +
    "return control.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)); })()"));
  await click(evaluate, 'preview-button');
  await waitFor(() => evaluate("document.getElementById('preview-dialog').open"), 'the sample preview');
  assert.equal(await evaluate("document.querySelector('#preview-content .report-list li').textContent"), report);
  assert.ok(await evaluate("(() => { const preview = document.getElementById('preview-dialog'); return preview.scrollWidth <= preview.clientWidth; })()"));
  assert.ok(await evaluate("(() => { const graph = document.querySelector('#preview-content .graph-scroll'); return graph.scrollWidth > graph.clientWidth; })()"));
  await page('Page.reload');
  await waitFor(() => evaluate("document.getElementById('start-project')?.disabled === false"), 'the start screen');
  assert.equal(await evaluate("document.getElementById('empty-graph').hidden"), false);
  assert.equal((await evaluate(positions)).length, 0);
}));

function cardIntersections(host, graph, clearance) {
  const cards = Array.from(host.querySelectorAll('.card'), (card, index) => ({
    id: card.dataset.objectId || graph.nodes[index].id,
    left: card.offsetLeft, top: card.offsetTop,
    right: card.offsetLeft + card.offsetWidth, bottom: card.offsetTop + card.offsetHeight,
  }));
  const groups = host.querySelectorAll('g.dependency');
  if (cards.length !== graph.nodes.length || groups.length !== graph.links.length)
    throw new Error('Unexpected diagram size');

  const hits = [];
  for (const [index, group] of groups.entries()) {
    const { source, target } = graph.links[index];
    const paths = group.querySelectorAll('.edge, .edge-stem, .arrow');
    if (paths.length !== 3) throw new Error('Incomplete arrow');
    for (const path of paths) {
      // half a sample step bounds the distance to any intervening point
      const length = path.getTotalLength(), steps = Math.ceil(length * 2);
      const margin = clearance + (path.matches('.arrow') ? 0 : 5) + .25;
      const box = path.getBBox();
      const near = cards.filter(card => box.x <= card.right + margin && box.x + box.width >= card.left - margin &&
        box.y <= card.bottom + margin && box.y + box.height >= card.top - margin);
      for (let step = 0; step <= steps && near.length; step++) {
        const { x, y } = path.getPointAtLength(length * step / steps);
        for (let i = near.length - 1; i >= 0; i--) {
          const card = near[i];
          const port = card.id === source || card.id === target;
          const atSource = card.id === source && x >= card.right - .01 && Math.abs(y - paths[0].getPointAtLength(0).y) <= 5;
          const atTarget = card.id === target && x <= card.left + .01 && Math.abs(y - paths[1].getPointAtLength(0).y) <= 5;
          if (atSource || atTarget) continue;
          const pad = port ? 5 : margin;
          if (x < card.left - pad || x > card.right + pad || y < card.top - pad || y > card.bottom + pad) continue;
          hits.push([index, cards.indexOf(card)]);
          near.splice(i, 1);
        }
      }
    }
  }
  return hits;
}

async function checkDiagram(evaluate, selector, graphExpression) {
  const hits = await evaluate('(' + cardIntersections + ')(document.querySelector("' +
    selector + '"), ' + graphExpression + ', 8)');
  assert.deepEqual(hits, [], selector + ' has arrow/card intersections (edge and card indices)');
}

async function checkOfflineReview(send, directory, evaluate) {
  await click(evaluate, 'export-review');
  const exported = join(directory, 'Branchbeam-review.html');
  const html = await downloaded(exported);
  const reader = await openLocalPage(send, directory, pathToFileURL(exported));
  await waitFor(() => reader.evaluate('!!document.querySelector("#review-content .graph")'), 'offline diagram');
  await checkDiagram(reader.evaluate, '#review-content', 'JSON.parse(document.getElementById("review-data").textContent)');
  return { html, reader };
}

const viewport = { width: 1363, height: 936, deviceScaleFactor: 1, mobile: false };

test('SQL routes avoid unrelated cards in the editor and impact preview', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', viewport);
  await click(evaluate, 'start-project');
  await click(evaluate, 'picker-import');
  const sql = `use Sample;
go
create table dbo.Accounts (account_id int not null primary key);
go
create table dbo.Regions (account_id int not null primary key, region_id int not null);
go
create view dbo.EligibleAccounts as
    select account_id
    from dbo.Accounts;
go
create view dbo.SummaryByAccount as
    select
        a.account_id,
        r.region_id
    from dbo.EligibleAccounts as a
    inner join dbo.Regions as r on r.account_id = a.account_id;`;
  await submit(evaluate, 'import-form', { 'sql-text': sql });
  await closed(evaluate, 'import-dialog');
  const model = 'LineUpReview.sqlGraph(SQLAtlasLocal.project.snapshot)';
  assert.equal(await evaluate('document.querySelectorAll("#author-graph .dependency.sql").length'), 3);
  await checkDiagram(evaluate, '#author-graph', model);
  const point = await evaluate(`(() => {
    const path = document.querySelectorAll('#author-graph .edge')[2];
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return { x: p.x, y: p.y };
  })()`);
  await page('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  assert.equal(await evaluate('getComputedStyle(document.querySelectorAll(".edge")[2]).strokeWidth'), '3px');
  await page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await page('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await evaluate('document.querySelectorAll("[data-link-index]")[2].focus()');
  assert.equal(await evaluate('getComputedStyle(document.querySelectorAll(".edge-casing")[2]).strokeWidth'), '10px');
  await checkDiagram(evaluate, '#author-graph', model);
  await evaluate('document.querySelector("[title$=SummaryByAccount]").click()');
  await evaluate('[...document.querySelectorAll("#object-detail button")].find(b => b.textContent === "Trace impact").click()');
  await waitFor(() => evaluate('!!document.getElementById("change-summary")'), 'trace');
  await evaluate('document.getElementById("change-summary").value = "Check the region mapping";' +
    'document.getElementById("change-summary").dispatchEvent(new Event("input"))');
  await click(evaluate, 'preview-button');
  await waitFor(() => evaluate('document.getElementById("preview-dialog").open'), 'review');
  await checkDiagram(evaluate, '#preview-content', model);
  await checkOfflineReview(send, directory, evaluate);
}));

test('long, grouped and returning arrows stay clear and selectable', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 1080 });
  const project = await evaluate('SQLAtlasLocal.project');
  const links = ['ab', 'bc', 'cd', 'ad', 'ed', 'fa', 'hg', 'gd', 'da'];
  project.line_up = {
    nodes: [...'abcdefg'].map(label => ({ id: 'manual:' + label, label, kind: 'dataset' })),
    links: links.map(id => ({ id, source: 'manual:' + id[0], target: 'manual:' + id[1], evidence: id })),
    changedId: 'manual:d', summary: 'Check the downstream totals',
  };
  const filename = join(directory, 'grouped.lineage.json');
  await writeFile(filename, JSON.stringify(project));
  await setFiles(page, '#project-file', [filename]);
  await waitFor(() => evaluate('!!document.querySelector(".card.changed")'), 'grouped project');
  const model = '({ nodes: [...SQLAtlasLocal.project.line_up.nodes, {id:"manual:h"}], links: SQLAtlasLocal.project.line_up.links })';
  await checkDiagram(evaluate, '#author-graph', model);
  const bounds = await evaluate(`(() => {
    const host = document.getElementById('author-graph').getBoundingClientRect();
    const svg = document.querySelector('.graph svg').getBoundingClientRect();
    const paths = [...document.querySelectorAll('.edge')];
    return paths.every(path => {
      const r = path.getBoundingClientRect();
      return [host, svg].every(b => r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom);
    });
  })()`);
  assert.ok(bounds, 'fit includes the return lane');
  const ports = await evaluate('[...document.querySelectorAll(".dependency .arrow")].map(p => p.getAttribute("d"))');
  assert.equal(new Set(ports).size, links.length);
  for (const zoom of ['fit-all', 'zoom-reset']) {
    await click(evaluate, zoom);
    for (const index of [3, 4, 8]) {
      const point = await evaluate(`(() => {
        const path = document.querySelectorAll('.edge')[${index}];
        const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
        return { x: p.x, y: p.y };
      })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await page('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      assert.equal(await evaluate('document.querySelector(".dependency[aria-pressed=true]")?.dataset.linkIndex'), String(index));
      await click(evaluate, 'close-inspector');
    }
  }
  await evaluate('document.querySelectorAll(".dependency")[7].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }))');
  assert.equal(await evaluate('document.querySelector(".dependency[aria-pressed=true]").dataset.linkIndex'), '7');
  await click(evaluate, 'preview-button');
  await waitFor(() => evaluate('document.getElementById("preview-dialog").open'), 'review');
  await checkDiagram(evaluate, '#preview-content', model);
  await checkOfflineReview(send, directory, evaluate);
}));

test('unrelated long routes have separate vertical tracks', () => withChrome(async (send, directory) => {
  const { evaluate } = await openEditor(send, directory);
  const tracks = await evaluate(`(() => {
    const nodes = [...'abcdefghijkl'].map(id => ({ id, label: id, kind: 'dataset' }));
    const links = 'ab bc de ef gh hi jk kl gc jf'.split(' ').map(([source, target]) =>
      ({ source, target, origin: 'manual' }));
    document.body.classList.remove('landing');
    const host = document.getElementById('author-graph');
    LineUpReview.drawGraph(host, { nodes, links });
    const paths = host.querySelectorAll('.edge');
    const simple = paths[0].getBBox();
    if (simple.width <= 0 || simple.height !== 0) throw new Error('A clear horizontal route was diverted');
    return [paths[8], paths[9]].map(path => {
      const start = path.getPointAtLength(0);
      const points = [];
      const length = path.getTotalLength();
      for (let i = 0; i < length; i++) {
        const p = path.getPointAtLength(i);
        if (p.x <= start.x + 60 && p.y >= 240 && p.y <= 260) points.push(p.x);
      }
      return points;
    });
  })()`);
  assert.ok(!tracks[0].some(x => tracks[1].some(other => Math.abs(x - other) < 2.25)),
    'unrelated links must not merge in the first gutter');
}));

async function inspectConnections(evaluate, id, direction) {
  return evaluate(`(() => {
    const card = [...document.querySelectorAll('[data-object-id]')].find(c => c.dataset.objectId === ${JSON.stringify(id)});
    card.click();
    const summary = [...document.querySelectorAll('.connection-groups summary')]
      .find(el => el.textContent.startsWith('${direction}'));
    summary.click();
    return [...summary.parentElement.querySelectorAll('.connection')].map(row => ({
      name: row.querySelector('.connection-name').textContent,
      origin: row.querySelector('.origin').textContent,
      evidence: row.querySelector('.summary').textContent,
    }));
  })()`);
}

test('inspect inputs together across SQL, unresolved and analyst links', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', viewport);
  await click(evaluate, 'start-project');
  await click(evaluate, 'picker-import');
  const sql = `use Sample;
go
create table dbo.Sales (sale_id int not null primary key);
go
create view dbo.Activity as
    select sale_id from dbo.Sales
    union all
    select sale_id from archive.Sales;`;
  await submit(evaluate, 'import-form', { 'sql-text': sql });
  await closed(evaluate, 'import-dialog');
  const view = 'sample.dbo.activity';
  const output = await addObject(evaluate, 'Activity report', 'report');
  const source = await addObject(evaluate, 'Correction file', 'dataset');
  const note = '<strong>Manual</strong>\n'.padEnd(1000, 'x');
  await addLink(evaluate, view, output, 'Show all transactions.');
  await addLink(evaluate, source, view, note);
  const rows = await inspectConnections(evaluate, view, 'Upstream');
  assert.equal(rows.length, 3);
  assert.ok(rows.some(row => row.name === 'Sample.dbo.Sales' && row.origin === 'From SQL' &&
    row.evidence === 'The target references this source in its imported T-SQL.'));
  assert.ok(rows.some(row => /archive\.Sales$/i.test(row.name) && row.origin === 'Unresolved' &&
    row.evidence.includes('source definition is missing')));
  assert.deepEqual(rows[2], { name: 'Correction file', origin: 'Analyst link', evidence: note });
  assert.equal(await evaluate('document.querySelector(".connection strong")'), null);

  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 390, height: 820 });
  assert.ok(await evaluate(`(() => {
    const panel = document.getElementById('object-detail');
    const note = document.querySelectorAll('.connection .summary')[2];
    return panel.scrollWidth <= panel.clientWidth && note.clientHeight > 0 &&
      note.scrollHeight <= note.clientHeight && note.scrollWidth <= note.clientWidth;
  })()`));
  await evaluate('document.querySelectorAll(".connection .connection-link")[2].focus()');
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await page('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' });
  await page('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
  assert.equal(await evaluate('document.getElementById("inspection-title").textContent'), 'Correction file → Sample.dbo.Activity');
  assert.equal(await evaluate('document.activeElement.id'), 'close-inspector');
  assert.equal(await evaluate('document.getElementById("object-detail").scrollTop'), 0);
  await click(evaluate, 'close-inspector');
  assert.equal(await evaluate('document.activeElement.dataset.linkIndex'), '3');

  await page('Emulation.setDeviceMetricsOverride', viewport);
  const downstream = await inspectConnections(evaluate, view, 'Downstream');
  assert.deepEqual(downstream, [{ name: 'Activity report', origin: 'Analyst link', evidence: 'Show all transactions.' }]);
  const point = await evaluate(`(() => {
    const r = document.querySelector('details[open] .connection-link').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await page('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  assert.equal(await evaluate('document.getElementById("inspection-title").textContent'), 'Sample.dbo.Activity → Activity report');
  for (const type of ['keyDown', 'keyUp'])
    await page('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate('document.activeElement.dataset.linkIndex'), '2');

  await inspectConnections(evaluate, view, 'Downstream');
  await evaluate('document.querySelector("details[open] .connection-name").click()');
  assert.equal(await evaluate('document.getElementById("inspection-title").textContent'), 'Activity report');
  await inspectConnections(evaluate, view, 'Downstream');
  await evaluate('document.querySelector("details[open] .connection-link").click()');
  await evaluate('document.querySelector("#inspector-content .actions button").click()');
  assert.equal(await evaluate('document.getElementById("link-evidence").value'), 'Show all transactions.');
  await submit(evaluate, 'link-form', { 'link-evidence': 'Use only approved transactions.' });
  await closed(evaluate, 'link-dialog');
  assert.equal((await inspectConnections(evaluate, output, 'Upstream'))[0].evidence, 'Use only approved transactions.');
}));

test('starting a trace after a long description keeps the focused change visible', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await click(evaluate, 'start-project');
  await closePicker(evaluate);
  await addObject(evaluate, 'Cutoff', 'rule', 'Check the effective date. '.repeat(32));
  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 390, height: 820 });
  await evaluate(`(() => {
    const trace = document.querySelector('#object-detail .actions .primary');
    trace.scrollIntoView({ block: 'nearest' });
    trace.click();
  })()`);
  await waitFor(() => evaluate('document.activeElement.id === "change-summary"'), 'change field focus');
  assert.ok(await evaluate(`(() => {
    const field = document.activeElement.getBoundingClientRect();
    const panel = document.getElementById('object-detail').getBoundingClientRect();
    return field.top >= panel.top && field.bottom <= panel.bottom;
  })()`), 'the focused change field should be in view');
}));

async function trackFilePicker(evaluate) {
  await evaluate(`(() => {
    window.fileRequests = 0;
    document.getElementById('project-file').addEventListener('click', event => {
      event.preventDefault();
      window.fileRequests++;
    });
  })()`);
}

test('open from welcome reaches the file picker directly with the keyboard', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 320, height: 568 });
  assert.equal(await evaluate('document.querySelector("#empty-graph #welcome-open")?.textContent'), 'Open project');
  assert.ok(await evaluate(`[...document.querySelectorAll('#empty-graph button')].every(button => {
    const r = button.getBoundingClientRect();
    return !button.disabled && r.width > 0 && r.left >= 0 && r.right <= innerWidth &&
      r.top >= 0 && r.bottom <= innerHeight && button.scrollWidth <= button.clientWidth;
  })`));
  await trackFilePicker(evaluate);
  await evaluate('document.getElementById("welcome-open").focus()');
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await page('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' });
  await page('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
  assert.equal(await evaluate('window.fileRequests'), 1);
  await evaluate('document.getElementById("project-file").dispatchEvent(new Event("cancel"))');
  assert.equal(await evaluate('document.querySelector("dialog[open]")'), null);
  assert.equal(await evaluate('document.getElementById("message").textContent'), '');
  assert.equal(await evaluate('document.getElementById("welcome-open").disabled'), false);
  await click(evaluate, 'start-project');
  await click(evaluate, 'picker-open');
  assert.equal(await evaluate('window.fileRequests'), 2);
  assert.equal(await evaluate('document.querySelector("dialog[open]")'), null);
}));

test('opening a project shows progress and allows retry without losing autosaved work', () => withChrome(async (send, directory) => {
  const { page, evaluate } = await openEditor(send, directory);
  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 320, height: 568 });
  const filename = join(directory, 'sample.lineage.json');
  const project = await evaluate('SQLAtlasLocal.project');
  project.line_up = {
    nodes: [{ id: 'manual:report', kind: 'report', label: 'Sales summary' }],
    links: [], changedId: null, summary: '',
  };
  await writeFile(filename, '{');
  // pause only the first file read so the loading check has no timing dependency
  await evaluate(`document.getElementById('project-file').addEventListener('change', event => {
    const file = event.target.files[0];
    const read = file.text.bind(file);
    file.text = () => new Promise(resolve => { window.finishRead = () => resolve(read()); });
  }, { capture: true, once: true })`);
  await setFiles(page, '#project-file', [filename]);
  await waitFor(() => evaluate('!!window.finishRead'), 'pending file read');
  assert.equal(await evaluate('document.querySelector("#message[role=status]").innerText'), 'Opening project…');
  assert.ok(await evaluate(`(() => {
    const r = document.getElementById('message').getBoundingClientRect();
    return r.height > 0 && r.bottom <= innerHeight && r.top >= document.getElementById('empty-graph').getBoundingClientRect().bottom;
  })()`));
  assert.ok(await evaluate('[...document.querySelectorAll("#empty-graph button")].every(b => b.disabled)'));
  await trackFilePicker(evaluate);
  await click(evaluate, 'welcome-open');
  assert.equal(await evaluate('window.fileRequests'), 0);
  await evaluate('window.finishRead()');
  const errorVisible = () => evaluate(`(() => {
    const message = document.querySelector('#message.error');
    return !!message?.getClientRects().length && message.textContent && !document.getElementById('start-project').disabled;
  })()`);
  await waitFor(errorVisible, 'visible JSON error');
  assert.equal(await evaluate('document.getElementById("welcome-open").disabled'), false);
  await writeFile(filename, JSON.stringify(project));
  await click(evaluate, 'welcome-open');
  await setFiles(page, '#project-file', [filename]);
  await waitFor(() => evaluate('document.querySelector(".card")?.title === "Sales summary"'), 'retry with corrected file');
  assert.equal(await evaluate('document.getElementById("message").textContent'), 'Project opened.');
  await writeFile(filename, JSON.stringify({ ...project, line_up: { nodes: [] } }));
  await click(evaluate, 'open-project');
  assert.equal(await evaluate('window.fileRequests'), 2);
  await setFiles(page, '#project-file', [filename]);
  await waitFor(errorVisible, 'invalid review data error');
  assert.match(await evaluate('document.getElementById("message").textContent'), /invalid Branchbeam review data/);
  assert.equal(await evaluate('document.querySelector(".card").title'), 'Sales summary');
  await page('Page.reload');
  await waitFor(() => evaluate('document.querySelector(".card")?.title === "Sales summary"'), 'intact autosave');
  assert.equal(await evaluate('document.getElementById("welcome-open").getClientRects().length'), 0);
}));

async function checkMapDownload(send, directory, evaluate, descriptions = false) {
  const previewText = await evaluate("document.getElementById('preview-content').textContent");
  await click(evaluate, 'export-review');
  const file = join(directory, 'Branchbeam-map.html');
  const html = await downloaded(file);
  const reader = await openLocalPage(send, directory, pathToFileURL(file));
  const map = await reader.evaluate("JSON.parse(document.getElementById('review-data').textContent)");
  assert.ok(isDeepStrictEqual(Object.keys(map).sort(), ['links', 'mode', 'nodes']));
  assert.equal(map.mode, 'map');
  assert.ok(map.nodes.every(node => Object.keys(node).every(key =>
    ['id', 'label', 'kind', 'incomplete'].includes(key) || (descriptions && key === 'description'))));
  assert.ok(map.links.every(link => isDeepStrictEqual(Object.keys(link).sort(), ['evidence', 'origin', 'source', 'target'])));
  assert.ok(await reader.evaluate("document.getElementById('review-content').textContent") === previewText);
  assert.equal(await reader.evaluate("document.querySelectorAll('.changed, .report-list, .proposal').length"), 0);
  assert.equal(await reader.evaluate("document.querySelectorAll('.card').length"), map.nodes.length);
  assert.equal(await reader.evaluate("document.querySelectorAll('.evidence').length"), map.links.length);
  assert.ok(!html.includes('atlas-runtime-wasm'));
  await rename(file, join(directory, descriptions ? 'with-descriptions.html' : 'default.html'));
  return { map, html };
}

test('share map exports only previewed content with or without a trace', () => withChrome(async (send, directory) => {
  const { evaluate, page } = await openEditor(send, directory);
  assert.equal(await evaluate("document.querySelector('#project-menu #share-map')?.textContent"), 'Share map');
  assert.ok(await evaluate("document.getElementById('share-map').hidden"));
  await click(evaluate, 'start-project');
  await click(evaluate, 'picker-import');
  await submit(evaluate, 'import-form', { 'sql-text': await readFile(fixture, 'utf8') });
  await closed(evaluate, 'import-dialog');
  const description = 'Private </script><b>note</b>';
  const id = await addObject(evaluate, report, 'report', description);
  await addObject(evaluate, unrelated, 'dataset');
  const evidence = 'Literal </script> stays visible.';
  await addLink(evaluate, viewId, id, evidence);
  await page('Emulation.setDeviceMetricsOverride', { ...viewport, width: 390 });
  await evaluate("document.querySelector('#project-menu summary').click()");
  assert.ok(await evaluate("document.getElementById('share-map').getClientRects().length"));
  await click(evaluate, 'share-map');
  assert.ok(await evaluate("document.querySelector('#preview-content .gap-notice') !== null"));
  assert.ok(await evaluate("document.querySelector('.preview').scrollWidth <= document.querySelector('.preview').clientWidth"));
  const first = await checkMapDownload(send, directory, evaluate);
  assert.ok(first.map.nodes.some(node => node.label === unrelated));
  assert.ok(first.map.links.some(link => link.evidence === evidence));
  assert.ok(!first.html.includes('Private') && !first.html.includes('create view dbo.DepartureChecks'));
  const close = "document.querySelector('#preview-dialog [data-close]').click()";
  await evaluate(close);
  await page('Emulation.setDeviceMetricsOverride', viewport);
  await evaluate("document.querySelector('[data-object-id=\"" + id + "\"]').click()");
  await evaluate("Array.from(document.querySelectorAll('#object-detail button')).find(b => b.textContent === 'Trace impact').click()");
  await waitFor(() => evaluate("!!document.getElementById('change-summary')"), 'trace');
  await evaluate("document.getElementById('change-summary').value = " + JSON.stringify(change));
  await evaluate("document.getElementById('change-summary').dispatchEvent(new Event('input', { bubbles: true }))");
  await click(evaluate, 'share-map');
  await click(evaluate, 'include-descriptions');
  const second = await checkMapDownload(send, directory, evaluate, true);
  assert.equal(second.map.nodes.find(node => node.id === id).description, description);
  assert.ok(!second.html.includes(change));
  assert.ok(await evaluate("document.querySelector('#preview-content .descriptions p').textContent") === description);
  await evaluate(close);
  await click(evaluate, 'share-map');
  assert.equal(await evaluate("document.getElementById('include-descriptions').checked"), false);
  assert.equal(await evaluate("document.querySelector('#preview-content .descriptions')"), null);
  await evaluate(close);
  assert.equal(await evaluate("document.getElementById('change-summary').value"), change);
  await click(evaluate, 'preview-button');
  await waitFor(() => evaluate("document.getElementById('preview-dialog').open"), 'impact review');
  assert.ok(await evaluate("document.getElementById('map-options').hidden"));
  await click(evaluate, 'export-review');
  const impact = await downloaded(join(directory, 'Branchbeam-review.html'));
  assert.ok(impact.includes(change) && !impact.includes(unrelated) && !impact.includes('Private'));
}));

const localProject = process.env.BRANCHBEAM_LOCAL_PROJECT;
if (localProject !== undefined) test('local regression project preserves routing, scope and editable data offline', () =>
  withChrome(async (send, directory) => {
    const original = JSON.parse(await readFile(localProject, 'utf8')).line_up;
    assert.deepEqual([original.nodes.length, original.links.length], [12, 11]);
    const { page, evaluate } = await openEditor(send, directory);
    await page('Emulation.setDeviceMetricsOverride', viewport);
    await trackFilePicker(evaluate);
    await click(evaluate, 'welcome-open');
    assert.equal(await evaluate('window.fileRequests'), 1);
    await setFiles(page, '#project-file', [resolve(localProject)]);
    await waitFor(() => evaluate('document.querySelectorAll(".card").length === 12'), 'local project');
    assert.equal(await evaluate('document.getElementById("impact-summary").textContent'), '3 reports to review');
    const traceAndLayout = `[document.querySelector('.card.changed')?.dataset.objectId,
      document.getElementById('impact-summary').textContent, document.querySelector('.graph-world').style.transform,
      ...Array.from(document.querySelectorAll('[data-object-id]'), c => [c.style.left, c.style.top])]`;
    const initial = await evaluate(traceAndLayout);
    const labels = new Map(original.nodes.map(node => [node.id, node.label]));
    for (const node of original.nodes) {
      for (const [direction, end, other] of [['Upstream', 'target', 'source'], ['Downstream', 'source', 'target']]) {
        const links = original.links.filter(link => link[end] === node.id);
        if (!links.length) continue;
        const rows = await inspectConnections(evaluate, node.id, direction);
        const expected = links.map(link => ({ name: labels.get(link[other]), origin: 'Analyst link', evidence: link.evidence }));
        assert.ok(isDeepStrictEqual(rows, expected), direction + ' evidence differs from the original');
      }
    }
    await click(evaluate, 'close-inspector');
    assert.ok(isDeepStrictEqual(await evaluate(traceAndLayout), initial), 'inspection changed the trace or layout');
    const model = 'SQLAtlasLocal.project.line_up';
    for (const zoom of ['fit-all', 'zoom-reset']) {
      await click(evaluate, zoom);
      await checkDiagram(evaluate, '#author-graph', model);
      if (zoom === 'fit-all') {
        // the last bend of each long input must hit its own path even when the map is scaled
        const targets = await evaluate(`[2, 3, 5, 7].map(index => {
          const path = document.querySelectorAll('#author-graph .edge')[index];
          const point = path.getPointAtLength(path.getTotalLength() - 45).matrixTransform(path.getScreenCTM());
          return document.elementFromPoint(point.x, point.y)?.closest('[data-link-index]')?.dataset.linkIndex;
        })`);
        assert.deepEqual(targets, ['2', '3', '5', '7']);
      }
    }
    const beforeSharing = await evaluate(traceAndLayout);
    await click(evaluate, 'share-map');
    const standard = await checkMapDownload(send, directory, evaluate);
    assert.equal(standard.map.nodes.length, 12);
    assert.equal(standard.map.links.length, 11);
    assert.equal(standard.map.nodes.filter(node => node.kind === 'report').length, 3);
    assert.ok(original.nodes.every(node => !standard.html.includes(node.description)));
    await click(evaluate, 'include-descriptions');
    const detailed = await checkMapDownload(send, directory, evaluate, true);
    assert.ok(original.nodes.every(node => detailed.map.nodes.find(item => item.id === node.id)?.description === node.description));
    await evaluate('document.querySelector("#preview-dialog [data-close]").click()');
    assert.ok(isDeepStrictEqual(await evaluate(traceAndLayout), beforeSharing), 'sharing changed the trace or layout');
    await click(evaluate, 'preview-button');
    await waitFor(() => evaluate('document.getElementById("preview-dialog").open'), 'review');
    await checkDiagram(evaluate, '#preview-content', model);
    const { html, reader } = await checkOfflineReview(send, directory, evaluate);
    assert.ok(!html.includes('atlas-runtime-wasm'));
    assert.ok(original.nodes.every(node => !html.includes(node.description)));
    const notes = await reader.evaluate('[...document.querySelectorAll(".evidence p")].map(p => p.textContent)');
    assert.equal(notes.length, 11);
    assert.ok(original.links.every(link => notes.includes(link.evidence)));
    assert.equal(await reader.evaluate('document.querySelectorAll(".report-list li").length'), 3);

    await evaluate('document.querySelector("#preview-dialog [data-close]").click()');
    await click(evaluate, 'save-project');
    const saved = join(directory, 'Branchbeam.lineage.json');
    assert.ok(isDeepStrictEqual(JSON.parse(await downloaded(saved)).line_up, original), 'editable export changed');
    const reopened = await openEditor(send, directory);
    await setFiles(reopened.page, '#project-file', [saved]);
    await waitFor(() => reopened.evaluate('!!document.querySelector(".card.changed")'), 'reopened project');
    assert.ok(isDeepStrictEqual(await reopened.evaluate(model), original), 'editable data changed after reopen');
    await checkDiagram(reopened.evaluate, '#author-graph', model);
  }));
