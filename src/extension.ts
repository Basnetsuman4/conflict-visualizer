import { randomBytes } from 'node:crypto';
import { watch } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { bundle } from './bundle';
import { configuration, PreviewConfig } from './config';
import { ConflictNumbers } from './conflict-numbers';
import { conflicts, git, gitName, headSource, markerWidth, repository, versions } from './git';
import { highlightConflicts } from './highlight';
import { accept, Choice, Chunk, finalSource, parseMerge } from './merge';
import { mergeProps, sampleProps } from './sample';

type Target = { root: string; name: string; uri: vscode.Uri; compare?: boolean };
type Side = 'current' | 'incoming' | 'final';
type Screen = { props: Record<string, unknown>; config: PreviewConfig };
type Stages = Awaited<ReturnType<typeof versions>>;
const choices: Array<{ choice: Choice; title: string }> = [
  { choice: 'current', title: 'Accept Current' }, { choice: 'incoming', title: 'Accept Incoming' },
  { choice: 'both', title: 'Accept Both' }
];
const supported = (name: string) => /\.[jt]sx$/i.test(name);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

async function activeConflict(uri: vscode.Uri): Promise<Target | undefined> {
  if (uri.scheme !== 'file' || !supported(uri.fsPath)) return;
  const root = await repository(path.dirname(uri.fsPath)).catch(() => undefined);
  if (!root) return;
  const name = gitName(root, uri.fsPath);
  if ((await conflicts(root)).has(name)) return { root, name, uri };
}

async function targets(uri?: vscode.Uri): Promise<Target[]> {
  const direct = uri && await activeConflict(uri);
  if (direct) return [direct];
  const roots = new Set<string>();
  await Promise.all((vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file')
    .map(async folder => {
      const root = await repository(folder.uri.fsPath).catch(() => undefined);
      if (root) roots.add(root);
    }));
  return (await Promise.all([...roots].map(async root =>
    [...(await conflicts(root)).keys()].filter(supported).map(name =>
      ({ root, name, uri: vscode.Uri.file(path.join(root, name)) }))
  ))).flat();
}

function workingUri(uri: vscode.Uri | undefined): vscode.Uri | undefined {
  if (uri?.scheme === 'file') return uri;
  if (uri?.scheme !== 'git') return;
  try {
    const query = JSON.parse(uri.query);
    if (typeof query?.path === 'string' && path.isAbsolute(query.path)) return vscode.Uri.file(query.path);
  } catch {
    // A malformed Git URI does not identify a working file.
  }
}

function comparisonFile(input?: vscode.Uri | { resourceUri: vscode.Uri }): vscode.Uri | undefined {
  const requested = input && 'resourceUri' in input ? input.resourceUri : input;
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (tab instanceof vscode.TabInputTextDiff &&
      (!requested || [tab.original, tab.modified].some(uri => uri.toString() === requested.toString()))) {
    return workingUri(tab.modified);
  }
  return workingUri(requested ?? vscode.window.activeTextEditor?.document.uri);
}

export function activate(context: vscode.ExtensionContext): void {
  let panel: Preview | undefined;
  let dismissed = false;
  let request = 0;
  let markTimer: NodeJS.Timeout | undefined;
  const lensChanges = new vscode.EventEmitter<void>();
  const showError = (error: unknown) => void vscode.window.showErrorMessage('VisualMerge: ' + message(error));

  const select = (target: Target, document: vscode.TextDocument | undefined) => {
    if (!panel) {
      panel = new Preview(context.extensionUri, () => lensChanges.fire(), () => {
        panel = undefined;
        dismissed = true;
        request++;
        lensChanges.fire();
      });
    }
    panel.select(target, document);
  };

  const follow = async (editor: vscode.TextEditor | undefined) => {
    if (!editor || editor.document.uri.scheme === 'visualmerge-head' || dismissed || !vscode.workspace.isTrusted || panel?.matches(editor.document) || panel?.matchesComparisonUri(workingUri(editor.document.uri))) return;
    const ticket = ++request;
    const { document } = editor;
    const eligible = document.uri.scheme === 'file' && supported(document.uri.fsPath);
    panel?.clear(eligible ? 'Checking the active file for conflicts…' : 'Open a conflicted React or React Native file.');
    if (!eligible) return;
    try {
      const target = await activeConflict(document.uri);
      if (ticket !== request || dismissed) return;
      if (target) select(target, document);
      else panel?.clear('The active file has no Git conflict.');
    } catch (error) {
      if (ticket === request) panel?.clear('Could not check the active file: ' + message(error));
    }
  };

  context.subscriptions.push(lensChanges, { dispose: () => { clearTimeout(markTimer); panel?.dispose(); } });
  context.subscriptions.push(vscode.languages.registerCodeLensProvider(
    [{ scheme: 'file', pattern: '**/*.tsx' }, { scheme: 'file', pattern: '**/*.jsx' }],
    { onDidChangeCodeLenses: lensChanges.event, provideCodeLenses: doc => panel?.codeLenses(doc) ?? [] }
  ));
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => void follow(editor)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
    const editor = vscode.window.activeTextEditor;
    if (!dismissed && editor?.document === event.document && !panel?.matches(event.document)
        && event.contentChanges.length && supported(event.document.uri.fsPath)
        && event.document.getText().includes('<<<<<<<')) {
      clearTimeout(markTimer);
      markTimer = setTimeout(() => {
        if (vscode.window.activeTextEditor?.document === event.document) void follow(editor);
      }, 150);
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('visualmerge.acceptChunk', async (version, start, choice) => {
    try { await panel?.acceptChunk(version, start, choice); } catch (error) { showError(error); }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('visualmerge.open', async (uri?: vscode.Uri) => {
    try {
      if (!vscode.workspace.isTrusted) return;
      const found = await targets(uri ?? vscode.window.activeTextEditor?.document.uri);
      const selection = found.length === 1 ? found[0] : (found.length ?
        (await vscode.window.showQuickPick(found.map(item => ({
          label: item.name, description: item.root, item
        })), { placeHolder: 'Select a frontend file with an unresolved Git conflict' }))?.item : undefined);
      if (!found.length) void vscode.window.showInformationMessage('VisualMerge found no unresolved .tsx or .jsx conflicts.');
      if (!selection) return;
      const document = await Promise.resolve(vscode.workspace.openTextDocument(selection.uri)).catch(() => undefined);
      if (document && vscode.window.activeTextEditor?.document !== document) {
        await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
      }
      request++;
      dismissed = false;
      select(selection, document);
      panel?.reveal();
    } catch (error) { showError(error); }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('visualmerge.compare', async (input?: vscode.Uri | { resourceUri: vscode.Uri }) => {
    try {
      if (!vscode.workspace.isTrusted) return;
      const file = comparisonFile(input);
      if (!file || file.scheme !== 'file' || !supported(file.fsPath)) {
        void vscode.window.showInformationMessage('Open a local .tsx or .jsx file to compare its rendered changes.');
        return;
      }
      const ticket = ++request;
      const root = await repository(path.dirname(file.fsPath)).catch(() => undefined);
      if (!root) {
        void vscode.window.showInformationMessage('VisualMerge compares files in a local Git repository.');
        return;
      }
      const name = gitName(root, file.fsPath);
      const compare = !(await conflicts(root)).has(name);
      const document = await Promise.resolve(vscode.workspace.openTextDocument(file)).catch(() => undefined);
      if (!document) {
        void vscode.window.showInformationMessage('VisualMerge could not open the working file. It may have been deleted.');
        return;
      }
      if (ticket !== request) return;
      if (vscode.window.activeTextEditor?.document !== document && comparisonFile()?.toString() !== file.toString()) {
        await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
      }
      request++;
      dismissed = false;
      select({ root, name, uri: file, compare }, document);
      panel?.reveal();
    } catch (error) { showError(error); }
  }));
  void follow(vscode.window.activeTextEditor);
}

class Preview {
  private readonly panel: vscode.WebviewPanel;
  private readonly bridge = randomBytes(18).toString('base64url');
  private readonly disposables: vscode.Disposable[] = [];
  private readonly watchers: vscode.Disposable[] = [];
  private readonly propsCache = new Map<string, { key: string; props: Screen['props'] }>();
  private readonly numbers = new WeakMap<vscode.TextDocument, ConflictNumbers>();
  private readonly selected = new WeakMap<vscode.TextDocument, { id: number; index: number }>();
  private navigation: Array<{ id: number; start: number }> = [];
  private navigationVersion = -1;
  private target?: Target;
  private document?: vscode.TextDocument;
  private width = 7;
  private screen?: Screen;
  private stages?: Stages;
  private baseline: string | null = null;
  private readonly diffSources = new Map<string, string>();
  private generation = 0;
  private revision = 0;
  private enabled = false;
  private closed = false;
  private timer?: NodeJS.Timeout;
  private refreshTimer?: NodeJS.Timeout;
  private selectionStatus = 'Open a conflicted React or React Native file.';

  constructor(extension: vscode.Uri, private readonly lensChanged: () => void, onDispose: () => void) {
    const media = vscode.Uri.joinPath(extension, 'media');
    this.panel = vscode.window.createWebviewPanel('visualmerge.preview', 'VisualMerge',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true });
    this.panel.webview.html = this.html(media);
    this.disposables.push(vscode.workspace.registerTextDocumentContentProvider('visualmerge-head', {
      provideTextDocumentContent: uri => this.diffSources.get(uri.toString()) ?? ''
    }));
    this.disposables.push(this.panel.onDidDispose(() => {
      this.closed = true;
      this.endSelection();
      for (const item of this.disposables) item.dispose();
      onDispose();
    }));
    this.disposables.push(this.panel.webview.onDidReceiveMessage(input => this.receive(input)));
    this.disposables.push(vscode.workspace.onDidChangeTextDocument(event => {
      this.numbers.get(event.document)?.move(event.contentChanges);
      if (!this.enabled || event.document !== this.document || !event.contentChanges.length) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.updateFinal(), 80);
    }));
    this.disposables.push(vscode.workspace.onDidSaveTextDocument(document => {
      if (!this.enabled || !this.target || document === this.document || document.uri.scheme !== 'file') return;
      const name = gitName(this.target.root, document.uri.fsPath);
      if (name === '.visualmerge.json' || (!name.startsWith('../') && /\.[cm]?[jt]sx?$|\.css$/.test(name))) {
        this.propsCache.clear();
        this.scheduleRefresh();
      }
    }));
  }

  matches(document: vscode.TextDocument): boolean { return this.document === document; }
  matchesComparisonUri(uri?: vscode.Uri): boolean {
    return Boolean(uri && this.target?.compare && this.target.uri.toString() === uri.toString());
  }
  reveal(): void { this.panel.reveal(undefined, true); }
  dispose(): void { this.panel.dispose(); }

  private endSelection(): void {
    this.generation++;
    this.navigation = [];
    this.navigationVersion = -1;
    clearTimeout(this.timer);
    clearTimeout(this.refreshTimer);
    for (const watcher of this.watchers.splice(0)) watcher.dispose();
  }

  select(target: Target, document: vscode.TextDocument | undefined): void {
    if (target.uri.toString() === this.target?.uri.toString() && target.compare === this.target?.compare && document === this.document) return;
    this.endSelection();
    this.target = target;
    this.document = document;
    this.screen = undefined;
    this.stages = undefined;
    this.baseline = null;
    this.width = 7;
    this.panel.title = 'VisualMerge · ' + path.basename(target.name);
    this.selectionStatus = target.name;
    this.postSelection();
    this.lensChanged();
    void this.watchChanges(target);
    if (this.enabled) void this.refresh();
  }

  clear(text: string): void {
    this.endSelection();
    this.target = undefined;
    this.document = undefined;
    this.screen = undefined;
    this.stages = undefined;
    this.baseline = null;
    this.panel.title = 'VisualMerge';
    this.selectionStatus = text;
    this.postSelection();
    this.lensChanged();
  }

  codeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (document !== this.document || this.target?.compare) return [];
    if (this.width === 7 && vscode.extensions.getExtension('vscode.merge-conflict')
        && vscode.workspace.getConfiguration('merge-conflict', document.uri).get('codeLens.enabled', true)) return [];
    const merge = parseMerge(document.getText(), this.width);
    if (merge.malformed) return [];
    return merge.chunks.flatMap(chunk => {
      const position = document.positionAt(chunk.start);
      const range = new vscode.Range(position, position);
      return choices.map(({ choice, title }) => new vscode.CodeLens(range, {
        title, command: 'visualmerge.acceptChunk', arguments: [document.version, chunk.start, choice]
      }));
    });
  }

  async acceptChunk(version: number, start: number, choice: Choice): Promise<void> {
    const doc = this.document;
    if (!doc || doc.version !== version || !choices.some(item => item.choice === choice)) return;
    const merge = parseMerge(doc.getText(), this.width);
    const chunk = merge.chunks.find(item => item.start === start);
    if (!chunk || merge.malformed) return;
    const editor = vscode.window.visibleTextEditors.find(candidate => candidate.document === doc)
      ?? await vscode.window.showTextDocument(doc, vscode.ViewColumn.One, true);
    if (doc !== this.document || doc.version !== version) return;
    const range = new vscode.Range(doc.positionAt(chunk.start), doc.positionAt(chunk.end));
    if (!await editor.edit(edit => edit.replace(range, accept(chunk, choice)))) {
      throw new Error('The editor could not apply that conflict choice.');
    }
  }

  private async watchChanges(target: Target): Promise<void> {
    try {
      const index = (await git(target.root, 'rev-parse', '--git-path', 'index')).trimEnd();
      const absolute = path.resolve(target.root, index);
      if (this.closed || target !== this.target) return;
      const watcher = watch(path.dirname(absolute), (_event, name) => {
        if (target === this.target && name === path.basename(absolute)) this.scheduleRefresh();
      });
      watcher.on('error', () => watcher.close());
      this.watchers.push({ dispose: () => watcher.close() });
      const configWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(target.root), '.visualmerge.json')
      );
      this.watchers.push(configWatcher, configWatcher.onDidCreate(() => this.scheduleRefresh()),
        configWatcher.onDidChange(() => this.scheduleRefresh()), configWatcher.onDidDelete(() => this.scheduleRefresh()));
    } catch {
      // Refresh remains available when file watching is unavailable.
    }
  }

  private scheduleRefresh(): void {
    if (!this.enabled || this.closed || !this.target) return;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), 180);
  }

  private post(payload: object): void {
    if (!this.closed) void this.panel.webview.postMessage({ ...payload, visualmergeHost: this.bridge });
  }

  private postSelection(): void {
    this.post({ type: 'selection', text: this.selectionStatus, selected: Boolean(this.target), enabled: this.enabled, compare: Boolean(this.target?.compare) });
  }

  private receive(input: { type?: string; direction?: number }): void {
    if (input?.type === 'ready') {
      this.postSelection();
      if (this.enabled) void this.refresh();
    }
    if (input?.type === 'enable' && !this.enabled && this.target && vscode.workspace.isTrusted) {
      this.enabled = true;
      this.postSelection();
      void this.refresh();
    }
    if (input?.type === 'refresh' && this.enabled) void this.refresh();
    if (input?.type === 'diff') {
      void this.openDiff().catch(error => this.post({ type: 'status', error: message(error) }));
    }
    if (input?.type === 'navigate' && (input.direction === 1 || input.direction === -1)) {
      void this.navigate(input.direction).catch(error => this.post({ type: 'status', error: message(error) }));
    }
  }

  private async refresh(): Promise<void> {
    const target = this.target;
    if (!target) return;
    const generation = ++this.generation;
    const { root, name, uri } = target;
    const valid = () => !this.closed && generation === this.generation;
    try {
      const entries = (await conflicts(root)).get(name);
      if (!valid()) return;
      if (target.compare) {
        if (entries) {
          this.select({ ...target, compare: false }, this.document);
        } else {
          await this.refreshComparison(target, generation);
        }
        return;
      }
      if (!entries) {
        this.post({ type: 'status', text: name + ' · Git conflict resolved' });
        this.updateFinal();
        return;
      }
      const [stages, config, width] = await Promise.all([
        versions(root, entries), configuration(root, name), markerWidth(root, name)
      ]);
      if (!valid()) return;
      this.width = width;
      this.lensChanged();
      this.stages = stages;
      const key = JSON.stringify([entries, config]);
      const uriKey = uri.toString();
      const cached = this.propsCache.get(uriKey);
      let props = cached?.key === key ? cached.props : undefined;
      if (!props) {
        props = {};
        for (const source of new Set([stages.incoming, stages.current])) {
          if (source === null) continue;
          try {
            props = mergeProps(props, sampleProps(uri.fsPath, source, config.export));
          } catch {
            // Explicit props remain usable when TypeScript cannot infer them.
          }
        }
        props = mergeProps(props, config.props ?? {});
        if (this.propsCache.size >= 12) {
          const oldest = this.propsCache.keys().next().value;
          if (oldest !== undefined) this.propsCache.delete(oldest);
        }
        this.propsCache.set(uriKey, { key, props });
      }
      this.screen = { config, props };
      this.post({ type: 'status', text: name });
      for (const side of ['current', 'incoming'] as const) {
        void this.render(side, stages[side], generation, 0);
      }
      this.updateFinal();
    } catch (error) {
      if (valid()) this.post({ type: 'status', error: message(error) });
    }
  }

  private updateNavigation(chunks: Chunk[], ids: number[]): void {
    const doc = this.document;
    this.navigationVersion = doc?.version ?? -1;
    this.navigation = doc ? chunks.map((chunk, index) => ({ start: chunk.start, id: ids[index] })) : [];
    if (!doc || !this.navigation.length) {
      this.post({ type: 'navigation', count: 0 });
      return;
    }
    const previous = this.selected.get(doc);
    const unchanged = this.navigation.findIndex(entry => entry.id === previous?.id);
    const index = unchanged >= 0 ? unchanged : Math.min(previous?.index ?? 0, this.navigation.length - 1);
    const { id } = this.navigation[index];
    this.selected.set(doc, { id, index });
    this.post({ type: 'navigation', count: this.navigation.length, index, id });
  }

  private async navigate(direction: -1 | 1): Promise<void> {
    const doc = this.document;
    if (!this.enabled || !doc) return;
    if (doc.version !== this.navigationVersion) this.updateFinal();
    const selection = this.selected.get(doc);
    if (!selection) return;
    const index = selection.index + direction;
    const next = this.navigation[index];
    if (!next) return;
    this.selected.set(doc, { id: next.id, index });
    this.post({ type: 'navigation', count: this.navigation.length, index, id: next.id });
    this.post({ type: 'jump', id: next.id });

    const editor = vscode.window.visibleTextEditors.find(entry => entry.document === doc)
      ?? await vscode.window.showTextDocument(doc, vscode.ViewColumn.One, true);
    if (this.document !== doc || doc.version !== this.navigationVersion) return;
    const line = doc.lineAt(doc.positionAt(next.start).line);
    editor.revealRange(line.range, vscode.TextEditorRevealType.InCenter);
  }

  private async refreshComparison(target: Target, generation: number): Promise<void> {
    const [baseline, config] = await Promise.all([
      headSource(target.root, target.name), configuration(target.root, target.name)
    ]);
    if (this.closed || generation !== this.generation || !this.document) return;
    this.baseline = baseline;
    let props: Screen['props'] = {};
    for (const source of new Set([baseline, this.document.getText()])) {
      if (source === null) continue;
      try {
        props = mergeProps(props, sampleProps(target.uri.fsPath, source, config.export));
      } catch {
        // Explicit props remain available when inference fails.
      }
    }
    this.screen = { config, props: mergeProps(props, config.props ?? {}) };
    this.post({ type: 'status', text: target.name });
    this.post({ type: 'baseline', available: baseline !== null });
    void this.render('current', baseline, generation, 0);
    this.updateFinal();
  }

  private async openDiff(): Promise<void> {
    if (!this.target?.compare || !this.document || this.baseline === null) return;
    const uri = this.document.uri.with({ scheme: 'visualmerge-head', query: randomBytes(10).toString('hex') });
    this.diffSources.set(uri.toString(), this.baseline);
    if (this.diffSources.size > 16) {
      const first = this.diffSources.keys().next().value;
      if (first !== undefined) this.diffSources.delete(first);
    }
    await vscode.commands.executeCommand('vscode.diff', uri, this.document.uri,
      path.basename(this.target.name) + ' · HEAD ↔ Working File', { viewColumn: vscode.ViewColumn.One });
  }

  private updateFinal(): void {
    if (!this.enabled || !this.screen || !this.target) return;
    const working = this.document?.getText() ?? this.stages?.current ?? this.stages?.incoming ?? '';
    if (this.target.compare) {
      void this.render('incoming', working, this.generation, ++this.revision);
      return;
    }
    const merge = parseMerge(working, this.width);
    const revision = ++this.revision;
    if (merge.malformed) {
      this.updateNavigation([], []);
      this.post({ type: 'result', side: 'final', error: 'The conflict markers are incomplete. Finish editing them to resume the preview.' });
      return;
    }
    let ids: number[] | undefined;
    if (this.document) {
      let numbers = this.numbers.get(this.document);
      if (!numbers) {
        numbers = new ConflictNumbers();
        this.numbers.set(this.document, numbers);
      }
      ids = numbers.assign(merge.chunks);
    }
    this.updateNavigation(merge.chunks, ids ?? []);
    const { source, ranges } = finalSource(merge, ids);
    const marked = ranges.length ? highlightConflicts(this.target.uri.fsPath, source, ranges) : { source, mapped: 0 };
    this.post({ type: 'remaining', count: ranges.length, unmapped: ranges.length - marked.mapped });
    void this.render('final', marked.source, this.generation, revision);
  }

  private async render(side: Side, source: string | null, generation: number, revision: number): Promise<void> {
    const screen = this.screen;
    const file = this.target?.uri.fsPath;
    if (!screen || !file) return;
    this.post({ type: 'building', side });
    const valid = () => !this.closed && generation === this.generation && (!revision || revision === this.revision);
    if (source === null) {
      this.post({ type: 'result', side, missing: true });
      return;
    }
    try {
      const output = await bundle(file, source, screen.config);
      if (valid()) this.post({ type: 'result', side, output, screen });
    } catch (error) {
      if (valid()) this.post({ type: 'result', side, error: message(error) });
    }
  }

  private html(media: vscode.Uri): string {
    const webview = this.panel.webview;
    const nonce = randomBytes(18).toString('base64url');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'preview.css'));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, 'preview.js'));
    const overlay = webview.asWebviewUri(vscode.Uri.joinPath(media, 'conflict-overlay.js'));
    return [
      '<!doctype html><html lang="en"><head><meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' + nonce +
        '\'; style-src ' + webview.cspSource + ' \'nonce-' + nonce +
        '\'; img-src data:; font-src data:; frame-src \'self\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<link rel="stylesheet" href="' + css + '"><title>VisualMerge</title></head>',
      '<body><header><h1>VisualMerge</h1><p id="status" role="status"></p>',
      '<div class="actions"><button id="diff" hidden>Open Code Diff</button><button id="refresh" hidden>Refresh preview</button></div></header>',
      '<main><section id="consent" hidden><p>Render workspace React code in isolated previews using shared sample data and fetch mocks.</p>',
      '<button id="enable">Enable previews for this panel</button></section>',
      '<section id="workspace" hidden><div id="panes" aria-label="React previews"></div></section></main>',
      '<script nonce="' + nonce + '" src="' + overlay + '"></script>',
      '<script nonce="' + nonce + '" data-host="' + this.bridge + '" src="' + js + '"></script></body></html>'
    ].join('\n');
  }
}
