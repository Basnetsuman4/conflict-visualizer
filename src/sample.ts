import path from 'node:path';
import ts from 'typescript';

function sample(checker: ts.TypeChecker, type: ts.Type, name: string, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (type.isUnion()) {
    const option = type.types.find(item => !(item.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    return option && sample(checker, option, name, depth);
  }
  if (type.isLiteral()) return type.value;
  if (type.flags & ts.TypeFlags.BooleanLike) return true;
  if (type.flags & ts.TypeFlags.NumberLike) return /price|total|amount/i.test(name) ? 49 : 3;
  if (type.flags & ts.TypeFlags.StringLike) {
    if (/email/i.test(name)) return 'alex@example.test';
    if (/url|href|link/i.test(name)) return '/preview';
    if (/image|avatar|photo|thumbnail/i.test(name)) return '';
    if (/^id$/i.test(name)) return 'preview-1';
    return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase()) + ' sample';
  }
  if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length) return undefined;
  if (checker.isTupleType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference).map((item, index) =>
      sample(checker, item, String(index + 1), depth + 1));
  }
  if (checker.isArrayType(type) || type.symbol?.name === 'ReadonlyArray') {
    const element = checker.getTypeArguments(type as ts.TypeReference)[0];
    return element ? [sample(checker, element, name, depth + 1)] : [];
  }
  if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return undefined;
  return Object.fromEntries(checker.getPropertiesOfType(type).slice(0, 40).flatMap(property => {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (!declaration || property.name === 'ref' || property.name === 'key') return [];
    const value = sample(checker, checker.getTypeOfSymbolAtLocation(property, declaration), property.name, depth + 1);
    return value === undefined ? [] : [[property.name, value]];
  }));
}

export function sampleProps(file: string, source: string, exportName?: string): Record<string, unknown> {
  const configPath = ts.findConfigFile(path.dirname(file), ts.sys.fileExists);
  const config = configPath && ts.readConfigFile(configPath, ts.sys.readFile);
  const projectOptions = config && !config.error
    ? ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath)).options : {};
  const options: ts.CompilerOptions = {
    ...projectOptions, jsx: ts.JsxEmit.Preserve, allowJs: true, noEmit: true,
    types: [], moduleResolution: projectOptions.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
    module: projectOptions.module ?? ts.ModuleKind.ESNext
  };
  const host = ts.createCompilerHost(options);
  const canonical = (name: string) => host.getCanonicalFileName(path.normalize(name));
  const originalGetSource = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...args) => canonical(name) === canonical(file)
    ? ts.createSourceFile(name, source, args[0], true)
    : originalGetSource(name, ...args);
  const program = ts.createProgram([file], options, host);
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(file);
  const module = entry && checker.getSymbolAtLocation(entry);
  if (!entry || !module) return {};
  const exports = checker.getExportsOfModule(module);
  const selected = exports.find(item => item.name === (exportName ?? 'default'))
    ?? (!exportName ? exports.find(item => /^[A-Z]/.test(item.name) && item.flags & ts.SymbolFlags.Value) : undefined);
  if (!selected) return {};
  const declaration = selected.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(selected) : selected;
  const component = checker.getTypeOfSymbolAtLocation(declaration, declaration.valueDeclaration ?? entry);
  const call = component.getCallSignatures()[0] ?? component.getConstructSignatures()[0];
  const props = call?.getParameters()[0];
  if (!props) return {};
  const value = sample(checker, checker.getTypeOfSymbolAtLocation(props, props.valueDeclaration ?? entry), 'props');
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function mergeProps(first: Record<string, unknown>, second: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(second).map(([key, value]) => {
    const old = Object.hasOwn(first, key) ? first[key] : undefined;
    const object = (item: unknown): item is Record<string, unknown> =>
      item !== null && typeof item === 'object' && !Array.isArray(item);
    return [key, object(old) && object(value) ? mergeProps(old, value) : value];
  });
  return { ...first, ...Object.fromEntries(entries) };
}
