const fs = require('node:fs');
const path = require('node:path');

const page = (heading, badge) => [
  "import { useContext, useEffect, useState } from 'react';",
  "import { Account } from './context';",
  "import type { PreviewProps } from './types';",
  "import './theme.css';",
  "export default function Dashboard({ label, items }: PreviewProps) {",
  "  const account = useContext(Account);",
  "  const [total, setTotal] = useState('Loading');",
  "  useEffect(() => { fetch('/api/total').then(r => r.json()).then(r => setTotal(r.count)); }, []);",
  "  return <main><h1>" + heading + "</h1>",
  "    <b>" + badge + "</b>",
  "    <p>{label} · {items[0].name} · {account}</p>",
  "    <output>{total}</output><small>{Math.random().toFixed(5)} / {new Date().getUTCFullYear()}</small>",
  "  </main>;",
  "}",
  ""
].join('\n');

const marker = (current, base, incoming) =>
  ['<<<<<<< HEAD', current, '||||||| base', base, '=======', incoming, '>>>>>>> incoming'].join('\n');
const base = page('Base dashboard', 'Base badge');
const current = page('Current dashboard', 'Current badge');
const incoming = page('Incoming dashboard', 'Incoming badge');
const [first, second] = base.split('\n').slice(8, 10);
const dashboard = base.replace(first, marker(...[current, base, incoming].map(source => source.split('\n')[8])))
  .replace(second, marker(...[current, base, incoming].map(source => source.split('\n')[9])));
const component = label => 'export function Badge({ count }: { count: number }) { return <strong>' +
  label + ' {count}</strong>; }\n';
const badge = {
  current: component('Current component'), incoming: component('Incoming component'), base: null
};

const stages = { 'Dashboard.tsx': { base, current, incoming }, 'Badge.tsx': badge };
const config = {
  viewport: { width: 500, height: 340 },
  wrapper: 'preview-wrapper.tsx',
  data: { account: 'Example account' },
  mocks: [{ path: '/api/total', body: { count: '42 orders' } }],
  props: { label: 'Shared customer' }
};

function makeFixture(root) {
  fs.mkdirSync(root, { recursive: true });
  const files = {
    'Dashboard.tsx': dashboard,
    'Badge.tsx': marker(badge.current.trimEnd(), '', badge.incoming.trimEnd()) + '\n',
    'types.ts': 'export interface PreviewProps { label: string; items: { name: string; price: number }[]; }\n',
    'context.tsx': "import { createContext } from 'react'; export const Account = createContext('Anonymous');\n",
    'theme.css': 'main { color: rgb(15, 74, 82); padding: 16px; }\n',
    'preview-wrapper.tsx': "import { Account } from './context'; export default function Wrapper({ data, children }) { return <Account.Provider value={data.account}>{children}</Account.Provider>; }\n",
    '.visualmerge.json': JSON.stringify({ defaults: config, files: { 'Badge.tsx': { export: 'Badge' } } })
  };
  for (const [name, source] of Object.entries(files)) fs.writeFileSync(path.join(root, name), source);
}

module.exports = { dashboard, stages, config, makeFixture, marker };

