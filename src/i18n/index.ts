// Typed message lookup. An unknown message id is a type error.

import { fi } from './fi.ts';
import type { fiKunta } from './fi-kunta.ts';
import type { fiKuntaAbout } from './fi-kunta-about.ts';

export type MessageId = keyof typeof fi | keyof typeof fiKunta | keyof typeof fiKuntaAbout;
export type Params = Readonly<Record<string, string | number>>;

/** The page language. Finnish is the only language for now. */
export const LANG = 'fi';

type Messages = Partial<Record<MessageId, string>>;
/** The texts of code loaded later, e.g. the Kunta level's. */
const added: Messages = {};
export function addMessages(messages: Messages): void {
  Object.assign(added, messages);
}

/** Whether municipalities are shown: a text that counts areas then has its own `.kunta` form. */
let municipalities = false;
export function countMunicipalities(on: boolean): void {
  municipalities = on;
}
/** The message `id`, in its form for the level shown. */
export function ofLevel(
  messages: Readonly<Record<string, string>>,
  id: string,
): string | undefined {
  return (municipalities ? messages[`${id}.kunta`] : undefined) ?? messages[id];
}

/** Returns the message with `{name}` placeholders replaced. Unknown placeholders are left as is. */
export function t(id: MessageId, params: Params = {}): string {
  const message = ofLevel(added, id) ?? ofLevel(fi, id);
  if (message === undefined) throw new Error(`no message ${id}`);
  return format(message, params);
}

/** Replaces the `{name}` placeholders of a message; unknown placeholders are left as is. */
export function format(message: string, params: Params = {}): string {
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}
