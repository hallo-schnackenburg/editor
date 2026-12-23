# frozen_string_literal: true

# The readable form of the schema: ruby editor/doc/schema/build.rb [data repository]  =>  editor/doc/schema/site/
# The structure comes from contents.yaml, the German words from texte.yaml, the examples and the counts from the data (database/dev). A field without
# words, or words without a field, stop it. The folder `site` is what schema.schnackenburg.de serves (.github/workflows/schema.yml); font and icon come from
# the shared style. `made-of` in the page is the digest of its sources: core/test/schema-page.test.ts says when the page has to be built again.
require "cgi"
require "date"
require "digest"
require "fileutils"
require "yaml"

Encoding.default_external = Encoding::UTF_8
HERE = __dir__
SITE = File.join(HERE, "site")
STYLE = File.expand_path("../../../style", HERE)
ROOT = File.expand_path("../..", HERE)
DATA = ARGV[0] || File.expand_path("../database/dev", ROOT)
MODEL = YAML.load_file(File.join(ROOT, "contents.yaml"))
WORDS = YAML.load_file(File.join(HERE, "texte.yaml"))
TYPES = MODEL["types"]
VALUES = YAML.load_file(File.join(HERE, "werte.yaml"))
COMMON = WORDS["gemeinsam"]
# YAML 1.1 reads the key `on` as true.
KINDS = MODEL["relation_kinds"].transform_values { |k| k.transform_keys { |key| key == true ? "on" : key } }

gaps = TYPES.flat_map do |type, model|
  have = model["fields"].keys
  words = WORDS["typen"].fetch(type)["felder"].keys
  (have - words - COMMON.keys).map { |f| "#{type}.#{f} has no words" } + (words - have).map { |f| "#{type}.#{f} is not in the model" }
end
gaps += (TYPES.keys - WORDS["gruppen"].flat_map { |g| g["typen"] }).map { |t| "#{t} is in no group" }
gaps += WORDS["fragen"].reject { |q| (q.keys - %w[nr bei titel text]).empty? }.map { |q| "question #{q['nr']} has unknown keys (a comma without quotes?)" }
gaps += VALUES["beispiel"].flat_map { |_, values| values.flat_map(&:last) }.reject { |s| VALUES["quellen"].key?(s) }.map { |s| "werte.yaml: no source #{s}" }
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
  "edtf" => "Datum, auch ungenau",
  "recurrence" => "Regel mit Beginn", "dates" => "Liste: Beginn, Ende, Notiz, Quellen", "text" => "Ein Text je Zweck", "upload_links" => "Liste",
  "import" => "Angaben zum Import", "checked" => "Datum und Name", "uploaded" => "Datum und Link"
}.freeze

# What a field with values holds, in words.
def values_form(spec)
  what = spec["text"] ? "Text" : spec["edtf"] ? "Datum, auch ungenau" : spec["ref"] ? "Verweis auf #{ref_names(spec['ref'])}#{spec['at'] ? ', Name als Text oder unbekannt' : spec['free'] ? (spec['ref'].include?('place') ? ' oder Adresse als Text' : ' oder Name als Text') : ''}" : spec["options"].values.join(" · ")
  with = [("Zeitraum" if spec["period"]), ("Quellen" if spec["sources"]), ("Funktion" if spec["function"]), ("Stelle im Bild" if spec["at"]), ("Signatur, Link, Notiz" if spec["find"])].compact.join(" und ")
  "#{what}. #{spec['many'] ? 'Mehrere Werte zugleich' : 'Ein Wert zurzeit'}#{", mit #{with}" unless with.empty?}"
end

# The values of an entry in words: what it is, and its period.
def values_text(spec, list)
  list.map do |v|
    text = spec["text"] ? v["value"] : spec["edtf"] ? day(v["value"]) : v["value"] == "unknown" && spec["at"] ? "Unbekannt" : spec["ref"] && v["value"] != "other" ? title(v["value"]) : v["label"] || spec["options"].fetch(v["value"])
    [text, v["period"] && period(v["period"])].compact.join(", ")
  end.join("; ")
end

# What a field holds, in words.
def form(field)
  schema = field["schema"] || {}
  return values_form(field["values"]) if field["values"]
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
  name = KINDS[rel["kind"]].dig("names", rel["name"])
  word = name ? name.dig("forms", entry["gender"]) || name["label"] : rel["name"] || KINDS[rel["kind"]]["label"]
  [word.end_with?(" von") ? "#{word} #{title(rel["with"])}" : "#{word}, #{title(rel["with"])}", rel["period"] && period(rel["period"])].compact.join(", ")
end

def value(key, field, val, entry)
  if field["values"] then values_text(field["values"], val)
  elsif field["ref"] then Array(val).map { |id| title(id) }.join(", ")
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
  rows = fields.reject { |key, f| f["hidden"] || %w[name title ai_context notes kind].include?(key) || entry[key].nil? }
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
  %(<li><b class="nr">#{entry['nr']}</b><div><h3>#{h entry['titel']}</h3><p>#{h entry['text']}</p></div></li>)
end

def values
  order = VALUES["quellen"].keys
  note = ->(key) { %(<sup>#{order.index(key) + 1}</sup>) }
  person = VALUES["beispiel"].map do |name, list|
    lines = list.map { |v, about, from| "<dd>#{h v}#{from.map(&note).join}#{" <span>#{h about}</span>" if about}</dd>" }
    "<div><dt>#{h name}</dt>#{lines.join}</div>"
  end.join
  sources = VALUES["quellen"].values.map { |text| "<li>#{h text}</li>" }.join
  rules = VALUES["regeln"].map { |name, text| "<li><h3>#{h name}</h3><p>#{h text}</p></li>" }.join
  <<~SECTION
    <h2>Mehrere Werte, mit Zeitraum und Quelle</h2><p class="lead">#{h VALUES['satz']}</p>
    <p class="made">Die Person ist erfunden.</p>
    <div class="stage"><div class="new"><h3>Im Eintrag</h3><dl>#{person}<div><dt>Quellen</dt><dd><ol>#{sources}</ol></dd></div></dl></div>
    <div class="file"><h3>In der Datei</h3><pre>#{h VALUES['datei']}</pre></div></div>
    <ul class="rules">#{rules}</ul>
    <p class="how">#{h VALUES['einfach']}</p>
  SECTION
end

def meter(count, all)
  share = all.zero? ? 0 : (100.0 * count / all).round
  %(<span class="meter"><i style="width:#{share}%"></i></span><span class="n">#{count} von #{all}</span>)
end

def fields(type)
  all = BY_TYPE.fetch(type, [])
  words = WORDS["typen"][type]["felder"]
  own = TYPES[type]["fields"].reject { |key, _| COMMON.key?(key) }
  rows = own.map do |key, f|
    only = f["applies"] && " Nur bei #{f['applies'].map { |k| (TYPES[type].dig('fields', 'kind', 'options', k) || k) }.join(', ')}."
    never = f["not_for"] && " Nicht bei #{f['not_for'].map { |k| TYPES[type]['subtypes'][k] }.join(', ')}."
    %(<li><div class="what"><b>#{h f['label']}</b>#{' <span class="must">Pflicht</span>' if f['required']}<code>#{key}</code></div>) +
      %(<div class="says"><p>#{h words[key]}.#{h only}#{h never}</p><p class="form">#{h form(f)}</p></div><div class="use">#{meter(used(all, type, key), all.size)}</div></li>)
  end
  common = TYPES[type]["fields"].keys & COMMON.keys
  also = common.empty? ? "" : %(<p class="also">Dazu wie überall: #{common.map { |k| h TYPES[type]['fields'][k]['label'] }.join(', ')}.</p>)
  %(<ul class="fields">#{rows.join}</ul>#{also})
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

# What a relation with this name is called at the entry it points to.
def other_side(kind, name)
  name["inverse"] ? kind["names"][name["inverse"]]["label"] : name.dig("other_side", "label") || "#{name["label"]}: Name"
end

def relations
  KINDS.map do |key, k|
    everything = ->(types) { types.sort == KINDS["other"]["on"].sort }
    names = (k["names"] || {}).values.map { |n| %(<li><b>#{h n["label"]}</b><span>#{h other_side(k, n)}</span></li>) }
    use = KIND_USE[key] ? "#{KIND_USE[key]} mal" : "nie"
    note = k["names"].nil? ? "Eigene Bezeichnung." : k["name_optional"] ? "Bezeichnung ist optional." : ""
    from, to = [k["on"], k["with"]["ref"]].map { |types| everything.(types) ? "alles" : ref_names(types).sub(" oder ", ", ") }
    %(<div class="kinds"><h3>#{h k["label"]} <span>#{use}</span></h3><p>#{h from} → #{h to}#{". #{note}" unless note.empty?}</p>#{%(<ul class="names"><li class="head"><span>hier</span><span>am anderen Eintrag</span></li>#{names.join}</ul>) unless names.empty?}</div>)
  end.join
end

GROUPS = WORDS["gruppen"].map do |g|
  cards = g["typen"].map { |t| %(<li><a href="##{t}"><b>#{h WORDS['typen'][t]['mehrzahl']}</b><span>#{number BY_TYPE.fetch(t, []).size}</span></a></li>) }
  %(<div class="group"><h3>#{h g['titel']}</h3><p>#{h g['text']}</p><ul>#{cards.join}</ul></div>)
end.join

SECTIONS = WORDS["gruppen"].flat_map { |g| g["typen"] }.each_with_index.map { |t, i| %(<div class="band#{' light' if i.even?}"><div class="wrap">#{type_section(t)}</div></div>) }.join
PERSON = BY_ID.fetch(WORDS["typen"]["person"]["beispiel"])
SENTENCES = [[title(PERSON["id"]), "#{PERSON["relations"].first["period"].to_s.end_with?("/..") ? "ist" : "war"} #{PERSON["relations"].first.then { |r| KINDS[r["kind"]].dig("names", r["name"]) }.dig("forms", PERSON["gender"])}", "der #{title(PERSON["relations"].first["with"])}"], ["Stadt Schnackenburg", "besitzt", "die Fähre"], ["Schützengilde", "veranstaltet", "das Schützenfest"], ["Eine Neuigkeit", "handelt von", "der Jahreshauptversammlung"]]
              .map { |a, v, b| "<li><b>#{h a}</b><i>#{h v}</i><b>#{h b}</b></li>" }.join
OPEN = WORDS["fragen"].size

css = File.read(File.join(HERE, "style.css"))
sources = ["../../contents.yaml", "build.rb", "style.css", "texte.yaml", "werte.yaml"].map { |f| File.binread(File.join(HERE, f)) }
FileUtils.mkdir_p(SITE)
FileUtils.cp([File.join(STYLE, "fonts/inter-opsz.woff2"), File.join(STYLE, "icons/schema.svg")], SITE)
FileUtils.chmod(0o644, Dir[File.join(SITE, "*")])
File.write(File.join(SITE, "_headers"), "/*\n  X-Robots-Tag: noindex\n")
File.write(File.join(SITE, "index.html"), <<~HTML)
  <!DOCTYPE html>
  <html lang="de">
  <head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Das Schema der Datenbank</title>
  <meta name="robots" content="noindex">
  <meta name="made-of" content="#{Digest::SHA256.hexdigest(sources.join)}">
  <link rel="icon" href="schema.svg" type="image/svg+xml">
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
  <nav class="band nav"><div class="wrap scroll"><a href="#werte">Werte</a>#{TYPES.keys.sort_by { |t| WORDS['gruppen'].flat_map { |g| g['typen'] }.index(t) }.map { |t| %(<a href="##{t}">#{h WORDS['typen'][t]['mehrzahl']}</a>) }.join}<a href="#relationen">Relationen</a><a href="#daten">Daten</a><a href="#fragen">Fragen</a></div></nav>
  <div class="band light"><div class="wrap"><h2>Die neun Arten</h2><div class="groups">#{GROUPS}</div>
  <p class="how">Unten stehen die Felder von heute: was hineingehört, in welcher Form, und bei wie vielen Einträgen es ausgefüllt ist. Der kleine Name daneben ist der in den Dateien. Die Fragen sind nummeriert, damit man sich darauf beziehen kann.</p></div></div>
  <div class="band"><div class="wrap" id="werte">#{values}</div></div>
  #{SECTIONS}
  <div class="band"><div class="wrap" id="relationen"><h2>Relationen</h2><p class="lead">Eine Relation verbindet zwei Einträge: #{h title(PERSON["id"])}, #{h relation(PERSON["relations"].first, PERSON)}. Sie wird einmal eingetragen und steht an beiden. Zeitraum, Quellen und Notiz gibt es überall, und statt der bekannten Bezeichnungen geht immer auch eine eigene.</p>
  <div class="relations">#{relations}</div>#{questions('relationen')}</div></div>
  <div class="band light"><div class="wrap" id="daten"><h2>Daten und Zeiträume</h2><p class="lead">Auch Ungenaues lässt sich eintragen.</p><ul class="dates">#{WORDS['daten'].map { |code, text| "<li><code>#{h code}</code><span>#{h text}</span></li>" }.join}</ul></div></div>
  <div class="band"><div class="wrap" id="fragen"><h2>Fragen</h2><p class="lead">Was offen ist.</p>#{questions('alle')}
  <h3 class="more">Bei den einzelnen Arten</h3><ul class="index">#{WORDS['fragen'].reject { |q| q['bei'] == 'alle' }.map { |q| %(<li><a href="##{q['bei']}"><b>#{q['nr']}</b> #{h q['titel']}</a></li>) }.join}</ul>
  <p class="how">Stand #{Date.today.strftime('%-d.%-m.%Y')}, erzeugt aus contents.yaml und den Daten von dev.</p></div></div>
  </body>
  </html>
HTML
leak = File.read(File.join(SITE, "index.html"))[/>(?:false|true|nil)\b[^<]*/] and abort "index.html shows a raw value: #{leak}"
puts "#{File.join(SITE, 'index.html')}: #{TYPES.size} types, #{TYPES.sum { |_, t| t['fields'].size }} fields, #{KINDS.size} kinds of relations, #{ENTRIES.size} entries"
