// Generated from contents.yaml by `npm run generate` in core. Do not edit.

export const MODEL = {
  "classes": {
    "entity": {
      "label": "Entität",
      "dir": "entities"
    },
    "content": {
      "label": "Inhalt",
      "dir": "contents"
    },
    "object": {
      "label": "Objekt",
      "dir": "objects"
    },
    "folder": {
      "label": "Ordner",
      "dir": "folders"
    },
    "account": {
      "label": "Konto",
      "dir": "accounts"
    }
  },
  "ids": {
    "ulid": {
      "pattern": "^[0-7][0-9a-hjkmnp-tv-z]{25}$"
    }
  },
  "types": {
    "person": {
      "class": "entity",
      "label": "Person",
      "dir": "entities",
      "id": "ulid",
      "subtypes": {},
      "fields": {
        "name": {
          "label": "Name",
          "kind": "names",
          "required": true
        },
        "gender": {
          "label": "Geschlecht",
          "kind": "choice",
          "required": false,
          "options": {
            "female": "weiblich",
            "male": "männlich"
          }
        },
        "born": {
          "label": "Geboren",
          "kind": "edtf",
          "required": false,
          "description": "The day or the year of birth."
        },
        "born_in": {
          "label": "Geburtsort",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ],
          "single": true
        },
        "died": {
          "label": "Gestorben",
          "kind": "edtf",
          "required": false,
          "description": "The day or the year of death."
        },
        "died_in": {
          "label": "Sterbeort",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ],
          "single": true
        },
        "relations": {
          "label": "Relationen",
          "kind": "relations",
          "required": false,
          "parts": {
            "kind": {
              "label": "Art",
              "kind": "string"
            },
            "role": {
              "label": "Andere Art",
              "kind": "string"
            },
            "with": {
              "label": "Gegenüber",
              "kind": "ref",
              "ref": [
                "person",
                "organization",
                "place",
                "event",
                "thing"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            },
            "name": {
              "label": "Bezeichnung",
              "kind": "string"
            },
            "sources": {
              "label": "Quellen",
              "kind": "sourcekeys"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "sources": {
          "label": "Quellen",
          "kind": "sources",
          "required": false,
          "parts": {
            "entry": {
              "label": "Quelle",
              "kind": "ref",
              "ref": [
                "content",
                "object"
              ],
              "single": true
            },
            "text": {
              "label": "Quelle",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "links": {
          "label": "Links",
          "kind": "links",
          "required": false
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "parent": {
          "label": "Ordner",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "organization": {
      "class": "entity",
      "label": "Organisation",
      "dir": "entities",
      "id": "ulid",
      "subtypes": {},
      "fields": {
        "name": {
          "label": "Name",
          "kind": "names",
          "required": true
        },
        "places": {
          "label": "Orte",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ]
        },
        "former_places": {
          "label": "Frühere Orte",
          "kind": "former",
          "required": false,
          "parts": {
            "with": {
              "label": "Ort",
              "kind": "ref",
              "ref": [
                "place"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            }
          }
        },
        "relations": {
          "label": "Relationen",
          "kind": "relations",
          "required": false,
          "parts": {
            "kind": {
              "label": "Art",
              "kind": "string"
            },
            "role": {
              "label": "Andere Art",
              "kind": "string"
            },
            "with": {
              "label": "Gegenüber",
              "kind": "ref",
              "ref": [
                "person",
                "organization",
                "place",
                "event",
                "thing"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            },
            "name": {
              "label": "Bezeichnung",
              "kind": "string"
            },
            "sources": {
              "label": "Quellen",
              "kind": "sourcekeys"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "sources": {
          "label": "Quellen",
          "kind": "sources",
          "required": false,
          "parts": {
            "entry": {
              "label": "Quelle",
              "kind": "ref",
              "ref": [
                "content",
                "object"
              ],
              "single": true
            },
            "text": {
              "label": "Quelle",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "links": {
          "label": "Links",
          "kind": "links",
          "required": false
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "parent": {
          "label": "Ordner",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "place": {
      "class": "entity",
      "label": "Ort",
      "dir": "entities",
      "id": "ulid",
      "subtypes": {
        "city": "Stadt",
        "municipality": "Gemeinde",
        "joint_municipality": "Samtgemeinde/Verbandsgemeinde/Amt",
        "market_town": "Flecken",
        "village": "Dorf",
        "hamlet": "Weiler",
        "district": "Ortsteil/Ortschaft",
        "county": "Landkreis",
        "state": "Bundesland",
        "dwelling": "Wohnhaus",
        "church": "Kirche/Kapelle",
        "museum": "Museum",
        "town_hall": "Rathaus/Verwaltung",
        "school": "Schule/Kita",
        "fire_station": "Feuerwehrhaus",
        "inn": "Gaststätte/Hotel",
        "shop": "Laden/Gewerbe",
        "farm": "Landwirtschaft",
        "tower": "Turm/Tor/Befestigung",
        "mill": "Mühle",
        "memorial": "Denkmal/Gedenkstätte",
        "other_building": "Sonstiges Gebäude"
      },
      "subtypeKinds": {
        "locality": [
          "city",
          "municipality",
          "joint_municipality",
          "market_town",
          "village",
          "hamlet",
          "district",
          "county",
          "state"
        ],
        "building": [
          "dwelling",
          "church",
          "museum",
          "town_hall",
          "school",
          "fire_station",
          "inn",
          "shop",
          "farm",
          "tower",
          "mill",
          "memorial",
          "other_building"
        ]
      },
      "fields": {
        "kind": {
          "label": "Typ",
          "kind": "choice",
          "required": false,
          "options": {
            "locality": "Ort",
            "street": "Straße",
            "square": "Platz",
            "building": "Gebäude",
            "water": "Gewässer",
            "crossing": "Brücke/Fähre",
            "other": "Sonstiger Ort"
          },
          "description": "Where it stands in the hierarchy: a locality (Ort: a town, village, district; may lie in another locality, its rank is the subtype) contains streets and squares, those contain buildings (or a building lies directly in a locality); a body of water (Gewässer) and a crossing (Brücke/Fähre) lie in a locality or have no parent; any other place is filed in a locality or has no parent. Without a kind the place is not checked."
        },
        "parent": {
          "label": "In",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ],
          "single": true,
          "description": "The place it lies in (its id). A street or square in a locality, a building in a street, square or locality, a body of water or crossing in a locality; a locality may lie in another one."
        },
        "name": {
          "label": "Name",
          "kind": "names",
          "required": true
        },
        "address": {
          "label": "Adresse",
          "kind": "string",
          "required": false,
          "applies": [
            "street",
            "square",
            "building",
            "other"
          ]
        },
        "location": {
          "label": "Koordinaten",
          "kind": "location",
          "required": false
        },
        "postal_code": {
          "label": "PLZ",
          "kind": "string",
          "required": false,
          "description": "Holds for the place and for everything below it (the nearest place above that has one counts): the address of a building is made of its name, this code and the name of the place that has it.",
          "applies": [
            "locality"
          ]
        },
        "relations": {
          "label": "Relationen",
          "kind": "relations",
          "required": false,
          "parts": {
            "kind": {
              "label": "Art",
              "kind": "string"
            },
            "role": {
              "label": "Andere Art",
              "kind": "string"
            },
            "with": {
              "label": "Gegenüber",
              "kind": "ref",
              "ref": [
                "person",
                "organization",
                "place",
                "event",
                "thing"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            },
            "name": {
              "label": "Bezeichnung",
              "kind": "string"
            },
            "sources": {
              "label": "Quellen",
              "kind": "sourcekeys"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "sources": {
          "label": "Quellen",
          "kind": "sources",
          "required": false,
          "parts": {
            "entry": {
              "label": "Quelle",
              "kind": "ref",
              "ref": [
                "content",
                "object"
              ],
              "single": true
            },
            "text": {
              "label": "Quelle",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "links": {
          "label": "Links",
          "kind": "links",
          "required": false
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "event": {
      "class": "entity",
      "label": "Ereignis",
      "dir": "entities",
      "id": "ulid",
      "subtypes": {},
      "fields": {
        "name": {
          "label": "Name",
          "kind": "names",
          "required": true
        },
        "recurring": {
          "label": "Wiederkehrend",
          "kind": "boolean",
          "required": false
        },
        "schedule": {
          "label": "Zeitplan",
          "kind": "string",
          "required": false,
          "description": "Only for a recurring event without a rule: when it takes place, in words (\"jährlich, wenn der Pegel es zulässt\"). A rule says it by itself."
        },
        "rule": {
          "label": "Regel",
          "kind": "rule",
          "required": false,
          "description": "Only for a recurring event: the dates it takes place on, as a rule. rrule is an RRULE as in RFC 5545 (FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=30), start is the first date, with the time of day when the event begins at one (2026-04-30 or 2026-04-30T19:00): the time of a recurring event belongs here, not in within. Besides the standard, BYEASTER=-1 (days before or after Easter Sunday, e.g. FREQ=YEARLY;BYEASTER=-1 is the Saturday before Easter) and BYADVENT=-1 (days before or after the first Advent) can be used, each alone with FREQ=YEARLY and INTERVAL, COUNT or UNTIL."
        },
        "within": {
          "label": "Im Fest",
          "kind": "within",
          "required": false,
          "description": "Only for a part of an event (an event whose parent is an event), never for an event of its own: its time inside each occurrence of that event: day (1 is the first day) and start and end as times (15:00). The dates of the event follow from the dates of the event it lies in (its parent); dates listed here replace them for their day."
        },
        "dates": {
          "label": "Termine",
          "kind": "dates",
          "required": false,
          "description": "The dates it takes place on (past ones too): a list of start (2026-04-04 or 2026-04-04T19:00), end (optional, for several days), note (optional) and cancelled (true: it did not take place; takes that date out of the rule). A one-off event needs at least one, or else date; for a recurring one they add to the rule."
        },
        "date": {
          "label": "Ungenaues Datum",
          "kind": "edtf",
          "required": false,
          "description": "When a one-off event took place, when the day is not known (1728, 1888~, 188X, 1945-04). An event with a known day has dates instead."
        },
        "places": {
          "label": "Orte",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ]
        },
        "former_places": {
          "label": "Frühere Orte",
          "kind": "former",
          "required": false,
          "parts": {
            "with": {
              "label": "Ort",
              "kind": "ref",
              "ref": [
                "place"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            }
          }
        },
        "organizers": {
          "label": "Veranstalter",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization"
          ]
        },
        "relations": {
          "label": "Relationen",
          "kind": "relations",
          "required": false,
          "parts": {
            "kind": {
              "label": "Art",
              "kind": "string"
            },
            "role": {
              "label": "Andere Art",
              "kind": "string"
            },
            "with": {
              "label": "Gegenüber",
              "kind": "ref",
              "ref": [
                "person",
                "organization",
                "place",
                "event",
                "thing"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            },
            "name": {
              "label": "Bezeichnung",
              "kind": "string"
            },
            "sources": {
              "label": "Quellen",
              "kind": "sourcekeys"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "sources": {
          "label": "Quellen",
          "kind": "sources",
          "required": false,
          "parts": {
            "entry": {
              "label": "Quelle",
              "kind": "ref",
              "ref": [
                "content",
                "object"
              ],
              "single": true
            },
            "text": {
              "label": "Quelle",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "links": {
          "label": "Links",
          "kind": "links",
          "required": false
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "parent": {
          "label": "In",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder",
            "event"
          ],
          "single": true,
          "description": "The folder it lies in, or the event it is a part of (a programme item of a feast). A part has no parts of its own."
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "thing": {
      "class": "entity",
      "label": "Ding",
      "dir": "entities",
      "id": "ulid",
      "subtypes": {},
      "fields": {
        "name": {
          "label": "Name",
          "kind": "names",
          "required": true
        },
        "places": {
          "label": "Orte",
          "kind": "ref",
          "required": false,
          "ref": [
            "place"
          ]
        },
        "former_places": {
          "label": "Frühere Orte",
          "kind": "former",
          "required": false,
          "parts": {
            "with": {
              "label": "Ort",
              "kind": "ref",
              "ref": [
                "place"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            }
          }
        },
        "owners": {
          "label": "Gehört",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization"
          ]
        },
        "former_owners": {
          "label": "Frühere Eigentümer",
          "kind": "former",
          "required": false,
          "parts": {
            "with": {
              "label": "Eigentümer",
              "kind": "ref",
              "ref": [
                "person",
                "organization"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            }
          }
        },
        "relations": {
          "label": "Relationen",
          "kind": "relations",
          "required": false,
          "parts": {
            "kind": {
              "label": "Art",
              "kind": "string"
            },
            "role": {
              "label": "Andere Art",
              "kind": "string"
            },
            "with": {
              "label": "Gegenüber",
              "kind": "ref",
              "ref": [
                "person",
                "organization",
                "place",
                "event",
                "thing"
              ],
              "single": true
            },
            "period": {
              "label": "Zeitraum",
              "kind": "string"
            },
            "name": {
              "label": "Bezeichnung",
              "kind": "string"
            },
            "sources": {
              "label": "Quellen",
              "kind": "sourcekeys"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "sources": {
          "label": "Quellen",
          "kind": "sources",
          "required": false,
          "parts": {
            "entry": {
              "label": "Quelle",
              "kind": "ref",
              "ref": [
                "content",
                "object"
              ],
              "single": true
            },
            "text": {
              "label": "Quelle",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "links": {
          "label": "Links",
          "kind": "links",
          "required": false
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "parent": {
          "label": "Ordner",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "account": {
      "class": "account",
      "label": "Konto",
      "dir": "accounts",
      "id": "ulid",
      "subtypes": {},
      "fields": {
        "name": {
          "label": "Name",
          "kind": "string",
          "required": true,
          "description": "The name the person chose in the sign-in service. It need not be a real one; it is not edited here.",
          "readonly": true
        },
        "handle": {
          "label": "Profiladresse",
          "kind": "string",
          "required": false,
          "description": "The name in the address of the page of the account (fotos.schnackenburg.de/~/<handle>): lower case letters, digits and hyphens. Unique; made of the name by the sign-in service; it is not edited here.",
          "readonly": true
        },
        "person": {
          "label": "Person",
          "kind": "ref",
          "required": false,
          "ref": [
            "person"
          ],
          "single": true,
          "description": "The person the account belongs to, set by the team only. It gives no rights. Several accounts may belong to one person."
        },
        "other_persons": {
          "label": "Andere Personen",
          "kind": "ref",
          "required": false,
          "ref": [
            "person"
          ],
          "description": "Internal: persons of a like name the account does not belong to, so that the editor does not ask again. Not in the published database.",
          "hidden": true
        }
      }
    },
    "folder": {
      "class": "folder",
      "label": "Ordner",
      "dir": "folders",
      "id": "ulid",
      "subtypes": {
        "album": "Album",
        "personal": "Persönlicher Ordner",
        "collection": "Sammlung",
        "news": "Neuigkeiten"
      },
      "fields": {
        "parent": {
          "label": "In",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true,
          "description": "The folder it lies in (its id), one that holds the same kind of entries. Without one it is a folder of the top level."
        },
        "of": {
          "label": "Enthält",
          "kind": "choice",
          "required": true,
          "options": {
            "content": "Inhalte",
            "object": "Objekte",
            "person": "Personen",
            "organization": "Organisationen",
            "event": "Ereignisse",
            "thing": "Dinge"
          },
          "description": "What the folder holds: contents, objects or the entries of one entity type. Set when the folder is made."
        },
        "name": {
          "label": "Name",
          "kind": "string",
          "required": true
        },
        "upload": {
          "label": "Upload Link",
          "kind": "boolean",
          "required": false,
          "description": "Only read for albums: with it on, anybody who has the link may add pictures to the album, as often as they like and as many people as they like. The link comes from the album and the last of `upload_links`."
        },
        "upload_until": {
          "label": "Link gilt bis",
          "kind": "date",
          "required": false,
          "description": "The last day the link works. Without a day it does not stop."
        },
        "upload_links": {
          "label": "Link",
          "kind": "uploadlinks",
          "required": false,
          "description": "The links that were given out for the album, oldest first: the last one is the one that works. Each has a `version` (what the link is made from, with the id of the album), when it was made (`from`) and by whom (`by`), and when it was replaced by the next one (`ended`). Only read for albums with `upload` on."
        },
        "note": {
          "label": "Anmerkungen",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "ai_context": {
          "label": "KI-Kontext",
          "kind": "string",
          "required": false,
          "description": "Internal: facts the assistant reads when it names or writes about this entry or what lies in it. Never published.",
          "multiline": true
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "content": {
      "class": "content",
      "label": "Inhalt",
      "dir": "contents",
      "id": "ulid",
      "subtypes": {},
      "kindRoles": {
        "news": [
          "body"
        ],
        "article": [
          "body",
          "teaser",
          "summary"
        ],
        "page": [
          "body"
        ]
      },
      "fields": {
        "kind": {
          "label": "Typ",
          "kind": "choice",
          "required": false,
          "options": {
            "news": "Neuigkeit",
            "article": "Artikel",
            "page": "Seite"
          },
          "description": "News (Neuigkeit: one text), article (Artikel: text, teaser and summary) or page (Seite: one text). Without a kind the content has all text roles."
        },
        "parent": {
          "label": "Ordner",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true
        },
        "title": {
          "label": "Titel",
          "kind": "string",
          "required": true
        },
        "text": {
          "label": "Text",
          "kind": "text",
          "required": true,
          "description": "One Markdown text per role, at least one. See text_roles."
        },
        "authors": {
          "label": "Autoren",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization"
          ]
        },
        "published_at": {
          "label": "Veröffentlicht",
          "kind": "datetime",
          "required": false,
          "description": "When the content appears in the news feed (a moment with its offset). Made when a news item or an article is made; a later one plans it. Nothing is shown before it."
        },
        "about": {
          "label": "Erwähnt",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization",
            "place",
            "event",
            "thing",
            "content"
          ],
          "description": "Everything the content refers to: any entity, or another content. One field for all; the type of the entry it points to says what it is, and who refers to an entry is derived (the index, `refs`)."
        },
        "as": {
          "label": "Funktion",
          "kind": "other",
          "required": false,
          "description": "In which function a person in authors or about is named: the id of the person leads to the relation of the person that says it (the same kind or role, counterpart and note as in the relations of the person). Chosen with the person, shown after the name; not a field of its own in the form.",
          "hidden": true
        },
        "objects": {
          "label": "Objekte",
          "kind": "ref",
          "required": false,
          "ref": [
            "object"
          ]
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        }
      }
    },
    "object": {
      "class": "object",
      "label": "Objekt",
      "dir": "objects",
      "id": "ulid",
      "subtypes": {
        "photo": "Foto",
        "drawing": "Zeichnung",
        "print": "Druckgrafik",
        "plan": "Karte / Plan",
        "letter": "Brief",
        "note": "Notiz",
        "protocol": "Protokoll",
        "brochure": "Broschüre"
      },
      "fields": {
        "kind": {
          "label": "Typ",
          "kind": "choice",
          "required": true,
          "options": {
            "image": "Bild",
            "document": "Dokument",
            "audio": "Audio",
            "video": "Video"
          }
        },
        "parent": {
          "label": "Ordner",
          "kind": "ref",
          "required": false,
          "ref": [
            "folder"
          ],
          "single": true
        },
        "date": {
          "label": "Datum",
          "kind": "edtf",
          "required": false
        },
        "title": {
          "label": "Titel",
          "kind": "string",
          "required": true
        },
        "description": {
          "label": "Beschreibung",
          "kind": "string",
          "required": false,
          "multiline": true
        },
        "caption": {
          "label": "Bildunterschrift",
          "kind": "string",
          "required": false
        },
        "alt": {
          "label": "Alternativtext",
          "kind": "string",
          "required": false,
          "description": "What is to be seen, for people who cannot see it. To be required for images (rule not yet written).",
          "applies": [
            "image"
          ]
        },
        "origin": {
          "label": "Herkunft",
          "kind": "group",
          "required": false,
          "description": "Who made it, and where. The place only when it does not follow from who made it (a letter from Lenzen, written by somebody who lives in Hamburg).",
          "parts": {
            "by": {
              "label": "Von",
              "kind": "ref",
              "ref": [
                "person",
                "organization"
              ]
            },
            "place": {
              "label": "Ort",
              "kind": "ref",
              "ref": [
                "place"
              ],
              "single": true
            }
          }
        },
        "about": {
          "label": "Erwähnt",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization",
            "place",
            "event",
            "thing"
          ],
          "description": "What the object shows or mentions. Any entity; the type of the entry says what it is. The same field as on contents."
        },
        "original": {
          "label": "Original",
          "kind": "group",
          "required": false,
          "description": "Where the original is, if there is one (there is only one).",
          "parts": {
            "holder": {
              "label": "Aufbewahrung",
              "kind": "ref",
              "ref": [
                "person",
                "organization"
              ],
              "single": true
            },
            "reference": {
              "label": "Signatur",
              "kind": "string"
            },
            "uri": {
              "label": "Link",
              "kind": "string"
            },
            "note": {
              "label": "Notiz",
              "kind": "string"
            }
          }
        },
        "owner": {
          "label": "Eigentümer",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization",
            "account"
          ],
          "single": true,
          "description": "Whom the picture or original belongs to: the account of whoever uploaded it through the photo site (set when they sign in or claim the upload), or, for a loan or deposit, the owner of the original who is not its holder. Only the owner may change or remove an uploaded picture there."
        },
        "recipient": {
          "label": "Empfänger",
          "kind": "ref",
          "required": false,
          "ref": [
            "person",
            "organization"
          ],
          "applies": [
            "document"
          ]
        },
        "language": {
          "label": "Sprache",
          "kind": "string",
          "required": false,
          "applies": [
            "document"
          ]
        },
        "credit": {
          "label": "Bildnachweis",
          "kind": "string",
          "required": false,
          "description": "The credit line shown with the picture (© name, Foto: name), with a note on the rights where there is one."
        },
        "license": {
          "label": "Lizenz",
          "kind": "choice",
          "required": false,
          "options": {
            "all_rights": "Alle Rechte vorbehalten",
            "commune": "Nutzung durch Gemeinde und Vereine mit Namensnennung",
            "cc_by": "CC BY 4.0",
            "cc_by_sa": "CC BY-SA 4.0",
            "cc_by_nc": "CC BY-NC 4.0",
            "cc0": "Gemeinfrei (CC0)"
          },
          "urls": {
            "cc_by": "https://creativecommons.org/licenses/by/4.0/deed.de",
            "cc_by_sa": "https://creativecommons.org/licenses/by-sa/4.0/deed.de",
            "cc_by_nc": "https://creativecommons.org/licenses/by-nc/4.0/deed.de",
            "cc0": "https://creativecommons.org/publicdomain/zero/1.0/deed.de"
          },
          "description": "What others may do with it. Optional: without one, all rights are reserved."
        },
        "notes": {
          "label": "Notizen",
          "kind": "string",
          "required": false,
          "description": "Internal notes of the person capturing the object.",
          "multiline": true
        },
        "storage": {
          "label": "Ablage",
          "kind": "choice",
          "required": false,
          "options": {
            "local": "Hier",
            "external": "Anderswo"
          },
          "description": "local (default): the content is in our object store, described by files. external: it is somewhere else, described by external; files then only accompany it (thumbnail, screenshot)."
        },
        "external": {
          "label": "Externe Fundstelle",
          "kind": "other",
          "required": false,
          "description": "One entry per place, when storage is external."
        },
        "tags": {
          "label": "Tags",
          "kind": "tags",
          "required": false,
          "description": "Free keywords about what the entry is or shows. Facts of the work on it (import, upload, checked) have fields of their own."
        },
        "files": {
          "label": "Dateien",
          "kind": "files",
          "required": false,
          "description": "Zero or more, each with a role; derived files (previews, OCR text, transcripts) are variants of a file."
        },
        "import": {
          "label": "Import",
          "kind": "other",
          "required": false,
          "description": "Internal: where an imported entry comes from (the source, its id there, its address), so that an import that runs again knows it. Not in the published database.",
          "hidden": true
        },
        "checked": {
          "label": "Geprüft",
          "kind": "other",
          "required": false,
          "description": "Internal: when and by whom the entry was looked at and corrected by a person (an import that was looked at, pictures that were named). A run of the assistant leaves it out. Not in the published database.",
          "hidden": true
        },
        "uploaded": {
          "label": "Hochgeladen",
          "kind": "other",
          "required": false,
          "description": "Internal: a picture that came in on the photo site, on the day `at`: through the upload link of the album in the version `link`, by a browser that was not signed in (`batch`: the hash of its secret), or into the stream of the account that is its owner. Only these may be changed by their owner there. Not in the published database.",
          "hidden": true
        }
      },
      "kinds": {
        "image": {
          "label": "Bild",
          "subtypes": {
            "photo": "Foto",
            "drawing": "Zeichnung",
            "print": "Druckgrafik",
            "plan": "Karte / Plan"
          },
          "files": {
            "roles": [
              "main"
            ],
            "max": 1
          }
        },
        "document": {
          "label": "Dokument",
          "subtypes": {
            "letter": "Brief",
            "note": "Notiz",
            "protocol": "Protokoll",
            "brochure": "Broschüre"
          },
          "files": {
            "roles": [
              "page"
            ],
            "numbered": true
          }
        },
        "audio": {
          "label": "Audio",
          "subtypes": {},
          "files": {
            "roles": [
              "main"
            ]
          }
        },
        "video": {
          "label": "Video",
          "subtypes": {},
          "files": {
            "roles": [
              "main"
            ]
          }
        }
      }
    }
  },
  "textRoles": {
    "body": {
      "label": "Text",
      "fallback": [],
      "description": "The full text."
    },
    "teaser": {
      "label": "Teaser",
      "max": 200,
      "fallback": [
        "summary"
      ],
      "description": "The lead-in on overviews and tiles."
    },
    "summary": {
      "label": "Zusammenfassung",
      "max": 300,
      "fallback": [
        "teaser"
      ]
    }
  },
  "nameKinds": {
    "birth_name": {
      "label": "Geburtsname",
      "on": [
        "person"
      ]
    },
    "nickname": {
      "label": "Spitzname",
      "on": [
        "person"
      ]
    },
    "stage_name": {
      "label": "Künstlername",
      "on": [
        "person"
      ]
    },
    "abbreviation": {
      "label": "Abkürzung",
      "on": [
        "organization"
      ]
    },
    "vernacular": {
      "label": "im Volksmund",
      "on": [
        "place"
      ]
    }
  },
  "relationKinds": {
    "office": {
      "label": "Amt",
      "on": [
        "person"
      ],
      "with": {
        "label": "Organisation",
        "ref": [
          "organization"
        ]
      },
      "period": true,
      "name": {
        "label": "Bezeichnung"
      },
      "labelFromName": true
    },
    "member": {
      "label": "Mitglied",
      "on": [
        "person"
      ],
      "with": {
        "label": "Organisation",
        "ref": [
          "organization"
        ]
      },
      "period": true
    },
    "teacher": {
      "label": "Lehrer:in",
      "forms": {
        "female": "Lehrerin",
        "male": "Lehrer"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Schule",
        "ref": [
          "organization"
        ]
      },
      "period": true
    },
    "employee": {
      "label": "Mitarbeiter:in",
      "forms": {
        "female": "Mitarbeiterin",
        "male": "Mitarbeiter"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Arbeitgeber",
        "ref": [
          "organization"
        ]
      },
      "period": true
    },
    "founder": {
      "label": "Gründer:in",
      "forms": {
        "female": "Gründerin",
        "male": "Gründer"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Organisation",
        "ref": [
          "organization"
        ]
      },
      "period": true
    },
    "participant": {
      "label": "Teilnehmer:in",
      "forms": {
        "female": "Teilnehmerin",
        "male": "Teilnehmer"
      },
      "on": [
        "person",
        "organization"
      ],
      "with": {
        "label": "Ereignis",
        "ref": [
          "event"
        ]
      },
      "period": true
    },
    "resident": {
      "label": "Bewohner:in",
      "forms": {
        "female": "Bewohnerin",
        "male": "Bewohner"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Ort",
        "ref": [
          "place"
        ]
      },
      "period": true
    },
    "owner": {
      "label": "Eigentümer:in",
      "forms": {
        "female": "Eigentümerin",
        "male": "Eigentümer"
      },
      "on": [
        "person",
        "organization"
      ],
      "with": {
        "label": "Ort",
        "ref": [
          "place"
        ]
      },
      "period": true
    },
    "operator": {
      "label": "Betreiber:in",
      "forms": {
        "female": "Betreiberin",
        "male": "Betreiber"
      },
      "inverse": "operated_by",
      "on": [
        "person",
        "organization"
      ],
      "with": {
        "label": "Betrieb",
        "ref": [
          "organization",
          "place",
          "thing"
        ]
      },
      "period": true
    },
    "seat": {
      "label": "Sitz",
      "on": [
        "organization"
      ],
      "with": {
        "label": "Ort",
        "ref": [
          "place"
        ]
      },
      "period": true
    },
    "part_of": {
      "label": "Ortsteil von",
      "on": [
        "place"
      ],
      "with": {
        "label": "Ort",
        "ref": [
          "place"
        ],
        "kinds": [
          "locality"
        ]
      },
      "period": true
    },
    "pub": {
      "label": "Kneipe",
      "on": [
        "place",
        "organization"
      ],
      "period": true
    },
    "shop": {
      "label": "Geschäft",
      "on": [
        "place",
        "organization"
      ],
      "period": true
    },
    "parent_of": {
      "label": "Elternteil von",
      "forms": {
        "female": "Mutter von",
        "male": "Vater von"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Person",
        "ref": [
          "person"
        ]
      }
    },
    "partner": {
      "label": "Ehepartner:in",
      "forms": {
        "female": "Ehefrau",
        "male": "Ehemann"
      },
      "on": [
        "person"
      ],
      "with": {
        "label": "Person",
        "ref": [
          "person"
        ]
      },
      "period": true
    },
    "sibling": {
      "label": "Geschwister",
      "on": [
        "person"
      ],
      "with": {
        "label": "Person",
        "ref": [
          "person"
        ]
      }
    },
    "built_by": {
      "label": "Gebaut von",
      "on": [
        "thing",
        "place"
      ],
      "with": {
        "label": "Bauherr:in/Baumeister:in",
        "ref": [
          "person",
          "organization"
        ]
      },
      "period": true
    },
    "made_by": {
      "label": "Hergestellt von",
      "on": [
        "thing"
      ],
      "with": {
        "label": "Hersteller",
        "ref": [
          "person",
          "organization"
        ]
      },
      "period": true
    },
    "donated_by": {
      "label": "Gestiftet von",
      "on": [
        "thing",
        "place"
      ],
      "with": {
        "label": "Stifter",
        "ref": [
          "person",
          "organization"
        ]
      },
      "period": true
    },
    "dedicated_to": {
      "label": "Gewidmet",
      "on": [
        "thing",
        "place"
      ],
      "with": {
        "label": "Gewidmet",
        "ref": [
          "person",
          "organization",
          "event"
        ]
      },
      "period": true
    },
    "depicts": {
      "label": "Zeigt",
      "on": [
        "thing"
      ],
      "with": {
        "label": "Gezeigtes",
        "ref": [
          "person",
          "organization",
          "place",
          "event",
          "thing"
        ]
      },
      "period": true
    },
    "used_by": {
      "label": "Verwendet von",
      "on": [
        "thing"
      ],
      "with": {
        "label": "Verwender",
        "ref": [
          "person",
          "organization"
        ]
      },
      "period": true
    },
    "operated_by": {
      "label": "Betrieben von",
      "inverse": "operator",
      "on": [
        "thing",
        "place"
      ],
      "with": {
        "label": "Betreiber",
        "ref": [
          "person",
          "organization"
        ]
      },
      "period": true
    }
  }
} as const

export type EntryType = keyof typeof MODEL.types
export type EntryClass = keyof typeof MODEL.classes
export type TextRole = keyof typeof MODEL.textRoles
export type RelationKind = keyof typeof MODEL.relationKinds

export const ENTRY_TYPES = Object.keys(MODEL.types) as EntryType[]
export const TEXT_ROLES = Object.keys(MODEL.textRoles) as TextRole[]
