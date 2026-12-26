import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type Mock = { method?: string; path: string; status?: number; body?: unknown };
export type PreviewConfig = {
  export?: string;
  wrapper?: string;
  props?: Record<string, unknown>;
  data?: unknown;
  mocks?: Mock[];
  viewport?: { width?: number; height?: number };
};
type ProjectConfig = { defaults?: PreviewConfig; files?: Record<string, PreviewConfig> };

export async function configuration(root: string, file: string): Promise<PreviewConfig> {
  let source: string;
  try {
    source = await readFile(path.join(root, '.visualmerge.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const project: ProjectConfig = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new Error('.visualmerge.json must contain an object.');
  }
  const defaults = project.defaults ?? {};
  const specific = Object.hasOwn(project.files ?? {}, file) ? project.files?.[file] ?? {} : {};
  const config: PreviewConfig = {
    ...defaults, ...specific, props: { ...defaults.props, ...specific.props },
    viewport: { ...defaults.viewport, ...specific.viewport },
    mocks: [...(specific.mocks ?? []), ...(defaults.mocks ?? [])]
  };
  if (config.wrapper !== undefined) {
    if (typeof config.wrapper !== 'string') throw new Error('The preview wrapper must be a relative path.');
    const resolved = path.resolve(root, config.wrapper);
    const relative = path.relative(root, resolved);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
      throw new Error('The preview wrapper must be inside the Git repository.');
    }
    config.wrapper = resolved;
  }
  if (config.export !== undefined && typeof config.export !== 'string') {
    throw new Error('The preview export must be a string.');
  }
  for (const mock of config.mocks ?? []) {
    if (!mock || typeof mock.path !== 'string' || (mock.method !== undefined && typeof mock.method !== 'string')
        || (mock.status !== undefined && (!Number.isInteger(mock.status) || mock.status < 200 || mock.status > 599))) {
      throw new Error('Each fetch mock needs a path, with an optional method, status (200–599) and body.');
    }
  }
  return config;
}
