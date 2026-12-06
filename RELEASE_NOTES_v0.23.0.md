# Made Up Words v0.23.0 — Base language name and meaning line

Two changes for people who keep properties hidden, or whose world doesn't
speak "English".

## Rename "English"

The new **Base language** section in settings lets you name the language your
made-up words translate from. Leave it as English, or call it what your world
does, such as *Common* or *Trade Tongue*. The new name appears in:

- the meaning line in new entry notes (see below)
- the *Add a word* and *Add a name* windows
- the side panel and translator labels
- the hover and highlighting settings
- the export's index heading, for example "Common → Elvish"

Nothing changes unless you set it. The built-in grammar explanations still say
"English", because they describe real English grammar. The *Translate
selection to …* command shows the new name after the plugin reloads.

## The meaning, visible in every new entry

New entry notes now show the meaning under the heading, so you can read it
even with properties hidden:

```
# kala

**Common:** water
```

Previously only *Add selection to dictionary* wrote a meaning line. *Add a word*
and *Add a name* now write one too, and the line uses your base-language name.
It's written once, when the entry is created, so editing the definition later
won't update it. Hover previews and exports skip the line while it still
matches the definition, so the meaning isn't shown twice.

Don't want it? Turn off *Write the meaning in new entry notes* in settings.

Existing notes aren't changed. Older entries with the `Translates *water*.` line
are still recognised.

Thanks again to Anna for both ideas!
