export function entities(s: string) {
  return [
    ...new Set(
      s
        .toLowerCase()
        .match(
          /\b(?:gp(?:io)?\s*\d+|servo|buzzer|piezo|buttons?|motor|neopixel|rgb|grove|i2c|oled|wifi|blynk|thingspeak|ntp|telegram|favoriot|dht11|relay|mqtt|lipo|battery|adc|pwm)\b/g,
        )
        ?.map((x) => x.replace(/\s/g, "").replace("buttons", "button")),
    ),
  ];
}
