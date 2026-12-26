const fs = require('node:fs');
const path = require('node:path');
const { marker } = require('./fixtures.cjs');

const zones = ['top', 'middle', 'bottom'];
const heading = value => value[0].toUpperCase() + value.slice(1);
const card = (zone, side) => [
  '      <section id="long-' + zone + '" className="story-card">',
  '        <h2>' + heading(zone) + ' ' + side + ' section</h2>',
  '        <p>' + heading(zone) + ' of the long report.</p>',
  '      </section>'
].join('\n');
function longPage(block) {
  return [
    "import './long-page.css';",
    '',
    'export default function LongPage() {',
    '  return (',
    '    <main>',
    '      <h1>Long support report</h1>',
    ...zones.flatMap((zone, index) => [
      ...(index ? [
        '      <p className="chapter-gap">Earlier events</p>',
        ...Array.from({ length: 32 }, () => ''),
      ] : []),
      block(zone)
    ]),
    '      <p className="chapter-gap page-end">End of report</p>',
    '    </main>',
    '  );',
    '}',
    ''
  ].join('\n');
}

const longVersions = {
  current: longPage(zone => card(zone, 'current')),
  base: longPage(zone => card(zone, 'base')),
  incoming: longPage(zone => card(zone, 'incoming'))
};
const longWorking = longPage(zone => marker(card(zone, 'current'), card(zone, 'base'), card(zone, 'incoming')));

function makeLongFixture(root) {
  fs.writeFileSync(path.join(root, 'LongPage.tsx'), longWorking);
  fs.writeFileSync(path.join(root, 'long-page.css'), [
    '*{box-sizing:border-box}',
    'body{font:14px system-ui,sans-serif}',
    'main{padding:14px 16px;color:#080808;background:#fbfcfe}',
    'h1{font-size:18px;margin:0 0 15px}',
    '.story-card{margin:6px 0;padding:12px;border-radius:6px;background:#e7edff}',
    'h2{font-size:15px;margin:0 0 4px}p{margin:0}',
    '.chapter-gap{display:grid;place-items:center;height:315px;color:#566478;font-size:11px}',
    '.chapter-gap.page-end{height:155px}'
  ].join('\n'));
}

module.exports = { longVersions, longWorking, makeLongFixture };

