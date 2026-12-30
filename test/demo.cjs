const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const { expoFixture } = require('./expo-fixture.cjs');
const { makeRevisionFixture, versions } = require('./revision-fixture.cjs');
const { followFixtures, makeFollowFixtures } = require('./follow-fixtures.cjs');
const { longVersions, makeLongFixture } = require('./long-fixture.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eventually(fn, label, timeout = 15000) {
  const end = Date.now() + timeout;
  let error;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (caught) { error = caught; }
    await pause(130);
  }
  throw new Error('Timed out waiting for ' + label, { cause: error });
}

async function main() {
  const [executable, name] = process.argv.slice(2);
  const test = process.argv.includes('--test');
  if (!executable || !['antigravity', 'vscode'].includes(name)) throw new Error('Pass an executable and editor name.');
  const here = path.resolve(__dirname, '..');
  const local = path.join(here, '.visualmerge-test', (test ? 'revision-' : 'live-') + name + '-' + Date.now());
  const control = path.join(local, 'control');
  const fixture = path.join(local, 'VisualMerge Demo');
  const profile = path.join(local, 'profile');
  const temp = path.join(local, 'temp');
  const driver = path.join(local, 'driver');
  const extensions = path.join(here, '.visualmerge-test', 'compare-' + name + '-package', 'extensions');
  const installed = path.join(extensions, 'sumanbasnet4.visualmerge-0.5.1');
  assert.equal(require(path.join(installed, 'package.json')).version, '0.5.1');
  for (const folder of [control, path.join(profile, 'User'), temp, driver]) fs.mkdirSync(folder, { recursive: true });
  makeRevisionFixture(fixture);
  makeFollowFixtures(fixture);
  expoFixture(fixture);
  fs.writeFileSync(path.join(fixture, 'New.tsx'), 'export default () => <p>New untracked file</p>;');
  makeLongFixture(fixture);
  fs.writeFileSync(path.join(control, 'stages.json'), JSON.stringify({
    'Dashboard.tsx': versions, 'LongPage.tsx': longVersions, ...Object.fromEntries(
      Object.entries(followFixtures).map(([key, fixture]) => [key, fixture.versions]))
  }));
  fs.writeFileSync(path.join(driver, 'package.json'), JSON.stringify({
    publisher: 'visualmerge-local', name: 'demo-driver', version: '0.0.1',
    engines: { vscode: '^1.100.0' }, main: './index.js', activationEvents: ['*']
  }));
  fs.writeFileSync(path.join(driver, 'index.js'),
    'exports.activate = () => require(' + JSON.stringify(path.join(__dirname, 'demo-host.cjs')) + ').installSimulation();');
  fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify({
    'git.enabled': false, 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false,
    'extensions.ignoreRecommendations': true, 'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none', 'window.restoreWindows': 'none',
    'window.newWindowDimensions': 'maximized', 'files.autoSave': 'off',
    'merge-conflict.codeLens.enabled': false, 'editor.codeLens': true,
    'editor.minimap.enabled': false, 'editor.fontSize': 13, 'editor.wordWrap': 'off'
  }));
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(path.join(control, 'port'), String(port));
  const log = fs.openSync(path.join(local, 'editor.log'), 'w');
  const child = spawn(executable, [
    fixture, '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-telemetry',
    '--disable-extension', 'vscode.git', '--disable-extension', 'vscode.git-base',
    '--disable-extension', 'vscode.merge-conflict',
    '--user-data-dir=' + profile, '--extensions-dir=' + extensions,
    '--extensionDevelopmentPath=' + driver, '--extensionTestsPath=' + path.join(__dirname, 'demo-host.cjs'),
    '--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1'
  ], {
    cwd: here, detached: !test, windowsHide: test, stdio: ['ignore', log, log],
    env: { ...process.env, PATH: [path.dirname(executable), path.join(process.env.SystemRoot, 'System32'),
      process.env.SystemRoot].join(path.delimiter), TEMP: temp, TMP: temp, VISUALMERGE_FIXTURE: fixture,
    VISUALMERGE_CONTROL: control, VISUALMERGE_INSTALLED: installed }
  });
  fs.closeSync(log);
  if (!test) child.unref();
  fs.writeFileSync(path.join(control, 'pid'), String(child.pid));
  console.log(name + ': opened isolated VisualMerge 0.5.1 editor, PID ' + child.pid);
  const checkHost = () => {
    const error = path.join(control, 'host-error');
    if (fs.existsSync(error)) throw new Error(fs.readFileSync(error, 'utf8'));
    assert.equal(fs.existsSync(path.join(control, 'blocked-git-call')), false);
  };
  async function task(value) {
    fs.writeFileSync(path.join(control, 'request'), value);
    await eventually(() => {
      checkHost();
      return fs.existsSync(path.join(control, 'ack-' + value));
    }, value);
  }

  let view;
  let page;
  try {
    const cdp = 'http://127.0.0.1:' + port;
    await eventually(async () => (await fetch(cdp + '/json/version')).ok, 'debugger', 22000);
    const browser = await chromium.connectOverCDP(cdp);
    await eventually(() => {
      checkHost();
      return fs.existsSync(path.join(control, 'ready'));
    }, 'installed extension', 18000);
    view = await eventually(async () => {
      for (const candidate of browser.contexts().flatMap(context => context.pages())) {
        for (const frame of candidate.frames()) {
          if (await frame.locator('#enable').isVisible().catch(() => false)) {
            page = candidate;
            return frame;
          }
        }
      }
    }, 'VisualMerge panel');
    await page.bringToFront();
    await view.locator('#enable').dispatchEvent('click');

    const visibleFrame = label => view.frameLocator('.frame-slot:not(.pending) > iframe[title="' + label + ' React preview"]');
    const final = visibleFrame('Final');
    const marked = final.locator('[data-visualmerge-unresolved]');
    const remaining = view.locator('.remaining[role=status]:visible');
    const text = (locator, content) => eventually(async () =>
      (await locator.textContent({ timeout: 650 }))?.includes(content), content);
    const labels = final.locator('visualmerge-conflicts .badge');
    const counter = view.locator('.position-counter');
    const previous = view.getByRole('button', { name: 'Previous', exact: true });
    const next = view.getByRole('button', { name: 'Next', exact: true });
    const waitLabels = ids => eventually(async () => {
      const actual = await labels.allTextContents();
      return actual.join('|') === ids.map(id => 'Conflict ' + id).join('|');
    }, 'visible labels ' + ids.join(', '));
    async function overlays(ids) {
      await eventually(async () => await marked.count() === ids.length, ids.length + ' annotated sections');
      await waitLabels(ids);
      assert.equal(await final.locator('visualmerge-conflicts svg rect').count(), ids.length);
    }
    async function assertBounds(target, id) {
      const bounds = await target.evaluate((element, id) => {
        const host = document.querySelector('visualmerge-conflicts');
        const shape = host.shadowRoot.querySelector('rect[data-conflicts~="' + id + '"]');
        const badge = host.shadowRoot.querySelector('.badge[data-conflict="' + id + '"]');
        const html = element.getBoundingClientRect();
        const box = shape.getBoundingClientRect();
        const hit = document.elementFromPoint(html.left + html.width / 2, html.top + html.height / 2);
        return {
          added: [html.left - box.left, html.top - box.top, box.right - html.right, box.bottom - html.bottom],
          hit: element.contains(hit), labelColor: getComputedStyle(badge).color,
          backing: getComputedStyle(badge).backgroundColor,
          opacity: getComputedStyle(shape.parentElement).opacity,
          tint: getComputedStyle(shape).fill
        };
      }, id);
      assert.ok(bounds.added.every(edge => Math.abs(edge - 6) < 0.2), JSON.stringify(bounds));
      assert.equal(bounds.hit, true);
      assert.equal(bounds.labelColor, 'rgb(163, 33, 54)');
      assert.equal(bounds.backing, 'rgb(255, 245, 246)');
      assert.equal(bounds.opacity, '0.25');
      assert.equal(bounds.tint, 'rgb(220, 38, 58)');
    }

    await text(visibleFrame('Current').locator('body'), 'Inbox');
    await text(visibleFrame('Incoming').locator('body'), 'New requests');
    await text(remaining, '4 conflicts remaining');
    await overlays([1, 2, 3, 4]);
    await assertBounds(marked.first(), 1);
    assert.equal(await marked.first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(232, 239, 255)');
    assert.equal(await visibleFrame('Current').locator('visualmerge-conflicts').count(), 0);
    assert.equal(await visibleFrame('Incoming').locator('visualmerge-conflicts').count(), 0);
    if (test) {
      const target = marked.first();
      const layer = final.locator('visualmerge-conflicts svg');
      const tinted = await target.screenshot();
      await layer.evaluate(el => el.style.visibility = 'hidden');
      const clear = await target.screenshot();
      await layer.evaluate(el => el.style.visibility = '');
      const tintedTextPixels = await page.evaluate(async ({ tinted, clear }) => {
        async function pixels(bytes) {
          const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext('2d');
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        }
        const [on, off] = await Promise.all([pixels(tinted), pixels(clear)]);
        let red = 0;
        for (let i = 0; i < off.length; i += 4) {
          if (off[i] < 75 && off[i + 1] < 85 && off[i + 2] < 125 && on[i] >= off[i] + 23 && on[i] > on[i + 1] + 7) red++;
        }
        return red;
      }, { tinted: [...tinted], clear: [...clear] });
      assert.ok(tintedTextPixels > 10, 'Expected foreground text pixels to gain red through the overlay');
      console.log(name + ': screenshot pixels verified that the overlay tints foreground text.');
    }
    assert.deepEqual(await view.locator('#panes h2').allTextContents(), ['Current', 'Incoming', 'Final']);
    const before = await view.locator('.pane').evaluateAll(panes => panes.map(pane => {
      const rect = pane.getBoundingClientRect();
      return { left: rect.left, top: rect.top, bottom: rect.bottom };
    }));
    assert.equal(before[0].top, before[1].top);
    assert.ok(before[0].left < before[1].left && before[2].top >= before[0].bottom);
    const codeLenses = title => page.locator('.codelens-decoration a').filter({ hasText: new RegExp('^' + title + '$') });
    for (const title of ['Accept Current', 'Accept Incoming', 'Accept Both']) {
      await eventually(() => codeLenses(title).first().isVisible(), title + ' in the code editor');
    }
    assert.equal(await visibleFrame('Current').locator('section').first().evaluate(el =>
      getComputedStyle(el).backgroundColor), 'rgb(232, 239, 255)');
    assert.equal(await visibleFrame('Incoming').locator('section').first().evaluate(el =>
      getComputedStyle(el).backgroundColor), 'rgb(228, 247, 238)');
    console.log(name + ': left-side inline controls and four numbered and expanded foreground overlays verified.');
    if (!test) await pause(5500);

    const incomingLens = codeLenses('Accept Incoming').first();
    await incomingLens.click({ timeout: 6000 });
    await text(remaining, '3 conflicts remaining');
    await text(final.locator('section.incoming'), 'New requests');
    await overlays([2, 3, 4]);
    assert.equal(await final.locator('section.incoming[data-visualmerge-unresolved]').count(), 0);
    assert.equal(await final.locator('section.incoming').evaluate(el =>
      getComputedStyle(el).backgroundColor), 'rgb(228, 247, 238)');
    assert.deepEqual(await marked.locator('h2').allTextContents(), ['Assigned', 'Waiting', 'Resolved']);
    await task('verify-partial');
    console.log(name + ': accepted one Incoming block in the unsaved editor buffer, leaving labels Conflict 2, Conflict 3, and Conflict 4.');

    async function switchFile(taskName, file, title) {
      await task(taskName);
      await text(view.locator('#status'), file);
      await text(final.locator('body'), title);
    }
    await switchFile('native', 'MobileScreen.tsx', 'Native support screen');
    await text(remaining, '2 conflicts remaining');
    await overlays([1, 2]);
    await text(visibleFrame('Incoming').locator('body'), 'Mobile requests');
    assert.equal(await final.locator('[data-probe="native-card"]').count(), 1);
    assert.equal(await visibleFrame('Current').locator('[data-probe="native-card"]').evaluate(el =>
      getComputedStyle(el).backgroundColor), 'rgb(217, 240, 233)');
    if (!test) await pause(3500);
    console.log(name + ': React Native View, Text, Pressable and StyleSheet rendered with independent tints.');

    await switchFile('next', 'QueuePage.tsx', 'Next support queue');
    await text(remaining, '1 conflict remaining');
    await overlays([1]);
    await text(final.locator('body'), '/queue · Alpha');
    const image = final.locator('img[alt="Fixture logo"]');
    assert.equal(await image.evaluate(el => el.complete && el.naturalWidth > 0), true);
    if (test) {
      await final.getByRole('link', { name: 'Follow up' }).dispatchEvent('click');
      await text(final.locator('body'), '/follow-up · Beta');
    } else {
      await pause(3500);
    }
    console.log(name + ': Next.js client page, local Image and route context rendered.');

    await switchFile('fourth', 'StatusCard.tsx', 'Status component');
    await text(remaining, '1 conflict remaining');
    await overlays([1]);
    if (!test) await pause(2200);

    await switchFile('long', 'LongPage.tsx', 'Long support report');
    await text(remaining, '3 conflicts remaining');
    await text(counter, '1 of 3');
    assert.equal(await previous.isDisabled(), true);
    await waitLabels([1]);
    await assertBounds(final.locator('#long-top'), 1);
    if (test) {
      await final.locator('#long-middle').evaluate(el =>
        document.scrollingElement.scrollTo(0, el.getBoundingClientRect().top + scrollY - 55));
      await waitLabels([2]);
      await assertBounds(final.locator('#long-middle'), 2);
      await final.locator('main').evaluate(() => document.scrollingElement.scrollTo(0, 0));
      await waitLabels([1]);
    } else {
      await pause(2500);
    }
    for (const step of [
      { button: next, position: 2, zone: 'middle', check: 'aligned-2' },
      { button: next, position: 3, zone: 'bottom', check: 'aligned-3' },
      { button: previous, position: 2, zone: 'middle', check: 'aligned-middle' },
      { button: previous, position: 1, zone: 'top', check: 'aligned-1' }
    ]) {
      await step.button.click();
      await text(counter, step.position + ' of 3');
      await waitLabels([step.position]);
      await assertBounds(final.locator('#long-' + step.zone), step.position);
      await task(step.check);
      if (!test) await pause(1900);
    }
    console.log(name + ': long-page Previous and Next kept labels anchored and aligned the source editor.');

    if (test) {
      await task('compare-clean');
      const beforeView = visibleFrame('Previous (HEAD)').locator('body');
      const currentView = visibleFrame('Current (Working File)').locator('body');
      await text(beforeView, 'Committed heading');
      await text(currentView, 'Unsaved new heading');
      await text(beforeView, 'Expo icon');
      await text(currentView, 'Expo icon');
      assert.equal(await view.locator('[data-side=final]').isHidden(), true);
      await task('compare-break');
      await text(view.locator('[data-side=incoming] .pane-status'), 'Showing the last working preview');
      await text(currentView, 'Unsaved new heading');
      await text(beforeView, 'Expo icon');
      await text(currentView, 'Expo icon');
      await task('compare-recover');
      await text(currentView, 'Second unsaved heading');
      await view.getByRole('button', { name: 'Open Code Diff' }).click();
      await task('verify-code-diff');
      await task('compare-new');
      await text(currentView, 'New untracked file');
      await text(view.locator('[data-side=current] .pane-status'), 'No committed version');
      assert.equal(await view.locator('#diff').isHidden(), true);
      await switchFile('dashboard', 'Dashboard.tsx', 'New requests');
      await overlays([2, 3, 4]);
      console.log(name + ': HEAD and unsaved render, live edits, code diff, missing HEAD, and conflict mode passed.');
      await task('clean');
      await text(view.locator('#status'), 'no Git conflict');
      assert.equal(await view.locator('iframe').count(), 0);
      await task('unsupported');
      await text(view.locator('#status'), 'Open a conflicted');
      assert.equal(await view.locator('iframe').count(), 0);
      await switchFile('rapid', 'StatusCard.tsx', 'Status component');
      await pause(850);
      assert.equal(await view.locator('#status').textContent(), 'StatusCard.tsx');
      assert.match(await final.locator('body').textContent(), /Status component/);
    }

    await switchFile('dashboard', 'Dashboard.tsx', 'New requests');
    await text(remaining, '3 conflicts remaining');
    await overlays([2, 3, 4]);
    assert.deepEqual(await marked.locator('h2').allTextContents(), ['Assigned', 'Waiting', 'Resolved']);
    console.log(name + ': one panel followed five files and restored the unsaved dashboard resolution.');

    if (test) {
      await task('manual-second');
      await text(remaining, '2 conflicts remaining');
      await text(final.locator('body'), 'Edited in code');
      await overlays([3, 4]);
      assert.deepEqual(await marked.locator('h2').allTextContents(), ['Waiting', 'Resolved']);
      await task('syntax');
      await text(view.locator('[data-side=final] .pane-status'), 'Showing the last working preview');
      await text(final.locator('body'), 'Edited in code');
      await task('recover');
      await eventually(() => view.locator('[data-side=final] .error').isHidden(), 'recovery');
      await overlays([3, 4]);
      await task('resolve-rest');
      await text(remaining, '0 conflicts remaining');
      await text(counter, '0 of 0');
      assert.equal(await previous.isDisabled() && await next.isDisabled(), true);
      await text(final.locator('body'), 'New requests');
      await overlays([]);
      await task('mark-index-resolved');
      await text(view.locator('#status'), 'Git conflict resolved');
      await text(final.locator('body'), 'Edited in code');
      await overlays([]);
      console.log(name + ': manual partial resolution, error recovery and resolved Final passed.');

      await task('close-preview');
      await eventually(() => view.isDetached(), 'closed preview');
      await task('native');
      await pause(800);
      assert.equal(await page.locator('.tab').filter({ hasText: 'VisualMerge' }).count(), 0);
      await task('reopen');
      await eventually(async () => {
        for (const frame of page.frames()) if (await frame.locator('#enable').isVisible().catch(() => false)) return true;
        return false;
      }, 'explicit preview reopen');
      console.log(name + ': deliberate close stayed closed until the explicit command.');
    } else {
      await page.bringToFront();
    }
    checkHost();
    fs.writeFileSync(path.join(control, 'verified.json'), JSON.stringify({
      pid: child.pid, initial: 4, remaining: test ? 0 : 3, labels: test ? [] : [2, 3, 4], expansion: 6, longPageNavigation: true, diskUnchanged: true, gitBlocked: true
    }, null, 2));
  } catch (error) {
    console.error('Run diagnostics: ' + local);
    if (view) console.error((await view.locator('body').innerText({ timeout: 900 }).catch(() => '')).slice(0, 2600));
    throw error;
  } finally {
    if (test && child.exitCode === null) child.kill();
  }
  process.exit(0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
