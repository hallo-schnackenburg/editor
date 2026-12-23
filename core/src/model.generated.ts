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
            "male": "männlich",
            "diverse": "divers"
          },
          "description": "Decides the form of a word (Bürgermeisterin, Bürgermeister, Bürgermeister:in). A former one is never written down."
        },
        "born": {
          "label": "Geboren",
          "kind": "values",
          "required": false,
          "of": "edtf",
          "sourced": true,
          "description": "The day or the year of birth."
        },
        "born_in": {
          "label": "Geburtsort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "sourced": true
        },
        "died": {
          "label": "Gestorben",
          "kind": "values",
          "required": false,
          "of": "edtf",
          "sourced": true,
          "description": "The day or the year of death."
        },
        "died_in": {
          "label": "Sterbeort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "sourced": true
        },
        "occupation": {
          "label": "Beruf",
          "kind": "values",
          "required": false,
          "of": "text",
          "many": true,
          "period": true,
          "sourced": true,
          "description": "What the person does or did for a living, a German word in the form of their gender (Fischerin). The post somebody has at an organization of the database is a relation (function)."
        },
        "residence": {
          "label": "Wohnort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "free": true,
          "period": true,
          "sourced": true,
          "description": "Where the person lives or lived: a place (a town, also a building), or an address as a text (`other` with a `label`). The place shows who lives there."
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
            "name": {
              "label": "Bezeichnung",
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
        "other": {
          "label": "Weitere Angaben",
          "kind": "statements",
          "required": false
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
        "seat": {
          "label": "Sitz",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "free": true,
          "period": true,
          "sourced": true,
          "description": "Where the organization has its seat: a place (a town, also a building), or an address as a text (`other` with a `label`). The place shows whose seat it is."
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
            "name": {
              "label": "Bezeichnung",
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
        "other": {
          "label": "Weitere Angaben",
          "kind": "statements",
          "required": false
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
        "state": "Bundesland"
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
            "grounds": "Gelände",
            "water": "Gewässer",
            "crossing": "Brücke/Fähre",
            "other": "Anderer Ort"
          },
          "description": "Where it stands in the hierarchy: a locality (Ort: a town, village, district; may lie in another locality, its rank is the subtype) contains streets and squares, those contain buildings (or a building lies directly in a locality); grounds (Gelände: a cemetery, a harbour, a sports ground, a dyke) lie in a locality, street or square and may contain buildings; a body of water (Gewässer) and a crossing (Brücke/Fähre) lie in a locality or have no parent; any other place (`label` says what it is) is filed in a locality or has no parent. Without a kind the place is not checked."
        },
        "label": {
          "label": "Art",
          "kind": "string",
          "required": false,
          "description": "Only with the kind other: what kind of place it is, in words (Aussichtspunkt).",
          "applies": [
            "other"
          ]
        },
        "parent": {
          "label": "In",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "period": true,
          "sourced": true,
          "description": "The place it lies in (its id). A street or square in a locality, a building in a street, square or locality, a body of water or crossing in a locality; a locality may lie in another one. It lies in the topmost one that holds now; with a period that ended it lay there earlier (a village before a reform)."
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
            "grounds",
            "other"
          ]
        },
        "use": {
          "label": "Nutzung",
          "kind": "values",
          "required": false,
          "of": "choice",
          "options": {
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
            "memorial": "Denkmal/Gedenkstätte"
          },
          "many": true,
          "period": true,
          "sourced": true,
          "description": "What a building is or was used for, one of the options or `other` with a `label`; several at the same time are possible.",
          "applies": [
            "building"
          ]
        },
        "location": {
          "label": "Koordinaten",
          "kind": "location",
          "required": false,
          "description": "Where it is. An area that has no single spot (Samtgemeinde, Landkreis, Bundesland) has none.",
          "notFor": [
            "joint_municipality",
            "county",
            "state"
          ]
        },
        "postal_code": {
          "label": "PLZ",
          "kind": "string",
          "required": false,
          "description": "Holds for the place and for everything below it (the nearest place above that has one counts): the address of a building is made of its name, this code and the name of the place that has it. An area with several (Samtgemeinde, Landkreis, Bundesland) has none.",
          "applies": [
            "locality"
          ],
          "notFor": [
            "joint_municipality",
            "county",
            "state"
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
            "name": {
              "label": "Bezeichnung",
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
        "other": {
          "label": "Weitere Angaben",
          "kind": "statements",
          "required": false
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
          "description": "Only for a recurring event: the dates it takes place on, as a rule. rrule is an RRULE as in RFC 5545 (FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=30), start is the first date, with the time of day when the event begins at one (2026-04-30 or 2026-04-30T19:00). Besides the standard, BYEASTER=-1 (days before or after Easter Sunday, e.g. FREQ=YEARLY;BYEASTER=-1 is the Saturday before Easter) and BYADVENT=-1 (days before or after the first Advent) can be used, each alone with FREQ=YEARLY and INTERVAL, COUNT or UNTIL."
        },
        "dates": {
          "label": "Termine",
          "kind": "dates",
          "required": false,
          "description": "The dates it takes place on (past ones too): a list of start (2026-04-04 or 2026-04-04T19:00; an inexact date when the day is not known: 1728, 1888~, 188X, 1945-04), end (optional, in the same form), note (optional), sources (optional, keys of the sources of the entry) and cancelled (true: it did not take place; takes that date out of the rule). A one-off event needs at least one; for a recurring one they add to the rule. Only dates with a known day are in the calendar."
        },
        "place": {
          "label": "Ort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "many": true,
          "period": true,
          "sourced": true
        },
        "organizer": {
          "label": "Veranstalter:in",
          "forms": {
            "female": "Veranstalterin",
            "male": "Veranstalter"
          },
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "organization"
          ],
          "many": true,
          "period": true,
          "sourced": true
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
            "name": {
              "label": "Bezeichnung",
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
        "other": {
          "label": "Weitere Angaben",
          "kind": "statements",
          "required": false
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
          "description": "The folder it lies in, or the event it is a part of (a programme item of a feast). A part has no parts of its own; its dates are its own dates (or a rule), on days of that event."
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
        "place": {
          "label": "Ort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "many": true,
          "period": true,
          "sourced": true
        },
        "owner": {
          "label": "Eigentümer:in",
          "forms": {
            "female": "Eigentümerin",
            "male": "Eigentümer"
          },
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "organization"
          ],
          "many": true,
          "period": true,
          "sourced": true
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
            "name": {
              "label": "Bezeichnung",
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
        "other": {
          "label": "Weitere Angaben",
          "kind": "statements",
          "required": false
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
        "author": {
          "label": "Autor:in",
          "forms": {
            "female": "Autorin",
            "male": "Autor"
          },
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "organization"
          ],
          "many": true,
          "function": true,
          "description": "Who wrote it. `as`: the function the person is named in, one of their relations (the same kind, counterpart and name)."
        },
        "published_at": {
          "label": "Veröffentlicht",
          "kind": "datetime",
          "required": false,
          "description": "When the content appears in the news feed (a moment with its offset). Made when a news item or an article is made; a later one plans it. Nothing is shown before it."
        },
        "about": {
          "label": "Erwähnt",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "organization",
            "place",
            "event",
            "thing",
            "content"
          ],
          "many": true,
          "function": true,
          "description": "Everything the content refers to: any entity, or another content. One field for all; the type of the entry it points to says what it is, and who refers to an entry is derived (the index, `refs`). A person may be named in a function (`as`, as for `author`)."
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
        "plan": "Landkarte / Plan",
        "letter": "Brief",
        "postcard": "Postkarte",
        "card": "Karte",
        "receipt": "Beleg",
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
          "kind": "values",
          "required": false,
          "of": "edtf",
          "sourced": true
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
            "image",
            "document"
          ]
        },
        "made_by": {
          "label": "Urheber:in",
          "forms": {
            "female": "Urheberin",
            "male": "Urheber"
          },
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "organization"
          ],
          "many": true,
          "sourced": true,
          "description": "Who made it."
        },
        "made_in": {
          "label": "Entstehungsort",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "place"
          ],
          "sourced": true,
          "description": "Where it was made, only when it does not follow from who made it (a letter from Lenzen, written by somebody who lives in Hamburg)."
        },
        "recognizable": {
          "label": "Zu erkennen",
          "kind": "group",
          "required": false,
          "description": "Whether the picture shows faces, or buildings, so clearly that somebody who knows them could say who or which one it is. Proposed by the assistant (only that there are some, never whose), corrected by people; without it nobody has looked yet. Not in the published database.",
          "applies": [
            "image"
          ],
          "parts": {
            "faces": {
              "label": "Gesichter",
              "kind": "boolean"
            },
            "buildings": {
              "label": "Gebäude",
              "kind": "boolean"
            }
          }
        },
        "depicted": {
          "label": "Abgebildet",
          "kind": "values",
          "required": false,
          "of": "ref",
          "ref": [
            "person",
            "place",
            "thing"
          ],
          "many": true,
          "free": true,
          "sourced": true,
          "at": true,
          "description": "Who and what is to be seen: people, places (a building, a street, a square, a water) and things. People are marked and named by people (never found or recognized by a program): a person, `other` with a `label` (a name, for somebody who has no entry), or `unknown`. `at` is where the face is, the middle and the size as parts of the width and the height of the picture; without it the person is somewhere in the picture. Buildings and things may be proposed by the assistant. What is here is not in `about` too. In the published database only the places and things, for now.",
          "applies": [
            "image"
          ]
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
          "description": "What the object is about or mentions without showing it (what is to be seen in a picture is in `depicted`). Any entity; the type of the entry says what it is. The same field as on contents."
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
          "description": "Zero or more, each with a role; derived files (previews, other sizes) are variants of a file."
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
            "plan": "Landkarte / Plan"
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
            "postcard": "Postkarte",
            "card": "Karte",
            "receipt": "Beleg",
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
    "short_name": {
      "label": "Kurzname",
      "on": [
        "organization",
        "place",
        "event",
        "thing"
      ]
    },
    "long_name": {
      "label": "Langname",
      "on": [
        "organization",
        "place",
        "event",
        "thing"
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
    "function": {
      "label": "Funktion",
      "on": [
        "person",
        "organization"
      ],
      "with": {
        "label": "Organisation",
        "ref": [
          "organization"
        ]
      },
      "names": {
        "mayor": {
          "label": "Bürgermeister:in",
          "forms": {
            "female": "Bürgermeisterin",
            "male": "Bürgermeister"
          }
        },
        "deputy_mayor": {
          "label": "Stellvertretende:r Bürgermeister:in",
          "forms": {
            "female": "Stellvertretende Bürgermeisterin",
            "male": "Stellvertretender Bürgermeister"
          }
        },
        "joint_mayor": {
          "label": "Samtgemeindebürgermeister:in",
          "forms": {
            "female": "Samtgemeindebürgermeisterin",
            "male": "Samtgemeindebürgermeister"
          }
        },
        "council_member": {
          "label": "Stadträt:in",
          "forms": {
            "female": "Stadträtin",
            "male": "Stadtrat"
          }
        },
        "chair": {
          "label": "Vorsitzende:r",
          "forms": {
            "female": "Vorsitzende",
            "male": "Vorsitzender"
          }
        },
        "second_chair": {
          "label": "2. Vorsitzende:r",
          "forms": {
            "female": "2. Vorsitzende",
            "male": "2. Vorsitzender"
          }
        },
        "marksmen_champion": {
          "label": "Schützenkönig:in",
          "forms": {
            "female": "Schützenkönigin",
            "male": "Schützenkönig"
          }
        },
        "teacher": {
          "label": "Lehrer:in",
          "forms": {
            "female": "Lehrerin",
            "male": "Lehrer"
          }
        },
        "employee": {
          "label": "Mitarbeiter:in",
          "forms": {
            "female": "Mitarbeiterin",
            "male": "Mitarbeiter"
          }
        }
      }
    },
    "member": {
      "label": "Mitglied",
      "on": [
        "person",
        "organization"
      ],
      "with": {
        "label": "Organisation",
        "ref": [
          "organization"
        ]
      },
      "nameOptional": true,
      "names": {
        "honorary": {
          "label": "Ehrenmitglied"
        },
        "supporting": {
          "label": "Fördermitglied"
        }
      }
    },
    "relationship": {
      "label": "Beziehung",
      "on": [
        "person"
      ],
      "with": {
        "label": "Person",
        "ref": [
          "person"
        ]
      },
      "names": {
        "parent": {
          "label": "Elternteil von",
          "forms": {
            "female": "Mutter von",
            "male": "Vater von"
          },
          "inverse": "child"
        },
        "child": {
          "label": "Kind von",
          "forms": {
            "female": "Tochter von",
            "male": "Sohn von"
          },
          "inverse": "parent"
        },
        "spouse": {
          "label": "Ehepartner:in von",
          "forms": {
            "female": "Ehefrau von",
            "male": "Ehemann von"
          },
          "inverse": "spouse"
        },
        "sibling": {
          "label": "Geschwister von",
          "forms": {
            "female": "Schwester von",
            "male": "Bruder von"
          },
          "inverse": "sibling"
        },
        "godparent": {
          "label": "Pat:in von",
          "forms": {
            "female": "Patin von",
            "male": "Pate von"
          },
          "inverse": "godchild"
        },
        "godchild": {
          "label": "Patenkind von",
          "inverse": "godparent"
        }
      }
    },
    "participation": {
      "label": "Teilnahme",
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
      "names": {
        "participant": {
          "label": "Teilnehmer:in",
          "forms": {
            "female": "Teilnehmerin",
            "male": "Teilnehmer"
          }
        },
        "speaker": {
          "label": "Redner:in",
          "forms": {
            "female": "Rednerin",
            "male": "Redner"
          }
        },
        "music": {
          "label": "Musik"
        }
      }
    },
    "origin": {
      "label": "Entstehung",
      "on": [
        "organization",
        "place",
        "thing"
      ],
      "with": {
        "label": "Person oder Organisation",
        "ref": [
          "person",
          "organization"
        ]
      },
      "names": {
        "founded": {
          "label": "Gegründet von",
          "otherSide": {
            "label": "Gründer:in von",
            "forms": {
              "female": "Gründerin von",
              "male": "Gründer von"
            }
          }
        },
        "built": {
          "label": "Gebaut von",
          "otherSide": {
            "label": "Erbauer:in von",
            "forms": {
              "female": "Erbauerin von",
              "male": "Erbauer von"
            }
          }
        },
        "made": {
          "label": "Hergestellt von",
          "otherSide": {
            "label": "Hersteller:in von",
            "forms": {
              "female": "Herstellerin von",
              "male": "Hersteller von"
            }
          }
        },
        "donated": {
          "label": "Gestiftet von",
          "otherSide": {
            "label": "Stifter:in von",
            "forms": {
              "female": "Stifterin von",
              "male": "Stifter von"
            }
          }
        }
      }
    },
    "reference": {
      "label": "Bezug",
      "on": [
        "place",
        "thing"
      ],
      "with": {
        "label": "Gegenüber",
        "ref": [
          "person",
          "organization",
          "place",
          "event",
          "thing"
        ]
      },
      "names": {
        "shows": {
          "label": "Zeigt",
          "otherSide": {
            "label": "Zu sehen auf"
          }
        },
        "remembers": {
          "label": "Erinnert an",
          "otherSide": {
            "label": "Erinnerung durch"
          }
        },
        "named_after": {
          "label": "Benannt nach",
          "otherSide": {
            "label": "Namensgeber:in von",
            "forms": {
              "female": "Namensgeberin von",
              "male": "Namensgeber von"
            }
          }
        },
        "dedicated": {
          "label": "Gewidmet",
          "otherSide": {
            "label": "Widmung durch"
          }
        }
      }
    },
    "other": {
      "label": "Frei",
      "on": [
        "person",
        "organization",
        "place",
        "event",
        "thing"
      ],
      "with": {
        "label": "Gegenüber",
        "ref": [
          "person",
          "organization",
          "place",
          "event",
          "thing"
        ]
      },
      "names": {}
    }
  }
} as const

export type EntryType = keyof typeof MODEL.types
export type EntryClass = keyof typeof MODEL.classes
export type TextRole = keyof typeof MODEL.textRoles
export type RelationKind = keyof typeof MODEL.relationKinds

export const ENTRY_TYPES = Object.keys(MODEL.types) as EntryType[]
export const TEXT_ROLES = Object.keys(MODEL.textRoles) as TextRole[]
