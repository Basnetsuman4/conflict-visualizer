# VisualMerge

**Visual Git conflict preview and merge composer for VS Code and Antigravity IDE.**

VisualMerge renders unresolved Git conflicts in React, React Native, and Next.js client files directly inside the editor. It reads Git index stages 2 and 3 to display **Current** and **Incoming** side by side, with a live **Final** preview underneath that updates as you edit — even before you save.

![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4?style=flat-square)
![VS Code Engine](https://img.shields.io/badge/VS%20Code-%5E1.100.0-007ACC?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square)
![Version](https://img.shields.io/badge/version-0.5.1-2EA043?style=flat-square)

---

## Features

- **Live Three-Pane Preview** — View **Current** (stage 2) and **Incoming** (stage 3) side by side, with **Final** rendered below using your working file and unsaved edits.
- **One-Click Conflict Actions** — Use **Accept Current**, **Accept Incoming**, or **Accept Both** directly above each conflict in the editor. VisualMerge edits only the selected conflict and never stages changes.
- **Conflict Overlays & Navigation** — Unresolved JSX elements are highlighted with translucent red overlays and persistent conflict numbers. Use **Previous** and **Next** above Final to jump both the rendered element and its matching code line into view.
- **Deterministic Prop Sampling** — Automatically generates sample props from TypeScript types for common strings, numbers, booleans, literal unions, arrays, and objects.
- **Custom Preview Config** — Override props, pick named exports, wrap components in providers, and mock `fetch` responses via `.visualmerge.json`.
- **Multi-Framework Client Support** — Works with React, React Native (via bundled `react-native-web`), and Next.js client components without starting a dev server.
- **Sandboxed Rendering** — Executes preview bundles inside an opaque-origin iframe with a restrictive Content Security Policy.
- **Resilient Live Editing** — Keeps the last working render when temporary syntax or runtime errors occur mid-edit.

---

## Installation

### From a VSIX Package

1. Download or build `visualmerge-0.5.1-win32-x64.vsix`.
2. Open **VS Code** or **Antigravity IDE**.
3. Run **Extensions: Install from VSIX…** from the Command Palette and select the `.vsix` file.

### Build From Source

```bash
git clone https://github.com/Basnetsuman4/conflict-visualizer.git
cd conflict-visualizer
npm install
npm run compile
npm run package -- --out visualmerge-0.5.1-win32-x64.vsix
```

> **Requirements:** Windows x64, Node.js, Git, and VS Code `^1.100.0` (or Antigravity IDE).

---

## Quick Start

1. Open a **trusted local Git repository** with unresolved merge conflicts in a `.tsx` or `.jsx` file.
2. Open the conflicted file. VisualMerge opens beside it and follows the active file in the same panel.
   - If the panel is closed, run **`VisualMerge: Open Conflict Preview`** from the Command Palette (or right-click a `.tsx`/`.jsx` file in the Explorer or editor tab). This command can also list conflicted files in the repository.
3. Click **Enable previews for this panel**.
4. Resolve conflicts using the inline CodeLens actions (**Accept Current**, **Accept Incoming**, **Accept Both**) or by editing the file directly.
5. Watch **Final** update after every edit. Click **Refresh preview** if dependencies change outside the editor.

### How Conflict Highlighting Works

- **Final** displays the count of remaining unresolved conflict sections.
- Each mapped JSX element inside an unresolved conflict gets a translucent red overlay extending up to 6 px beyond its edges (allowing pointer events through) and a numbered label matching its source order.
- Conflict numbers remain stable as you resolve other conflicts in the open document.
- Conflicts in imports, hooks, custom component internals, or unrendered branches may only have a code location.
- A deleted or missing Git stage renders an empty preview pane.

---

## Configuration (`.visualmerge.json`)

Create `.visualmerge.json` at the repository root to supply custom props, choose a named export, wrap components with providers, or mock API responses. File keys use repository-relative paths with forward slashes.

```json
{
  "defaults": {
    "viewport": { "width": 720, "height": 500 },
    "mocks": [
      { "path": "/api/account", "body": { "name": "Alex" } }
    ]
  },
  "files": {
    "src/pages/Account.tsx": {
      "export": "Account",
      "props": { "title": "Example account" },
      "wrapper": "src/preview/AccountProviders.tsx",
      "data": { "route": "/account", "signedIn": true }
    }
  }
}
```

### Options Reference

| Key | Scope | Description |
| :--- | :--- | :--- |
| `viewport` | `defaults` / file | Preview dimensions (`{ width, height }`) shared across all three panes. |
| `mocks` | `defaults` / file | Array of `fetch` mocks. Each entry accepts `method` (default `"GET"`), `path`, optional `status`, and a JSON `body`. Unmatched requests report the missing mock. |
| `export` | file | Named component export to render instead of the default export. |
| `props` | file | Explicit props object overriding auto-generated TypeScript sample props. |
| `wrapper` | file | Path to a file whose default export is a React component receiving `{ children, data }`. Use it to mount theme, state, or in-memory router providers. |
| `data` | file | Arbitrary context passed to `wrapper` (e.g., `{ route, params, signedIn }`). |

---

## Framework Support

| Framework | Supported Out of the Box | Notes / Adapters Needed |
| :--- | :--- | :--- |
| **React** | Client components/pages, imports, CSS, assets, sample props, providers. | Some CSS-in-JS runtimes and browser storage APIs may need adapters. |
| **React Native** | Core imports (`View`, `Text`, `Pressable`, `StyleSheet`, `ScrollView`, `Image`, `TextInput`) via bundled `react-native-web`. | Native modules, Expo-only APIs, and platform-specific code may need preview adapters. |
| **Next.js** | Local previews for `Link`, `Image`, navigation/router hooks, `Head`, dynamic imports, and locally imported images. | Set `data.route` and `data.params` in `.visualmerge.json`. Server components, SSR/SSG data loaders, middleware, and runtime public URL assets require a client preview adapter. |

VisualMerge bundles the selected file and its dependencies with **esbuild**. It does **not** start a web or mobile dev server.

---

## Project Structure

```text
conflict-visualizer/
├── src/
│   ├── extension.ts          # Extension entry point, panel lifecycle, CodeLens & commands
│   ├── git.ts                # Git index stage parsing (stage 2 / stage 3) & conflict discovery
│   ├── merge.ts              # Conflict block parsing & targeted merge resolution
│   ├── conflict-numbers.ts   # Stable conflict numbering across open-document edits
│   ├── highlight.ts          # Source-to-JSX mapping for Final overlay highlighting
│   ├── sample.ts             # Deterministic TypeScript prop sampling
│   ├── bundle.ts             # esbuild bundling pipeline & framework shims
│   └── config.ts             # .visualmerge.json loader and validation
├── media/
│   ├── preview.css           # Three-pane webview layout and theme styles
│   ├── preview.js            # Webview controller and iframe synchronization
│   ├── conflict-overlay.js   # Translucent red overlay & label rendering
│   └── next-preview.js       # Client preview shims for Next.js APIs
├── test/
│   ├── core.test.cjs         # Unit/fixture tests for parsing, merging, mapping & bundling
│   └── editor-driver.cjs     # Isolated editor integration test harness
├── package.json
└── tsconfig.json
```

---

## Security & Scope

- **Trusted local workspaces only:** Preview code executes inside an opaque-origin iframe with scripts enabled and a Content Security Policy that blocks ordinary live network and resource requests. Enable rendering only for workspaces you trust.
- **No automatic staging or commits:** VisualMerge modifies only the conflict section you choose and leaves Git staging entirely to you.
- **Overlay scope:** Only the active conflicted file is overlaid per Git stage; all other imports come from your working tree. Unresolved conflicts in an imported dependency can block the preview.
- **React version matching:** Uses the project's `react` and `react-dom` when their versions match; otherwise falls back to the bundled matching pair.
- **Dependencies:** Project dependencies must be installed locally (`node_modules`).
- **Platform:** Currently targets Windows x64 workspaces with Git installed.

---

## Development & Testing

| Command | Description |
| :--- | :--- |
| `npm run compile` | Compile TypeScript sources (`src/`) to `out/`. |
| `npm test` | Compile and run fixture-based tests (`test/core.test.cjs`) covering index parsing, partial merge resolution, JSX mapping, prop sampling, and isolated bundling. |
| `node test/editor-driver.cjs "<editor executable>" <short-name>` | Run the rendered fixture in an isolated VS Code / Antigravity profile with Git operations stubbed. |
| `npm run package -- --out visualmerge-0.5.1-win32-x64.vsix` | Package the local Windows x64 VSIX extension. |

---

## Contributing

1. Fork the repository and create a feature branch.
2. Run `npm test` to verify all core checks pass.
3. Open a pull request with a clear summary of your changes.

## Compare ordinary edits

Open a local .tsx or .jsx file and run **VisualMerge: Compare Working File with HEAD** from the Command Palette, editor tab menu, or Source Control file menu. **Previous (HEAD)** shows the last committed file. **Current (Working File)** includes staged, unstaged, and unsaved changes. Choose **Open Code Diff** to see the editable source comparison beside the rendered previews. A new file gets a current preview and a no-baseline message.

Both previews load imports from the working tree. From a staged diff, Current still shows the working buffer. Expo client previews accept JSX in JavaScript dependencies and retain the Expo browser font loader. If the file has an unresolved Git conflict, the command opens the conflict preview.
