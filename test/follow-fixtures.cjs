const fs = require('node:fs');
const path = require('node:path');
const { marker } = require('./fixtures.cjs');

const paired = (page, sections) => ({
  working: page(sections.map(([current, base, incoming]) => marker(current, base, incoming))),
  versions: {
    current: page(sections.map(parts => parts[0])),
    base: page(sections.map(parts => parts[1])),
    incoming: page(sections.map(parts => parts[2]))
  }
});

const nativeCard = (title, first) => first ? [
  '      <Card dataSet={{ probe: "native-card" }} style={styles.card}>',
  '        <Text style={styles.heading}>' + title + '</Text>',
  '      </Card>'
].join('\n') : [
  '      <Native.View style={styles.card}>',
  '        <Text style={styles.heading}>' + title + '</Text>',
  '      </Native.View>'
].join('\n');

const native = paired(sections => [
  'import { useState } from "react";',
  'import { View as Card, Text, Pressable, StyleSheet } from "react-native";',
  'import * as Native from "react-native";',
  '',
  'const styles = StyleSheet.create({',
  '  root: { padding: 12, gap: 8, backgroundColor: "#f5f8ff" },',
  '  card: { padding: 10, backgroundColor: "#d9f0e9", borderRadius: 7 },',
  '  heading: { fontSize: 16, fontWeight: "600" },',
  '});',
  'export default function MobileScreen() {',
  '  const [taps, setTaps] = useState(0);',
  '  return (',
  '    <Card style={styles.root}>',
  '      <Text style={styles.heading}>Native support screen</Text>',
  ...sections,
  '      <Pressable onPress={() => setTaps(taps + 1)}><Text>Native taps: {taps}</Text></Pressable>',
  '    </Card>',
  '  );',
  '}',
  ''
].join('\n'), [
  ['Mobile inbox', 'Mobile queue', 'Mobile requests'].map(title => nativeCard(title, true)),
  ['Assigned mobile', 'Pending mobile', 'In progress mobile'].map(title => nativeCard(title, false))
]);

const next = paired(sections => [
  '"use client";',
  'import Link from "next/link";',
  'import Image from "next/image";',
  'import { usePathname, useSearchParams } from "next/navigation";',
  'import logo from "./fixture-logo.svg";',
  'export default function QueuePage() {',
  '  const route = usePathname() + " · " + useSearchParams().get("team");',
  '  return <main>',
  ...sections,
  '    <Image src={logo} width={26} height={26} alt="Fixture logo" />',
  '    <p>{route}</p>',
  '    <Link href="/follow-up?team=Beta">Follow up</Link>',
  '  </main>;',
  '}',
  ''
].join('\n'), [['Next support queue', 'Next inbox', 'Next requests'].map(title => '    <h1>' + title + '</h1>')]);

const fourth = paired(sections => [
  'export default function StatusCard() {',
  '  return <article>',
  ...sections,
  '  </article>;',
  '}',
  ''
].join('\n'), [['Status component', 'Base status', 'New status'].map(title => '    <h1>' + title + '</h1>')]);

const followFixtures = { 'MobileScreen.tsx': native, 'QueuePage.tsx': next, 'StatusCard.tsx': fourth };

function makeFollowFixtures(root) {
  const nativeReact = path.join(root, 'node_modules', 'react');
  fs.mkdirSync(nativeReact, { recursive: true });
  fs.writeFileSync(path.join(nativeReact, 'package.json'), JSON.stringify({
    name: 'react', version: '18.2.0', main: 'index.js'
  }));
  fs.writeFileSync(path.join(nativeReact, 'index.js'), 'throw new Error("Fixture React must never execute.");');

  for (const [name, fixture] of Object.entries(followFixtures)) {
    fs.writeFileSync(path.join(root, name), fixture.working);
  }
  fs.writeFileSync(path.join(root, 'Clean.tsx'), 'export default () => <p>Clean frontend file</p>;\n');
  fs.writeFileSync(path.join(root, 'Notes.txt'), 'Unsupported text file.\n');
  fs.writeFileSync(path.join(root, 'fixture-logo.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><rect width="26" height="26" fill="#2269aa"/></svg>');
  addNextConfig(root);
}

function addNextConfig(root) {
  const config = path.join(root, '.visualmerge.json');
  const contents = JSON.parse(fs.readFileSync(config, 'utf8'));
  contents.files = { 'QueuePage.tsx': { data: { route: '/queue?team=Alpha' } } };
  fs.writeFileSync(config, JSON.stringify(contents, null, 2));
}

module.exports = { followFixtures, makeFollowFixtures };


