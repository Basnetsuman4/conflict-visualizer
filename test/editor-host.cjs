const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { dashboard, stages } = require('./fixtures.cjs');

exports.run = async function run() {
  const root = process.env.VISUALMERGE_FIXTURE;
  const control = process.env.VISUALMERGE_CONTROL;
  const report = (name, value = '') => fs.writeFileSync(path.join(control, name), value);
  const ownGitModule = require('../out/git.js');
  const stubEntries = new Map([
    ['Dashboard.tsx', { 1: 'base', 2: 'current', 3: 'incoming' }],
    ['Badge.tsx', { 2: 'badge-current', 3: 'badge-incoming' }]
  ]);
  Object.assign(ownGitModule, {
    git: async (_root, ...args) => {
      assert.deepEqual(args, ['rev-parse', '--git-path', 'index']);
      return path.join(control, 'index-stub');
    },
    repository: async () => root,
    conflicts: async () => stubEntries,
    versions: async (_root, entries) => stages[entries[1] ? 'Dashboard.tsx' : 'Badge.tsx'],
    markerWidth: async () => 7
  });

  const target = vscode.Uri.file(path.join(root, 'Dashboard.tsx'));
  const document = await vscode.workspace.openTextDocument(target);
  async function open(uri) {
    await vscode.commands.executeCommand('visualmerge.open', uri);
  }
  try {
    await open(target);
    report('ready');
    let previous = '';
    const deadline = Date.now() + 85000;
    while (Date.now() < deadline) {
      const request = path.join(control, 'request');
      const task = fs.existsSync(request) ? fs.readFileSync(request, 'utf8') : '';
      if (task && task !== previous) {
        previous = task;
        if (task === 'done') return;
        if (task === 'component') {
          await open(vscode.Uri.file(path.join(root, 'Badge.tsx')));
        } else if (task === 'assert-applied') {
          assert.match(document.getText(), /Manual heading/);
          assert.match(document.getText(), /Incoming dashboard/);
          assert.match(document.getText(), /Base badge/);
          assert.doesNotMatch(document.getText(), /<<<<<<</);
          assert.equal(document.isDirty, true);
          assert.equal(fs.readFileSync(target.fsPath, 'utf8'), dashboard);
        } else {
          const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One, true);
          const edited = dashboard.replace('<output>', '<h3>Manual heading</h3><output>');
          let source = edited;
          if (task === 'syntax') source = edited + '\nconst = ';
          if (task === 'runtime') source = edited.replace('  const account', '  throw new Error("Fixture render failed");\n  const account');
          if (task === 'no-mock') source = edited.replace('/api/total', '/api/missing');
          assert.equal(await editor.edit(builder => {
            builder.replace(new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), source);
          }), true);
          assert.equal(document.isDirty, true);
        }
        report('ack-' + task);
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Editor fixture timed out.');
  } catch (error) {
    report('host-error', error.stack ?? String(error));
    throw error;
  }
};

