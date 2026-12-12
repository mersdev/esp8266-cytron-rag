"""Derive entities and retain the exact evidence for every edge and article."""
import re
from collections import defaultdict

ENTITIES = {
    "board": ["Maker ESP32", "Robo ESP32", "ESP32", "ESP8266", "Arduino UNO", "Raspberry Pi", "micro:bit"],
    "component": ["buzzer", "relay", "soil moisture sensor", "water pump", "OLED", "DHT11",
                  "HC-SR04", "RC522", "servo motor", "rain sensor", "NeoPixel", "capacitor", "LED"],
    "protocol": ["I2C", "SPI", "Bluetooth", "Wi-Fi", "PWM", "HTTP", "NTP"],
    "platform": ["Blynk", "Telegram", "Favoriot", "Sinric Pro", "Google Home", "Arduino IDE"],
    "problem": ["brownout", "connection failure", "device not detected", "wrong address",
                "no pull-ups", "upload fails", "pump doesn't run"],
}
ALIASES = {"wifi": "Wi-Fi", "wi fi": "Wi-Fi", "i²c": "I2C", "rfid": "RC522",
           "sinricpro": "Sinric Pro", "makeresp32": "Maker ESP32"}
MATCH = re.compile(r"(?<!\w)(?:" + "|".join(
    re.escape(term) for term in sorted(
        [term for terms in ENTITIES.values() for term in terms] + list(ALIASES),
        key=len, reverse=True,
    )
) + r"|GPIO[ _-]?\d{1,2})(?!\w)", re.I)
CANONICAL = {term.lower(): (kind, term) for kind, terms in ENTITIES.items() for term in terms}


def entities(text):
    results = set()
    for match in MATCH.finditer(text):
        term = match[0].lower()
        if term.startswith("gpio"):
            results.add(("pin", "GPIO" + re.search(r"\d+", term)[0]))
        else:
            results.add(CANONICAL[ALIASES.get(term, term).lower()])
    return sorted(results)


def compile_knowledge(db):
    nodes, evidence, edges = {}, defaultdict(list), {}
    titles = dict(db.execute("SELECT id,title FROM documents"))
    for chunk, doc, page, content in db.execute("SELECT id,document,page,text FROM chunks"):
        ref = {"chunk": chunk, "document": doc, "page": page}
        project = ("project", titles[doc])
        mentions = defaultdict(list)
        for fragment in re.split(r"(?<=[.!?])\s+(?=[A-Z])|\n\s*\n", content):
            for entity in entities(fragment):
                mentions[entity].append(fragment.strip())
        if not mentions:
            continue
        mentions[project].append(content)
        for (kind, label), excerpts in mentions.items():
            node = f"{kind}:{label}"
            nodes[node] = (kind, label)
            excerpt = re.sub(r"\s+", " ", excerpts[0])[:300]
            evidence[node].append((ref, excerpt))
            if (kind, label) != project:
                source = f"project:{project[1]}"
                edges[(source, node, "mentions", chunk)] = ref
        for fragment in re.split(r"(?<=[.!?])\s+(?=[A-Z])|\n", content):
            found = entities(fragment)
            if len(found) == 2:
                a, b = [f"{kind}:{label}" for kind, label in found]
                relation = "co-mentioned"
                if re.search(r"\b(?:connects? to|connected to|wired to)\b", fragment, re.I):
                    relation = "connected to"
                elif re.search(r"\b(?:driven with|driven by|controlled by)\b", fragment, re.I):
                    relation = "control association"
                edges[(a, b, relation, chunk)] = ref
    for node, (kind, label) in sorted(nodes.items()):
        db.execute("INSERT INTO entities VALUES (?,?,?)", (node, kind, label))
        seen = set()
        selected = sorted(evidence[node], key=lambda item: (-len(item[1]), item[0]["page"]))
        for ref, excerpt in selected:
            if (ref["document"], ref["page"]) in seen:
                continue
            seen.add((ref["document"], ref["page"]))
            db.execute("INSERT INTO mentions VALUES (?,?,?)", (node, ref["chunk"], excerpt))
    db.executemany("INSERT INTO relationships VALUES (?,?,?,?)", sorted(edges))
