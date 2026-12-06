// Dev-only checks for base-language.ts and the meaning-line recognition.
// Run:
//   npx esbuild test-base-language.ts --bundle --platform=node --outfile=/tmp/t.js && node /tmp/t.js
import { strict as assert } from "assert";
import {
  aBaseLanguage,
  baseLanguage,
  meaningLine,
  setBaseLanguage,
} from "./base-language";
import { extractBodyPreview, isMeaningLine } from "./body-preview";
import { extractExportBody, toMarkdown } from "./export-format";

// Defaults and fallback.
assert.equal(baseLanguage(), "English");
assert.equal(aBaseLanguage(), "an English");
assert.equal(meaningLine(" water, liquid "), "**English:** water, liquid");
setBaseLanguage("  Common ");
assert.equal(baseLanguage(), "Common");
assert.equal(aBaseLanguage(), "a Common");
assert.equal(meaningLine("water"), "**Common:** water");
setBaseLanguage("   ");
assert.equal(baseLanguage(), "English", "blank falls back");
setBaseLanguage(null);
assert.equal(baseLanguage(), "English");
setBaseLanguage("Old Elvish");
assert.equal(aBaseLanguage(), "an Old Elvish");
setBaseLanguage("Common");

// Meaning-line recognition.
assert.ok(isMeaningLine("Translates *water*."), "legacy line, no definition needed");
assert.ok(isMeaningLine("Translates *water*"));
assert.ok(isMeaningLine("**Common:** water", "water"));
assert.ok(isMeaningLine("  **English:** water, liquid  ", "water, liquid"), "any label");
assert.ok(!isMeaningLine("**Common:** water"), "labelled line needs the definition");
assert.ok(!isMeaningLine("**Note:** used in poetry", "water"), "user's own bold line kept");
assert.ok(!isMeaningLine("**Common:** stream", "water"), "stale line not hidden");
assert.ok(!isMeaningLine("Plain text", "water"));

// Body preview (hover for names) skips the new line.
const nameNote = [
  "---",
  "definition: the capital city",
  "partOfSpeech: proper-noun",
  "---",
  "",
  "# Ébrin",
  "",
  "**Common:** the capital city",
  "",
  "Seat of the river kings.",
  "",
].join("\n");
assert.equal(extractBodyPreview(nameNote, "the capital city"), "Seat of the river kings.");
// Without the definition (older caller) the labelled line is treated as text.
assert.equal(extractBodyPreview(nameNote), "Common: the capital city");

// Export body skips it too.
const wordNote = "---\ndefinition: water\n---\n\n# akal\n\n**Common:** water\n\nUsed of rivers.\n";
assert.equal(extractExportBody(wordNote, "akal", "water"), "Used of rivers.");
assert.equal(
  extractExportBody("---\ndefinition: water\n---\n# akal\n\n**Common:** stream\n", "akal", "water"),
  "**Common:** stream",
  "stale meaning line is kept so the export shows it"
);

// Export index heading uses the base name.
const md = toMarkdown(
  [{ name: "Elvish", entries: [{ word: "akal", definition: "water", path: "a.md" }] }],
  { englishIndex: true, baseLanguage: "Common", date: "2026-11-21", pluginVersion: "x" }
);
assert.ok(md.includes("## Common → Elvish\n\n- water — **akal**"));

console.log("base-language: all checks passed");
