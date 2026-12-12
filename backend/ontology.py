"""Reviewed names and aliases shared by indexing and search."""
import re


ENTITIES = {
    "board": ["Maker ESP32", "Robo ESP32", "ESP32", "ESP8266", "Arduino UNO", "Raspberry Pi", "micro:bit"],
    "component": ["buzzer", "relay", "soil moisture sensor", "water pump", "OLED", "DHT11",
                  "HC-SR04", "RC522", "RFID", "servo motor", "rain sensor", "NeoPixel", "capacitor", "LED"],
    "protocol": ["I2C", "SPI", "Bluetooth", "Wi-Fi", "PWM", "HTTP", "NTP"],
    "platform": ["Blynk", "Telegram", "Favoriot", "Sinric Pro", "Google Home", "Arduino IDE"],
    "problem": ["brownout", "connection failure", "device not detected", "wrong address",
                "no pull-ups", "upload fails", "pump doesn't run"],
}
ALIASES = {"wifi": "Wi-Fi", "wi fi": "Wi-Fi", "i²c": "I2C", "mfrc522": "RC522",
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
