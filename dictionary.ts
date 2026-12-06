// Dictionary: reads word-entry notes from a folder and indexes them
// for fast lookup. Each entry is a single markdown file whose name is
// the conlang word (e.g. "kala.md") and whose frontmatter holds the
// translation and other metadata.
//
// Expected frontmatter:
//   ---
//   definition: water
//   partOfSpeech: noun
//   ipa: /ˈka.la/
//   etymology: from proto-form *kal-
//   language: Example
//   aliases: Feb, Febr        # optional: alternate forms that resolve here
//   inflectAs: noun           # optional: also match rules filtered to this POS
//   forms:                    # optional: hardcoded irregular forms
//     - "plural: kalath"
//     - "genitive: kalen"
//   ---
//
// Body of the note can contain freeform usage notes; we include it as `notes`.

import { App, TFile, TFolder, CachedMetadata } from "obsidian";
import { DictionaryEntry } from "./types";
import { extractBodyPreview as _extractBodyPreview } from "./body-preview";
import { parseStringList, parseInflectedForms } from "./word-tokens";
import {
  buildPhraseIndex,
  EMPTY_PHRASE_INDEX,
  PhraseIndex,
} from "./phrases";

/**
 * A hit from the declared-forms index: which entry the surface form belongs
 * to, and what grammatical label was declared for it.
 */
export interface FormMatch {
  lemma: DictionaryEntry;
  label: string;
}

export class Dictionary {
  // Conlang lookup: multiple entries possible when multiple languages
  // are active and they share a spelling (e.g. "kala" in two languages).
  private byWord: Map<string, DictionaryEntry[]> = new Map();
  private byEnglish: Map<string, DictionaryEntry[]> = new Map(); // lowercase english -> entries
  // Hardcoded inflected forms declared via the `forms:` frontmatter property.
  // Kept OUT of byWord deliberately: a declared form is not a headword, and
  // merging the two would make hover render "kalath" as its own entry instead
  // of "the plural of kala".
  private byForm: Map<string, FormMatch[]> = new Map();
  // Phrase entries sorted by word count descending. The matcher walks this
  // list to try longer phrases first, so "good morning" beats "good".
  private phrases: DictionaryEntry[] = [];
  // First-word index over `phrases`, rebuilt once per load. This is what the
  // phrase matcher consumes — it avoids scanning every phrase at every word
  // position, which matters once dictionaries grow large.
  private phraseIdx: PhraseIndex = EMPTY_PHRASE_INDEX;
  // Ordered list of all entries in insertion order (preserves "recently
  // added" sorting and stable iteration).
  private all: DictionaryEntry[] = [];
  private app: App;
  // When true, conlang-word indexing and lookups preserve case (see the
  // caseSensitiveMatching setting). English-direction lookups are unaffected.
  private caseSensitive = false;

  constructor(app: App) {
    this.app = app;
  }

  /**
   * Set case-sensitive matching for conlang-word lookups. Call before a
   * (re)load — the byWord/phrase indexes are keyed using this mode, so a
   * change only takes effect once the dictionary is rebuilt.
   */
  setCaseSensitive(v: boolean): void {
    this.caseSensitive = v;
  }

  /** Normalise a conlang word for indexing/lookup, respecting case mode. */
  private norm(s: string): string {
    return this.caseSensitive ? s : s.toLowerCase();
  }

  clear() {
    this.byWord.clear();
    this.byEnglish.clear();
    this.byForm.clear();
    this.phrases = [];
    this.phraseIdx = EMPTY_PHRASE_INDEX;
    this.all = [];
  }

  /**
   * Look up a conlang word and return its dictionary entry, if any.
   * Returns the FIRST match if multiple languages share the spelling.
   * Use lookupAll() to get every match.
   */
  lookup(conlangWord: string): DictionaryEntry | undefined {
    return this.byWord.get(this.norm(conlangWord))?.[0];
  }

  /**
   * Look up a conlang word across all loaded languages. Returns every entry
   * whose word matches, regardless of source language. Empty array if none.
   */
  lookupAll(conlangWord: string): DictionaryEntry[] {
    return this.byWord.get(this.norm(conlangWord)) ?? [];
  }

  /**
   * Look up a surface form in the declared-forms index (`forms:` frontmatter).
   * Returns every entry that declares this form, with the label it was given.
   *
   * Callers should try `lookup`/`lookupAll` first — a real headword outranks
   * another word's inflected form — and `findInflection` after, so that a
   * hardcoded irregular beats whatever the rules would have derived.
   */
  lookupForm(surfaceForm: string): FormMatch[] {
    return this.byForm.get(this.norm(surfaceForm)) ?? [];
  }

  /**
   * Given a phrase-index hit, resolve the real lemma entry behind it if the
   * hit is a synthetic entry standing in for a multi-word declared form.
   * Returns undefined for ordinary phrase entries.
   *
   * The synthetic copies carry the lemma's `path`, which is what makes this
   * recoverable — without it a multi-word form would render as a headword in
   * its own right, complete with the lemma's definition under the wrong word.
   */
  lemmaForDeclaredPhrase(entry: DictionaryEntry): DictionaryEntry | undefined {
    if (!entry.viaFormLabel || !entry.viaFormLemma) return undefined;
    return this.lookupAll(entry.viaFormLemma).find((e) => e.path === entry.path);
  }

  /**
   * Get all phrase entries (entries whose word contains a space),
   * sorted longest-first by word count. Used by the phrase matcher.
   */
  allPhrases(): DictionaryEntry[] {
    return this.phrases;
  }

  /**
   * First-word index over all phrase entries. This is what the phrase
   * matcher (tokeniseWithPhrases / matchPhraseAtStart) consumes.
   */
  phraseIndex(): PhraseIndex {
    return this.phraseIdx;
  }

  /**
   * Look up English text and return any conlang entries that translate to it.
   * Useful for the "highlight English, translate to conlang" workflow.
   */
  lookupEnglish(english: string): DictionaryEntry[] {
    return this.byEnglish.get(english.toLowerCase()) ?? [];
  }

  /**
   * All known conlang words (lowercase). For multi-language vaults, a word
   * appearing in multiple languages is listed once.
   */
  allWords(): string[] {
    return Array.from(this.byWord.keys());
  }

  /**
   * All dictionary entries across all loaded languages, in insertion order.
   */
  allEntries(): DictionaryEntry[] {
    return this.all.slice();
  }

  /**
   * Build the index by scanning a single folder for .md files. Kept for
   * callers that only need one language at a time.
   */
  async loadFromFolder(folderPath: string, languageName?: string): Promise<number> {
    return this.loadFromFolders([{ folder: folderPath, language: languageName }]);
  }

  /**
   * Build the index by scanning multiple folders, one per active language.
   * Each folder is filtered to entries whose frontmatter `language` matches
   * (if specified), so entries don't leak between languages even if folders
   * overlap.
   */
  async loadFromFolders(
    sources: { folder: string; language?: string }[]
  ): Promise<number> {
    this.clear();
    let count = 0;
    const properNounEntries: { entry: DictionaryEntry; file: TFile }[] = [];
    for (const source of sources) {
      const folder = this.app.vault.getAbstractFileByPath(source.folder);
      if (!folder || !(folder instanceof TFolder)) continue;
      const files = this.collectMarkdownFiles(folder);
      for (const file of files) {
        const entry = this.readEntry(file);
        if (!entry) continue;
        if (source.language && entry.language && entry.language !== source.language) {
          continue;
        }
        // If the frontmatter didn't specify a language, assume it belongs to
        // the source folder's language. This keeps backward-compat with
        // entries that pre-date the explicit language field.
        if (!entry.language && source.language) {
          entry.language = source.language;
        }
        this.addEntry(entry);
        count++;
        if (this.isProperNoun(entry)) {
          properNounEntries.push({ entry, file });
        }
      }
    }
    this.finalizePhrases();
    void this.loadBodyPreviews(properNounEntries);
    return count;
  }

  /**
   * Sort the phrase list (longest-first) and rebuild the first-word index.
   * Called once at the end of a load instead of per-insert — sorting on every
   * addEntry was O(n² log n) across a large load.
   */
  private finalizePhrases() {
    this.phrases.sort((a, b) => (b.wordCount ?? 0) - (a.wordCount ?? 0));
    this.phraseIdx = buildPhraseIndex(this.phrases, this.caseSensitive);
  }

  private isProperNoun(entry: DictionaryEntry): boolean {
    const pos = entry.partOfSpeech?.toLowerCase() ?? "";
    return pos === "proper-noun" || pos === "proper noun" || pos === "propernoun";
  }

  private async loadBodyPreviews(items: { entry: DictionaryEntry; file: TFile }[]) {
    await Promise.all(
      items.map(async ({ entry, file }) => {
        try {
          const content = await this.app.vault.cachedRead(file);
          entry.bodyPreview = _extractBodyPreview(content, entry.definition);
        } catch {
          // Non-fatal — body preview is optional enrichment
        }
      })
    );
  }

  private collectMarkdownFiles(folder: TFolder): TFile[] {
    const out: TFile[] = [];
    const walk = (f: TFolder) => {
      for (const child of f.children) {
        if (child instanceof TFile && child.extension === "md") {
          out.push(child);
        } else if (child instanceof TFolder) {
          walk(child);
        }
      }
    };
    walk(folder);
    return out;
  }

  private readEntry(file: TFile): DictionaryEntry | null {
    const cache: CachedMetadata | null = this.app.metadataCache.getFileCache(file);
    if (!cache) return null;
    const fm = cache.frontmatter ?? {};
    // Coerce values that should be string-ish. If a user wrote a number or
    // YAML date by accident, we still get something workable rather than
    // crashing or silently dropping the entry.
    const asString = (v: unknown): string | undefined => {
      if (v === undefined || v === null) return undefined;
      if (typeof v === "string") return v;
      if (typeof v === "number" || typeof v === "boolean") return String(v);
      // Arrays / objects: probably a mistake, treat as missing
      return undefined;
    };
    const definition = asString(fm.definition ?? fm.translation ?? fm.meaning);
    if (!definition || !definition.trim()) return null;

    // The conlang form: frontmatter `word` overrides the filename. Spaces are
    // allowed (this is how phrase entries declare themselves) but commas,
    // semicolons, and quotes are still forbidden since they conflict with how
    // we index English definitions.
    const wordOverride = asString(fm.word)?.trim() ?? "";
    const word = wordOverride || file.basename;
    const isPhrase = /\s/.test(word);
    const wordCount = word.split(/\s+/).filter((w) => w.length > 0).length;

    // Optional `parts` (transparent-compound members) and `aliases` (alternate
    // surface forms). Both accept a YAML list or a comma-separated string.
    const parts = parseStringList(fm.parts);
    const aliases = parseStringList(fm.aliases);

    // Hardcoded inflections (issue #10) and the POS override that lets an
    // entry borrow another part of speech's rules.
    const forms = parseInflectedForms(fm.forms ?? fm.inflections);
    // Accept a YAML list as well as a comma-separated string — Obsidian's
    // property editor creates list-type properties by default, so a
    // `- noun` / `- verb` list is at least as likely as "noun, verb".
    const inflectAs = parseStringList(fm.inflectAs)?.join(",");

    return {
      word,
      definition,
      path: file.path,
      partOfSpeech: asString(fm.partOfSpeech ?? fm.pos),
      ipa: asString(fm.ipa),
      etymology: asString(fm.etymology),
      notes: asString(fm.notes),
      language: asString(fm.language),
      mtime: file.stat.mtime,
      nameCategory: asString(fm.nameCategory ?? fm.category),
      isPhrase,
      wordCount,
      parts,
      aliases,
      forms,
      inflectAs,
    };
  }

  private addEntry(entry: DictionaryEntry) {
    const key = this.norm(entry.word);
    const existing = this.byWord.get(key) ?? [];
    existing.push(entry);
    this.byWord.set(key, existing);
    this.all.push(entry);
    if (entry.isPhrase) {
      // Sorting and indexing happen once in finalizePhrases() after the load.
      this.phrases.push(entry);
    }

    // Index any aliases so they resolve to this same entry. A multi-word alias
    // is also registered as a phrase so the phrase matcher can catch it.
    if (entry.aliases) {
      for (const alias of entry.aliases) {
        const aliasKey = this.norm(alias);
        if (!aliasKey) continue;
        const list = this.byWord.get(aliasKey) ?? [];
        list.push(entry);
        this.byWord.set(aliasKey, list);
        if (/\s/.test(alias)) {
          this.phrases.push({
            ...entry,
            word: alias,
            isPhrase: true,
            wordCount: alias.split(/\s+/).filter((w) => w.length > 0).length,
          });
        }
      }
    }
    // Index hardcoded inflected forms. These go in their own map rather than
    // byWord so hover can say "plural of kala" instead of treating the form as
    // a headword in its own right.
    if (entry.forms) {
      for (const { label, form } of entry.forms) {
        const formKey = this.norm(form);
        // A form identical to its own headword declares nothing.
        if (!formKey || formKey === key) continue;
        const list = this.byForm.get(formKey) ?? [];
        list.push({ lemma: entry, label });
        this.byForm.set(formKey, list);
        // Multi-word forms need the phrase matcher to see them, exactly as
        // multi-word aliases do. The synthetic copy carries the label so the
        // phrase tooltip can still explain what it is.
        if (/\s/.test(form)) {
          this.phrases.push({
            ...entry,
            word: form,
            isPhrase: true,
            wordCount: form.split(/\s+/).filter((w) => w.length > 0).length,
            viaFormLabel: label,
            viaFormLemma: entry.word,
          });
        }
      }
    }

    // Index English definition: split on commas/semicolons so "water, liquid"
    // becomes two lookups.
    const englishKeys = entry.definition
      .split(/[,;]/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0);
    for (const k of englishKeys) {
      const list = this.byEnglish.get(k) ?? [];
      list.push(entry);
      this.byEnglish.set(k, list);
    }
  }

  /**
   * Render an entry into a hover tooltip element using safe DOM construction.
   * Inline parts are separated by spaces to match the previous layout.
   *
   * When `showLanguage` is true, the entry's source language is shown after the
   * headword. Callers set this only when more than one language is active, so
   * single-language vaults stay uncluttered (matches the multi-sense tooltip).
   */
  static renderTooltip(
    entry: DictionaryEntry,
    parent: HTMLElement,
    showLanguage = false,
    showForms = true
  ): void {
    const sep = () => {
      if (parent.childNodes.length > 0) parent.appendText(" ");
    };
    sep();
    parent.createEl("strong", { text: entry.word });
    if (showLanguage && entry.language) {
      sep();
      parent.createSpan({
        cls: "conlang-tooltip-lang",
        text: entry.language,
      });
    }
    if (entry.aliases && entry.aliases.length > 0) {
      sep();
      parent.createSpan({
        cls: "conlang-tooltip-aliases",
        text: `(also: ${entry.aliases.join(", ")})`,
      });
    }
    if (entry.partOfSpeech) {
      sep();
      parent.createEl("em", { text: entry.partOfSpeech });
    }
    if (entry.nameCategory) {
      sep();
      parent.createSpan({
        cls: "conlang-tooltip-category",
        text: entry.nameCategory,
      });
    }
    if (entry.ipa) {
      sep();
      parent.appendText(entry.ipa);
    }
    sep();
    parent.createDiv({ cls: "conlang-tooltip-def", text: entry.definition });
    // For proper nouns, include a richer description from the note body
    if (entry.bodyPreview) {
      sep();
      parent.createDiv({
        cls: "conlang-tooltip-preview",
        text: entry.bodyPreview,
      });
    }
    if (entry.etymology) {
      sep();
      parent.createDiv({
        cls: "conlang-tooltip-etym",
        text: `Etymology: ${entry.etymology}`,
      });
    }
    // Declared forms (the `forms:` property). Capped, because a full noun
    // declension can run to a dozen rows and a tooltip that tall covers the
    // text the user is trying to read.
    if (showForms && entry.forms && entry.forms.length > 0) {
      sep();
      Dictionary.renderFormsLine(entry.forms, parent);
    }
  }

  /** Maximum declared forms shown in a hover tooltip before summarising. */
  private static readonly TOOLTIP_FORM_LIMIT = 8;

  /**
   * Render an entry's declared forms as a compact one-line table inside a
   * tooltip: `plural kalath · genitive kalen`.
   */
  private static renderFormsLine(
    forms: { label: string; form: string }[],
    parent: HTMLElement
  ): void {
    const box = parent.createDiv({ cls: "conlang-tooltip-forms" });
    const shown = forms.slice(0, Dictionary.TOOLTIP_FORM_LIMIT);
    shown.forEach((f, i) => {
      if (i > 0) box.createSpan({ cls: "conlang-tooltip-form-sep", text: "·" });
      const item = box.createSpan({ cls: "conlang-tooltip-form" });
      item.createSpan({ cls: "conlang-tooltip-form-label", text: f.label });
      item.createSpan({ cls: "conlang-tooltip-form-value", text: f.form });
    });
    const hidden = forms.length - shown.length;
    if (hidden > 0) {
      box.createSpan({
        cls: "conlang-tooltip-form-more",
        text: `+${hidden} more`,
      });
    }
  }
}

/**
 * Extract the first meaningful paragraph from a markdown note's body.
 * Re-exported from body-preview module so callers can import either spot.
 */
export { extractBodyPreview } from "./body-preview";
