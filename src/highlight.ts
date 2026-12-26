import ts from 'typescript';
import type { ConflictRange } from './merge';

export const highlightAttribute = 'data-visualmerge-unresolved';
const nativeDataKey = 'visualmergeUnresolved';
const nativeComponents = new Set([
  'ActivityIndicator', 'FlatList', 'Image', 'ImageBackground', 'KeyboardAvoidingView', 'Pressable',
  'SafeAreaView', 'ScrollView', 'SectionList', 'Switch', 'Text', 'TextInput', 'TouchableHighlight',
  'TouchableOpacity', 'TouchableWithoutFeedback', 'View'
]);

type Element = {
  start: number; end: number; tagEnd: number; renderable: boolean; native: boolean;
  attributes: ts.JsxAttributes; dataset?: ts.JsxAttribute;
};
type Edit = { start: number; end: number; text: string };

export function highlightConflicts(file: string, source: string, ranges: ConflictRange[]) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    /\.jsx$/i.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.TSX);
  const nativeNames = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
        || !['react-native', 'react-native-web'].includes(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) {
        if (!item.isTypeOnly && nativeComponents.has(item.propertyName?.text ?? item.name.text)) {
          nativeNames.add(item.name.text);
        }
      }
    }
  }

  const elements: Element[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = opening.tagName;
      const native = ts.isIdentifier(tag) && nativeNames.has(tag.text)
        || ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression)
          && namespaces.has(tag.expression.text) && nativeComponents.has(tag.name.text);
      const hasProperty = (attribute: ts.JsxAttributeLike, name: string): attribute is ts.JsxAttribute =>
        ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === name;
      const dataset = opening.attributes.properties.find((attribute): attribute is ts.JsxAttribute =>
        hasProperty(attribute, 'dataSet'));
      const dom = ts.isIdentifier(tag) && /^[a-z]/.test(tag.text)
        && !opening.attributes.properties.some(attribute => hasProperty(attribute, highlightAttribute));
      elements.push({
        start: node.getStart(ast), end: node.end, tagEnd: tag.end,
        renderable: dom || native, native, attributes: opening.attributes, dataset
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);

  const marked = new Map<Element, number[]>();
  let mapped = 0;
  for (const range of ranges) {
    const content = source.slice(range.start, range.end);
    if (!content.trim()) continue;
    const start = range.start + (content.length - content.trimStart().length);
    const end = range.start + content.trimEnd().length;
    const owner = elements.filter(element => element.start <= start && element.end >= end).at(-1);
    const contained = elements.filter(element =>
      element.renderable && element.start >= start && element.end <= end
      && !elements.some(parent => parent.renderable && parent.start < element.start && parent.start >= start
        && parent.end >= element.end && parent.end <= end));
    const targets = contained.length ? contained : owner?.renderable ? [owner] : [];
    if (!targets.length) continue;
    mapped++;
    for (const target of targets) {
      const ids = marked.get(target) ?? [];
      ids.push(range.id);
      marked.set(target, ids);
    }
  }

  const edits: Edit[] = [];
  for (const [element, ids] of marked.entries()) {
    const value = JSON.stringify(ids.join(' '));
    if (!element.native) {
      edits.push({ start: element.tagEnd, end: element.tagEnd, text: ' ' + highlightAttribute + '=' + value });
      continue;
    }
    const dataset = element.dataset;
    const initializer = dataset?.initializer;
    const expression = initializer && ts.isJsxExpression(initializer) ? initializer.expression?.getText(ast) : undefined;
    const existing = expression ? '...(' + expression + '), ' : '';
    const text = 'dataSet={{' + existing + nativeDataKey + ': ' + value + '}}';
    edits.push(dataset ? { start: dataset.getStart(ast), end: dataset.end, text }
      : { start: element.attributes.end, end: element.attributes.end, text: ' ' + text });
  }
  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return { source: output, mapped };
}

