// An element's style with the custom properties a component writes on it: the measured `--de-*`
// properties of the hook contract and the template's `--doc-*` properties.
import type { CSSProperties } from 'react';

/** A custom property's name. */
type CustomPropertyName = `--${string}`;

/** React's style properties and the custom properties a component sets. */
export type MeasuredStyle = CSSProperties & { readonly [name: CustomPropertyName]: string };

const isCustomPropertyName = (name: string): name is CustomPropertyName => name.startsWith('--');

/** The custom properties among `properties`, such as a template's, as an element's style. */
export function customPropertiesStyle(properties: Readonly<Record<string, string>>): MeasuredStyle {
  const style: { [name: CustomPropertyName]: string } = {};
  for (const [name, value] of Object.entries(properties)) {
    if (isCustomPropertyName(name)) style[name] = value;
  }
  return style;
}
