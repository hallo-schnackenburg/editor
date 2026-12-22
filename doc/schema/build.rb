# frozen_string_literal: true

# The readable form of the schema: ruby editor/doc/schema/build.rb [data repository]  =>  editor/doc/schema/index.html
# The structure comes from contents.yaml, the German words from texte.yaml, the examples and the counts from the data (database/dev). A field without
# words, or words without a field, stop it.
require "cgi"
require "date"
require "yaml"

Encoding.default_external = Encoding::UTF_8
HERE = __dir__
ROOT = File.expand_path("../..", HERE)
DATA = ARGV[0] || File.expand_path("../database/dev", ROOT)
MODEL = YAML.load_file(File.join(ROOT, "contents.yaml"))
WORDS = YAML.load_file(File.join(HERE, "texte.yaml"))
TYPES = MODEL["types"]
DRAFT = YAML.load_file(File.join(HERE, "entwurf.yaml"))
COMMON = WORDS["gemeinsam"]
# YAML 1.1 reads the key `on` as true.
KINDS = MODEL["relation_kinds"].transform_values { |k| k.transform_keys { |key| key == true ? "on" : key } }

gaps = TYPES.flat_map do |type, model|
  have = model["fields"].keys
  words = WORDS["typen"].fetch(type)["felder"].keys
  (have - words - COMMON.keys).map { |f| "#{type}.#{f} has no words" } + (words - have).map { |f| "#{type}.#{f} is not in the model" }
end
gaps += (TYPES.keys - WORDS["gruppen"].flat_map { |g| g["typen"] }).map { |t| "#{t} is in no group" }
gaps += WORDS["fragen"].reject { |q| (q.keys - %w[nr bei titel text beschlossen entwurf]).empty? }.map { |q| "question #{q['nr']} has unknown keys (a comma without quotes?)" }
gaps += DRAFT["felder"].flat_map { |type, _, _, now| (now - TYPES.fetch(type)["fields"].keys).map { |f| "entwurf.yaml: #{type}.#{f} is not in the model" } }
gaps += DRAFT["kuenftig"].flat_map { |_, values| values.flat_map(&:last) }.reject { |s| DRAFT["quellen"].key?(s) }.map { |s| "entwurf.yaml: no source #{s}" }
abort "texte.yaml:\n  #{gaps.join("\n  ")}" unless gaps.empty?

ENTRIES = Dir[File.join(DATA, "{entities,contents,objects,folders,accounts}/**/*.yaml")].map { |f| YAML.safe_load(File.read(f), permitted_classes: [Date, Time]) }
BY_ID = ENTRIES.to_h { |e| [e["id"], e] }
BY_TYPE = ENTRIES.group_by { |e| e["type"].split(":").first }

def h(text) = CGI.escapeHTML(text.to_s)
def label(type) = TYPES[type]["label"]
def ref_names(types) = types.map { |t| label(t) }.then { |l| l.size > 1 ? "#{l[0..-2].join(', ')} oder #{l.last}" : l.first }
def title(id) = (BY_ID[id] || {}).then { |e| (called(e) || e["title"] || id).strip }
# What an entry is called: the topmost name of today without a kind (core/src/values.ts, nameOf).
def called(entry)
  names = entry["name"]
  return names unless names.is_a?(Array)

  (names.find { |n| !n["kind"] && (n["period"].nil? || n["period"].to_s.end_with?("/..")) } || names.first)["value"]
end

def name_kind(name) = name["label"] || MODEL["name_kinds"].dig(name["kind"], "label")
def cut(text, max = 150) = text.length > max ? "#{text[0, max].sub(/\s+\S*\z/, '')} …" : text
def number(n) = n.to_s.reverse.scan(/\d{1,3}/).join(".").reverse

LISTS = {
  "names" => "Liste aus Name, Art, Zeitraum, Quellen und Notiz", "sources" => "Liste von Einträgen oder freien Texten, mit Notiz", "relations" => "Liste von Relationen", "links" => "Liste aus Name und Adresse", "tags" => "Liste von Wörtern",
  "edtf" => "Datum, auch ungenau", "former_places" => "Liste aus Ort und Zeitraum", "former_owners" => "Liste aus Person oder Organisation und Zeitraum",
  "recurrence" => "Regel mit Beginn", "within" => "Tag und Uhrzeit", "dates" => "Liste von Terminen", "text" => "Ein Text je Zweck", "upload_links" => "Liste",
  "import" => "Angaben zum Import", "checked" => "Datum und Name", "uploaded" => "Datum und Link"
}.freeze

# What a field holds, in words.
def form(field)
  schema = field["schema"] || {}
  if field["ref"]
    many = field["single"] ? "" : ", mehrere möglich"
    return "Verweis auf #{ref_names(field['ref'])}#{many}"
  end
  return field["options"].values.join(" · ") if field["options"]
  return LISTS.fetch(schema["$ref"].split("/").last) if schema["$ref"]
  return "Ja oder Nein" if schema["type"] == "boolean"
  return "Zeitpunkt" if schema["format"] == "date-time"
  return "Datum" if schema["format"] == "date"
  return "Liste" if schema["type"] == "array"
  return schema["properties"].map { |k, p| p["label"] || { "lat" => "Breite", "lon" => "Länge" }.fetch(k) }.join(", ") if schema["properties"]
  return "Je Person ihre Funktion" if schema["type"] == "object"

  field["multiline"] ? "Text" : "Kurzer Text"
end

def used(entries, type, key)
  return entries.count { |e| e["type"].split(":")[1] } if key == "kind"

  entries.count { |e| !e[key].nil? }
end

def period(text)
  case text.to_s
  when "/" then "früher"
  when %r{\A(.+)/\.\.\z} then "seit #{$1}"
  when %r{\A(.+)/(.+)\z} then "#{$1} bis #{$2}"
  when %r{\A(.+)/\z} then "#{$1} bis ?"
  when %r{\A/(.+)\z} then "bis #{$1}"
  else text.to_s
  end
end

def relation(rel, entry)
  kind = KINDS[rel["kind"]]
  [rel["name"] || kind&.dig("forms", entry["gender"]) || kind&.fetch("label") || rel["role"], rel["with"] && title(rel["with"]), rel["period"] && period(rel["period"])].compact.join(", ")
end

def value(key, field, val, entry)
  if field["ref"] then Array(val).map { |id| title(id) }.join(", ")
  elsif field["options"] then field["options"].fetch(val, val)
  else
    case key
    when "relations" then val.map { |r| relation(r, entry) }.join("; ")
    when "sources" then val.values.map { |s| [s["entry"] ? title(s["entry"]) : s["text"], s["note"]].compact.join(", ") }.join("; ")
    when "names" then val.map { |n| [n["value"], name_kind(n), n["period"] && period(n["period"])].compact.join(", ") }.join("; ")
    when "links" then val.map { |l| l["label"] }.join(", ")
    when "location" then "#{val['lat']}, #{val['lon']}"
    when "rule" then rule(val)
    when "dates" then val.map { |d| day(d["start"]) }.join(", ")
    when "text" then cut(val.values.first.gsub(/[~*_#]+/, "").strip)
    when "published_at" then day(val)
    when "files" then "#{val.size} #{val.size == 1 ? 'Datei' : 'Dateien'}"
    when "origin" then [val["by"], val["place"]].flatten.compact.map { |id| title(id) }.join(", ")
    when "date" then day(val)
    else val == true ? "Ja" : val == false ? "Nein" : cut(val.is_a?(Array) ? val.join(", ") : val.to_s.strip)
    end
  end
end

WEEKDAYS = { "MO" => "Montag", "TU" => "Dienstag", "WE" => "Mittwoch", "TH" => "Donnerstag", "FR" => "Freitag", "SA" => "Samstag", "SU" => "Sonntag" }.freeze
MONTHS = %w[Januar Februar März April Mai Juni Juli August September Oktober November Dezember].freeze
PLACES = { "1" => "am ersten", "2" => "am zweiten", "3" => "am dritten", "4" => "am vierten", "-1" => "am letzten" }.freeze

# The rule in words, for the one form an example has: the nth weekday of a month, every year.
def rule(val)
  parts = val["rrule"].split(";").to_h { |p| p.split("=") }
  nth, weekday = parts["BYDAY"].to_s.match(/\A(-?\d)([A-Z]{2})\z/)&.captures
  raise "no words for the rule #{val['rrule']}" unless parts.keys.sort == %w[BYDAY BYMONTH FREQ] && parts["FREQ"] == "YEARLY" && nth

  "Jedes Jahr #{PLACES.fetch(nth)} #{WEEKDAYS.fetch(weekday)} im #{MONTHS[parts['BYMONTH'].to_i - 1]}, #{val['start'].to_s[/T(\d\d:\d\d)/, 1]} Uhr"
end

def day(val)
  text = val.is_a?(Time) || val.is_a?(Date) ? val.strftime("%Y-%m-%d") : val.to_s
  text =~ /\A(\d{4})-(\d\d)-(\d\d)(?:T(\d\d:\d\d))?/ ? "#{$3.to_i}.#{$2.to_i}.#{$1}#{", #{$4} Uhr" if $4 && text.length == 16}" : text
end

def example(type)
  entry = BY_ID[WORDS["typen"][type]["beispiel"]] or return ""
  fields = TYPES[type]["fields"]
  heading = title(entry["id"])
  parts = entry["type"].split(":")
  rows = fields.reject { |key, f| f["hidden"] || %w[name title ai_context note notes kind].include?(key) || entry[key].nil? }
               .map { |key, f| "<div><dt>#{h f['label']}</dt><dd>#{h value(key, f, entry[key], entry)}</dd></div>" }
  more = entry["name"].is_a?(Array) && entry["name"].size > 1 ? "<div><dt>Name</dt><dd>#{h value('names', {}, entry['name'], entry)}</dd></div>" : ""
  sub = TYPES[type].dig("fields", "kind", "options", parts[1])
  subtypes = TYPES[type]["subtypes"] || TYPES[type].dig("kinds", parts[1], "subtypes") || {}
  sub = subtypes[parts[2] || (parts[1] unless sub)] || sub
  %(<div class="example"><p class="of">Beispiel#{" · #{h sub}" if sub}</p><h3>#{h heading}</h3><dl>#{more}#{rows.join}</dl></div>)
end

def questions(at)
  list = WORDS["fragen"].select { |q| q["bei"] == at }
  return "" if list.empty?

  %(<ul class="questions">#{list.map { |q| question(q) }.join}</ul>)
end

def question(entry)
  answer = entry["entwurf"] && %(<p class="answer"><b>Entwurf:</b> #{h entry['entwurf']}</p>)
  %(<li><b class="nr">#{entry['nr']}</b><div><h3>#{h entry['titel']} #{state(entry)}</h3><p>#{h entry['text']}</p>#{answer}</div></li>)
end

def state(entry)
  return %(<span class="state done">Beschlossen</span>) if entry["beschlossen"]

  entry["entwurf"] ? %(<span class="state draft">Im Entwurf</span>) : %(<span class="state">Offen</span>)
end

def draft
  order = DRAFT["quellen"].keys
  note = ->(key) { %(<sup>#{order.index(key) + 1}</sup>) }
  now = DRAFT["heute"].map { |name, values| "<div><dt>#{h name}</dt>#{values.map { |v| "<dd>#{h v}</dd>" }.join}</div>" }.join
  new = DRAFT["kuenftig"].map do |name, values|
    lines = values.map { |v, about, from| "<dd>#{h v}#{from.map(&note).join}#{" <span>#{h about}</span>" if about}</dd>" }
    "<div><dt>#{h name}</dt>#{lines.join}</div>"
  end.join
  sources = DRAFT["quellen"].values.map { |text| "<li>#{h text}</li>" }.join
  rules = DRAFT["regeln"].map { |name, text| "<li><h3>#{h name}</h3><p>#{h text}</p></li>" }.join
  changes = DRAFT["felder"].group_by(&:first).map do |type, list|
    rows = list.map do |_, name, key, from, many, remark|
      before = from.empty? ? "<span class=\"form\">neu</span>" : from.map { |f| "<code>#{f}</code>" }.join(" ")
      after = key ? "<b>#{h name}</b> <code>#{key}</code>" : "<b class=\"gone\">#{h name}</b>"
      about = [many && "Mehrere zugleich möglich", remark].select(&:itself).join(". ")
      %(<li><div class="from">#{before}</div><div>#{after}#{"<p>#{h about}</p>" unless about.empty?}</div></li>)
    end
    %(<div class="kinds"><h3>#{h WORDS['typen'][type]['mehrzahl']}</h3><ul>#{rows.join}</ul></div>)
  end.join
  <<~SECTION
    <h2>Entwurf: mehrere Werte, mit Zeitraum und Quelle</h2><p class="lead">#{h DRAFT['satz']}</p>
    <p class="made">Die Person ist erfunden.</p>
    <div class="stage"><div class="now"><h3>Heute</h3><dl>#{now}</dl></div>
    <div class="new"><h3>Künftig</h3><dl>#{new}<div><dt>Quellen</dt><dd><ol>#{sources}</ol></dd></div></dl></div></div>
    <details><summary>So steht es künftig in der Datei</summary><pre>#{h DRAFT['datei']}</pre></details>
    <ul class="rules">#{rules}</ul>
    <h3 class="more big">Welche Felder sich ändern</h3><p class="made">Links die Felder von heute, rechts das künftige.</p>
    <div class="relations changes">#{changes}</div><p class="how">#{h DRAFT['einfach']}</p>
  SECTION
end

def meter(count, all)
  share = all.zero? ? 0 : (100.0 * count / all).round
  %(<span class="meter"><i style="width:#{share}%"></i></span><span class="n">#{count} von #{all}</span>)
end

# What the draft does to a field of today, in words.
def to_come(type, field)
  hits = DRAFT["felder"].select { |t, _, _, from| t == type && from.include?(field) }
  return if hits.empty?
  return "Fällt weg" if hits.any? { |_, _, key| key.nil? }
  return "Mehrere Werte, mit Zeitraum und Quelle" if hits.any? { |_, _, key| key == field }

  "Geht auf in #{hits.map { |_, name| name }.join(' und ')}"
end

def next_line(type, field) = to_come(type, field)&.then { |text| %(<p class="next"><b>Entwurf</b> #{h text}</p>) }

def added(type)
  DRAFT["felder"].select { |t, _, _, from| t == type && from.empty? }.map do |_, name, key, _, _, remark|
    %(<li><div class="what"><b>#{h name}</b><code>#{key}</code></div><div class="says"><p>#{h remark}.</p><p class="next"><b>Entwurf</b> Neues Feld</p></div></li>)
  end.join
end

def fields(type)
  all = BY_TYPE.fetch(type, [])
  words = WORDS["typen"][type]["felder"]
  own = TYPES[type]["fields"].reject { |key, _| COMMON.key?(key) }
  rows = own.map do |key, f|
    only = f["applies"] && " Nur bei #{f['applies'].map { |k| (TYPES[type].dig('fields', 'kind', 'options', k) || k) }.join(', ')}."
    %(<li><div class="what"><b>#{h f['label']}</b>#{' <span class="must">Pflicht</span>' if f['required']}<code>#{key}</code></div>) +
      %(<div class="says"><p>#{h words[key]}.#{h only}</p><p class="form">#{h form(f)}</p>#{next_line(type, key)}</div><div class="use">#{meter(used(all, type, key), all.size)}</div></li>)
  end
  common = TYPES[type]["fields"].keys & COMMON.keys
  also = common.empty? ? "" : %(<p class="also">Dazu wie überall: #{common.map { |k| h TYPES[type]['fields'][k]['label'] }.join(', ')}.</p>)
  %(<ul class="fields">#{rows.join}#{added(type)}</ul>#{also})
end

def subtypes(type)
  case type
  when "place"
    TYPES[type]["subtype_kinds"].map { |kind, list| [TYPES[type]["fields"]["kind"]["options"][kind], list.map { |s| TYPES[type]["subtypes"][s] }] }
  when "object" then TYPES[type]["kinds"].map { |_, k| [k["label"], k["subtypes"].values] }
  when "folder" then [["Besondere Ordner", TYPES[type]["subtypes"].values]]
  else []
  end.reject { |_, list| list.empty? }
     .map { |name, list| %(<div class="sub"><b>#{h name}</b><p>#{list.map { |s| h s }.join(' · ')}</p></div>) }.join.then { |s| s.empty? ? "" : %(<div class="subs"><h3>Genauere Angaben</h3>#{s}</div>) }
end

def type_section(type)
  words = WORDS["typen"][type]
  count = BY_TYPE.fetch(type, []).size
  %(<section class="type" id="#{type}"><header><h2>#{h label(type)}</h2><p class="count">#{number count} #{count == 1 ? 'Eintrag' : 'Einträge'}</p><p class="lead">#{h words['satz']}</p></header>) +
    %(<div class="cols"><div class="side">#{example(type)}#{subtypes(type)}</div><div>#{fields(type)}</div></div>#{questions(type)}</section>)
end

RELATIONS = ENTRIES.flat_map { |e| e["relations"] || [] }
KIND_USE = RELATIONS.map { |r| r["kind"] }.tally

def relations
  KINDS.group_by { |_, k| k["on"] }.sort_by { |on, list| [on.include?("person") ? 0 : 1, -list.size] }.map do |on, list|
    rows = list.map do |key, k|
      with = k["with"] ? ref_names(k["with"]["ref"]) : "steht allein"
      %(<li><div class="what"><b>#{h k['label']}</b><code>#{key}</code></div><p>#{h with}#{', mit eigener Bezeichnung' if k['name']}#{', ohne Zeitraum' unless k['period']}</p><p class="n">#{KIND_USE[key] ? "#{KIND_USE[key]} mal" : 'nie'}</p></li>)
    end
    %(<div class="kinds"><h3>#{h ref_names(on)}</h3><ul>#{rows.join}</ul></div>)
  end.join
end

GROUPS = WORDS["gruppen"].map do |g|
  cards = g["typen"].map { |t| %(<li><a href="##{t}"><b>#{h WORDS['typen'][t]['mehrzahl']}</b><span>#{number BY_TYPE.fetch(t, []).size}</span></a></li>) }
  %(<div class="group"><h3>#{h g['titel']}</h3><p>#{h g['text']}</p><ul>#{cards.join}</ul></div>)
end.join

SECTIONS = WORDS["gruppen"].flat_map { |g| g["typen"] }.each_with_index.map { |t, i| %(<div class="band#{' light' if i.even?}"><div class="wrap">#{type_section(t)}</div></div>) }.join
PERSON = BY_ID.fetch(WORDS["typen"]["person"]["beispiel"])
SENTENCES = [[title(PERSON["id"]), "#{PERSON["relations"].first["period"].to_s.end_with?("/..") ? "ist" : "war"} #{PERSON["relations"].first["name"]}", "der #{title(PERSON["relations"].first["with"])}"], ["Stadt Schnackenburg", "besitzt", "die Fähre"], ["Schützengilde", "veranstaltet", "das Schützenfest"], ["Eine Neuigkeit", "handelt von", "der Jahreshauptversammlung"]]
              .map { |a, v, b| "<li><b>#{h a}</b><i>#{h v}</i><b>#{h b}</b></li>" }.join
OPEN = WORDS["fragen"].reject { |q| q["beschlossen"] || q["entwurf"] }.size

css = File.read(File.join(HERE, "style.css"))
File.write(File.join(HERE, "index.html"), <<~HTML)
  <!DOCTYPE html>
  <html lang="de">
  <head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Das Schema der Datenbank</title>
  <meta name="claude:search" content="Das Datenmodell einer Ortsdatenbank in lesbarer Form: jede Eintragsart mit Beispiel, Feldern, Bedeutung und Nutzung, dazu Relationen, Schreibweisen für Daten ein Entwurf mit Heute und Künftig nebeneinander und nummerierte Fragen. Zum Durchsehen und Besprechen gedacht, ähnlich einem Data Dictionary.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..800&display=swap" rel="stylesheet">
  <style>
  #{css}</style>
  </head>
  <body>
  <div class="band hero"><div class="wrap top">
    <div>
      <h1>So beschreibt die Datenbank Schnackenburg</h1>
      <p class="lead">Neun Arten von Einträgen, verbunden durch einfache Sätze. Diese Seite zeigt, was wir über jede Art festhalten können, und was noch nicht geklärt ist.</p>
      <div class="figs"><div class="fig"><b>#{number ENTRIES.size}</b><span>Einträge auf dev</span></div><div class="fig"><b>#{KIND_USE.size} von #{KINDS.size}</b><span>Relationsarten benutzt</span></div><div class="fig"><b>#{OPEN}</b><span>offene Fragen</span></div></div>
    </div>
    <ul class="sentences">#{SENTENCES}</ul>
  </div></div>
  <nav class="band nav"><div class="wrap scroll"><a href="#entwurf">Entwurf</a>#{TYPES.keys.sort_by { |t| WORDS['gruppen'].flat_map { |g| g['typen'] }.index(t) }.map { |t| %(<a href="##{t}">#{h WORDS['typen'][t]['mehrzahl']}</a>) }.join}<a href="#relationen">Relationen</a><a href="#daten">Daten</a><a href="#fragen">Fragen</a></div></nav>
  <div class="band light"><div class="wrap"><h2>Die neun Arten</h2><div class="groups">#{GROUPS}</div>
  <p class="how">Unten stehen die Felder von heute: was hineingehört, in welcher Form, und bei wie vielen Einträgen es ausgefüllt ist. Wo sich mit dem Entwurf etwas ändert, steht es dabei. Der kleine Name daneben ist der in den Dateien. Die Fragen sind nummeriert, damit man sich darauf beziehen kann.</p></div></div>
  <div class="band"><div class="wrap" id="entwurf">#{draft}</div></div>
  #{SECTIONS}
  <div class="band"><div class="wrap" id="relationen"><h2>Relationen</h2><p class="lead">Eine Relation verbindet zwei Einträge, meist mit einem Zeitraum: #{h title(PERSON["id"])}, #{h relation(PERSON["relations"].first, PERSON)}. Was in keine Art passt, lässt sich frei benennen.</p>
  <div class="relations">#{relations}</div>#{questions('relationen')}</div></div>
  <div class="band light"><div class="wrap" id="daten"><h2>Daten und Zeiträume</h2><p class="lead">Auch Ungenaues lässt sich eintragen.</p><ul class="dates">#{WORDS['daten'].map { |code, text| "<li><code>#{h code}</code><span>#{h text}</span></li>" }.join}</ul></div></div>
  <div class="band"><div class="wrap" id="fragen"><h2>Fragen</h2><p class="lead">Diese betreffen alle Arten.</p>#{questions('alle')}
  <h3 class="more">Bei den einzelnen Arten</h3><ul class="index">#{WORDS['fragen'].reject { |q| q['bei'] == 'alle' }.map { |q| %(<li><a href="##{q['bei']}"><b>#{q['nr']}</b> #{h q['titel']}</a> #{state(q)}</li>) }.join}</ul>
  <p class="how">Stand #{Date.today.strftime('%-d.%-m.%Y')}, erzeugt aus contents.yaml und den Daten von dev.</p></div></div>
  </body>
  </html>
HTML
leak = File.read(File.join(HERE, "index.html"))[/>(?:false|true|nil)\b[^<]*/] and abort "index.html shows a raw value: #{leak}"
puts "#{File.join(HERE, 'index.html')}: #{TYPES.size} types, #{TYPES.sum { |_, t| t['fields'].size }} fields, #{KINDS.size} kinds of relations, #{ENTRIES.size} entries"
