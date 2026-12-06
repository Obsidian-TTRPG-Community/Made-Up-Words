// The name of the language your made-up words translate *from* (by default
// "English"). Worldbuilders often want their setting's name for it instead,
// such as "Common" or "Trade Tongue", so every UI label reads from here
// rather than hardcoding "English".
//
// Held as module state, not threaded through every modal's constructor: there
// is exactly one plugin instance, and main.ts sets the value on load and
// whenever the setting changes. No Obsidian dependencies (keeps it testable).
//
// Deliberately NOT routed through here: the grammar explanations in
// explanations.ts and the preset descriptions, which describe the real
// English language ("English: cat → cats") and would be wrong renamed.

export const DEFAULT_BASE_LANGUAGE = "English";

let current = DEFAULT_BASE_LANGUAGE;

/** The base-language display name, e.g. "English" or "Common". Never empty. */
export function baseLanguage(): string {
  return current;
}

/** Set the display name. Blank or whitespace falls back to "English". */
export function setBaseLanguage(name: string | undefined | null): void {
  const trimmed = (name ?? "").trim();
  current = trimmed || DEFAULT_BASE_LANGUAGE;
}

/**
 * The line written into a new entry note's body so the meaning is visible
 * even with properties hidden, e.g. `**Common:** water`.
 */
export function meaningLine(definition: string): string {
  return `**${current}:** ${definition.trim()}`;
}

/**
 * The base-language name with its indefinite article: "an English", "a Common".
 * Vowel-letter heuristic — right for the names people actually use here.
 */
export function aBaseLanguage(): string {
  return `${/^[aeiou]/i.test(current) ? "an" : "a"} ${current}`;
}
