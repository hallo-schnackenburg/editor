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
- **Orte** bilden ihren eigenen Baum über `parent` (Ortsteil, Straße, Platz, Gebäude, mit den Regeln der Arten) und liegen nicht in Ordnern.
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
