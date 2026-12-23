# Einrichtung: Fassungen, Webhook, Prüfung

Eine Fassung ist ein Branch `submission/<login>/<name>` mit einem Pull Request. Der Editor legt beides beim ersten
Speichern an (der PR als Entwurf). Übernommen wird per Squash-Merge nach `main`. Wer das darf, entscheidet GitHub.

## 1. GitHub App (je dev, production)

**Repository-Rechte** (Settings der App → Permissions & events):

| Recht | Zugriff | wofür |
|---|---|---|
| Contents | Read & write | Einträge lesen und speichern, Branch anlegen und nach dem Übernehmen löschen |
| Pull requests | Read & write | Fassungen anlegen, einreichen, übernehmen, verwerfen, kommentieren |
| Checks | Read-only | Stand der automatischen Prüfung anzeigen |
| Issues | Read-only | nur damit das Ereignis „Issue comment“ wählbar ist (Kommentare an einem PR) |
| Metadata | Read-only | (immer) |

Nach einer Änderung der Rechte muss jede Person die App neu bestätigen (GitHub zeigt es beim nächsten Anmelden).

**Webhook** (gleiche Seite, „Webhook“): *Active*, `Webhook secret` = ein langer Zufallswert (`openssl rand -hex 32`),
dazu unter „Subscribe to events“: Pull request, Push, Issue comment, Pull request review comment, Check run, Check suite.

| Umgebung | Webhook URL |
|---|---|
| dev | `https://<tunnel>/hook/github` (der Tunnel zeigt auf den Worker des Editors, Port 8788) |
| production | `https://editor.schnackenburg.de/api/hook/github` |

Derselbe Wert kommt als `WEBHOOK_SECRET` in `server/.secrets/<umgebung>` (Vorlage: `server/.secrets/example`). Den Webhook nimmt der Worker des Editors an (`editor/server`).
Hochgeladen wird mit `bin/infra apply --env dev` (bzw. `production`) im Ordner `infra`: Es lädt hoch, was dem Worker fehlt.

Ohne Webhook funktioniert alles, die Oberfläche fragt dann nur einmal pro Minute nach (der Punkt oben rechts ist grau).

## 2. Prüfung in den Datenrepos

`templates/validate.yml` nach `.github/workflows/validate.yml` kopieren, in `database-production` und
`database-dev` (nur einmal: die Vorlage ruft den Workflow aus dem Editor-Repo auf, `.github/workflows/validate.yml`
dort; was geprüft und gebaut wird, ändert sich also an einer Stelle). Die Prüfung läuft bei jedem Pull Request und prüft
jeden Eintrag und die Verweise der Einträge untereinander (`npm run validate-repo -- <Ordner>` im Editor-Repo macht
dasselbe lokal). Bei jedem Push auf `main` erzeugt sie zusätzlich den Index und den Kalender (siehe unten).

Die Prüfung kennt zwei Stufen. Fehler (ungültiges YAML, doppelte IDs, Verweise ins Leere, falscher Pfad) lassen die Prüfung
scheitern und verhindern die Artifacts. Was nur unvollständig ist (Seite ohne Nummer, externer Speicher
ohne Ort), erscheint als Warnung am Eintrag; die Prüfung bleibt grün, die Artifacts werden erzeugt, gespeichert wird immer.

Der Job der Vorlage heißt `validate`, die Prüfungen daher `validate / validate / validate` und `validate / validate / artifacts`.

In der Vorlage und im Workflow steht `hallo-schnackenburg/editor` als Repo des Editors; anpassen, falls es anders heißt.
Ist das Editor-Repo privat, muss es unter Settings → Actions → General → Access Zugriff aus anderen Repos erlauben.

## 3. `main` schützen

Repository → Settings → Rules → Rulesets (oder Branches → Branch protection rule) für `main`:

- *Require a pull request before merging* (keine Freigaben nötig, es gibt keine Rollen)
- *Require status checks to pass*: `validate / validate / validate`
- *Block force pushes*

Damit kann niemand am Editor vorbei Ungültiges nach `main` bringen, und „Übernehmen“ klappt erst, wenn die Prüfung
grün ist.

## 4. Chat

Der Chat unter dem Formular fragt über den Worker (`POST /chat`) die Anthropic-API. Den Schlüssel gibt es in der Anthropic-Console;
er kommt als `ANTHROPIC_API_KEY` in `server/.secrets/<umgebung>` (Vorlage: `server/.secrets/example`, Hochladen wie oben). Das Modell ist
`claude-haiku-5-5`; mit der Variable `MODEL` im Worker lässt es sich ändern. **Dort ein Ausgaben-Limit setzen**: ein Limit pro Person
gibt es noch nicht. Ohne Schlüssel antwortet der Worker mit einem Hinweis, der Rest des Editors funktioniert.

Der Chat kann die ganze App bedienen: suchen und Einträge lesen, Einträge öffnen, anlegen und ändern, Fassungen anderer ansehen,
lesen, annehmen, verwerfen und kommentieren. Die KI führt dabei nichts selbst aus:

- Suchen, Lesen und Öffnen passiert sofort (die KI fragt dafür bis zu 8-mal nach; der Worker merkt sich nichts dazwischen).
- Änderungen an Einträgen stehen wie getippte im Formular und werden mit „Speichern“ gespeichert.
- Was schwer zurückzunehmen ist oder andere sehen (Speichern, Löschen, Umbenennen, Verschieben, Einreichen, Annehmen, Verwerfen,
  Kommentieren, Änderung zurücknehmen), bereitet sie nur vor: im Chat erscheint eine Frage mit Knopf, und erst der Klick führt es aus.
  Es gelten die Regeln der Oberfläche (eine Fassung mit fehlgeschlagener Prüfung lässt sich auch hier nicht annehmen).

Im Demo (`npm run local:fake`) antwortet eine Attrappe, die „Beschreibung: …“, „öffne …“, „speichern“, „einreichen“ und „löschen“ kennt.

## 5. Lokal

Alle Apps zusammen startet `bin/infra local` (Repo `infra`), der Editor ist dann unter `http://editor.schnackenburg.localhost`. Die GitHub App `schnackenburg-editor-dev` braucht dafür die Callback URL `http://editor.schnackenburg.localhost/api/auth/callback`. Einzeln, ohne Namen und damit ohne Anmeldung:

```
npm run local:server  # Terminal 1: Worker des Editors (editor/server) auf Port 8788
npm run local:api     # Terminal 2: Worker api (editor/api) auf Port 8789
npm run local          # Terminal 3: die App auf Port 5174
npm run local:fake     # ohne GitHub: Beispieldaten im Speicher, bernd hat eine eingereichte Fassung
```

Der alte Branch `edit/<login>` aus der ersten Version wird nicht mehr benutzt und kann gelöscht werden.

## Artifacts

Der Workflow hat einen zweiten Job `artifacts`. Er läuft nach jedem Push auf `main`, nachdem die Prüfung grün war, und jede Nacht. Er macht aus den Einträgen vier Dateien: `index.json` (eine Zeile pro Datei), `entries.ndjson.gz` (die Texte aller Einträge, gepackt; der Editor lädt sie einmal beim ersten Start) und `calendar.json` (alle Termine der Ereignisse vom 1. Januar des laufenden Jahres bis zum Ende des Jahres danach, für die Website) und `entries.sqlite` (SQLite-Datenbank mit Einträgen, Verweisen, Schlagwörtern, Texten, Dateien und Volltextsuche, für Clients, die das ganze Archiv befragen, etwa den Archivbrowser; ohne interne Felder). Sie liegen als einziger Commit auf dem Branch `artifacts` des Datenrepos (wird jedes Mal ersetzt). Der Job braucht nur das mitgelieferte Token (`contents: write`). Ist `main` durch Branch-Schutz gesperrt, gilt das nicht für den Branch `artifacts`; ein Schutz darauf wäre zu lassen.

Das Datenrepo hat keinen Zeitplan: Der Lauf startet bei einem Push auf den Basis-Branch oder von Hand (`gh workflow run validate.yml -R hallo-schnackenburg/database-dev`, `workflow_dispatch` in `templates/validate.yml`), zum Beispiel nach einer Änderung des Datenbankschemas. Den alten Branch `index` kann man löschen, sobald `artifacts` einmal erzeugt wurde.

## Kalender

Der Kalender ist ein Client von `calendar.json` (siehe unten): das Repo `calendar` (Ruby, wie `news`) baut daraus eine Seite für das Telefon (alle kommenden Termine nach Monat, das Programm eines Termins darunter) und den Feed `kalender.ics`. Er liegt auf Cloudflare Pages im Projekt `schnackenburg-calendar` (`npx wrangler pages project create schnackenburg-calendar --production-branch main`), mit denselben Branch-Regeln wie die Neuigkeiten: `database-production` → `main`, `database-dev` → `dev`, ein Pull Request → `pr-<Nummer>-<dev|production>`. Nur die Seite aus den Produktionsdaten ist für Suchmaschinen offen, alles andere ist gesperrt (geheim ist es nicht). Der Link zur Vorschau steht als Kommentar im Pull Request; ändert der Pull Request nichts an `calendar.json`, gibt es keine Vorschau. Vorschauen bleiben im Projekt liegen; alte lassen sich im Dashboard unter *Workers & Pages → schnackenburg-calendar → Deployments* löschen.

Die Liste ist am Tag des Builds abgeschnitten. Deshalb baut `calendar` zusätzlich jede Nacht neu (`schedule` in seinem `build.yml`): aus dem Datenrepo, das in der Repository-Variable `SCHEDULE_SOURCE` steht (Settings → Secrets and variables → Actions → Variables). Ist sie nicht gesetzt, gilt `database-production`; solange dieses Repo nicht benutzt wird, schlägt der Nacht-Lauf deshalb jede Nacht fehl, absichtlich, damit es nicht vergessen wird. Secrets: `CLOUDFLARE_API_TOKEN` und `CLOUDFLARE_ACCOUNT_ID` (Token mit *Account · Cloudflare Pages · Edit*) sowie `DISPATCH_APP_ID` und `DISPATCH_APP_PRIVATE_KEY` für den Kommentar, jeweils als Organisations-Secrets für das Repo freigegeben.

## Archivbrowser

`browser/` ist eine reine Leseanwendung (Svelte 5, `@sqlite.org/sqlite-wasm`): Suche, Filter (Sammlung, Zeit, Ort, Person), Trefferliste mit Vorschaubildern, Detailansicht mit Lightbox. Der Zustand steht in der Adresse. Sie lädt `entries.sqlite` einmal ganz (der Browser behält die Datei im Cache) und fragt sie lokal ab.

- Entwicklung: `DB_FILE=<Pfad zu entries.sqlite> npm run local:browser` (die Datei erzeugt `npm run build-sqlite --workspace @editor/core -- <Datenrepo> <Ausgabe>`); Bilder kommen von `VITE_FILES_BASE` (Standard `/files/`, davor wird der Pfad aus `files` gehängt).
- Bauen: `npm run build:browser`; `entries.sqlite` (Branch `artifacts` des Datenrepos) wird neben `index.html` ausgeliefert, App und Datenbank liegen so unter derselben Adresse (Cloudflare Pages).

### Archivbrowser veröffentlichen

Der Workflow hat zwei Jobs dafür, mit denselben Secrets wie die Kalender-Vorschau (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`):

- `browser`: nur im Repo `database-production`, nach jedem Lauf von `artifacts` (Push auf `main` und nachts). Baut den Browser, legt `entries.sqlite` vom Branch `artifacts` daneben und veröffentlicht ihn als Branch `main` des Pages-Projekts `schnackenburg-archiv` (`schnackenburg-archiv.pages.dev`).
- `browser-preview`: bei Pull Requests, die Einträge ändern, in jedem Datenrepo. Erzeugt die Datenbank aus dem Stand des Pull Requests und veröffentlicht sie unter `archiv-<Nummer>-<Repo>.schnackenburg-archiv.pages.dev` (für Suchmaschinen gesperrt). Der Link steht als Kommentar im Pull Request.

Die Bilder kommen aus dem öffentlichen Bucket: die Variable `FILES_BASE` des Datenrepos (Settings → Secrets and variables → Actions → Variables), sonst `https://schnackenburg-database-production.nbg1.your-objectstorage.com/`.

## Clients: the GitHub App and the builds they get

A client (consumer) is made from an artifact of the branch `artifacts` of a data repository (`news.json`, `calendar.json`). It lives in a repository of its own and has a workflow `build.yml` with the inputs `source` (the data repository) and `ref` (`main` or `pr/<number>`). `consumers.yaml` in this repository lists the clients and what each reads.

The job `artifacts` (.github/workflows/validate.yml) compares the new artifacts with those of the branch `artifacts` (without the time they were made) and starts the workflow of every client that reads one that changed. It runs on every push to the base branch and when started by hand (`gh workflow run validate.yml -R <owner>/<repository>`); there is no schedule. The clients that depend on the time build themselves on a schedule of their own (`news` hourly, `calendar` and `website` every night).

The start needs a token for the client repositories. It is made for each run by the GitHub App "Build and Deployment Dispatch" (owner: the organization; webhook off; repository permissions Actions and Pull requests: read and write, Metadata: read-only; installed on the data repositories and the clients; "Only on this account"). Its App ID and private key are the organization secrets `DISPATCH_APP_ID` and `DISPATCH_APP_PRIVATE_KEY` (visible to the same repositories). Without the secret the job only skips the start.

A new client: its repository with `.github/workflows/build.yml` (`on: workflow_dispatch` with `source` and `ref`), the App installed on it, an entry in `consumers.yaml`. The data repositories take their trigger from `templates/validate.yml` (push, pull request, by hand): copy it again when it changed.

## Workflow der Datenrepos aktuell halten

`.github/workflows/validate.yml` der Datenrepos ist eine Kopie von `templates/validate.yml` (Trigger, Berechtigungen und Concurrency müssen im aufrufenden Workflow stehen; die Jobs kommen per `@main` aus dem Editor). Der Workflow `sync-templates.yml` im Editor schreibt die Vorlage bei jeder Änderung in die Datenrepos aus `data-repos.yaml`: mit `mode: push` direkt in den Standard-Branch, mit `mode: pr` auf den Branch `sync/validate-yml` und als Pull Request (für `database-production`, dessen `main` geschützt ist; die App bekommt dort keine Ausnahme von den Regeln). Ist die Datei schon gleich, passiert nichts. Neue Datenrepos trägst du in `data-repos.yaml` ein.

Einmalig: eine zweite GitHub App (Organisation → Settings → Developer settings → GitHub Apps), "Actions Sync" (der Name "Template Sync" war vergeben), ohne Webhook, mit den Repository-Rechten Contents, Workflows und Pull requests (je read and write), installiert auf den Datenrepos. Sie ist getrennt von der App "Build and Deployment Dispatch", deren Schlüssel auch die Clients bekommen: so kann kein Client in die Datenrepos schreiben. Erzeuge einen privaten Schlüssel und lege App ID und Schlüssel als Repository-Secrets `ACTIONS_SYNC_APP_ID` und `ACTIONS_SYNC_APP_PRIVATE_KEY` im Repo `editor` an (nicht als Org-Secrets).

## Website

Die Website (Repo `website`, Ruby) ist ein Client wie `news` und `calendar`, liest aber den ganzen Datenbestand und nicht nur eine Datei: `build.yml` holt sich die Daten per `git clone` aus dem Datenrepo (`ref=main`: Branch `main`; `ref=pr/<Nr>`: Kopf des Pull Requests über `pull/<Nr>/head`) und `calendar.json` aus dem Branch `artifacts` bzw. `previews`. Gestartet wird sie, wenn sich `index.json` (ändert sich bei jeder Änderung an einer Datei, ohne den Commit, aus dem sie gemacht wurde) oder `calendar.json` ändert, bei Pull Requests vom Job `previews`, und jede Nacht (die Termine sind am Tag des Builds abgeschnitten; Quelle wie beim Kalender: `SCHEDULE_SOURCE`, sonst `database-production`, und bis dahin schlägt der Nacht-Lauf absichtlich fehl).

Einmalig: das Pages-Projekt (`npx wrangler pages project create schnackenburg-website-production --production-branch main` (und `schnackenburg-website-dev` für dev`), im Repo `website` die Variable `FILES_BASE_URL` (öffentliche Adresse des Buckets, `https://<Bucket>.<Endpunkt>`), optional `BASE_URL` (die Adresse der Seite, solange es nicht schnackenburg.de ist), die vier Secrets für das Repo freigeben (Cloudflare und `DISPATCH_…`) und die App für `website` installieren. Vorschauen und alles außer den Produktionsdaten sind für Suchmaschinen gesperrt (`NOINDEX`).

Die Foto-Seite (Repo `photos`, Ruby, Pages-Projekt `schnackenburg-photos-production`) ist ein Client wie die Website und lesen `index.json`. `photos` zeigt Alben und ihre Bilder: ein Album ist ein Ordner von Objekten mit dem Untertyp Album (frei stehend oder im persönlichen Ordner einer Person, Untertyp „Persönlicher Ordner", mit Besitzer:in); alles in einem Album ist öffentlich, Bilder außerhalb von Alben nicht. Urheber:in eines Bildes ist `origin.by`, sonst der Besitzer des Albums oder des Ordners darüber; die Lizenz ist optional (ohne: alle Rechte vorbehalten). Jede Person mit `handle` hat dort eine eigene Seite (`/~/<handle>/`) mit ihren Bildern. Einrichtung wie bei der Website: Pages-Projekt anlegen, `FILES_BASE_URL` und die Secrets im jeweiligen Repo (oder in der Organisation) setzen, die App für `photos` installieren. Eine Nacht-Ausführung gibt es nicht.

### Vorschau pro Pull Request

Der Job `previews` (validate.yml) baut für einen Pull Request des Datenrepos die Artefakte und die seines Basisbranches und startet die Clients, die ein abweichendes Artefakt lesen, mit `ref` `pr/<Nummer>`. Die Artefakte des Pull Requests (`calendar.json`, `news.json`) liegen auf dem Branch `previews` (`pr/<Nummer>/`); `index.json` wird nur für den Vergleich gebaut und nicht abgelegt, getrennt von `artifacts`; `previews-cleanup` entfernt sie, wenn der Pull Request geschlossen wird (dafür muss `closed` unter `pull_request` in der validate.yml des Datenrepos stehen, siehe templates/validate.yml). Der Client deployt auf einen eigenen Branch-Alias und schreibt die Adresse als Kommentar in den Pull Request. Ändert ein Pull Request nichts an dem, was ein Client liest, gibt es keine Vorschau.

## id

Anmeldung für alle Seiten (Repo `id`, Worker + D1). Pro Umgebung (`dev` → `id.dev.schnackenburg.de`, `production` → `id.schnackenburg.de`), einmalig:

1. Datenbank: `npx wrangler d1 create schnackenburg-id-<umgebung>`; die ausgegebene `database_id` in `wrangler.toml` unter `[[env.<umgebung>.d1_databases]]` eintragen.
2. Schlüssel: `npm run generate-key`; die Ausgabe (JSON) als Secret: `npx wrangler secret put JWT_PRIVATE_KEY --env <umgebung>`. Pro Umgebung ein eigener Schlüssel.
3. Brevo: API-Key als Secret `BREVO_API_KEY` (`npx wrangler secret put BREVO_API_KEY --env <umgebung>`). Absender `anmeldung@mail.schnackenburg.de` (die Domain `mail.schnackenburg.de` muss in Brevo authentifiziert sein; `id.schnackenburg.de` bleibt ein reiner Pages-Host).
4. Pages-Projekt: `npx wrangler pages project create schnackenburg-id-<umgebung> --production-branch main`.
5. Deploy: `npm run deploy:<umgebung>` (Migrationen, Worker, Pages mit der Function, die an den Worker weiterleitet).
6. DNS (DNSimple): CNAME `id` bzw. `id.dev` auf `schnackenburg-id-<umgebung>.pages.dev`, danach die Domain im Pages-Projekt als Custom Domain hinzufügen.

Wer sich anmelden darf: `ALLOWED_EMAIL_DOMAINS` und `ALLOWED_EMAILS` in `wrangler.toml` (beide leer: jeder).

Helfer (Anmelden helfen für Menschen ohne E-Mail-Adresse, Seite `/helfen`): `HELPER_EMAILS` in `wrangler.toml` (Adressen, mit Komma getrennt). `INVITE_RETURN` ist die Adresse, auf die eine betreute Person nach dem Link kommt (zum Beispiel die Seite „Meine Fotos“ der Foto-Seite); sie muss zu `ALLOWED_ORIGINS` passen.

## Fotos hochladen (Upload-Links der Alben)

Alben sind Ordner mit dem Subtyp Album (am besten unter einem Top-Level-Ordner „Alben“). Zu einem Album gehört ein **Upload-Link**: Wer ihn hat, lädt Fotos in dieses Album hoch, ohne Konto,
beliebig oft und mit beliebig vielen Leuten, bis er abläuft oder gesperrt wird. Die Seite zum Hochladen liegt in `photos` unter `/hochladen/#<Schlüssel>`. Der Worker `api` nimmt die Bilder an
(`/api/photos/album/*`, `api/src/photos.ts`) und schreibt als GitHub App direkt nach `main` des Datenrepos. Wer beim Hochladen angemeldet ist, wird `owner` (Eigentümer) der Bilder; alle anderen
können sie später übernehmen („Als Meine Fotos speichern“, dann `/mein/`). Pro Umgebung, hier `dev`:

**Link eines Albums**
1. Im Editor beim Album *Upload Link* einschalten. Ohne das gibt es keinen Link. *Link gilt bis* ist der letzte Tag, an dem er gilt (ohne Datum gilt er unbegrenzt). Der Knopf *Link erneuern* macht den bisherigen Link ungültig (die früheren Links bleiben mit Zeitraum und Login in der Liste, und jedes Bild trägt den internen Tag `_link:<Fassung>` des Links, über den es kam)
   und gibt einen neuen. Das Album ist öffentlich; eine Beschränkung auf 1000 Bilder pro Album gilt immer.
2. Link ausgeben: Der Link steht im Album-Formular (zum Kopieren). Der Teil nach `#` bleibt im Browser und geht nicht an einen Server.

**Einrichtung**
1. **Link-Schlüssel:** Erzeuge ihn mit `openssl rand -base64 32` und trage ihn in `server/.secrets/local` und `api/.secrets/local` als `UPLOAD_LINK_SECRET=<Wert>` ein (beide Worker brauchen denselben Wert; `bin/infra apply` macht das für dev und production selbst). Ändert sich der Schlüssel, gelten alle Links nicht mehr.
2. **Schlüssel der GitHub App:** GitHub → Settings → Developer settings → GitHub Apps → Schnackenburg Editor (dev) → *Credentials* → *Key pairs* → neuen Schlüssel erzeugen (lädt eine `.pem` herunter).
   Im Ordner `editor/api/`: `npx wrangler secret put GITHUB_APP_PRIVATE_KEY --env dev < ~/Downloads/<name>.pem`. Die App muss in `database-dev` installiert sein (Contents: Read & write, wie in Abschnitt 1).
3. **`main` freigeben (nur wenn `main` geschützt ist):** Ist `main` des Datenrepos durch ein Ruleset geschützt (Settings → Rules → Rulesets → *Bypass list* → *Add bypass* → die GitHub App → *Always allow*)
   oder durch eine klassische Regel (Settings → Branches → Regel → *Allow specified actors to bypass required pull requests*), muss die App dort ausgenommen werden; sonst schreibt sie nicht direkt nach `main`.
   Alle anderen müssen weiter über Fassungen gehen. `database-dev` ist ungeschützt, dort entfällt der Schritt.
4. **Speicher-Schlüssel für den Worker:** Trage `S3_ACCESS_KEY_ID` und `S3_SECRET_ACCESS_KEY` in `server/.secrets/dev` und `api/.secrets/dev` ein (dieselben Werte wie in `.secrets/local`),
   dann im Ordner `infra`: `bin/infra apply --env dev`
5. **CORS des Speichers** (die Foto-Seite lädt direkt dorthin hoch): `bin/infra apply --env dev` im Ordner `infra` (legt bei Bedarf den Bucket an). Das ersetzt die Regeln des Buckets
   durch die Adressen des Editors (lokal) und der Foto-Seiten (`PHOTOS_ORIGINS` in `wrangler.toml`).
6. **Worker ausliefern:** `npm run deploy:dev` (im Ordner `editor`; liefert `server` und `api` aus). Der Worker `api` muss vor der Foto-Seite da sein, die an ihn gebunden ist. Die Schlüssel von `id` holt der Worker über die Service-Binding `ID`
   (`schnackenburg-id-worker-<umgebung>`, in `wrangler.toml`), nicht über das Netz: Von der Domain und von `pages.dev` bekommt er Status 522. Der Worker von `id` muss vorher ausgeliefert sein. Die Foto-Seite ist an `schnackenburg-api-worker-<umgebung>` gebunden.
7. **Pages-Projekt der Foto-Seite:** `npx wrangler pages project create schnackenburg-photos-dev --production-branch main`; dann im Dashboard (Custom domains)
   `fotos.dev.schnackenburg.de` eintragen und in DNSimple den CNAME `fotos.dev` → `schnackenburg-photos-dev.pages.dev` anlegen. Jede Umgebung hat ein eigenes Projekt, weil eine eigene Domain
   nur auf den Hauptzweig eines Projekts zeigen kann und das Cookie von `id` nur auf Adressen unter `schnackenburg.de` gilt.
8. **Foto-Seite bauen:** den Workflow `build` in `photos` mit Quelle `hallo-schnackenburg/database-dev` starten. Der Bucket ergibt sich aus der Quelle
   (für dev `https://schnackenburg-database-dev.nbg1.your-objectstorage.com`).

`id` erlaubt der Foto-Seite den Zugriff über `ALLOWED_ORIGINS` (`https://*.dev.schnackenburg.de`); der Cookie-Name und die Domain stehen in dessen `wrangler.toml`.

## Anmeldung in Previews (nur dev)

Previews liegen auf `<name>.pages.dev`; dort gilt das Cookie des Anmeldedienstes (`id`) nicht. Die Clients werden in Previews mit `ID_BASE_URL=/api/dev-id` gebaut und melden sich am Worker `api` von dev an (`api/src/dev-login.ts`): Name und Passwort, das Cookie `dev_id_token` gilt 8 Stunden.

- In `api/.secrets/dev` die Zeile `DEV_LOGIN_PASSWORD=<Passwort>` eintragen, dann im Ordner `infra`: `bin/infra apply --env dev` (setzt nur in dev dieses Secret).
- In production gibt es weder `DEV_LOGIN` noch das Secret: alle Routen unter `/dev-id` antworten dort mit 404 (getestet in `api/test/dev-login.test.ts`).
