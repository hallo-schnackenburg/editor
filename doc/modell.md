# Datenmodell

Quelle ist `contents.yaml`. `npm run generate` macht daraus das JSON-Schema und `core/src/model.generated.ts`.

Lesbare Fassung zum Durchsehen: `doc/schema/index.html`, gemacht mit `ruby doc/schema/build.rb` aus `contents.yaml`, den Texten in `doc/schema/texte.yaml` und den Daten von dev.

## Klassen

- **Entität**: etwas Reales (Person, Organisation, Ort, Ereignis, Ding). Kurz gehalten: was sie ausmacht und wie sie verbunden ist.
- **Inhalt**: ein Text, über Entitäten oder nicht. Er verweist mit `about` auf sie und mit `objects` auf Objekte.
- **Objekt**: ein Stück des Archivs (Foto, Brief, Aufnahme, Album). Die YAML-Datei beschreibt es. Die Dateien liegen im Object Store, der Inhalt kann auch anderswo liegen (`storage: external`), oder es gibt keine.

Bei Objekten ist „Datei“ das, was im Store liegt, und „Objekt“ die Beschreibung davon. Ein Objekt hat null bis viele Dateien.

## IDs und Dateien

- **Eine Datei ist ein Record mit einer ID.** Der Pfad ist reiner Speicherort und hat keine Bedeutung.
- **ID** jedes Eintrags: eine ULID in Kleinbuchstaben, einmal beim Anlegen erzeugt und nie geändert; sie steht im Feld `id`. Keine lesbaren IDs, kein Slug in ID, Pfad oder Daten. URLs erzeugt der View Builder aus Titel und ID.
- **Datei**: `<Klasse>/<vorletztes Zeichen>/<letztes Zeichen>/<id>.yaml` mit den Klassen `entities/`, `contents/`, `objects/`, `folders/`, also `entities/k/3/01k….yaml`. Zwei Ebenen mit je einem Zeichen halten jeden Ordner unter 32 Unterordnern (GitHub zeigt nur die ersten 1000 Einträge eines Ordners).
- **Umbenennen** ändert nur `name` oder `title`; ID und Datei bleiben.

## Hierarchie

- **`parent`** (eine ID) steht am Kind, nie am Elternteil. Jeder Eintrag hat höchstens einen Elternteil, beliebig tief. Ohne `parent` liegt er auf der obersten Ebene, wie in einem Dateisystem.
- **Ordner** (Typ `folder`) sind eigene Einträge: Name, Untertyp (Album, Sammlung), Beschreibung, Notiz, `parent`. `of` legt fest, was ein Ordner enthält: Inhalte, Objekte, Personen, Organisationen, Ereignisse oder Dinge. Ordner verschiedener Arten mischen sich nie. Einen Eintrag legt man in einen Ordner der passenden Art.
- **Orte** bilden ihren eigenen Baum über `parent` (Ort, Straße, Platz, Gebäude, Gewässer, Brücke/Fähre, mit den Regeln der Arten; der Rang eines Ortes — Stadt, Gemeinde, Samtgemeinde, Flecken, Dorf, Weiler, Ortsteil, Landkreis, Bundesland — ist sein Untertyp) und liegen nicht in Ordnern.
- **Zyklen** sind ausgeschlossen: ein Eintrag liegt nicht in sich selbst und nicht in einem seiner Nachfahren.
- **Ziehen im Baum** ändert nur `parent`.
- **Reihenfolge**: alphabetisch. Falls später nötig, eine optionale Liste `order` am Elternteil.
- **SQLite** wird aus den Records erzeugt und ist nie die Quelle.

## Objekte

- **ID**: eine ULID in Kleinbuchstaben, beim Anlegen des Entwurfs erzeugt. Die Datei liegt wie alle Einträge unter `objects/<vorletztes Zeichen>/<letztes Zeichen>/<id>.yaml`.
- **Typ** (`kind`): `image`, `document`, `audio`, `video`. Der **Untertyp** (`subtype`) gehört zum Typ (Foto, Zeichnung, Brief, Album, …). Beides steht in der Datei nicht als eigener Schlüssel, sondern im Typ-Pfad (siehe unten).
- **Dateien pro Typ**: Bild genau eine mit der Rolle `main`, Dokument beliebig viele Seiten (`page`, mit eindeutiger `num`), Audio und Video mit `main`. Bei `storage: external` sind nur `thumbnail` und `screenshot` erlaubt, und `external` ist Pflicht. Die Mindestzahl wird erst geprüft, wenn es den Upload gibt.
- **Felder, die nur zu manchen Typen gehören** (`applies`): `recipient` und `language` bei Dokumenten, `alt` bei Bildern.
- **Verweise statt Texten**: `origin.by` (wer es gemacht hat), `origin.place` (Ort der Entstehung, nur wenn er sich nicht aus dem Urheber ergibt), `about` (was es zeigt oder erwähnt), `original.holder`, `owner`, `recipient`. Koordinaten stehen am Ort, nicht am Objekt.
- **Ordner**: `parent` am Objekt nennt den Ordner (Art `object`). Ein Ordner kann in Ordnern liegen, aber nicht in sich selbst, auch nicht über andere.
- **Datum**: EDTF (`1963`, `1963-07`, `196X`, `1960/1969`, `1963?`, `1888~` für „um 1888“).

## Typ-Pfad

Der Typ eines Eintrags ist in der Datei ein Pfad aus bis zu drei Teilen, getrennt durch Doppelpunkte: `type: object:image:photo`, `type: place:locality:village`, `type: folder:album`, `type: content:news`, oder nur `type: event`. Ein kürzerer Pfad heißt „irgendeiner dieser Art“ (`content` hat alle Textrollen, `object` ist ein Objekt ohne Angabe der Art). Im Code ist der Pfad aufgeteilt in `type`, `kind` und `subtype` (`core/src/typepath.ts`); das Lesen (`readObject`) und das Schreiben (`setField`) sind die Stellen, die das übersetzen. Dateien in der alten Form (`kind` und `subtype` als eigene Schlüssel) werden weiter gelesen; `npm run migrate-type-path -- <Datenrepo> --write` faltet sie in den Pfad.

Inhalte haben die Typen `news` (Neuigkeit), `article` (Artikel) und `page` (Seite). Der Typ bestimmt die Textrollen (`kind_roles` in `contents.yaml`): Neuigkeit und Seite nur „Text“, Artikel Text, Teaser und Zusammenfassung. Eine Neuigkeit liegt nur im Ordner der Neuigkeiten (`type: folder:news`, enthält Inhalte), und in diesem Ordner liegen nur Neuigkeiten; ein „+“ darin legt `content:news` an.

`published_at` ist der Zeitpunkt, zu dem ein Inhalt im Newsfeed erscheint: ein Zeitpunkt mit Offset (`2026-12-09T20:15:00+01:00`, eingegeben und angezeigt in der Zeit von Europe/Berlin). Beim Anlegen einer Neuigkeit oder eines Artikels steht dort „jetzt"; ein späterer Zeitpunkt plant die Veröffentlichung, der Editor zeigt solche Inhalte als „Geplant". Der Newsfeed zeigt nichts, dessen `published_at` noch nicht erreicht ist. Wann ein Eintrag angelegt oder zuletzt geändert wurde, steht nicht im YAML, sondern in der Git-Historie.

## Personen und Ereignisse: Daten

Eine Person hat `born` und `died` (EDTF, auch ungenau) und dazu `born_in` und `died_in`, je ein Ort.

## Konten

Ein Konto (`account`, Ordner `accounts/`) ist jemand, der sich anmeldet, und keine Entität: Personen legt nur das Team an, und nur solche von Interesse. `name` und `handle` (die Adresse der Seite, `/~/<handle>/`) kommen von `id` und werden im Editor nicht geändert; der Worker `api` legt das Konto an und hält beides aktuell. Zwei gleiche `handle` sind ein Fehler der Prüfung. `person` verbindet das Konto mit einer Person; das setzt nur das Team, und es gibt keine Rechte. Mehrere Konten einer Person sind erlaubt. `other_persons` (intern) merkt sich, mit wem das Konto nichts zu tun hat. Hochgeladene Bilder gehören dem Konto (`owner`).

Ein einmaliges Ereignis hat `dates` (Tage, die feststehen) oder, wenn der Tag nicht bekannt ist, `date` (EDTF: `1728`, `1945-04`). `schedule` (in Worten) gibt es nur bei einem wiederkehrenden Ereignis ohne Regel.

## Namen

Person, Organisation, Ort, Ereignis und Ding haben in `name` eine Liste von Werten: `value`, `kind` (Art), `label` (die eigene Bezeichnung bei `kind: other`), `period` (EDTF), `sources` (Schlüssel aus der Quellenliste) und `note`. Ordner und Konten haben einen einfachen `name`. Die Arten stehen im Katalog `name_kinds` in `contents.yaml`.

- Genannt wird ein Eintrag mit dem obersten heutigen Namen ohne Art, sonst mit dem obersten. Das entscheidet allein `nameOf` in `core/src/values.ts`.
- Heutig ist, was keinen Zeitraum hat oder andauert (`2014/..`). `/` heißt „früher, wann ist unbekannt“.
- Zwei heutige Namen ohne Art sind ein Fehler, außer beide haben eine Quelle: Dann widersprechen sich die Quellen.

Frühere Namen sind keine Relationen. Der Index führt alle weiteren Namen als `names`; Baum, Auswahlfelder und Suche finden einen Eintrag auch über sie. In `entries.sqlite` steht in den Daten eines Eintrags der heutige Name als Text, alle Werte stehen in der Tabelle `statements`.

## Quellen

Dieselben Arten haben `sources`: je Quelle ein kurzer Schlüssel mit `entry` (ein Inhalt oder Objekt) oder `text` (freier Text) und `note` (etwa die Seite). Namen und Relationen verweisen mit dem Schlüssel darauf. Worauf nichts verweist, das gilt für den ganzen Eintrag.

## Relationen

Person, Organisation, Ort, Ereignis und Ding haben ein Feld `relations`: eine Liste von Relationen zu anderen Einträgen, mit Zeitbezug. Eine Relation steht an dem Eintrag, der die Art trägt (die Person ist Bürgermeister, das Osterfeuer fand am Ort statt, die Kneipe war im Gebäude). Arten mit Gegenart (`inverse`, bisher Betreiber:in ↔ Betrieben von) sind eine einzige Relation: Sie wird an einem der beiden Einträge gespeichert und erscheint am anderen als abgeleitete Zeile mit der Gegenart („Betrieben von Stadt Schnackenburg“, mit Zeitraum und Quellen). Wer sie an beiden Seiten einträgt, bekommt die Warnung „doppelt gespeichert“; der Chat schreibt nur eine Seite. Die Gegenseite wird sonst abgeleitet: Der Index kennt zu jedem Eintrag die Gegenüber seiner Relationen (`relates`), der Editor zeigt sie am anderen Eintrag als Satz („Andreas Koch · Bürgermeister Schnackenburg · 2005–2012“), sortiert nach Art und Zeitraum, und legt von dort auch neue an.

Die Arten stehen im Katalog `relation_kinds` in `contents.yaml`. Eine Art bringt ihre Valenzen mit:

- `on`: an welchen Typen sie stehen kann (Bürgermeister an einer Person, Standort an Ereignis, Organisation oder Ding).
- `with`: das Gegenüber, das sie nimmt: wie das Feld heißt (Ort, Organisation) und welche Typen es sein dürfen. Ohne `with` steht die Art allein („Kneipe“).
- `period`: ein Zeitraum wird erwartet.

Gespeichert wird der Schlüssel (`kind: teacher`), der deutsche Wortlaut steht nur im Katalog. Im Editor tippt man „Lehr“, wählt „Lehrer:in“, und die Zeile zeigt genau die Felder, die die Art braucht. Der Assistent kennt denselben Katalog. Ein Titel in einer Organisation (Bürgermeister:in, Vorsitz, Stadtrat, Vorstand) ist ein Amt: die Art `office` mit dem Titel als `name`. Ein Amt gibt es nur an einer Organisation: Die Stadt Schnackenburg ist zweimal da, als Ort (mit Ortsteilen, Teil der Samtgemeinde) und als Organisation (mit Bürgermeister:in und Stadtrat), die den Ort in `places` nennt.

Was in keine Art passt, schreibt man mit `role` (Freitext, „Andere Art …“) statt `kind`; es nimmt jedes Gegenüber und einen Zeitraum. Eine Relation hat `kind` oder `role`, nie beides.

- `with`: das Gegenüber, eine Entität; wo die Art es nicht nimmt, fehlt es.
- `period`: der Zeitraum als EDTF: ein Datum (`1923`, `197X`, `1923?`) oder ein Intervall, (`2005/2012`; `2022/..` für „seit“, dauert an; `1923/` für „1923–?“, das Ende ist unbekannt; `/1970` für „bis“). Das Ende darf nicht vor dem Anfang liegen, und es gibt nur Tage, die der Monat hat.
- `sources`: Schlüssel aus der Quellenliste des Eintrags. `name`: die Bezeichnung, bei Arten, die eine haben (ein Amt: der Titel); `note`: eine Anmerkung.

Ein Umzug sind zwei Relationen („bis 1980 im Gebäude A“, „seit 1980 im Gebäude B“). Beim Umbenennen eines Eintrags ziehen `with` und die Quellen mit, beim Löschen fallen die Relationen weg, die ihn als Gegenüber haben. Eine neue Art ist eine Zeile im Katalog, danach `npm run generate` in `core`.

## Funktion am Verweis

Ein Inhalt kann eine Person in einer Funktion nennen („Christian Järnecke, Samtgemeindebürgermeister"). Das Feld `as` am Inhalt ordnet der Id einer Person (in `authors` oder `about`) eine ihrer Relationen zu: `as: { <id>: { kind: office, with: <id>, name: Samtgemeindebürgermeister } }` (Art oder Rolle, Gegenüber und Bezeichnung, wie sie in den Relationen der Person stehen). Beim Auswählen bietet das Feld jede Person zusätzlich mit jeder ihrer Relationen zu einer Organisation oder einem Ort an. Gelesen wird die Relation an der Person: Änderungen daran gelten überall. Der Zeitraum steht nur in der Auswahl, nicht am Chip. Fehlt sie (gelöscht oder geändert), liest sich die Funktion aus den gespeicherten Teilen. Das Feld ist nicht Teil des Formulars; der Chip zeigt den Namen, dann die Funktion. Eine Funktion gehört zu einer Person, auf die der Inhalt verweist (sonst ein Fehler).

## Tags

Jeder Eintrag kann `tags` haben: freie Schlagworte (Text ohne Komma, höchstens 60 Zeichen, jedes nur einmal). Ein Tag, das mit einem Unterstrich beginnt, ist intern und gehört dem Editor: Der Editor vergibt derzeit keines. Die Tags stehen im Index, damit Listen und Vorschläge ohne das Lesen der Dateien auskommen.

## Anlegen durch den Chat

Der Chat sucht erst, fragt bei mehreren Treffern und legt nur an, wenn nichts passt.

## Wo geprüft wird

Alle Prüfungen laufen im Browser vor dem Einreichen und in der CI mit demselben Code (`core`): Schema, Pfad zum Hash, Dateien pro Typ, Verweise, Ordner der passenden Art, keine Zyklen.

## Vom alten Archivmodell

| Archiv | jetzt |
| --- | --- |
| `type` (image, document) | `kind` (im Pfad: `object:image`) |
| `subtype` | `subtype` |
| `location`, `geocode` am Objekt | entfallen, der Ort steht an der Entität |
| `origin` (eingebettete Entität) | `origin.by` und `origin.place` (Verweise) |
| `subjects` | `about` |
| `original.holder`, `owner` | Verweise auf Person oder Organisation |
| `recipient` (Text) | Verweis |
| Entitätstyp `business` | `organization` |
| Entitätstyp `building` | Ort mit Typ „Gebäude“ |

## Gendern

Die Namen der Relationsarten sind neutral mit Doppelpunkt (Bürgermeister:in, Vorsitzende:r); wo es keine neutrale Form gibt, ist es ein Wort (Mitglied). Eine Person hat ein optionales Feld `gender` (`female`, `male`). Ist es gesetzt, zeigen die Relationen dieser Person die passende Form (`forms` an der Art: Bürgermeisterin, Bürgermeister), sonst die neutrale. Das Feld ändert nichts an den Daten der Relationen selbst.

## Orte und Eigentümer über die Zeit

Wo etwas jetzt ist (`places`) und wem es jetzt gehört (`owners`, nur Dinge) bleibt eine schlichte Liste. Frühere Werte stehen in `former_places` („Frühere Orte“; Dinge, Organisationen, Ereignisse) und `former_owners` („Frühere Eigentümer“, ohne Label im Formular; Dinge), je Eintrag `with` (die ID) und optional `period` (EDTF), wie bei den Weiteren Namen. Die Relationsart „Standort“ gibt es nicht mehr; „Sitz“ (Organisationen) bleibt. „Eigentümer:in“ als Relation gilt nur noch für Orte.
