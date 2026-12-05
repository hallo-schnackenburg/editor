# Entwurf: einheitliches Layout aller Einträge

Stand: umgesetzt (Core, App, Worker, Migration der Entwicklungsdaten). Maßgeblich ist `modell.md`; dieser Entwurf bleibt als Begründung.

## Grundsatz

Eine Datei ist ein Record mit einer ID. Der Pfad ist reiner Speicherort und hat keine Bedeutung. Alles, was Ordnung und Darstellung betrifft, steht in Feldern.

## ID und Datei

- **ID**: bei allen Einträgen eine ULID in Kleinbuchstaben, einmal beim Anlegen erzeugt, nie geändert. Keine lesbaren IDs, keine Pfad-IDs.
- **Datei**: `<Klassenordner>/<vorletztes Zeichen>/<letztes Zeichen>/<id>.yaml`, also `entities/k/3/01k….yaml`. Die letzten Zeichen einer ULID sind zufällig und gleich verteilt.
- **Zwei Ebenen mit je einem Zeichen**: jede Ebene hat höchstens 32 Ordner, der Blattordner enthält etwa N/1024 Dateien. Ein Ordner mit den letzten zwei Zeichen hätte 1024 Unterordner, und GitHub zeigt nur die ersten 1000 eines Ordners.
- **Klassenordner** bleiben: `entities/`, `contents/`, `objects/`, `folders/`. Der Pfad ergibt sich aus Klasse und ID.
- **Kein Slug** in Datei oder ID, weder in der Datenbank noch im Pfad.

## Hierarchie

- **`parent`** (eine ID) steht am Kind, nie am Elternteil. Jeder Eintrag hat höchstens einen Elternteil, beliebig tief. Ohne `parent` liegt er auf der obersten Ebene, wie in einem Dateisystem.
- **Ordner** (Typ `folder`) sind eigene Einträge: Name, Untertyp (Album, Sammlung), Beschreibung, Notiz, `parent`. `of` legt fest, was ein Ordner enthält: Inhalte, Objekte, Personen, Organisationen, Ereignisse oder Dinge. Ordner verschiedener Arten mischen sich nie. Einen Eintrag legt man in einen Ordner der passenden Art.
- **Orte** bilden ihren eigenen Baum über `parent` (Ort, Straße, Platz, Gebäude, Gewässer, Brücke/Fähre, mit den Regeln der Arten; der Rang eines Ortes — Stadt, Gemeinde, Samtgemeinde, Flecken, Dorf, Weiler, Ortsteil, Landkreis, Bundesland — ist sein Untertyp) und liegen nicht in Ordnern.
- **Zyklen** sind ausgeschlossen: ein Eintrag liegt nicht in sich selbst und nicht in einem seiner Nachfahren.
- **Ziehen im Baum** ändert nur `parent`.
- **Zugehörigkeit steht nur am Kind.** Der Elternteil führt keine Liste seiner Kinder, und es gibt keine handgepflegte Verzeichnisdatei. Die Kinder eines Ordners leitet der Index aus `parent` ab. Das vermeidet zwei Quellen der Wahrheit und Merge-Konflikte.
- **Reihenfolge**: alphabetisch nach Titel. Falls später nötig, eine optionale Liste `order: [id, …]` am Elternteil, die nur die Anzeige festlegt: genannte Einträge zuerst in dieser Reihenfolge, der Rest alphabetisch, unbekannte IDs werden ignoriert.

## Darstellung

- URLs und Slugs gehören dem View Builder. Er erzeugt sie aus Titel und ID und legt sie nicht in den Daten ab.
- Damit eine Adresse stabil bleibt, wenn sich der Titel ändert, ist die ID Teil der Adresse und der Titelteil nur Dekoration. Alte Adressen der WordPress-Seite stehen in einer Weiterleitungstabelle des View Builders.

## SQLite

Die Datenbank wird aus den Records erzeugt und ist nicht die Quelle.

- `entries(id, class, type, title, data)`
- `entry_parent(entry, parent)`
- `refs(from_id, field, to_id, position)`, aus den `ref:`-Feldern des Modells
- `tags(entry, tag)`, `texts(entry, role, markdown)`
- Volltextsuche über FTS5, Bäume über `WITH RECURSIVE`

## Umstellung

Es gibt keine Produktivdaten. Die Entwicklungsdaten werden einmalig neu erzeugt.

- Das Extraktionsskript, die Demodaten, die Tests und die Schemaprüfung auf neue IDs und das neue Layout umstellen.
- Die App identifiziert Einträge über die ID statt über den Pfad (Auswahl, Entwurf, Speichern, Prüfung).
- Das Verschieben im Baum ändert nur `parent`.

## Log (rechte Spalte)

Eine schmale, ein- und ausklappbare Spalte rechts neben dem Arbeitsbereich (Zustand im LAYOUT-localStorage, `log_open`). Einträge mit Stufe `[info]`, `[warn]`, `[critical]`, Quelle und Zeit, neueste oben, höchstens 500 je Sitzung. Geschrieben wird von Auto (Ein/Aus, jede Frage mit den offenen Feldern, jedes eingetragene Feld mit Wert und Quelle, angelegte Orte, Hintergrundläufe, Treffer der Karte und warum einer gewählt wurde oder keiner, fehlgeschlagene Anfragen) und vom Workspace (Fehlermeldungen). Der Chat-Verlauf des Assistenten (`ws.log`) ist etwas anderes; das Log der Spalte heißt `ws.journal`.

Auto-Läufe: Eine Anfrage gilt erst nach erfolgreicher Antwort als gestellt; bei 429 wird einmal wiederholt. Der Worker meldet `notes` (deutsch, eine Zeile je Hinweis). Für Orte kommt `parent` nie vom Modell.

## Auto für Orte: Pipeline

Ein Lauf: (1) Karte (Nominatim, `extratags`): ein Objekt wird gewählt (nur `place`-Treffer, wenn es welche gibt; Treffer mit genau dem Namen vor allen anderen; Abstand zum Bezugspunkt, sonst klar nächster zu Schnackenburg; Gleichstand nach `osm_id`). (2) Wikidata zu diesem Objekt (`wikidata`-Tag): Kette nach oben über P131 (nur Aussagen ohne Enddatum), Rang aus den Typ-Labels (Land, Landkreis, Amt, Samtgemeinde/Verbandsgemeinde, Stadt, Flecken, Gemeinde, Ortsteil, Dorf, Weiler), PLZ (P281, nur eindeutig), deutscher Wikipedia-Artikel. Die Kette aus Wikidata geht der Adresse der Karte vor; bei Abweichung steht beides im Log. (3) Das Objekt liefert auch Lage, PLZ und Link, damit alles vom selben Objekt stammt. (4) Das Modell schreibt die Beschreibung nur aus dem Wikipedia-Auszug, wenn es einen gibt. Alle GETs laufen über den Cache des Edge (30 Tage). `GET /assist` nennt die Version des Workers; die App warnt (Log, öffnet sich) wenn sie älter ist als nötig.

## Speichern

Ein Formular endet mit „Speichern“ (ein Commit in der Fassung) oder „Verwerfen“. „Verwerfen“ ist immer aktiv und schließt das Formular (mit Änderungen nimmt es sie zurück, ohne schließt es nur); „Speichern“ ist nur bei Änderungen aktiv; Return im Textfeld wirkt wie „Speichern“, ohne Änderungen wie „Verwerfen“. Wer den Eintrag mit ungespeicherten Änderungen verlässt, bekommt „Speichern / Verwerfen / Abbrechen“. Ein neuer Eintrag mit Änderungen, aber ohne Namen, erhält „Neu: <Typ> <n>“. Was Auto anlegt oder im Hintergrund vervollständigt, wird nach dem Lauf in einem Commit gespeichert (nicht der offene Eintrag). Im Baum gibt es keinen Punkt für „ungespeichert“; von Auto angelegte Orte haben einen dezent gelben Hintergrund, bis sie geöffnet wurden.

## Zurück und Vor

Zwei Pfeile (‹ ›) vor der Suche über dem Baum rufen `history.back()` und `history.forward()` auf. Jeder Schritt trägt seine Nummer im `history.state`; daraus ergibt sich, ob es zurück oder vor weitergeht (sonst ausgegraut). Nach einem Neuladen ist „Vor“ ausgegraut, weil der Browser die Länge des Verlaufs nicht nennt. Ungespeicherte Änderungen fragen wie beim Wechsel des Eintrags.
