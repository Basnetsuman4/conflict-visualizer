const fs = require('node:fs');
const path = require('node:path');
const { marker } = require('./fixtures.cjs');

const titles = {
  current: ['Inbox', 'Assigned', 'Waiting', 'Resolved'],
  incoming: ['New requests', 'In progress', 'Needs review', 'Completed'],
  base: ['Intake', 'In flight', 'Paused', 'Closed']
};
const details = ['4 requests', '7 owners', '2 reviews', '12 closed'];
const section = (side, index) => [
  '      <section className="' + side + '">', 
  '        <h2>' + titles[side][index] + '</h2>',
  '        <p>' + details[index] + '</p>',
  '      </section>'
].join('\n');

function page(block) {
  return [
    "import './theme.css';",
    '',
    'export default function Dashboard() {',
    '  return (',
    '    <main>',
    '      <h1>Support dashboard</h1>',
    '      <div className="sections">',
    ...details.map((_value, index) => block(index)),
    '      </div>',
    '    </main>',
    '  );',
    '}',
    ''
  ].join('\n');
}

const working = page(index => marker(section('current', index), section('base', index), section('incoming', index)));
const versions = Object.fromEntries(Object.keys(titles).map(side => [side, page(index => section(side, index))]));

function makeRevisionFixture(root) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Dashboard.tsx'), working);
  fs.writeFileSync(path.join(root, '.visualmerge.json'), JSON.stringify({
    defaults: { viewport: { width: 328, height: 220 } }
  }, null, 2));
  fs.writeFileSync(path.join(root, 'theme.css'), [
    '*{box-sizing:border-box}',
    'body{font:14px system-ui,sans-serif;color:#1c2939}',
    'main{min-height:100vh;background:#f9fafc;padding:12px 13px 14px}',
    'h1{font-size:17px;margin:0 0 12px}',
    '.sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}',
    'section{border-radius:5px;border-left:3px solid;padding:9px 8px;min-height:65px}',
    'section.current{background:#e8efff!important;color:#1c3670;border-color:#4e74d9}',
    'section.incoming{background:#e4f7ee;color:#0e543c;border-color:#389b75}',
    'section.base{background:#fff2e1;color:#6e4226;border-color:#c78946}',
    'h2{font-size:13px;margin:0 0 4px}p{font-size:11px;margin:0}'
  ].join('\n'));
}

module.exports = { working, versions, makeRevisionFixture };


