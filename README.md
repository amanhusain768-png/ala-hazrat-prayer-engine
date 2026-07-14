# AlaHazratPrayerEngine.js

A standalone, offline, dependency-free JavaScript engine for calculating accurate Islamic prayer (Salah) times anywhere in the world, following Ala Hazrat's fiqh parameters — with both Shafi'i and Hanafi Asr methods built in.

## Features

- **Zero dependencies** — pure vanilla JavaScript, no external libraries or API calls
- **Works fully offline** — all astronomical calculations happen locally
- **Accurate astronomy** — based on Jean Meeus's *Astronomical Algorithms* (2nd Ed.), VSOP87 low-accuracy solar equations, and USNO/Nautical Almanac horizon corrections
- **Fiqh-aware** — built on Ala Hazrat (Barelvi Hanafi) parameters, with both Shafi'i and Hanafi Asr calculation methods
- **Global** — works for any latitude/longitude/UTC offset, tested across multiple regions

## Fiqh Parameters

| Prayer | Rule |
|---|---|
| Fajr | 18.0° solar depression (Subah Sadiq) |
| Isha | 18.0° solar depression |
| Asr (Shafi'i) | Mitl-e-Awwal — shadow = 1× object height |
| Asr (Hanafi) | Mitl-e-Sani — shadow = 2× object height |

Safety margins (Ehtiyat) are built in for Fajr, Sunrise, Dhuhr, Maghrib, and Isha to align with common precautionary practice.

## Usage

```javascript
const times = AlaHazratPrayerEngine.getTimes(
    new Date(),   // target date
    24.8607,      // latitude (decimal degrees, +N)
    67.0011,      // longitude (decimal degrees, +E)
    5.0,          // UTC offset in hours (e.g. 5.0 for PKT)
    10            // elevation in metres (optional, default 0)
);

console.log(times.fajr);        // e.g. "05:13 AM"
console.log(times.sunrise);     // e.g. "06:23 AM"
console.log(times.dhuhr);       // e.g. "12:30 PM"
console.log(times.asr_shafii);  // e.g. "03:58 PM"
console.log(times.asr_hanafi);  // e.g. "05:07 PM"
console.log(times.maghrib);     // e.g. "06:40 PM"
console.log(times.isha);        // e.g. "07:56 PM"
```

More detailed examples are included at the bottom of `AlaHazratPrayerEngine.js`.

## Origin

Originally built as part of [Dar Al-Malik](https://dar-al-malik-app.netlify.app), an Islamic super-app covering prayer times, Quran, Hadith, and more. Extracted here as a standalone engine since it has no dependency on the rest of that app.

## License

MIT — free to use, modify, and distribute.
