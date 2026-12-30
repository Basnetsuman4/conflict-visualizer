const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { parseConflicts } = require('../out/git');
const { parseMerge, accept, finalSource } = require('../out/merge');
const { highlightConflicts } = require('../out/highlight');
const { bundle } = require('../out/bundle');
const { configuration } = require('../out/config');
const { sampleProps, mergeProps } = require('../out/sample');
const { dashboard, stages, makeFixture, marker } = require('./fixtures.cjs');

const root = path.resolve('.visualmerge-test', 'core-fixture');
makeFixture(root);

test('reads the three unmerged index stages and keeps special path characters', () => {
  const entries = parseConflicts('100644 a01 1\tFolder/File\tName.tsx\0' +
    '100644 a02 2\tFolder/File\tName.tsx\0' + '100644 a03 3\tFolder/File\tName.tsx\0' +
    '100755 b02 2\tNoBase.jsx\0');
  assert.deepEqual(entries.get('Folder/File\tName.tsx'), { 1: 'a01', 2: 'a02', 3: 'a03' });
  assert.deepEqual(entries.get('NoBase.jsx'), { 2: 'b02' });
});

test('partially resolves an unsaved file and keeps current fallback ranges for the others', () => {
  const parsed = parseMerge(dashboard);
  assert.equal(parsed.chunks.length, 2);
  assert.equal(parsed.malformed, false);
  const first = parsed.chunks[0];
  const partial = dashboard.slice(0, first.start) + accept(first, 'incoming') + dashboard.slice(first.end);
  const { source, ranges } = finalSource(parseMerge(partial));
  assert.equal(ranges.length, 1);
  assert.match(source, /Incoming dashboard[\s\S]*Current badge/);
  assert.match(source.slice(ranges[0].start, ranges[0].end), /Current badge/);
  assert.doesNotMatch(source, /<<<<<<</);
  assert.equal(parseMerge(dashboard.replace('>>>>>>> incoming', '')).malformed, true);
});

test('maps just the JSX affected by unresolved sections and removes each mark after acceptance', () => {
  const parts = ['export default () => <main>\n', ...Array.from({ length: 4 }, (_, n) =>
    marker('  <section>Current ' + n + '</section>', '  <section>Base</section>',
      '  <section>Incoming ' + n + '</section>') + '\n'), '</main>'];
  const source = parts.join('');
  const before = finalSource(parseMerge(source));
  const first = highlightConflicts('Page.tsx', before.source, before.ranges);
  assert.equal(first.mapped, 4);
  assert.equal(first.source.match(/data-visualmerge-unresolved=/g).length, 4);
  const chunk = parseMerge(source).chunks[1];
  const partial = finalSource(parseMerge(source.slice(0, chunk.start) + accept(chunk, 'incoming') + source.slice(chunk.end)));
  const second = highlightConflicts('Page.tsx', partial.source, partial.ranges);
  assert.equal(second.mapped, 3);
  assert.equal(second.source.match(/data-visualmerge-unresolved=/g).length, 3);
  assert.match(second.source, /<section>Incoming 1<\/section>/);
  const siblings = 'export default () => <main>\n<span>A</span><span>B</span>\n</main>';
  const mapped = highlightConflicts('Page.tsx', siblings, [{ id: 1, start: siblings.indexOf('<span>'), end: siblings.indexOf('\n</main>') }]);
  assert.equal(mapped.source.match(/<span data-visualmerge-unresolved=/g).length, 2);
  assert.doesNotMatch(mapped.source, /<main data-/);
  assert.equal(highlightConflicts('Page.tsx', 'const a = 1;', [{ id: 1, start: 0, end: 12 }]).mapped, 0);
});

test('preserves CRLF, a custom marker width, and the final line without newline', () => {
  const input = 'top\r\n<<< HEAD\r\nc\r\n===\r\ni\r\n>>> branch\r\nend';
  const parsed = parseMerge(input, 3);
  assert.equal(parsed.parts.map(part => typeof part === 'string' ? part : accept(part, 'both')).join(''), 'top\r\nc\r\ni\r\nend');
  assert.equal(parsed.chunks[0].base, undefined);
});

test('derives deterministic samples from imported types and merges overrides', () => {
  const file = path.join(root, 'Dashboard.tsx');
  const first = sampleProps(file, stages['Dashboard.tsx'].current);
  const second = sampleProps(file, stages['Dashboard.tsx'].incoming);
  assert.deepEqual(first, second);
  assert.deepEqual(first, { label: 'Label sample', items: [{ name: 'Name sample', price: 49 }] });
  assert.deepEqual(mergeProps(first, { label: 'Shared customer' }), { ...first, label: 'Shared customer' });
});

test('bundles a dashboard with CSS and a provider, plus a named component', async () => {
  const file = path.join(root, 'Dashboard.tsx');
  const config = await configuration(root, 'Dashboard.tsx');
  const output = await bundle(file, stages['Dashboard.tsx'].current, config);
  assert.match(output.js, /Current dashboard/);
  assert.doesNotMatch(output.js, /Incoming dashboard/);
  assert.match(output.css, /#0f4a52|rgb\(15,74,82\)/);
  const badgeConfig = await configuration(root, 'Badge.tsx');
  const badge = await bundle(path.join(root, 'Badge.tsx'), stages['Badge.tsx'].incoming, badgeConfig);
  assert.match(badge.js, /Incoming component/);
  await assert.rejects(bundle(file, 'export default function broken( {', config), /Build failed/);
});

test('can bundle a Git version whose entry path has no working file', async () => {
  const file = path.join(root, 'Missing.tsx');
  const output = await bundle(file, 'export default () => <span>Missing file preview</span>', {});
  assert.match(output.js, /Missing file preview/);
});




test('bundles native primitives and a Next client page without framework tooling', async () => {
  const { followFixtures, makeFollowFixtures } = require('./follow-fixtures.cjs');
  const { makeRevisionFixture } = require('./revision-fixture.cjs');
  makeRevisionFixture(root);
  makeFollowFixtures(root);
  const native = followFixtures['MobileScreen.tsx'];
  const combined = finalSource(parseMerge(native.working));
  const highlighted = highlightConflicts('MobileScreen.tsx', combined.source, combined.ranges);
  assert.equal(highlighted.mapped, 2);
  assert.match(highlighted.source, /dataSet=\{\{\.\.\.\(\{ probe: "native-card" \}\), visualmergeUnresolved: "1"/);
  const mobile = await bundle(path.join(root, 'MobileScreen.tsx'), highlighted.source, {});
  assert.equal(mobile.native, true);
  assert.match(mobile.js, /Native support screen/);
  const next = await bundle(path.join(root, 'QueuePage.tsx'), followFixtures['QueuePage.tsx'].versions.current, {});
  assert.equal(next.native, false);
  assert.match(next.js, /Next support queue/);
  assert.match(next.js, /data:image\/svg\+xml/);
});


test('preserves conflict numbers across earlier resolutions, identical blocks, edits, and undo', () => {
  const { ConflictNumbers } = require('../out/conflict-numbers');
  const repeated = marker('current', 'base', 'incoming') + '\n';
  const original = repeated.repeat(3);
  const masks = new ConflictNumbers();
  assert.deepEqual(masks.assign(parseMerge(original).chunks), [1, 2, 3]);
  const first = parseMerge(original).chunks[0];
  const replacement = accept(first, 'incoming');
  const partial = replacement + original.slice(first.end);
  masks.move([{ rangeOffset: 0, rangeLength: first.end, text: replacement }]);
  assert.deepEqual(masks.assign(parseMerge(partial).chunks), [2, 3]);
  const offset = partial.indexOf('current');
  masks.move([{ rangeOffset: offset, rangeLength: 7, text: 'custom current' }]);
  const changed = partial.slice(0, offset) + 'custom current' + partial.slice(offset + 7);
  assert.deepEqual(masks.assign(parseMerge(changed).chunks), [2, 3]);
  masks.move([{ rangeOffset: offset, rangeLength: 'custom current'.length, text: 'current' }]);
  masks.move([{ rangeOffset: 0, rangeLength: replacement.length, text: repeated }]);
  assert.deepEqual(masks.assign(parseMerge(original).chunks), [1, 2, 3]);
});


test('bundles Expo-style JavaScript JSX and scopes the browser font adapter', async () => {
  const { expoFixture, expoPage } = require('./expo-fixture.cjs');
  expoFixture(root);
  const file = path.join(root, 'ExpoPreview.tsx');
  const output = await bundle(file, expoPage('Expo heading'), {});
  assert.equal(output.expoFonts, true);
  assert.match(output.js, /Expo icon/);
  await assert.rejects(bundle(file,
    'import { AsyncLocalStorage } from "node:async_hooks"; export default () => <p>{typeof AsyncLocalStorage}</p>;', {}),
  /Could not resolve "node:async_hooks"/);
});
