const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const vscode = require('vscode');
const { expoPage } = require('./expo-fixture.cjs');
const { working } = require('./revision-fixture.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let simulation;

function installSimulation() {
  if (simulation) return simulation;
  const root = process.env.VISUALMERGE_FIXTURE;
  const control = process.env.VISUALMERGE_CONTROL;
  const installed = process.env.VISUALMERGE_INSTALLED;
  const report = (name, text) => fs.writeFileSync(path.join(control, name), text);
  const stages = JSON.parse(fs.readFileSync(path.join(control, 'stages.json'), 'utf8'));
  const entriesByFile = new Map(Object.keys(stages).map(name => [
    name, { 1: name + ':base', 2: name + ':current', 3: name + ':incoming' }
  ]));
  const execFile = childProcess.execFile;
  childProcess.execFile = function (file, ...args) {
    if (/^git(?:\.exe|\.cmd)?$/i.test(path.basename(file))) {
      report('blocked-git-call', 'An attempt to invoke Git was blocked before spawning.');
      throw new Error('Git is disabled in the simulated demo.');
    }
    return execFile.call(this, file, ...args);
  };
  const backend = {
    git: async (_root, ...args) => {
      assert.deepEqual(args, ['rev-parse', '--git-path', 'index']);
      return path.join(control, 'index-stub');
    },
    gitName: (folder, name) => path.relative(folder, name).split(path.sep).join('/'),
    repository: async folder => {
      assert.equal(path.resolve(root).toLowerCase(), path.resolve(folder).toLowerCase());
      return root;
    },
    conflicts: async () => new Map(entriesByFile),
    versions: async (_root, entries) => {
      const name = entries[2].slice(0, -':current'.length);
      assert.deepEqual(entries, entriesByFile.get(name));
      if (name === 'QueuePage.tsx') await pause(420);
      return stages[name];
    },
    headSource: async (_root, name) => name === 'Clean.tsx' ? expoPage('Committed heading') : null,
    markerWidth: async () => 7
  };

  const state = { root, control, installed, report, entriesByFile, connected: false };
  const expected = path.join(installed, 'out', 'extension.js').toLowerCase();
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === './git' && parent?.filename?.toLowerCase() === expected) {
      state.connected = true;
      return backend;
    }
    return load.call(this, request, parent, isMain);
  };
  report('simulation-armed', 'Simulation and Git guard installed.');
  simulation = state;
  return state;
}

exports.installSimulation = installSimulation;

exports.run = async function run() {
  const state = installSimulation();
  const { root, control, installed, report } = state;
  const show = async name => {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, name)));
    return vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  };
  try {
    const extension = vscode.extensions.getExtension('sumanbasnet4.visualmerge');
    assert.equal(extension?.packageJSON.version, '0.5.1');
    assert.equal(path.resolve(extension.extensionPath).toLowerCase(), path.resolve(installed).toLowerCase());
    await extension.activate();
    assert.equal(state.connected, true, 'The simulated Git backend must be in place before VisualMerge activates.');

    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').then(undefined, () => undefined);
    await vscode.commands.executeCommand('workbench.action.closePanel');
    const editor = await show('Dashboard.tsx');
    const document = editor.document;
    editor.revealRange(new vscode.Range(7, 0, 7, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    report('ready', extension.extensionPath);
    const { parseMerge, finalSource } = require(path.join(extension.extensionPath, 'out', 'merge.js'));
    let lastTask = '';
    let recovery;
    const selectFiles = {
      dashboard: 'Dashboard.tsx', native: 'MobileScreen.tsx', next: 'QueuePage.tsx',
      fourth: 'StatusCard.tsx', long: 'LongPage.tsx', clean: 'Clean.tsx', unsupported: 'Notes.txt'
    };
    while (true) {
      const request = path.join(control, 'request');
      const task = fs.existsSync(request) ? fs.readFileSync(request, 'utf8') : '';
      if (task && task !== lastTask) {
        lastTask = task;
        const source = document.getText();
        const merge = parseMerge(source);
        if (task === 'verify-partial') {
          assert.equal(merge.chunks.length, 3);
          assert.equal(document.isDirty, true);
          assert.match(source, /<h2>New requests<\/h2>/);
          assert.doesNotMatch(source, /<h2>Inbox<\/h2>/);
          assert.equal(fs.readFileSync(document.uri.fsPath, 'utf8'), working);
        } else if (Object.hasOwn(selectFiles, task)) {
          await show(selectFiles[task]);
        } else if (task.startsWith('aligned-')) {
          const count = { 'aligned-1': 0, 'aligned-2': 1, 'aligned-middle': 1, 'aligned-3': 2 }[task];
          const current = vscode.window.visibleTextEditors.find(entry => path.basename(entry.document.uri.fsPath) === 'LongPage.tsx');
          assert.ok(current);
          const marker = parseMerge(current.document.getText()).chunks[count];
          const position = current.document.positionAt(marker.start);
          for (let attempt = 0; attempt < 15 && !current.visibleRanges.some(range => range.contains(position)); attempt++) {
            await pause(100);
          }
          assert.ok(current.visibleRanges.some(range => range.contains(position)), 'Source conflict line was not visible');
        } else if (task === 'compare-clean') {
          const clean = await show('Clean.tsx');
          const doc = clean.document;
          await clean.edit(edit => edit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)),
            expoPage('Unsaved new heading')));
          const gitSide = ref => doc.uri.with({
            scheme: 'git', path: doc.uri.path + '.git', query: JSON.stringify({ path: doc.uri.fsPath, ref })
          });
          let fixtureProvider;
          try {
            fixtureProvider = vscode.workspace.registerTextDocumentContentProvider('git', {
              provideTextDocumentContent: () => expoPage('Staged snapshot')
            });
          } catch (error) {
            if (!String(error).includes("scheme 'git' already registered")) throw error;
          }
          if (fixtureProvider) {
            await vscode.commands.executeCommand('vscode.diff', gitSide('HEAD'), gitSide(''), 'Staged comparison fixture',
              { viewColumn: vscode.ViewColumn.One });
            await vscode.commands.executeCommand('visualmerge.compare');
          } else {
            await vscode.commands.executeCommand('visualmerge.compare', gitSide(''));
          }
        } else if (task === 'compare-new') {
          const clean = await show('New.tsx');
          await vscode.commands.executeCommand('visualmerge.compare', { resourceUri: clean.document.uri });
        } else if (task === 'compare-break' || task === 'compare-recover') {
          const clean = await show('Clean.tsx');
          const doc = clean.document;
          const update = task === 'compare-break' ? 'export default () => <' : 'export default () => <p>Second unsaved heading</p>;';
          await clean.edit(edit => edit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), update));
        } else if (task === 'verify-code-diff') {
          const diff = vscode.window.tabGroups.all.flatMap(group => group.tabs).map(tab => tab.input)
            .find(input => input instanceof vscode.TabInputTextDiff && input.original.scheme === 'visualmerge-head');
          assert.ok(diff);
          assert.match((await vscode.workspace.openTextDocument(diff.original)).getText(), /Committed heading/);
          assert.match((await vscode.workspace.openTextDocument(diff.modified)).getText(), /Second unsaved heading/);
        } else if (task === 'rapid') {
          await show('QueuePage.tsx');
          await pause(65);
          await show('MobileScreen.tsx');
          await pause(65);
          await show('StatusCard.tsx');
        } else if (task === 'close-preview') {
          await vscode.commands.executeCommand('workbench.action.focusSecondEditorGroup');
          await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        } else if (task === 'reopen') {
          await vscode.commands.executeCommand('visualmerge.open', vscode.window.activeTextEditor?.document.uri);
        } else {
          const active = await show('Dashboard.tsx');
          if (task === 'manual-second') {
            const chunk = merge.chunks[0];
            const range = new vscode.Range(document.positionAt(chunk.start), document.positionAt(chunk.end));
            assert.equal(await active.edit(edit => edit.replace(range,
              chunk.incoming.replace('In progress', 'Edited in code'))), true);
            assert.equal(parseMerge(document.getText()).chunks.length, 2);
          } else if (task === 'syntax') {
            recovery = source;
            assert.equal(await active.edit(edit => edit.insert(document.positionAt(source.length), '\nconst = ')), true);
          } else if (task === 'recover' || task === 'resolve-rest') {
            const range = new vscode.Range(document.positionAt(0), document.positionAt(source.length));
            const replacement = task === 'recover' ? recovery : finalSource(merge).source;
            assert.equal(await active.edit(edit => edit.replace(range, replacement)), true);
          } else if (task === 'mark-index-resolved') {
            state.entriesByFile.delete('Dashboard.tsx');
            report('index-stub', 'simulated resolved index');
          }
        }
        report('ack-' + task, 'passed');
      }
      await pause(120);
    }
  } catch (error) {
    report('host-error', error.stack ?? String(error));
    throw error;
  }
};
