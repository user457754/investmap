// Typed message lookup. An unknown message id is a type error.

import { fi } from './fi.ts';

export type MessageId = keyof typeof fi;
export type Params = Readonly<Record<string, string | number>>;

/** The page language. Finnish is the only language for now. */
export const LANG = 'fi';

/** Returns the message with `{name}` placeholders replaced. Unknown placeholders are left as is. */
export function t(id: MessageId, params: Params = {}): string {
  return format(fi[id], params);
}

/** Replaces the `{name}` placeholders of a message; unknown placeholders are left as is. */
export function format(message: string, params: Params = {}): string {
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}
