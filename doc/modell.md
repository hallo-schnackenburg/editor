# Datenmodell

Quelle ist `contents.yaml`. `npm run generate` macht daraus das JSON-Schema und `core/src/model.generated.ts`.

Lesbare Fassung zum Durchsehen: https://schema.schnackenburg.de (`doc/schema/site`, ausgeliefert vom Branch `dev`), gemacht mit `ruby doc/schema/build.rb` aus `contents.yaml`, den Texten in `doc/schema/texte.yaml` und den Daten von dev.

## Klassen

- **Entität**: etwas Reales (Person, Organisation, Ort, Ereignis, Ding). Kurz gehalten: was sie ausmacht und wie sie verbunden ist.
- **Inhalt**: ein Text, über Entitäten oder nicht. Er verweist mit `about` auf sie und mit `objects` auf Objekte.
- **Objekt**: ein Stück des Archivs (Foto, Brief, Aufnahme, Album). Die YAML-Datei beschreibt es. Die Dateien liegen im Object Store, oder es gibt keine: dann sagt `found_at` (Fundstellen), wo der Inhalt zu finden ist.

Bei Objekten ist „Datei“ das, was im Store liegt, und „Objekt“ die Beschreibung davon. Ein Objekt hat null bis viele Dateien.

## IDs und Dateien

- **Eine Datei ist ein Record mit einer ID.** Der Pfad ist reiner Speicherort und hat keine Bedeutung.
- **ID** jedes Eintrags: eine ULID in Kleinbuchstaben, einmal beim Anlegen erzeugt und nie geändert; sie steht im Feld `id`. Keine lesbaren IDs, kein Slug in ID, Pfad oder Daten. URLs erzeugt der View Builder aus Titel und ID.
- **Datei**: `<Klasse>/<vorletztes Zeichen>/<letztes Zeichen>/<id>.yaml` mit den Klassen `entities/`, `contents/`, `objects/`, `folders/`, also `entities/k/3/01k….yaml`. Zwei Ebenen mit je einem Zeichen halten jeden Ordner unter 32 Unterordnern (GitHub zeigt nur die ersten 1000 Einträge eines Ordners).
- **Umbenennen** ändert nur `name` oder `title`; ID und Datei bleiben.

## Hierarchie

- **`parent`** (eine ID) steht am Kind, nie am Elternteil. Jeder Eintrag hat höchstens einen Elternteil, beliebig tief. Ohne `parent` liegt er auf der obersten Ebene, wie in einem Dateisystem.
- **Ordner** (Typ `folder`) sind eigene Einträge: Name, Untertyp (Album, Sammlung), Beschreibung, Notiz, `parent`. `of` legt fest, was ein Ordner enthält: Inhalte, Objekte, Personen, Organisationen, Ereignisse oder Dinge. Ordner verschiedener Arten mischen sich nie. Einen Eintrag legt man in einen Ordner der passenden Art.
- **Orte** bilden ihren eigenen Baum über `parent` (Ort, Straße, Platz, Gebäude, Gelände, Gewässer, Brücke/Fähre oder eine eigene Art in `label`, mit den Regeln der Arten; der Rang eines Ortes — Stadt, Gemeinde, Samtgemeinde, Flecken, Dorf, Weiler, Ortsteil, Landkreis, Bundesland — ist sein Untertyp) und liegen nicht in Ordnern.
- **Zyklen** sind ausgeschlossen: ein Eintrag liegt nicht in sich selbst und nicht in einem seiner Nachfahren.
- **Ziehen im Baum** ändert nur `parent`.
- **Reihenfolge**: alphabetisch. Falls später nötig, eine optionale Liste `order` am Elternteil.
- **SQLite** wird aus den Records erzeugt und ist nie die Quelle.

## Objekte

- **ID**: eine ULID in Kleinbuchstaben, beim Anlegen des Entwurfs erzeugt. Die Datei liegt wie alle Einträge unter `objects/<vorletztes Zeichen>/<letztes Zeichen>/<id>.yaml`.
- **Typ** (`kind`): `image`, `document`, `audio`, `video`. Der **Untertyp** (`subtype`) gehört zum Typ (Foto, Zeichnung, Brief, Album, …). Bei Dokumenten ist `postcard` (Postkarte) eine Ansichtskarte oder Feldpostkarte, `card` (Karte) jede andere gedruckte Karte: Trauerkarte, Glückwunschkarte, Einladung; `receipt` (Beleg) eine Quittung oder Rechnung, `article` (Artikel) ein Ausschnitt aus einer Zeitung oder Zeitschrift, `book` (Buch) ein Buch oder eine Seite daraus, auch eine Chronik. Was in keinen Untertyp passt, ist einfach ein Dokument. Landkarten sind Bilder (`plan`, Landkarte / Plan). Beides steht in der Datei nicht als eigener Schlüssel, sondern im Typ-Pfad (siehe unten).
- **Dateien pro Typ**: Bild genau eine mit der Rolle `main`, Dokument beliebig viele Seiten (`page`, mit eindeutiger `num`), Audio und Video mit `main`. Hat das Objekt Fundstellen (`found_at`), dürfen Dateien mit der Rolle `thumbnail` oder `screenshot` dabei sein, die es nur begleiten. Die Mindestzahl wird erst geprüft, wenn es den Upload gibt.
- **Felder, die nur zu manchen Typen gehören** (`applies`): `recipient` bei Dokumenten, `faces` und `writing` bei Bildern, `alt` bei Bildern.
- **Verweise statt Texten**: `made_by` (wer es gemacht hat), `made_in` (Ort der Entstehung), `about` (was es zeigt oder erwähnt), `found_at` (wo es zu finden ist), `recipient` (an wen es adressiert ist). Koordinaten stehen am Ort, nicht am Objekt.
- **Ordner**: `parent` am Objekt nennt den Ordner (Art `object`). Ein Ordner kann in Ordnern liegen, aber nicht in sich selbst, auch nicht über andere.
- **Datum**: EDTF (`1963`, `1963-07`, `196X`, `1960/1969`, `1963?`, `1888~` für „um 1888“).

## Typ-Pfad

Der Typ eines Eintrags ist in der Datei ein Pfad aus bis zu drei Teilen, getrennt durch Doppelpunkte: `type: object:image:photo`, `type: place:locality:village`, `type: folder:album`, `type: content:news`, oder nur `type: event`. Ein kürzerer Pfad heißt „irgendeiner dieser Art“ (`content` hat alle Textrollen, `object` ist ein Objekt ohne Angabe der Art). Im Code ist der Pfad aufgeteilt in `type`, `kind` und `subtype` (`core/src/typepath.ts`); das Lesen (`readObject`) und das Schreiben (`setField`) sind die Stellen, die das übersetzen. Dateien in der alten Form (`kind` und `subtype` als eigene Schlüssel) werden weiter gelesen; `npm run migrate-type-path -- <Datenrepo> --write` faltet sie in den Pfad.

Inhalte haben die Typen `news` (Neuigkeit), `article` (Artikel) und `page` (Seite). Der Typ bestimmt die Textrollen (`kind_roles` in `contents.yaml`): Neuigkeit und Seite nur „Text“, Artikel Text, Teaser und Zusammenfassung. Eine Neuigkeit liegt nur im Ordner der Neuigkeiten (`type: folder:news`, enthält Inhalte), und in diesem Ordner liegen nur Neuigkeiten; ein „+“ darin legt `content:news` an.

`published_at` ist der Zeitpunkt, zu dem ein Inhalt im Newsfeed erscheint: ein Zeitpunkt mit Offset (`2026-12-09T20:15:00+01:00`, eingegeben und angezeigt in der Zeit von Europe/Berlin). Beim Anlegen einer Neuigkeit oder eines Artikels steht dort „jetzt"; ein späterer Zeitpunkt plant die Veröffentlichung, der Editor zeigt solche Inhalte als „Geplant". Der Newsfeed zeigt nichts, dessen `published_at` noch nicht erreicht ist. Wann ein Eintrag angelegt oder zuletzt geändert wurde, steht nicht im YAML, sondern in der Git-Historie.

## Personen und Ereignisse: Daten

Eine Person hat `born` und `died` (EDTF, auch ungenau) und dazu `born_in` und `died_in`, je ein Ort. Alle vier sind Werte mit Quellen (siehe Werte).

## Konten

Ein Konto (`account`, Ordner `accounts/`) ist jemand, der sich anmeldet, und keine Entität: Personen legt nur das Team an, und nur solche von Interesse. `name` und `handle` (die Adresse der Seite, `/~/<handle>/`) kommen von `id` und werden im Editor nicht geändert; der Worker `api` legt das Konto an und hält beides aktuell. Zwei gleiche `handle` sind ein Fehler der Prüfung. `person` verbindet das Konto mit einer Person; das setzt nur das Team, und es gibt keine Rechte. Mehrere Konten einer Person sind erlaubt. `other_persons` (intern) merkt sich, mit wem das Konto nichts zu tun hat. Wer ein Bild auf der Foto-Seite hochgeladen hat, steht in `uploaded_by` und darf es dort ändern und löschen; über Urheber:in oder Eigentum sagt das nichts.

Ein einmaliges Ereignis hat `dates`. Beginn und Ende eines Termins sind ein Tag, ein Tag mit Uhrzeit oder, wenn der Tag nicht bekannt ist, ein ungenaues Datum (EDTF: `1728`, `1945-04`, `1888~`); ein Termin kann Quellen haben. Im Kalender stehen nur Termine mit bekanntem Tag. `schedule` (in Worten) gibt es nur bei einem wiederkehrenden Ereignis ohne Regel.

## Namen

Person, Organisation, Ort, Ereignis und Ding haben in `name` eine Liste von Werten: `value`, `kind` (Art), `label` (die eigene Bezeichnung bei `kind: other`), `period` (EDTF), `sources` (Schlüssel aus der Quellenliste) und `note`. Ordner und Konten haben einen einfachen `name`. Die Arten stehen im Katalog `name_kinds` in `contents.yaml`.

- Genannt wird ein Eintrag mit dem obersten heutigen Namen ohne Art, sonst mit dem obersten. Das entscheidet allein `nameOf` in `core/src/values.ts`.
- Heutig ist, was keinen Zeitraum hat oder andauert (`2014/..`). `/` heißt „früher, wann ist unbekannt“.
- Zwei heutige Namen ohne Art sind ein Fehler, außer beide haben eine Quelle: Dann widersprechen sich die Quellen.

Frühere Namen sind keine Relationen. Der Index führt alle weiteren Namen als `names`; Baum, Auswahlfelder und Suche finden einen Eintrag auch über sie. In `entries.sqlite` steht in den Daten eines Eintrags der heutige Name als Text, alle Werte stehen in der Tabelle `statements`.

## Werte

Was sich ändern kann oder umstritten ist, ist wie der Name eine Liste von Werten: `value`, `period`, `sources`, `note`, bei freien Angaben `label`. In `contents.yaml` steht dafür am Feld `values`, mit dem Inhalt (`edtf`, `ref`, `options` oder `text`) und dem, was erlaubt ist: `many` (mehrere zugleich), `period`, `sources`, `function`.

- Person: `born`, `born_in`, `died`, `died_in`, `occupation`, `residence`. Ort: `parent`, `use` (nur Gebäude). Ereignis: `place`, `organizer`. Ding: `place`. Objekt: `date`, `made_by`, `made_in`, `about`, `found_at`, `recipient`. Inhalt: `author`, `about`.
- Heutig ist ein Wert nach derselben Regel wie beim Namen. Wo nur einer zugleich gelten kann, zählt der oberste, und zwei heutige sind nur erlaubt, wenn beide eine Quelle haben.
- `occupation` (Beruf) ist freier Text in der Form der Person (Fischerin), mehrere zugleich sind möglich. Eine Stelle an einer Organisation ist eine Funktion.
- Derselbe Wert zweimal mit demselben Zeitraum ist ein Fehler.
- Wo eine Organisation sitzt, sagt nur das Feld „Sitz“. Die Nutzung als Kneipe oder Geschäft ist keine Relation mehr. Wem ein Ding oder ein Ort gehört, sagt die Relation „Im Besitz von“.
- `transcript` (Abschrift) steht an der einzelnen Datei eines Objekts: was darauf geschrieben ist, buchstabengetreu, je Bereich mit einer Zeile `## Nachricht`. Fließtext läuft durch, `↵` steht, wo im Original eine Zeile endet (`Pa↵cket` mitten im Wort); echte Umbrüche gibt es nur, wo sie etwas bedeuten (Absatz, Anschrift, Stempel). Suche und Hübschen lesen ohne `↵`. `[?]` steht hinter einem unsicheren Wort (`[?Haus]`: eine andere Lesung hat „Haus“), `[...]` für Unlesbares. `model` sagt, welches Modell gelesen hat (ohne: von Hand geschrieben), `checked`, wann und von wem der Text mit dem Bild verglichen wurde. Bis dahin heißt er „ungeprüft“. In `entries.sqlite` steht er vorerst nicht. Im Datenrepository liegt der Text als eigene Datei neben dem Eintrag (`<id>.<erste 12 Zeichen des sha256 der Datei>.txt`), im Eintrag steht dafür `digest`; Editor und Prüfung sehen den Eintrag immer mit Text (`core/src/transcript-files.ts`).
- `faces` (Gesichter, nur Bilder) sagt, ob Gesichter so deutlich zu sehen sind, dass jemand sie benennen könnte. Hübschen schlägt es vor, nur dass es sie gibt, nie wer es ist; ohne das Feld hat noch niemand nachgesehen, `false` heißt: nachgesehen, keine da. „Gesichter markieren“ bietet das Formular nur an, wenn es Gesichter gibt (`true`) oder schon jemand benannt ist. Im Formular steht das Feld nicht: Man berichtigt es in der Liste von Hübschen oder im Chat („Da sind Gesichter“).
- `writing` (Schrift, nur Bilder) sagt ebenso, ob etwas darauf geschrieben steht, das sich abzuschreiben lohnt (Rückseite, Tafel, Plakat, Grabstein; kein Nummernschild, kein Datum der Kamera). „Abschreiben“ steht bei Bildern nur, wenn es Schrift gibt (`true`), also erst, nachdem Hübschen gelaufen ist, bei Dokumenten immer. Berichtigt wird es wie `faces`.
- `about` eines Objekts (Zeigt/Erwähnt) sagt, wen und was ein Bild zeigt oder ein Dokument und eine Aufnahme erwähnt: Einträge aller Arten, oder ein Name ohne Eintrag (`other` mit `label`). Nur bei Bildern gibt es außerdem `unknown` und `at`, die Stelle im Bild: Mitte (`x`, `y`) und Größe (`w`, `h`) als Anteil der Breite und Höhe. Reihe und Reihenfolge folgen daraus und werden nicht gespeichert. Personen auf Bildern markieren und benennen nur Menschen, nie ein Programm; Gebäude und Dinge schlägt Hübschen vor. In `entries.sqlite` stehen keine Personen, die ein Bild oder Film zeigt, und keine Namen ohne Eintrag.
- `found_at` (Fundstellen) sagt, wo ein Objekt außer bei uns zu finden ist: `value` (Person, Organisation oder Ort, oder `other` mit `label`), `original` (das Original ist dort), `note` (Signatur, Karton) und `uri`.
- `parent` von Ereignissen und Ordnern und `uploaded_by` eines Objekts bleiben einfache Verweise.

In `entries.sqlite` stehen in den Daten eines Eintrags nur die heutigen Werte als einfache Texte, alle Werte in `statements`. `refs` sagt in `current`, ob ein Verweis heute gilt. Alles dazu entscheidet `core/src/values.ts`.

## Wortformen

Beschriftungen wie Veranstalter:in richten sich nach dem, was im Feld steht (`forms` am Feld in `contents.yaml`): bei Personen nach dem Geschlecht, bei Organisationen nach dem Wort im Namen, das sagt, was sie sind (Stadt: Veranstalterin, Verein: Veranstalter; die Wörter stehen in `core/src/forms.ts`). Ohne Eintrag, bei unbekannter Form und bei verschiedenen Formen bleibt die neutrale. Dieselbe Regel gilt für die Bezeichnungen der Relationen.

## Weitere Angaben

Was kein eigenes Feld hat, steht bei Person, Organisation, Ort, Ereignis und Ding in `other`: je Angabe `label` (die Bezeichnung, etwa Konfession), `value` (Text), `period`, `sources` und `note`. Dieselbe Bezeichnung darf mehrfach vorkommen (die Einwohnerzahl in mehreren Jahren), dieselbe Angabe mit demselben Zeitraum nicht. In `entries.sqlite` steht jede Angabe in `statements` mit dem Feld `other` und der Bezeichnung als `label`. Verbindungen zu anderen Einträgen sind Relationen.

„Klären“ zeigt alle freien Bezeichnungen (Namen, Relationen, weitere Angaben) und freien Typen (Orte, Nutzungen) mit Anzahl und Einträgen, ohne Aktionen: Vereinheitlicht oder ins Schema übernommen wird außerhalb des Editors (`freeTextsIn` in `app/src/logic.ts`).

## Quellen

Dieselben Arten haben `sources`: je Quelle ein kurzer Schlüssel mit `entry` (ein Inhalt oder Objekt) oder `text` (freier Text) und `note` (etwa die Seite). Namen, Werte und Relationen verweisen mit dem Schlüssel darauf. Worauf nichts verweist, das gilt für den ganzen Eintrag.

## Relationen

Person, Organisation, Ort, Ereignis und Ding haben ein Feld `relations`: eine Liste von Relationen zu anderen Einträgen. Eine Relation hat eine von wenigen allgemeinen Arten (`kind`) und eine genaue Bezeichnung (`name`):

| Art | Von | Zu | Bekannte Bezeichnungen |
|---|---|---|---|
| Funktion (`function`) | Person, Organisation | Organisation | Bürgermeister:in, Stellvertretende:r Bürgermeister:in, Samtgemeindebürgermeister:in, Stadträt:in, Vorsitzende:r, 2. Vorsitzende:r, Schützenkönig:in, Lehrer:in, Mitarbeiter:in |
| Mitglied (`member`) | Person, Organisation | Organisation | Ehrenmitglied, Fördermitglied (optional) |
| Beziehung (`relationship`) | Person | Person | Elternteil, Kind, Ehepartner:in, Geschwister, Pat:in, Patenkind |
| Teilnahme (`participation`) | Person, Organisation | Ereignis | Teilnehmer:in, Redner:in, Musik |
| Entstehung (`origin`) | Organisation, Ort, Ding | Person, Organisation | Gegründet von, Gebaut von, Hergestellt von, Gestiftet von |
| Besitz (`possession`) | Ort, Ding | Person, Organisation | Im Besitz von |
| Bezug (`reference`) | Ort, Ding | alles | Zeigt, Erinnert an, Benannt nach, Gewidmet |
| Frei (`other`) | alles | alles | eigener Text |

Der Katalog steht in `relation_kinds` in `contents.yaml`. Eine bekannte Bezeichnung ist mit ihrem Schlüssel gespeichert (`name: mayor`) und liest sich in der Form der Person (Bürgermeisterin); jede andere ist ein eigener Text (`name: Samtgemeindebürgermeister`). Wer „Vorsitzender“ oder „Mutter“ tippt, bekommt die bekannte Bezeichnung (`relationName` in `core/src/relations.ts`).

- `with`: das Gegenüber, immer nötig.
- `period`: der Zeitraum als EDTF: ein Datum (`1923`, `197X`, `1923?`) oder ein Intervall (`2005/2012`; `2022/..` für „seit“, dauert an; `1923/` für „1923–?“, das Ende ist unbekannt; `/1970` für „bis“). Das Ende darf nicht vor dem Anfang liegen, und es gibt nur Tage, die der Monat hat.
- `sources`: Schlüssel aus der Quellenliste des Eintrags; `note`: eine Anmerkung.

Eine Relation wird einmal eingetragen und erscheint an beiden Einträgen (`seenRelations`). Am anderen Eintrag steht, wie sie von dort heißt: die Gegenbezeichnung (`inverse`: Mutter von Karl, Sohn von Anna), eigene Worte (`other_side`: Gegründet von Anna, Gründerin von Schützengilde), sonst „Bezeichnung: Name“ (Bürgermeister: Matthias Köhler). Eine Bezeichnung mit `inverse` kann an jeder Seite stehen; wer sie an beiden einträgt, bekommt die Warnung „doppelt gespeichert“.

Der Index kennt zu jedem Eintrag, wo er erscheint (`relates`), und die eigenen Bezeichnungen (`relation_names`), die das Formular wieder anbietet. Beim Zusammenführen ziehen `with` und die Quellen mit, beim Löschen fallen die Relationen weg, die den Eintrag als Gegenüber haben. Eine neue Art oder Bezeichnung ist eine Zeile im Katalog, danach `npm run generate` in `core`.

### Sitz und Wohnort

Der Sitz einer Organisation (`seat`) und der Wohnort einer Person (`residence`) sind keine Relationen, sondern Werte mit Zeitraum und Quellen: ein Ort der Datenbank (auch ein Gebäude) oder eine Adresse als Text (`value: other` mit `label`). Ein ausgewählter Ort zeigt, wer dort seinen Sitz hat oder wohnt: „Einwohner:in“ am Ort, „Bewohner:in“ am Gebäude. Ein Umzug sind zwei Werte („bis 1980 im Gebäude A“, „seit 1980 im Gebäude B“). Die Stadt Schnackenburg ist zweimal da, als Ort (mit Ortsteilen, Teil der Samtgemeinde) und als Organisation (mit Bürgermeister:in und Stadtrat), deren Sitz der Ort ist.

## Funktion am Verweis

Ein Inhalt kann eine Person in einer Funktion nennen („Christian Järnecke, Samtgemeindebürgermeister"). Sie steht am Verweis selbst, in `author` oder `about`: `- value: <id>` mit `as: { kind: function, with: <id>, name: Samtgemeindebürgermeister }` (Art, Gegenüber und Bezeichnung, wie sie in den Relationen der Person stehen). Beim Auswählen bietet das Feld jede Person zusätzlich mit jeder ihrer Relationen zu einer Organisation oder einem Ort an. Gelesen wird die Relation an der Person: Änderungen daran gelten überall. Fehlt sie (gelöscht oder geändert), liest sich die Funktion aus den gespeicherten Teilen.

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
| `origin` (eingebettete Entität) | `made_by` und `made_in` (Verweise) |
| `subjects` | `about` |
| `original.holder` | `found_at` mit `original: true` |
| `owner` | entfallen; `uploaded_by` sagt, wer hochgeladen hat |
| `recipient` (Text) | Verweis oder Name ohne Eintrag |
| Entitätstyp `business` | `organization` |
| Entitätstyp `building` | Ort mit Typ „Gebäude“ |

## Gendern

Die Bezeichnungen der Relationen sind neutral mit Doppelpunkt (Bürgermeister:in, Vorsitzende:r); wo es keine neutrale Form gibt, ist es ein Wort (Mitglied). Eine Person hat ein optionales Feld `gender` (`female`, `male`, `diverse`). Bei weiblich und männlich zeigen die Relationen dieser Person die passende Form (`forms` an der Bezeichnung: Bürgermeisterin, Bürgermeister), sonst die neutrale, auch bei divers. Ein früheres Geschlecht wird nicht festgehalten. Das Feld ändert nichts an den Daten der Relationen selbst.
