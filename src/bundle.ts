import path from 'node:path';
import { build, Plugin } from 'esbuild';
import { PreviewConfig } from './config';

export type Bundle = { js: string; css: string; native: boolean; expoFonts: boolean };

const nextImports: Record<string, string> = {
  'next/link': 'export { Link as default }',
  'next/image': 'export { Image as default }',
  'next/legacy/image': 'export { Image as default }',
  'next/navigation': 'export { useRouter, usePathname, useSearchParams, useParams }',
  'next/router': 'export { useRouter }',
  'next/head': 'export { Head as default }',
  'next/dynamic': 'export { dynamic as default }'
};

function projectRuntime(folder: string): { paths: string[] } | undefined {
  const options = { paths: [folder] };
  try {
    const react = require(require.resolve('react/package.json', options));
    const renderer = require(require.resolve('react-dom/package.json', options));
    require.resolve('react-dom/client', options);
    if (react.version === renderer.version) return options;
  } catch {
    // Native projects and other component workspaces may have no React DOM.
  }
}

export async function bundle(file: string, source: string, config: PreviewConfig): Promise<Bundle> {
  const folder = path.dirname(file);
  const runtime = projectRuntime(folder);
  let native = false;
  let expoFonts = false;
  const canonical = (name: string) => process.platform === 'win32'
    ? path.normalize(name).toLowerCase() : path.normalize(name);
  const preview: Plugin = {
    name: 'visualmerge-source',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/serverContext(?:\.web)?(?:\.[cm]?[jt]s)?$/ }, args => {
        const importer = args.importer.replace(/\\/g, '/');
        if (!/(?:^|\/)node_modules\/expo-font\/(?:build|src)\//i.test(importer)) return;
        expoFonts = true;
        return { path: 'expo-font-server-context', namespace: 'visualmerge-browser' };
      });
      builder.onLoad({ filter: /^expo-font-server-context$/, namespace: 'visualmerge-browser' }, () => ({
        contents: [
          'export const withServerContext = callback => callback();',
          'export const getServerResourceDescriptors = () => [];',
          'export const getLoadedServerFonts = () => [];',
          'export const isServerFontLoaded = () => false;',
          'export function addServerFont() { throw new Error("Expo server font registration is unavailable in a browser preview."); }'
        ].join('\n')
      }));
      builder.onResolve({ filter: /^(react-native|react-native-web)$/ }, () => {
        native = true;
        return { path: path.join(path.dirname(require.resolve('react-native-web/package.json')), 'dist', 'index.js') };
      });
      builder.onResolve({ filter: /^next\// }, args => {
        if (Object.hasOwn(nextImports, args.path)) return { path: args.path, namespace: 'visualmerge-next' };
      });
      builder.onLoad({ filter: /.*/, namespace: 'visualmerge-next' }, args => ({
        contents: nextImports[args.path] + ' from ' + JSON.stringify(require.resolve('../media/next-preview.js')),
        resolveDir: folder
      }));
      builder.onResolve({ filter: /\.[jt]sx$/i }, args => {
        if (canonical(args.path) === canonical(file)) {
          return { path: file };
        }
      });
      builder.onLoad({ filter: /\.[jt]sx$/ }, args => {
        if (canonical(args.path) !== canonical(file)) return;
        return { contents: source, resolveDir: folder, loader: file.toLowerCase().endsWith('.tsx') ? 'tsx' : 'jsx' };
      });
      builder.onResolve({ filter: /^(react|react-dom)(\/.*)?$/ }, args => {
        return { path: require.resolve(args.path, runtime) };
      });
    }
  };
  const body = [
    "import React from 'react';",
    "import { createRoot } from 'react-dom/client';",
    "import * as entry from " + JSON.stringify(file) + ";",
    config.wrapper ? "import Wrapper from " + JSON.stringify(config.wrapper) + ";" : "const Wrapper = null;",
    "const requested = " + JSON.stringify(config.export ?? null) + ";",
    "const isComponent = value => typeof value === 'function' || (value && typeof value === 'object' && value.$$typeof);",
    "const candidate = requested ? entry[requested] : isComponent(entry.default) ? entry.default :",
    "  Object.entries(entry).find(([name, value]) => /^[A-Z]/.test(name) && isComponent(value))?.[1];",
    "if (!isComponent(candidate)) throw new Error(requested ? 'React export unavailable: ' + requested : 'No React component export found. Set export in .visualmerge.json.');",
    "class Boundary extends React.Component {",
    "  static getDerivedStateFromError() { return { failed: true }; }",
    "  componentDidCatch(error) { window.__visualmergeFail(error); }",
    "  render() { return this.state?.failed ? null : this.props.children; }",
    "}",
    "function Ready() {",
    "  React.useEffect(() => { window.__visualmergeReady(); }, []);",
    "  const props = window.__visualmergeProps;",
    "  const child = React.createElement(candidate, props);",
    "  return Wrapper ? React.createElement(Wrapper, { data: window.__visualmergeData }, child) : child;",
    "}",
    "createRoot(document.getElementById('root')).render(React.createElement(Boundary, null, React.createElement(Ready)));"
  ].join('\n');
  const result = await build({
    stdin: { contents: body, sourcefile: 'visualmerge-entry.js', resolveDir: folder },
    bundle: true, write: false, outfile: 'preview.js', plugins: [preview], platform: 'browser',
    define: { __DEV__: 'false', 'process.env': JSON.stringify({ NODE_ENV: 'production', EXPO_OS: 'web' }) },
    resolveExtensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.css', '.json'],
    format: 'iife', target: 'es2022', jsx: 'automatic', minify: true, logLevel: 'silent',
    loader: { '.js': 'jsx', ...Object.fromEntries(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.avif', '.gif', '.ico',
      '.woff', '.woff2', '.ttf'].map(ext => [ext, 'dataurl'])) }
  });
  return {
    js: result.outputFiles.find(output => output.path.endsWith('.js'))?.text ?? '',
    css: result.outputFiles.find(output => output.path.endsWith('.css'))?.text ?? '',
    native, expoFonts
  };
}




