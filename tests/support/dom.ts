export function defined<T>(value: T, what = 'value'): NonNullable<T> {
  if (value === null || value === undefined) throw new Error(`Expected ${what} to be defined`);
  return value;
}
type ElementConstructor<T extends Element> = abstract new (...args: never[]) => T;
export function toElement<T extends Element>(node: unknown, kind: ElementConstructor<T>): T {
  if (!(node instanceof kind)) throw new Error(`Expected a ${kind.name}`);
  return node;
}
export function expectElement<T extends Element>(root: ParentNode, selector: string, kind: ElementConstructor<T>): T {
  return toElement(root.querySelector(selector), kind);
}
