import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await exec('git', ['--no-optional-locks', ...args], {
    cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8'
  });
  return result.stdout;
}

export async function repository(cwd: string): Promise<string> {
  return (await git(cwd, 'rev-parse', '--show-toplevel')).trimEnd();
}

export type Stage = 1 | 2 | 3;

export async function conflicts(root: string): Promise<Map<string, Partial<Record<Stage, string>>>> {
  return parseConflicts(await git(root, 'ls-files', '--unmerged', '-z', '--full-name'));
}

export function parseConflicts(output: string): Map<string, Partial<Record<Stage, string>>> {
  const files = new Map<string, Partial<Record<Stage, string>>>();
  for (const record of output.split('\0')) {
    const headerEnd = record.indexOf('\t');
    if (headerEnd < 0) continue;
    const match = /^\d+ ([a-f0-9]+) ([123])$/.exec(record.slice(0, headerEnd));
    if (!match) continue;
    const name = record.slice(headerEnd + 1);
    const stages = files.get(name) ?? {};
    stages[Number(match[2]) as Stage] = match[1];
    files.set(name, stages);
  }
  return files;
}

export function gitName(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

export async function markerWidth(root: string, name: string): Promise<number> {
  const result = (await git(root, 'check-attr', '-z', 'conflict-marker-size', '--', name)).split('\0');
  const width = Number(result[2]);
  return Number.isInteger(width) && width > 0 && width <= 1000 ? width : 7;
}

export async function versions(root: string, stages: Partial<Record<Stage, string>>) {
  const read = (stage: Stage) => {
    const oid = stages[stage];
    return oid ? git(root, 'cat-file', 'blob', oid) : Promise.resolve(null);
  };
  const [base, current, incoming] = await Promise.all([read(1), read(2), read(3)]);
  return { base, current, incoming };
}

export async function headSource(root: string, name: string): Promise<string | null> {
  let head: string;
  try {
    head = (await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD')).trim();
  } catch (error) {
    if ((error as { code?: number }).code === 1) return null;
    throw error;
  }
  const tree = await git(root, 'ls-tree', '-z', '--full-tree', head, '--', name);
  const record = tree.split('\0').find(line => line.slice(line.indexOf('\t') + 1) === name);
  const blob = record && /^\d+ blob ([a-f0-9]+)\t/.exec(record)?.[1];
  return blob ? git(root, 'cat-file', 'blob', blob) : null;
}
