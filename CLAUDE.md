# The editor ("Datenbank"): UI rules

Minimalist work tool: functions are clear from context and precision, not from explanatory text. No help texts, tooltips or hints unless Sven asks. He asked for one (2026-12-27): a pale "?" beside the label of the form field under the pointer (at all of them at once it is noise), with what the field is for (`Help.svelte`, the words from `doc/schema/texte.yaml`). Tone businesslike, no chatty phrasing, no offers; confirmations are a plain button ("Ja" or "Ja, <action>"). The app is called "Datenbank" (top left, login page, HTML title); the main version is "Hauptfassung". German texts use the colon form (Bürgermeister:in); a middot separator always has a space on both sides.

## Forms
- Fully operable by keyboard alone and by mouse alone (a mouse selection takes effect at once). After choosing a value the cursor goes to the next empty field of the row. Field labels are top-aligned. In list fields the add button is just "+".
- Every field that offers values looks the same (2026-12-27): same height, same arrow (`.chooses`), same list (`.choices` in `app.css`). A choice among a few known values is `Select.svelte`, never the `<select>` of the system (a test refuses it); `Combobox` searches entries, `SuggestField` takes free text too.
- What is on or off as a whole (Wiederkehrend, Upload Link, Auto, Direkt) is a switch beside its label (`Switch.svelte`, 2026-12-27). A checkbox is for what is ticked in a row or chosen out of several (ausgefallen, Original); the weekdays of a rule are a bar of buttons, as in the calendar of macOS.
- Return in a text field means "Speichern". A form ends via "Speichern" or "Verwerfen"; leaving it with unsaved changes asks Speichern / Verwerfen / Abbrechen. No "unsaved" dots in the tree. A new entry with changes but no name gets an automatic name ("Neu: Ort 1").
- Free text that can exceed the pane width (titles, captions, alt text, names, addresses, sources, links, notes) is a wrapping, auto-growing textarea, never a single-line input.
- Hierarchy attributes ("Teil von", "Ordner", "In") are never set by hand in the form: only via "+" in the tree and drag and drop. Where a place lay earlier is entered in the form ("+" at "In").
- Changes to the entry whose form is open stay in the form until "Speichern", also those by the assistant or Hübschen; changes to other entries are saved at once.

## Tree, lists, panes
- Any number of folders may be open; a folder closes only when clicked. Moving in the tree asks nothing (undo exists). Cursor keys in lists move the selection exactly like a click on the next row (no separate focus state or ring); left/right close/open a row.
- Panes (Log and others) never open or close on their own. The YAML diff details of a Fassung open only by a click on "Diffs", never from an address or on reload.
- Wherever a picture appears it opens in a lightbox without changing any other state. One style for all popups; no native `confirm`/`alert`.
- The layout does not shift after the page has appeared; late data only changes content inside existing areas.

## Assistant and Hübschen
- Changes to Sven's draft are executed at once and reported as "Erledigt." (with "Rückgängig"); buttons only for what others see (submit, accept, close, comment). No questions: missing entities (person, place) are made directly. Typing anywhere on the page puts focus into the chat input. Context of a message is the open entry plus the files of the open Dateien tab.
- Hübschen proposals are entered at once and reviewed afterwards ("Ok", "Verwerfen"; Return in a text field means "Ok"). The first proposal is selected when the list is shown. Pictures: titles are short (about 50 characters) and name only the motif; occasion, place and date go into caption, description and tags. Status messages show counts, never lists of file names. Hübschen runs only on new photos, not on existing texts.
- AI prompts hold general behavior with neutral examples, never tuned to current sample material; facts for the AI live in the "KI-Kontext" field of entries, filled by the app or Claude, not by Sven.
- In the rows of a form the buttons (…, ×, +) follow right after the last field or name, on its height, in every field alike (Sven, 2026-12-27); never at the right edge with a gap before them. A least width is only for a field to type in, not for a chosen entry. The × has no frame.
