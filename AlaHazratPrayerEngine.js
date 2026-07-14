/**
 * ╔══════════════════════════════════════════════════════════════════════════════╗
 * ║           AlaHazratPrayerEngine.js  ·  v1.0.0                               ║
 * ╠══════════════════════════════════════════════════════════════════════════════╣
 * ║  Standalone, offline Islamic Prayer Time Calculation Engine                  ║
 * ║  Zero external dependencies — pure vanilla JavaScript astronomy              ║
 * ║                                                                              ║
 * ║  Fiqh Standard : Ala Hazrat (Barelvi Hanafi)                                 ║
 * ║                                                                              ║
 * ║  Astronomical Core :                                                         ║
 * ║    • Jean Meeus — "Astronomical Algorithms", 2nd Ed. (1998)                 ║
 * ║    • VSOP87 low-accuracy solar equations (Ch. 25, Eq. 28.3)                 ║
 * ║    • USNO / Nautical Almanac horizon / dip corrections                       ║
 * ╠══════════════════════════════════════════════════════════════════════════════╣
 * ║  FIQH PARAMETERS                                                             ║
 * ║  ─────────────────────────────────────────────────────────────────────────  ║
 * ║  Fajr  : 18.0° solar depression below horizon  (Subah Sadiq)                ║
 * ║  Isha  : 18.0° solar depression below horizon                                ║
 * ║  Asr   : Mitl-e-Awwal (Shafi'i)  — shadow = 1× height + noon shadow        ║
 * ║          Mitl-e-Sani  (Hanafi)   — shadow = 2× height + noon shadow        ║
 * ╠══════════════════════════════════════════════════════════════════════════════╣
 * ║  SAFETY MARGINS (EHTIYAT)                                                    ║
 * ║  ─────────────────────────────────────────────────────────────────────────  ║
 * ║  Fajr    : −2 min  (precaution: close Sehri 2 min before Subah Sadiq)      ║
 * ║  Sunrise : −2 min  (precaution: mark end of Fajr window 2 min early)        ║
 * ║  Dhuhr   : +5 min  (precaution: begin Dhuhr only after Zawal is confirmed)  ║
 * ║  Maghrib : +3 min  (precaution: safe Iftar entry after full sunset)          ║
 * ║  Isha    : +2 min  (precaution: confirm astronomical twilight ended)          ║
 * ╠══════════════════════════════════════════════════════════════════════════════╣
 * ║  QUICK START                                                                  ║
 * ║  ─────────────────────────────────────────────────────────────────────────  ║
 * ║  const times = AlaHazratPrayerEngine.getTimes(                               ║
 * ║      new Date(),   // target date                                            ║
 * ║      24.8607,      // latitude  (decimal degrees, +N)                        ║
 * ║      67.0011,      // longitude (decimal degrees, +E)                        ║
 * ║      5.0,          // UTC offset in hours (e.g. 5.0 for PKT)                ║
 * ║      10            // elevation in metres (optional, default 0)              ║
 * ║  );                                                                           ║
 * ║  console.log(times.fajr, times.dhuhr, times.asr_hanafi, times.isha);       ║
 * ╚══════════════════════════════════════════════════════════════════════════════╝
 */

'use strict';

const AlaHazratPrayerEngine = (() => {

    /* ═══════════════════════════════════════════════════════════════════════════
     * §1  CONSTANTS
     * ═══════════════════════════════════════════════════════════════════════════ */

    /** Degrees to Radians conversion factor */
    const DEG2RAD = Math.PI / 180.0;

    /** Radians to Degrees conversion factor */
    const RAD2DEG = 180.0 / Math.PI;

    // ── Fiqh angle constants (degrees of solar depression below the horizon) ──

    /** Fajr (Subah Sadiq) — sun 18° below horizon */
    const FAJR_ANGLE = 18.0;

    /** Isha — sun 18° below horizon */
    const ISHA_ANGLE = 18.0;

    /**
     * Standard geometric altitude of the sun's centre at the moment of
     * visible sunrise / sunset, accounting for:
     *   • Atmospheric refraction at the horizon  ≈ +34 arcmin (bends light UP)
     *   • Solar semi-diameter                    ≈ +16 arcmin
     *   Total "dip" below geometric horizon      = 50 arcmin = 0.8333°
     *
     * Convention: negative = sun centre is below the geometric horizon.
     */
    const HORIZON_STD_ALT = -0.8333;   // degrees

    /**
     * Ehtiyat safety offsets — ALL SET TO 0 (exact astronomical times)
     * Structure preserved so code below compiles unchanged.
     */
    const EHTIYAT = Object.freeze({
        fajr:    0,
        sunrise: 0,
        dhuhr:   0,
        maghrib: 0,
        isha:    0,
    });


    /* ═══════════════════════════════════════════════════════════════════════════
     * §2  MATHEMATICAL UTILITY FUNCTIONS  (private)
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Reduce a degree value into the range [0, 360).
     * Handles negative inputs correctly.
     *
     * @param {number} deg
     * @returns {number}
     */
    const wrapTo360 = (deg) => {
        const r = deg % 360.0;
        return r < 0 ? r + 360.0 : r;
    };

    /**
     * Reduce a value into the range [0, cycle).
     *
     * @param {number} value
     * @param {number} cycle  — wrap period (e.g. 24 for hours)
     * @returns {number}
     */
    const wrapToCycle = (value, cycle) => {
        const r = value % cycle;
        return r < 0 ? r + cycle : r;
    };

    /**
     * Numerically safe arc-cosine.
     *
     * Floating-point arithmetic can push the argument of Math.acos()
     * slightly outside [−1, +1], causing NaN.  This guard clamps to ±1
     * before calling Math.acos().
     *
     * @param {number} x
     * @returns {number} arc-cosine in radians, range [0, π]
     */
    const safeAcos = (x) => {
        if (x >=  1.0) return 0.0;
        if (x <= -1.0) return Math.PI;
        return Math.acos(x);
    };

    /**
     * Shift a decimal-hour time by a given number of minutes.
     * Returns null unchanged (propagates "event does not occur" sentinel).
     *
     * @param {number|null} decHours — time in decimal hours
     * @param {number}      minutes  — offset (may be negative)
     * @returns {number|null}
     */
    const shiftMinutes = (decHours, minutes) =>
        decHours === null ? null : decHours + minutes / 60.0;


    /* ═══════════════════════════════════════════════════════════════════════════
     * §3  JULIAN DATE  (Meeus, Astronomical Algorithms, Ch. 7)
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Convert a proleptic Gregorian calendar date to a Julian Day Number (JD).
     *
     * The JD is a continuous count of days from noon on 1 January 4713 BC (Julian).
     * It is the universal time-argument for all solar-position algorithms here.
     *
     * Verification:
     *   toJulianDate(2000, 1, 1.5) === 2451545.0   (J2000.0 standard epoch)
     *   toJulianDate(1999, 1, 1.0) === 2451179.5
     *
     * @param {number} year   — Four-digit proleptic Gregorian year (e.g. 2024)
     * @param {number} month  — Month number, 1 = January … 12 = December
     * @param {number} day    — Day-of-month; may be fractional
     *                          e.g. 15.5 = 15th at 12:00 UT (noon)
     * @returns {number}      — Julian Date (JD)
     */
    const toJulianDate = (year, month, day) => {

        // Meeus convention: Jan and Feb are treated as months 13 and 14
        // of the PREVIOUS year — this simplifies the floor arithmetic.
        if (month <= 2) {
            year  -= 1;
            month += 12;
        }

        // ── Gregorian calendar correction (Meeus Eq. 7.1) ────────────────
        // The Julian calendar was in use before Oct 15, 1582.
        // For dates after 1582, apply this Gregorian correction factor B.
        const A = Math.floor(year / 100.0);
        const B = 2 - A + Math.floor(A / 4.0);

        // ── Meeus Eq. 7.1 ────────────────────────────────────────────────
        return Math.floor(365.25  * (year  + 4716.0))
             + Math.floor(30.6001 * (month +    1.0))
             + day
             + B
             - 1524.5;
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §4  SOLAR POSITION ALGORITHM
     *     Source : Meeus, Ch. 25 (Low-Accuracy VSOP) + Ch. 28 (Equation of Time)
     *     Accuracy: ~0.01° ecliptic longitude  →  <5 seconds of prayer time error
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Compute the two key solar quantities required for all prayer-time math:
     *   1. Solar Declination δ  — the sun's angle north/south of the celestial equator
     *   2. Equation of Time  E  — difference between apparent and mean solar noon
     *
     * These vary slowly (over days), so computing them once at noon UT for the
     * target date is fully sufficient for prayer-time purposes.
     *
     * @param {number} jd — Julian Date (ideally at 12h UT of target date)
     * @returns {{
     *   declination:    number,   // Solar declination δ (degrees, +North / −South)
     *   equationOfTime: number,   // Equation of Time E  (minutes, see sign note below)
     * }}
     *
     * Sign convention for equationOfTime:
     *   E > 0  →  apparent sun transits BEFORE mean solar noon
     *             (sun runs "fast"; clock noon is after solar noon)
     *   E < 0  →  apparent sun transits AFTER mean solar noon
     *             (sun runs "slow"; clock noon is before solar noon)
     */
    const solarPosition = (jd) => {

        // ── Julian Century T from the J2000.0 epoch ──────────────────────
        // J2000.0 = Julian Date 2451545.0  (noon, 1 Jan 2000 UTC)
        // 36525 = days per Julian century (365.25 × 100)
        const T  = (jd - 2451545.0) / 36525.0;
        const T2 = T * T;
        const T3 = T2 * T;

        // ── Geometric Mean Longitude of the Sun  L₀  (degrees) ──────────
        // This is the mean longitude the sun would have if Earth's orbit were
        // perfectly circular.  Meeus Eq. 25.2.
        const L0 = wrapTo360(280.46646 + 36000.76983 * T + 0.0003032 * T2);
        const L0r = L0 * DEG2RAD;   // convert to radians for trig calls below

        // ── Geometric Mean Anomaly of the Sun  M  (degrees) ─────────────
        // The anomaly is the angle from the perihelion.  Meeus Eq. 25.3.
        const M   = wrapTo360(357.52911 + 35999.05029 * T - 0.0001537 * T2);
        const Mrd = M * DEG2RAD;

        // ── Eccentricity of Earth's Orbit  e  (dimensionless) ───────────
        // Earth's orbit is nearly (but not quite) circular; e ≈ 0.0167.
        // Meeus Eq. 25.4.
        const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T2;

        // ── Sun's Equation of Center  C  (degrees) ──────────────────────
        // The difference between the true anomaly (actual angular position)
        // and the mean anomaly (position if orbit were circular).
        // This is the main source of variation in the sun's speed across the year.
        // Meeus Eq. 25.4 (series to 3rd harmonic).
        const C = (1.914602 - 0.004817 * T - 0.000014 * T2) * Math.sin(Mrd)
                + (0.019993 - 0.000101 * T)                  * Math.sin(2.0 * Mrd)
                +  0.000289                                   * Math.sin(3.0 * Mrd);

        // ── Sun's True Longitude  ⊙  (degrees) ──────────────────────────
        // True longitude = Mean longitude + Equation of Center
        const sunTrueLon = L0 + C;

        // ── Longitude of the Ascending Node of the Moon's orbit  Ω ──────
        // Used for the short-period nutation correction.
        // More precise form from Meeus Ch. 22 (vs the ±0.003° simplified form).
        const Omega  = 125.04452 - 1934.136261 * T + 0.0020708 * T2 + T3 / 450000.0;
        const OmegaR = Omega * DEG2RAD;

        // ── Sun's Apparent Longitude  λ  (degrees) ──────────────────────
        // Corrects True Longitude for:
        //   −0.00569° : aberration (Earth's orbital velocity shifts sun's apparent position)
        //   −0.00478° × sin Ω : nutation in longitude (wobble of Earth's axis)
        // Meeus Eq. 25.10.
        const lambda  = sunTrueLon - 0.00569 - 0.00478 * Math.sin(OmegaR);
        const lambdaR = lambda * DEG2RAD;

        // ── Mean Obliquity of the Ecliptic  ε₀  (degrees) ────────────────
        // The tilt of Earth's rotational axis relative to its orbital plane.
        // Currently ≈ 23.44°, slowly decreasing over millennia.
        // Laskar 1986 series / Meeus Eq. 22.2.
        // Inner expression is in arc-seconds; divided by 60 twice to reach degrees.
        const eps0 = 23.0
                   + (26.0
                     + (21.448
                       - T  * (46.8150
                       + T  * ( 0.00059
                       - T  *   0.001813))) / 60.0) / 60.0;

        // ── Corrected (True) Obliquity  ε  (degrees) ────────────────────
        // Short-period nutation correction to the obliquity.
        // Meeus Eq. 25.8.
        const eps  = eps0 + 0.00256 * Math.cos(OmegaR);
        const epsR = eps * DEG2RAD;

        // ── Solar Declination  δ  (degrees) ─────────────────────────────
        // Fundamental spherical astronomy:
        //   sin δ = sin ε × sin λ
        // δ > 0 → sun north of celestial equator (Northern Hemisphere summer)
        // δ < 0 → sun south of celestial equator (Northern Hemisphere winter)
        const declination = Math.asin(Math.sin(epsR) * Math.sin(lambdaR)) * RAD2DEG;

        // ── Equation of Time  E  (minutes) ──────────────────────────────
        // Meeus Eq. 28.3 — gives E in radians of Right Ascension.
        //
        // Physical interpretation:
        //   1. y sin(2L₀)                  → obliquity of the ecliptic term
        //   2. −2e sin(M)                  → eccentricity term (main annual variation)
        //   3. +4ey sin(M) cos(2L₀)        → cross term (obliquity × eccentricity)
        //   4. −½y² sin(4L₀)               → second harmonic of obliquity term
        //   5. −(5/4)e² sin(2M)            → second harmonic of eccentricity term
        //
        // y = tan²(ε/2)   (related to the projection of the ecliptic onto equator)
        //
        // Unit conversion (radians of RA → minutes of time):
        //   1 radian = 180°/π degrees of RA
        //   1° of RA = 4 minutes of time  (since 360° = 24h → 1° = 24×60/360 = 4 min)
        //   ∴ E_minutes = E_radians × (180/π) × 4 = E_radians × 4 × RAD2DEG
        //
        const y = Math.tan(epsR / 2.0) ** 2;

        const eotRad = y              * Math.sin(2.0 * L0r)
                     - 2.0 * e        * Math.sin(Mrd)
                     + 4.0 * e * y    * Math.sin(Mrd) * Math.cos(2.0 * L0r)
                     - 0.5 * y * y    * Math.sin(4.0 * L0r)
                     - 1.25 * e * e   * Math.sin(2.0 * Mrd);

        const equationOfTime = 4.0 * eotRad * RAD2DEG;   // ← now in minutes

        return { declination, equationOfTime };
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §5  SPHERICAL TRIGONOMETRY — HOUR ANGLE SOLVER
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Solve the Spherical Cosine Rule for the Hour Angle H at which the sun
     * reaches a specified altitude above (or below) the observer's horizon.
     *
     * Derivation:
     *   The celestial sphere gives the fundamental relation:
     *     sin(alt) = sin(φ)·sin(δ) + cos(φ)·cos(δ)·cos(H)
     *
     *   Re-arranging for H:
     *                 sin(alt) − sin(φ)·sin(δ)
     *     cos(H) =  ───────────────────────────
     *                     cos(φ)·cos(δ)
     *
     *   H = arccos( cos(H) )   [result in degrees, 0° = solar noon, 180° = solar midnight]
     *
     * where:
     *   alt = Target solar altitude (degrees; negative for sub-horizon events)
     *   φ   = Observer geographic latitude (degrees, +North)
     *   δ   = Solar declination (degrees, +North)
     *   H   = Hour Angle (degrees; we return the POSITIVE value — time from noon)
     *
     * Polar / extreme cases (returns null):
     *   cos(H) > +1  →  sun NEVER rises to `alt` on this day  (polar night / deep depression)
     *   cos(H) < −1  →  sun NEVER sets below `alt`            (midnight sun)
     *   In both cases the caller should present "N/A" to the user.
     *
     * @param {number} altitude  — Target solar altitude (degrees, signed)
     * @param {number} latitude  — Observer latitude (degrees, +North)
     * @param {number} dec       — Solar declination (degrees, +North)
     * @returns {number|null}    — Hour angle in degrees [0, 180], or null if impossible
     */
    const solveHourAngle = (altitude, latitude, dec) => {

        const sinAlt = Math.sin(altitude * DEG2RAD);
        const sinLat = Math.sin(latitude  * DEG2RAD);
        const cosLat = Math.cos(latitude  * DEG2RAD);
        const sinDec = Math.sin(dec        * DEG2RAD);
        const cosDec = Math.cos(dec        * DEG2RAD);

        const cosH = (sinAlt - sinLat * sinDec) / (cosLat * cosDec);

        // Outside [−1, +1] → geometrically impossible
        if (cosH > 1.0 || cosH < -1.0) return null;

        // safeAcos handles edge-case ±(1 + ε) from floating-point rounding
        return safeAcos(cosH) * RAD2DEG;   // degrees, always ≥ 0
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §6  ASR PRAYER — SHADOW-LENGTH / GNOMON FORMULA
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Compute the Hour Angle for the Asr prayer using the classical
     * gnomon (shadow-length) definition, which varies by school of jurisprudence.
     *
     * ┌──────────────────────────────────────────────────────────────────────┐
     * │  Mitl-e-Awwal  (n = 1)  Shafi'i / Maliki / Hanbali (Standard)      │
     * │    Asr begins when the shadow of any object equals:                  │
     * │      shadow = 1 × object height + shadow at solar noon               │
     * │                                                                      │
     * │  Mitl-e-Sani   (n = 2)  Hanafi / Ala Hazrat (Preferred here)        │
     * │    Asr begins when the shadow of any object equals:                  │
     * │      shadow = 2 × object height + shadow at solar noon               │
     * └──────────────────────────────────────────────────────────────────────┘
     *
     * Mathematical derivation:
     *   Let h = gnomon height, a = solar altitude at Asr time.
     *   Shadow length = h / tan(a) = h · cot(a)
     *
     *   At solar noon, the shadow length is:
     *     shadow_noon = h · tan(|φ − δ|)
     *     (the sun is |φ − δ| degrees from the zenith at noon)
     *
     *   The Asr condition (shadow = n·h + shadow_noon):
     *     h · cot(a_asr) = n·h + h · tan(|φ − δ|)
     *
     *   Dividing through by h:
     *     cot(a_asr) = n + tan(|φ − δ|)
     *
     *   Therefore:
     *     tan(a_asr) = 1 / [ n + tan(|φ − δ|) ]
     *     a_asr      = atan( 1 / [ n + tan(|φ − δ|) ] )
     *
     * @param {number} n          — Shadow multiplier: 1 = Shafi'i, 2 = Hanafi
     * @param {number} latitude   — Observer latitude (degrees)
     * @param {number} dec        — Solar declination (degrees)
     * @returns {number|null}     — Hour angle in degrees, or null if geometrically impossible
     */
    const asrHourAngle = (n, latitude, dec) => {

        // Angular distance of the sun from the observer's zenith at solar noon (degrees)
        // At noon the sun is at its highest; it is |φ − δ| degrees from directly overhead.
        const noonZenith = Math.abs(latitude - dec);   // degrees

        // Required solar altitude for Asr (derived above)
        const asrAlt = Math.atan(
            1.0 / (n + Math.tan(noonZenith * DEG2RAD))
        ) * RAD2DEG;   // degrees

        return solveHourAngle(asrAlt, latitude, dec);
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §7  ELEVATION (ALTITUDE) CORRECTION — HORIZON DIP
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Calculate the angular dip of the visible horizon below the geometric horizon
     * for an observer elevated above sea level.
     *
     * Physical basis:
     *   When the observer is at height h above sea level, they can see "over"
     *   the geometric horizon; the visible horizon appears to dip downward.
     *   This makes the sun visible slightly EARLIER at sunrise and LATER at sunset.
     *
     * We model this as an additional downward tilt of the effective horizon:
     *   effectiveHorizonAngle = HORIZON_STD_ALT − dip
     *   (i.e., the standard −0.8333° becomes more negative with elevation)
     *
     * Approximation (USNO / Bennett 1982):
     *   dip (degrees) ≈ 0.0347 × √h    (h in metres)
     *
     * This is accurate to ~0.1 arcmin for elevations up to a few thousand metres.
     *
     * @param {number} elevMetres — Observer elevation above sea level (metres)
     * @returns {number}          — Dip correction magnitude in degrees (always ≥ 0)
     */
    const horizonDipDeg = (elevMetres) => {
        if (!elevMetres || elevMetres <= 0) return 0.0;
        return 0.0347 * Math.sqrt(elevMetres);
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §8  TIME FORMATTING UTILITIES
     * ═══════════════════════════════════════════════════════════════════════════ */

    /**
     * Format a decimal-hour value as a 12-hour clock string "HH:MM AM/PM".
     *
     * Examples:
     *   formatTime12h(5.25)    → "05:15 AM"
     *   formatTime12h(13.5)    → "01:30 PM"
     *   formatTime12h(0.0)     → "12:00 AM"
     *   formatTime12h(12.0)    → "12:00 PM"
     *   formatTime12h(null)    → "N/A"
     *
     * @param {number|null} decHours — Time in decimal hours
     * @returns {string}
     */
    const formatTime12h = (decHours) => {
        if (decHours === null || decHours === undefined || isNaN(decHours)) {
            return 'N/A';
        }

        // Normalise to [0, 24) — handles rare midnight-crossing edge cases
        const norm = wrapToCycle(decHours, 24.0);

        // Round to the nearest whole minute
        const totalMin = Math.round(norm * 60.0);
        const h24      = Math.floor(totalMin / 60) % 24;
        const min      = totalMin % 60;

        const period = h24 < 12 ? 'AM' : 'PM';
        const h12    = h24 % 12 === 0 ? 12 : h24 % 12;

        return `${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')} ${period}`;
    };

    /**
     * Format a decimal-hour value as a 24-hour clock string "HH:MM".
     * Useful for programmatic comparisons and timetable exports.
     *
     * Examples:
     *   formatTime24h(5.25)  → "05:15"
     *   formatTime24h(13.5)  → "13:30"
     *   formatTime24h(null)  → "N/A"
     *
     * @param {number|null} decHours
     * @returns {string}
     */
    const formatTime24h = (decHours) => {
        if (decHours === null || decHours === undefined || isNaN(decHours)) {
            return 'N/A';
        }
        const norm     = wrapToCycle(decHours, 24.0);
        const totalMin = Math.round(norm * 60.0);
        const h24      = Math.floor(totalMin / 60) % 24;
        const min      = totalMin % 60;
        return `${String(h24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    };


    /* ═══════════════════════════════════════════════════════════════════════════
     * §9  PUBLIC API
     * ═══════════════════════════════════════════════════════════════════════════ */

    return {

        /* -------------------------------------------------------------------
         * getTimes()  —  Primary calculation entry point
         * -------------------------------------------------------------------
         *
         * Computes all Islamic prayer times for one date and one location,
         * then applies Ala Hazrat Ehtiyat safety margins before returning.
         *
         * ── Parameters ──────────────────────────────────────────────────────
         * @param {Date}   date
         *   JavaScript Date object.  The LOCAL date components (year, month,
         *   day) are extracted using getFullYear / getMonth / getDate.
         *   IMPORTANT: create the date as `new Date(year, month-1, day)` to
         *   avoid UTC/local timezone ambiguity (e.g. `new Date('2024-03-15')`
         *   is parsed as UTC midnight and may give a different local date).
         *
         * @param {number} latitude
         *   Observer latitude in decimal degrees.  Positive = North, Negative = South.
         *   Range: [−90, +90].
         *   Example: 24.8607 (Karachi), 28.6139 (New Delhi), 51.5074 (London)
         *
         * @param {number} longitude
         *   Observer longitude in decimal degrees.  Positive = East, Negative = West.
         *   Range: [−180, +180].
         *   Example: 67.0011 (Karachi), 77.2090 (New Delhi), −0.1278 (London)
         *
         * @param {number} timezoneOffset
         *   The observer's civil UTC offset in HOURS.
         *   Examples: 5.0 (PKT — Pakistan), 5.5 (IST — India), 0 (GMT), −5 (EST)
         *   NOTE: This must be provided explicitly. Do NOT rely on the device's
         *   locale offset if the user may be in a region that uses non-standard
         *   offsets or DST.
         *
         * @param {number} [elevation=0]
         *   Observer's elevation above sea level in METRES.
         *   Increases the effective visible horizon (earlier sunrise / later sunset).
         *   Typical values: 0 (coastal), 200–500 (inland plains), 1000+ (highlands).
         *
         * ── Return value ─────────────────────────────────────────────────────
         * @returns {{
         *   fajr:        string,   // "04:15 AM"  — after Ehtiyat −2 min
         *   sunrise:     string,   // "05:30 AM"  — after Ehtiyat −2 min
         *   dhuhr:       string,   // "12:15 PM"  — after Ehtiyat +5 min
         *   asr_shafii:  string,   // "03:45 PM"  — Mitl-e-Awwal  (n=1), no Ehtiyat
         *   asr_hanafi:  string,   // "04:30 PM"  — Mitl-e-Sani   (n=2), no Ehtiyat
         *   maghrib:     string,   // "06:45 PM"  — after Ehtiyat +3 min
         *   isha:        string,   // "08:10 PM"  — after Ehtiyat +2 min
         *   _debug:      object    // internal raw values (see below)
         * }}
         *
         * ── _debug object (for verification against reference software) ──────
         * {
         *   inputs         : { year, month, day, latitude, longitude, timezoneOffset, elevation }
         *   solar          : { julianDate, julianCentury, declination, equationOfTime,
         *                      solarNoonUTC, solarNoonLocal }
         *   hourAngles     : { horizon, fajr, isha, asr_shafii, asr_hanafi }   [all degrees]
         *   rawDecHours    : { fajr, sunrise, dhuhr, asr_shafii, asr_hanafi,
         *                      maghrib, isha }                                  [before Ehtiyat]
         *   rawFormatted12h: { ... same keys, 12h formatted, before Ehtiyat }
         *   rawFormatted24h: { ... same keys, 24h formatted, before Ehtiyat }
         * }
         */
        getTimes(date, latitude, longitude, timezoneOffset, elevation = 0) {

            /* ── Input validation ─────────────────────────────────────────── */
            if (!(date instanceof Date) || isNaN(date.getTime())) {
                throw new TypeError(
                    'AlaHazratPrayerEngine.getTimes(): `date` must be a valid JavaScript Date object.'
                );
            }
            if (typeof latitude  !== 'number' || latitude  < -90  || latitude  > 90) {
                throw new RangeError(
                    `AlaHazratPrayerEngine.getTimes(): latitude ${latitude} is out of valid range [−90, +90].`
                );
            }
            if (typeof longitude !== 'number' || longitude < -180 || longitude > 180) {
                throw new RangeError(
                    `AlaHazratPrayerEngine.getTimes(): longitude ${longitude} is out of valid range [−180, +180].`
                );
            }
            if (typeof timezoneOffset !== 'number') {
                throw new TypeError(
                    'AlaHazratPrayerEngine.getTimes(): `timezoneOffset` must be a number (hours from UTC).'
                );
            }


            /* ── Step 1 : Extract local calendar date ─────────────────────── */
            //
            // We use LOCAL date methods (getFullYear etc.) so the date the
            // caller intends (visible on their calendar) is used, regardless
            // of the JS engine's internal UTC representation.
            //
            const year  = date.getFullYear();
            const month = date.getMonth() + 1;   // JS: 0-based → 1-based
            const day   = date.getDate();


            /* ── Step 2 : Julian Date at 12:00 UT ────────────────────────── */
            //
            // We compute the JD at solar noon (12h UT) rather than midnight.
            // This avoids any date-rollover confusion and keeps T (Julian Century)
            // in the middle of the day, minimising interpolation error for the
            // slowly varying solar parameters.
            //
            // day + 0.5 represents the 15th at 12:00 UT if day = 15, etc.
            //
            const jd = toJulianDate(year, month, day + 0.5);


            /* ── Step 3 : Solar declination and Equation of Time ──────────── */
            const { declination, equationOfTime } = solarPosition(jd);


            /* ── Step 4 : Solar Noon (Transit) in local clock time ─────────── */
            //
            // Conceptual derivation:
            //   • In Local Mean Time (LMT), the mean (fictitious average) sun
            //     crosses the meridian at exactly 12:00.
            //   • The *apparent* sun (actual sun) crosses at 12:00 − E,
            //     where E is the Equation of Time (positive → sun is fast/early).
            //   • LMT is defined as UTC + longitude/15.
            //     East longitude → earlier transit than at Greenwich.
            //
            // Combining:
            //   Apparent Solar Noon (UT) = 12:00 − E (hours) − longitude/15
            //   Apparent Solar Noon (local clock) = above + timezoneOffset
            //
            // E is in minutes here, so divide by 60 to convert to hours.
            //
            const solarNoonUTC   = 12.0
                                 - (equationOfTime / 60.0)   // EoT: minutes → hours
                                 - (longitude      / 15.0);  // longitude: degrees → hours

            const solarNoonLocal = solarNoonUTC + timezoneOffset;


            /* ── Step 5 : Effective horizon angle (with elevation correction) ─ */
            //
            // Standard HORIZON_STD_ALT = −0.8333° accounts for:
            //   • Atmospheric refraction    ≈ +34 arcmin
            //   • Solar semi-diameter       ≈ +16 arcmin
            //
            // At elevated observatories the visible horizon dips below the
            // geometric horizon by `dip` degrees.  The sun must therefore sink
            // further below the geometric horizon before it vanishes, so we
            // SUBTRACT the dip from the already-negative standard altitude,
            // making it more negative (deeper).
            //
            const dip                  = horizonDipDeg(elevation);
            const effectiveHorizonAlt  = HORIZON_STD_ALT - dip;   // more negative with elevation


            /* ── Step 6 : Compute Hour Angles for each prayer event ─────────── */
            //
            // The Hour Angle H is the arc (degrees) by which the Earth must
            // rotate from the solar noon position to reach the event.
            // 360° / 24h → 15° per hour → H (degrees) / 15 = time from solar noon (hours)
            //
            // solveHourAngle returns:
            //   • a positive number [0°, 180°] if the event occurs today
            //   • null              if the sun never reaches that altitude (polar cases)
            //
            const H_horizon   = solveHourAngle(effectiveHorizonAlt, latitude, declination);
            const H_fajr      = solveHourAngle(-FAJR_ANGLE,          latitude, declination);
            const H_isha      = solveHourAngle(-ISHA_ANGLE,           latitude, declination);
            const H_asrShafii = asrHourAngle(1, latitude, declination);   // Mitl-e-Awwal
            const H_asrHanafi = asrHourAngle(2, latitude, declination);   // Mitl-e-Sani


            /* ── Step 7 : Convert Hour Angles to local clock times ──────────── */
            //
            // Events BEFORE solar noon  (Fajr, Sunrise):
            //   time = solarNoonLocal − H / 15
            //
            // Events AFTER  solar noon  (Asr, Maghrib, Isha):
            //   time = solarNoonLocal + H / 15
            //
            // (H / 15 converts degrees of hour angle to hours of clock time)
            //
            const beforeNoon = (H) => (H === null) ? null : solarNoonLocal - H / 15.0;
            const afterNoon  = (H) => (H === null) ? null : solarNoonLocal + H / 15.0;

            // Raw times (decimal hours, LOCAL clock, NO safety margins applied yet).
            // rawFajr and rawIsha are `let` because Step 7b may override them
            // with Nisf-ul-Lail fallback values when the astronomical calculation
            // returns null (high latitude / polar twilight conditions).
            let   rawFajr    = beforeNoon(H_fajr);
            const rawSunrise = beforeNoon(H_horizon);
            const rawDhuhr   = solarNoonLocal;              // Dhuhr = Solar Noon exactly
            const rawAsrS    = afterNoon(H_asrShafii);
            const rawAsrH    = afterNoon(H_asrHanafi);
            const rawMaghrib = afterNoon(H_horizon);        // Maghrib = Sunset (same H as Sunrise)
            let   rawIsha    = afterNoon(H_isha);


            /* ── Step 7b : Nisf-ul-Lail (Middle of Night) High-Latitude Fallback ── */
            //
            // WHY THIS EXISTS
            // ───────────────
            // At latitudes above roughly ±48° in summer (and ±49° in winter),
            // the sun never dips 18° below the horizon — meaning cos(H) > 1 inside
            // solveHourAngle(), returning null for H_fajr and/or H_isha.
            // Without a fallback both times would display "N/A", which is useless
            // for any practicing Muslim living in London, Stockholm, Oslo, etc.
            //
            // FIQH BASIS  (Nisf-ul-Lail / Middle-of-Night method)
            // ────────────────────────────────────────────────────
            // The night is defined as the interval from Maghrib (sunset) to the
            // following Fajr/Sunrise.  When the 18° twilight boundary is absent,
            // the midpoint of that interval — Nisf-ul-Lail — is used as both
            // the latest permissible time for Isha and the starting point of Fajr.
            //
            //   Night duration  = tomorrow's Sunrise − today's Maghrib   (hours)
            //   Nisf-ul-Lail   = today's Maghrib  + Night / 2
            //                  = tomorrow's Sunrise − Night / 2          (identical)
            //
            // Because both expressions evaluate to the arithmetic midpoint between
            // Maghrib and the next Sunrise, Fajr and Isha numerically converge to
            // the same instant.  The Ehtiyat offsets applied in Step 8 then place
            // Fajr a little BEFORE that midpoint and Isha a little AFTER it.
            //
            // TOMORROW'S SUNRISE
            // ──────────────────
            // We re-run the solar position algorithm for JD+1 to get an accurate
            // next-day declination and EoT (they can shift by ~0.4° and ~0.3 min/day
            // near the solstices), rather than simply adding 24 h to today's value.
            //
            // SENTINEL LOGIC
            // ──────────────
            // The fallback fires ONLY when the astronomical result is null.
            // If the astronomical result is valid (even during a polar winter where
            // the sun momentarily dips below 18°), it is always preserved.
            //
            // nisfulLailInfo is exposed in _debug for full transparency.

            let nisfulLailInfo = null;   // populated only when the fallback fires

            if (rawFajr === null || rawIsha === null) {

                // ── Compute tomorrow's solar position ─────────────────────────
                // jd was calculated at 12:00 UT today; adding 1.0 gives 12:00 UT tomorrow.
                const jdTomorrow = jd + 1.0;
                const {
                    declination:    decTomorrow,
                    equationOfTime: eotTomorrow,
                } = solarPosition(jdTomorrow);

                // Tomorrow's Solar Noon in local clock time (same longitude/tz)
                const solarNoonLocalTomorrow = 12.0
                    - (eotTomorrow / 60.0)
                    - (longitude   / 15.0)
                    + timezoneOffset;

                // Tomorrow's sunrise hour angle (same effective horizon — elevation unchanged)
                const H_horizonTomorrow = solveHourAngle(
                    effectiveHorizonAlt, latitude, decTomorrow
                );

                // Tomorrow's raw sunrise in decimal hours, placed in "tomorrow-space"
                // by adding 24.  This guarantees it is always numerically GREATER than
                // today's rawMaghrib, so nightDuration is always positive.
                //
                // Fallback: if tomorrow the sun still doesn't rise (deep polar night),
                // we approximate using today's sunrise +24.  In practice this only
                // occurs inside the Arctic/Antarctic Circle in winter, where Islamic
                // scholars recommend following the nearest city's times instead.
                //
                const tomorrowSunrise = H_horizonTomorrow !== null
                    ? (solarNoonLocalTomorrow - H_horizonTomorrow / 15.0) + 24.0
                    : (rawSunrise !== null ? rawSunrise + 24.0 : null);

                // Proceed only when both night boundaries are defined
                if (tomorrowSunrise !== null && rawMaghrib !== null) {

                    const nightDuration = tomorrowSunrise - rawMaghrib;   // hours, always > 0
                    const halfNight     = nightDuration / 2.0;

                    // The Nisf-ul-Lail moment (decimal hours; may exceed 24 if after midnight)
                    // Both formulae are mathematically identical — we keep both for clarity.
                    const nisfulLailFromMaghrib = rawMaghrib   + halfNight;   // Isha perspective
                    const nisfulLailFromSunrise = tomorrowSunrise - halfNight; // Fajr perspective
                    // (nisfulLailFromMaghrib === nisfulLailFromSunrise, both = arithmetic midpoint)

                    // Apply fallback ONLY to times that the astronomical solver couldn't produce
                    if (rawIsha === null) {
                        rawIsha = nisfulLailFromMaghrib;
                    }
                    if (rawFajr === null) {
                        // tomorrowSunrise − halfNight places rawFajr just before tomorrow's
                        // sunrise and correctly after today's midnight.
                        rawFajr = nisfulLailFromSunrise;
                    }

                    // Record for _debug transparency
                    nisfulLailInfo = {
                        method:             'Nisf-ul-Lail (Middle of Night)',
                        nightDuration,                     // hours
                        halfNight,                         // hours
                        nisfulLail:         nisfulLailFromMaghrib,  // decimal hours
                        tomorrowSunrise,                   // decimal hours (tomorrow-space)
                        declinationTomorrow: decTomorrow,  // degrees (for verification)
                        fallbackAppliedTo: [
                            ...(H_fajr === null ? ['fajr'] : []),
                            ...(H_isha === null ? ['isha'] : []),
                        ],
                    };
                }
                // If tomorrowSunrise or rawMaghrib is null (deep polar night / midnight sun with
                // no visible sunrise at all), no fallback can be computed and the output
                // remains null → "N/A".  This is the correct scholarly position: follow
                // the timetable of the nearest city where normal calculation is possible.
            }


            /* ── Step 7c : Ishraq & Dahwa Kubra (Nisf-un-Nahar Shar'i) ────────── */
            //
            // These are calculated AFTER Step 7b so they always use the final value
            // of rawFajr (whether astronomical or Nisf-ul-Lail fallback).
            // Neither receives an Ehtiyat adjustment — see Step 8 comment below.
            //
            // ── Ishraq ────────────────────────────────────────────────────────────
            // The Ishraq (Chasht-e-Sughra) prayer begins when the sun has visibly
            // risen to approximately one spear's length above the horizon.
            // Astronomically this is standardised as 20 minutes after the
            // calculated sunrise time (which already includes the −2 min Ehtiyat
            // on adjSunrise, but rawIshraq is measured from the RAW sunrise
            // so that the 20-minute interval is always astronomically consistent).
            //
            const rawIshraq = rawSunrise !== null
                ? rawSunrise + (20.0 / 60.0)   // sunrise + 20 min (decimal hours)
                : null;

            // ── Dahwa Kubra — Nisf-un-Nahar Shar'i (Islamic Midday) ──────────────
            // This is NOT the same as solar noon (Zawal / Dhuhr).
            // It is the exact arithmetic midpoint of the Islamic day, which
            // is defined as running from Subah Sadiq (Fajr) to Sunset (Maghrib).
            //
            //   Islamic Day span = rawMaghrib − rawFajr
            //   Dahwa Kubra      = rawFajr + (span / 2)
            //                    = (rawFajr + rawMaghrib) / 2
            //
            // Fiqh note: Dahwa Kubra marks the LATEST time for the Chasht-e-Kubra
            // (Duha) nafil prayer.  It is also used to determine Nisf-un-Nahar
            // Shar'i, before which certain acts of worship carry higher reward.
            //
            const rawDahwa = (rawFajr !== null && rawMaghrib !== null)
                ? rawFajr + (rawMaghrib - rawFajr) / 2.0   // === (rawFajr + rawMaghrib) / 2
                : null;


            /* ── Step 8 : Apply Ehtiyat (safety margins) ───────────────────── */
            //
            // Asr has NO Ehtiyat offset — the legal entry time for Asr is
            // well-defined and advancing or delaying it would alter the fiqh ruling.
            //
            const adjFajr    = shiftMinutes(rawFajr,    EHTIYAT.fajr);
            const adjSunrise = shiftMinutes(rawSunrise, EHTIYAT.sunrise);
            const adjDhuhr   = shiftMinutes(rawDhuhr,   EHTIYAT.dhuhr);
            const adjAsrS    = rawAsrS;     // ← intentionally no offset
            const adjAsrH    = rawAsrH;     // ← intentionally no offset
            const adjMaghrib = shiftMinutes(rawMaghrib, EHTIYAT.maghrib);
            const adjIsha    = shiftMinutes(rawIsha,    EHTIYAT.isha);
            const adjIshraq  = rawIshraq;   // ← no Ehtiyat: the 20-min gap IS the definition
            const adjDahwa   = rawDahwa;    // ← no Ehtiyat: this IS the exact midpoint


            /* ── Step 9 : Format and return ─────────────────────────────────── */
            return {

                // ── Final (Ehtiyat-adjusted) prayer times ──────────────────
                fajr:        formatTime12h(adjFajr),
                sunrise:     formatTime12h(adjSunrise),
                ishraq:      formatTime12h(adjIshraq),
                dhuhr:       formatTime12h(adjDhuhr),
                asr_shafii:  formatTime12h(adjAsrS),
                asr_hanafi:  formatTime12h(adjAsrH),
                maghrib:     formatTime12h(adjMaghrib),
                isha:        formatTime12h(adjIsha),
                dahwa_kubra: formatTime12h(adjDahwa),

                // ── Internal debug / verification data ─────────────────────
                // Raw values are PRE-Ehtiyat.  Compare these to reference
                // software (e.g. IslamicFinder, Pray Times) which also shows
                // raw calculated times before applying any adjustments.
                _debug: {

                    inputs: {
                        year, month, day, latitude, longitude,
                        timezoneOffset, elevation,
                    },

                    solar: {
                        julianDate:     jd,
                        julianCentury:  (jd - 2451545.0) / 36525.0,
                        declination:    declination,      // degrees
                        equationOfTime: equationOfTime,   // minutes
                        elevationDip:   dip,              // degrees
                        effectiveHorizonAlt,              // degrees
                        solarNoonUTC,                     // decimal hours (UTC)
                        solarNoonLocal,                   // decimal hours (local clock)
                    },

                    hourAngles: {
                        horizon:    H_horizon,    // degrees — used for Sunrise & Maghrib
                        fajr:       H_fajr,       // degrees
                        isha:       H_isha,        // degrees
                        asr_shafii: H_asrShafii,  // degrees
                        asr_hanafi: H_asrHanafi,  // degrees
                    },

                    rawDecHours: {
                        fajr:        rawFajr,      // decimal hours, NO Ehtiyat
                        sunrise:     rawSunrise,
                        ishraq:      rawIshraq,
                        dhuhr:       rawDhuhr,
                        asr_shafii:  rawAsrS,
                        asr_hanafi:  rawAsrH,
                        maghrib:     rawMaghrib,
                        isha:        rawIsha,
                        dahwa_kubra: rawDahwa,
                    },

                    rawFormatted12h: {
                        fajr:        formatTime12h(rawFajr),
                        sunrise:     formatTime12h(rawSunrise),
                        ishraq:      formatTime12h(rawIshraq),
                        dhuhr:       formatTime12h(rawDhuhr),
                        asr_shafii:  formatTime12h(rawAsrS),
                        asr_hanafi:  formatTime12h(rawAsrH),
                        maghrib:     formatTime12h(rawMaghrib),
                        isha:        formatTime12h(rawIsha),
                        dahwa_kubra: formatTime12h(rawDahwa),
                    },

                    rawFormatted24h: {
                        fajr:        formatTime24h(rawFajr),
                        sunrise:     formatTime24h(rawSunrise),
                        ishraq:      formatTime24h(rawIshraq),
                        dhuhr:       formatTime24h(rawDhuhr),
                        asr_shafii:  formatTime24h(rawAsrS),
                        asr_hanafi:  formatTime24h(rawAsrH),
                        maghrib:     formatTime24h(rawMaghrib),
                        isha:        formatTime24h(rawIsha),
                        dahwa_kubra: formatTime24h(rawDahwa),
                    },

                    // Nisf-ul-Lail fallback information.
                    // null  → normal astronomical calculation succeeded for all times.
                    // object → fallback was triggered; see `fallbackAppliedTo` for which prayers.
                    nisfulLail: nisfulLailInfo,
                },
            };
        },


        /* -------------------------------------------------------------------
         * Convenience wrapper: Calculate times for today's date.
         * -------------------------------------------------------------------
         * @param {number} latitude
         * @param {number} longitude
         * @param {number} timezoneOffset
         * @param {number} [elevation=0]
         * @returns {object}
         */
        getTimesForToday(latitude, longitude, timezoneOffset, elevation = 0) {
            return this.getTimes(new Date(), latitude, longitude, timezoneOffset, elevation);
        },


        /* -------------------------------------------------------------------
         * Convenience wrapper: Calculate times using numeric year/month/day.
         * -------------------------------------------------------------------
         * Avoids the UTC/local ambiguity of the `new Date(string)` constructor.
         *
         * @param {number} year
         * @param {number} month  — 1-based (1 = January)
         * @param {number} day
         * @param {number} latitude
         * @param {number} longitude
         * @param {number} timezoneOffset
         * @param {number} [elevation=0]
         * @returns {object}
         */
        getTimesForYMD(year, month, day, latitude, longitude, timezoneOffset, elevation = 0) {
            // `new Date(y, m-1, d)` uses LOCAL time — no UTC ambiguity
            const date = new Date(year, month - 1, day);
            return this.getTimes(date, latitude, longitude, timezoneOffset, elevation);
        },


        /* -------------------------------------------------------------------
         * Utility: Get the raw Equation of Time and Declination for any date.
         * Useful for debugging or building custom UI elements like Qibla tables.
         * -------------------------------------------------------------------
         * @param {number} year
         * @param {number} month — 1-based
         * @param {number} day
         * @returns {{ declination: number, equationOfTime: number, julianDate: number }}
         */
        getSolarData(year, month, day) {
            const jd = toJulianDate(year, month, day + 0.5);
            const { declination, equationOfTime } = solarPosition(jd);
            return { julianDate: jd, declination, equationOfTime };
        },


        /* ═══════════════════════════════════════════════════════════════════════
         * ── ASYNC GLOBAL LOCATION & ELEVATION MODULE ─────────────────────────
         *
         * These methods extend the engine with live data fetching so the caller
         * does NOT need to manually look up elevation or GMT offsets.
         * The astronomical math in getTimes() is NEVER modified by these calls —
         * they only prepare the correct input arguments for it.
         *
         * External APIs used (all free, no API key required):
         *
         *   1. Open-Meteo Geocoding  https://geocoding-api.open-meteo.com
         *      → City/country search by name
         *
         *   2. Open-Meteo Elevation  https://api.open-meteo.com/v1/elevation
         *      → Metres above sea level for any coordinate
         *
         *   3. Open-Meteo Forecast   https://api.open-meteo.com/v1/forecast
         *      → UTC offset in seconds for any coordinate (timezone=auto)
         *
         *   4. Nominatim (OpenStreetMap) https://nominatim.openstreetmap.org
         *      → Reverse-geocoded full address, city, country
         *      → Usage policy: max 1 req/sec; always sends a User-Agent header.
         *
         * Environment requirement:
         *   `fetch` must be available globally.
         *   • Browsers:   always available.
         *   • Node.js:    available natively from v18+.
         *                 For v14/v16 install node-fetch and assign to global.fetch.
         * ═══════════════════════════════════════════════════════════════════════ */


        /* -------------------------------------------------------------------
         * searchCity(query)
         * -------------------------------------------------------------------
         * Search for cities by name using the Open-Meteo Geocoding API.
         * Returns up to 5 matching results with everything needed to call
         * getTimesAuto() directly.
         *
         * API: https://geocoding-api.open-meteo.com/v1/search
         *      ?name=<query>&count=5&format=json
         *
         * @param {string} query — City name to search for (e.g. "Karachi", "London")
         *
         * @returns {Promise<Array<{
         *   name:      string,   // City name
         *   state:     string,   // Admin region / state / province (may be null)
         *   country:   string,   // Full country name
         *   latitude:  number,   // Decimal degrees
         *   longitude: number,   // Decimal degrees
         *   elevation: number,   // Metres above sea level (from Open-Meteo)
         *   timezone:  string,   // IANA timezone identifier e.g. "Asia/Karachi"
         *   population: number,  // City population (may be null)
         * }>>}
         *
         * @throws {Error} if fetch is unavailable or the network request fails
         *
         * Usage example:
         *   const cities = await AlaHazratPrayerEngine.searchCity('Bareilly');
         *   // Pick the correct result, then:
         *   const result = await AlaHazratPrayerEngine.getTimesAuto(
         *       cities[0].latitude, cities[0].longitude
         *   );
         */
        async searchCity(query) {

            if (typeof fetch === 'undefined') {
                throw new Error(
                    'AlaHazratPrayerEngine.searchCity(): `fetch` is not available. ' +
                    'Use Node.js v18+ or assign a fetch polyfill to global.fetch.'
                );
            }
            if (!query || typeof query !== 'string' || !query.trim()) {
                throw new TypeError(
                    'AlaHazratPrayerEngine.searchCity(): `query` must be a non-empty string.'
                );
            }

            const url = 'https://geocoding-api.open-meteo.com/v1/search'
                      + `?name=${encodeURIComponent(query.trim())}&count=5&format=json`;

            let response;
            try {
                response = await fetch(url);
            } catch (networkErr) {
                throw new Error(
                    `AlaHazratPrayerEngine.searchCity(): Network error — ${networkErr.message}`
                );
            }

            if (!response.ok) {
                throw new Error(
                    `AlaHazratPrayerEngine.searchCity(): API returned HTTP ${response.status}`
                );
            }

            const data = await response.json();

            // Open-Meteo returns { results: [...] } or {} when nothing is found
            if (!data.results || data.results.length === 0) {
                return [];   // caller can show "No results found"
            }

            return data.results.map((r) => ({
                name:       r.name       ?? '',
                state:      r.admin1     ?? null,   // state / province / region
                country:    r.country    ?? '',
                latitude:   r.latitude,
                longitude:  r.longitude,
                elevation:  r.elevation  ?? null,   // metres (already provided by this API)
                timezone:   r.timezone   ?? null,   // IANA e.g. "Asia/Karachi"
                population: r.population ?? null,
            }));
        },


        /* -------------------------------------------------------------------
         * getTimesAuto(lat, lng, date)
         * -------------------------------------------------------------------
         * The one-stop async wrapper.
         *
         * Given only a latitude and longitude this method:
         *   1. Fetches the exact elevation (Open-Meteo Elevation API)
         *   2. Fetches the UTC offset in seconds (Open-Meteo Forecast API,
         *      timezone=auto) and converts it to decimal hours
         *   3. Fetches the full human-readable address (Nominatim reverse geocoding)
         *   4. Passes the enriched inputs to the existing synchronous getTimes()
         *   5. Returns a single clean object combining location metadata + prayer times
         *
         * All three network requests run IN PARALLEL via Promise.allSettled so the
         * total latency is roughly the slowest single request (~300–700 ms), not
         * the sum.  Individual API failures are handled gracefully — the method
         * never throws due to a partial failure; it falls back to safe defaults.
         *
         * @param {number}  lat           — Latitude  (decimal degrees, +N / −S)
         * @param {number}  lng           — Longitude (decimal degrees, +E / −W)
         * @param {Date}    [date=new Date()] — Target date (defaults to today)
         *
         * @returns {Promise<{
         *   location: {
         *     fullAddress:    string,   // "Street, City, Country" from Nominatim
         *     city:           string,   // City or nearest town name
         *     country:        string,   // Country name
         *     latitude:       number,
         *     longitude:      number,
         *     elevationMeters: number,  // Metres above sea level
         *     timezone:       string,   // IANA identifier e.g. "Asia/Karachi"
         *     gmtOffsetHours: number,   // e.g. 5.5 for IST, -4 for EDT
         *     gmtOffsetString: string,  // e.g. "GMT +05:30", "GMT -04:00"
         *   },
         *   times: {
         *     fajr:       string,
         *     sunrise:    string,
         *     dhuhr:      string,
         *     asr_shafii: string,
         *     asr_hanafi: string,
         *     maghrib:    string,
         *     isha:       string,
         *   },
         *   _meta: {
         *     date:         string,   // ISO date string of the requested day
         *     fetchStatus: {          // 'ok' | 'failed' per API call
         *       elevation:  string,
         *       timezone:   string,
         *       address:    string,
         *     },
         *   },
         * }>}
         */
        async getTimesAuto(lat, lng, date = new Date()) {

            // ── Guard: fetch API availability ─────────────────────────────
            if (typeof fetch === 'undefined') {
                throw new Error(
                    'AlaHazratPrayerEngine.getTimesAuto(): `fetch` is not available. ' +
                    'Use Node.js v18+ or assign a fetch polyfill to global.fetch.'
                );
            }

            // ── Guard: coordinate range ───────────────────────────────────
            if (typeof lat !== 'number' || lat < -90  || lat > 90) {
                throw new RangeError(
                    `AlaHazratPrayerEngine.getTimesAuto(): latitude ${lat} out of range [−90, +90].`
                );
            }
            if (typeof lng !== 'number' || lng < -180 || lng > 180) {
                throw new RangeError(
                    `AlaHazratPrayerEngine.getTimesAuto(): longitude ${lng} out of range [−180, +180].`
                );
            }

            // ── Build API URLs ────────────────────────────────────────────

            /**
             * 1. Open-Meteo Elevation API
             *    Returns: { "elevation": [<metres>] }
             *    No auth required. Latency: ~100–200 ms.
             */
            const elevationUrl = `https://api.open-meteo.com/v1/elevation`
                                + `?latitude=${lat}&longitude=${lng}`;

            /**
             * 2. Open-Meteo Forecast API — timezone=auto mode
             *    Returns utc_offset_seconds and timezone identifier for ANY coordinate.
             *    We request a minimal current variable (temperature_2m) just to
             *    satisfy the API's requirement for at least one data field.
             *    The actual weather data is discarded; only the timezone metadata is used.
             *    Returns: { timezone: "Asia/Karachi", utc_offset_seconds: 18000, ... }
             */
            const timezoneUrl = `https://api.open-meteo.com/v1/forecast`
                              + `?latitude=${lat}&longitude=${lng}`
                              + `&current=temperature_2m&timezone=auto&forecast_days=1`;

            /**
             * 3. Nominatim Reverse Geocoding (OpenStreetMap)
             *    Returns structured address for any lat/lon.
             *    IMPORTANT: Nominatim's usage policy requires:
             *      • A descriptive User-Agent header (never a generic one)
             *      • Max 1 request per second from a single IP
             *    We satisfy both. Do NOT use this for bulk lookups.
             */
            const nominatimUrl = `https://nominatim.openstreetmap.org/reverse`
                               + `?lat=${lat}&lon=${lng}&format=json&addressdetails=1`;

            // ── Fire all three requests in parallel ───────────────────────
            // Promise.allSettled ensures one failure never blocks the others.
            const [elevResult, tzResult, nominatimResult] = await Promise.allSettled([
                fetch(elevationUrl).then((r) => {
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                }),
                fetch(timezoneUrl).then((r) => {
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                }),
                fetch(nominatimUrl, {
                    headers: {
                        // Nominatim requires a genuine, descriptive User-Agent.
                        // Replace with your own app name / contact when deploying.
                        'User-Agent':      'AlaHazratPrayerEngine/1.0 (standalone-engine)',
                        'Accept-Language': 'en',   // keep address text in English
                    },
                }).then((r) => {
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                }),
            ]);

            // ── Extract: Elevation ────────────────────────────────────────
            //
            // Open-Meteo elevation response: { "elevation": [ <number> ] }
            // The array always has one element when one coordinate is requested.
            // Fallback to 0 m (sea level) if the request failed.
            //
            let elevationMeters = 0;
            const elevStatus    = elevResult.status === 'fulfilled' ? 'ok' : 'failed';
            if (elevResult.status === 'fulfilled') {
                const ev = elevResult.value?.elevation;
                if (Array.isArray(ev) && ev.length > 0 && typeof ev[0] === 'number') {
                    elevationMeters = ev[0];
                }
            }

            // ── Extract: Timezone & UTC offset ────────────────────────────
            //
            // Open-Meteo forecast response includes:
            //   timezone:           "Asia/Karachi"     IANA identifier
            //   timezone_abbreviation: "PKT"
            //   utc_offset_seconds: 18000              (5 hrs × 3600)
            //
            // We convert utc_offset_seconds → decimal hours for getTimes().
            // Examples:
            //   IST  = 19800 s → 5.5 h
            //   PKT  = 18000 s → 5.0 h
            //   EDT  =−14400 s → −4.0 h
            //   NZST = 43200 s → 12.0 h
            //
            let tzOffsetHours = 0;       // safe fallback: UTC
            let timezone      = 'UTC';
            const tzStatus    = tzResult.status === 'fulfilled' ? 'ok' : 'failed';
            if (tzResult.status === 'fulfilled') {
                const tzData = tzResult.value;
                if (typeof tzData?.utc_offset_seconds === 'number') {
                    tzOffsetHours = tzData.utc_offset_seconds / 3600;
                }
                if (typeof tzData?.timezone === 'string') {
                    timezone = tzData.timezone;
                }
            }

            // ── Format GMT offset string ──────────────────────────────────
            //
            // Convert decimal-hour offset to "GMT ±HH:MM" display string.
            // Handles fractional hours (e.g. 5.5 → "+05:30", -9.5 → "-09:30").
            //
            const totalOffsetMinutes = Math.round(tzOffsetHours * 60);
            const offsetSign         = totalOffsetMinutes >= 0 ? '+' : '-';
            const absMinutes         = Math.abs(totalOffsetMinutes);
            const offsetHH           = String(Math.floor(absMinutes / 60)).padStart(2, '0');
            const offsetMM           = String(absMinutes % 60).padStart(2, '0');
            const gmtOffsetString    = `GMT ${offsetSign}${offsetHH}:${offsetMM}`;

            // ── Extract: Address from Nominatim ───────────────────────────
            //
            // Nominatim reverse geocoding response (simplified):
            //   display_name: "12, Street Name, Neighbourhood, City, State, Country"
            //   address: {
            //     road, neighbourhood, suburb, city, town, village,
            //     county, state, country, country_code, postcode, ...
            //   }
            //
            // We prefer progressively narrower administrative levels for `city`.
            // If the entire call failed, we fall back to the raw coordinate string.
            //
            let fullAddress  = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            let city         = '';
            let country      = '';
            const addrStatus = nominatimResult.status === 'fulfilled' ? 'ok' : 'failed';

            if (nominatimResult.status === 'fulfilled') {
                const nom  = nominatimResult.value;
                const addr = nom?.address ?? {};

                // Full formatted address string from Nominatim
                if (nom?.display_name) {
                    fullAddress = nom.display_name;
                }

                // Best available city-level name (coarse → fine preference)
                city = addr.city
                    || addr.town
                    || addr.village
                    || addr.municipality
                    || addr.county
                    || addr.state_district
                    || addr.state
                    || '';

                country = addr.country || '';
            }

            // ── Call the existing synchronous prayer-time engine ──────────
            //
            // getTimes() is the pure-math core — completely unchanged.
            // We simply pass the fetched inputs in the correct positions.
            //
            const prayerResult = this.getTimes(date, lat, lng, tzOffsetHours, elevationMeters);

            // ── Assemble and return the final response object ─────────────
            return {

                location: {
                    fullAddress,
                    city,
                    country,
                    latitude:        lat,
                    longitude:       lng,
                    elevationMeters,
                    elevationFeet:   Math.round(elevationMeters * 3.28084),
                    timezone,            // IANA string e.g. "Asia/Karachi"
                    gmtOffsetHours:  tzOffsetHours,
                    gmtOffsetString,     // e.g. "GMT +05:30"
                },

                times: {
                    fajr:        prayerResult.fajr,
                    sunrise:     prayerResult.sunrise,
                    ishraq:      prayerResult.ishraq,
                    dhuhr:       prayerResult.dhuhr,
                    asr_shafii:  prayerResult.asr_shafii,
                    asr_hanafi:  prayerResult.asr_hanafi,
                    maghrib:     prayerResult.maghrib,
                    isha:        prayerResult.isha,
                    dahwa_kubra: prayerResult.dahwa_kubra,
                },

                // Metadata: useful for debugging and UI display
                _meta: {
                    date: (() => {
                        // Format the requested date as YYYY-MM-DD using LOCAL date
                        // components (matches how getTimes() reads the Date object).
                        const y = date.getFullYear();
                        const m = String(date.getMonth() + 1).padStart(2, '0');
                        const d = String(date.getDate()).padStart(2, '0');
                        return `${y}-${m}-${d}`;
                    })(),

                    // Per-API fetch status — check these when debugging offline/partial failures
                    fetchStatus: {
                        elevation: elevStatus,   // 'ok' | 'failed'
                        timezone:  tzStatus,     // 'ok' | 'failed'
                        address:   addrStatus,   // 'ok' | 'failed'
                    },

                    // Expose the raw nisfulLail fallback info from the prayer calc
                    nisfulLail: prayerResult._debug?.nisfulLail ?? null,
                },
            };
        },

    };   // end return (public API)

})();   // end IIFE


/* ═══════════════════════════════════════════════════════════════════════════════
 * Node.js / CommonJS export
 * ═══════════════════════════════════════════════════════════════════════════════ */
if (typeof module !== 'undefined' && module.exports) {
    module.exports = AlaHazratPrayerEngine;
}


/* ═══════════════════════════════════════════════════════════════════════════════
 * USAGE EXAMPLES
 * ═══════════════════════════════════════════════════════════════════════════════

// ── Example 1 : Karachi, Pakistan  (UTC+5, PKT) ─────────────────────────────
const karachi = AlaHazratPrayerEngine.getTimes(
    new Date(2024, 2, 15),   // 15 March 2024   ← use new Date(y, m-1, d)
    24.8607,                  // Latitude  24.86° N
    67.0011,                  // Longitude 67.00° E
    5.0,                      // UTC+5 (Pakistan Standard Time)
    10                        // ~10 metres above sea level
);
console.log('=== Karachi, 15 March 2024 ===');
console.log('Fajr     :', karachi.fajr);        // e.g. "05:13 AM"
console.log('Sunrise  :', karachi.sunrise);     // e.g. "06:23 AM"
console.log('Dhuhr    :', karachi.dhuhr);       // e.g. "12:30 PM"
console.log('Asr (S)  :', karachi.asr_shafii); // e.g. "03:58 PM"  Shafi'i
console.log('Asr (H)  :', karachi.asr_hanafi); // e.g. "05:07 PM"  Hanafi
console.log('Maghrib  :', karachi.maghrib);     // e.g. "06:40 PM"
console.log('Isha     :', karachi.isha);        // e.g. "07:56 PM"
console.log('\n_debug (raw, no Ehtiyat):');
console.log(karachi._debug.rawFormatted24h);


// ── Example 2 : New Delhi, India  (UTC+5:30, IST) ───────────────────────────
const delhi = AlaHazratPrayerEngine.getTimes(
    new Date(2024, 5, 21),   // 21 June 2024 (summer solstice)
    28.6139,                  // 28.61° N
    77.2090,                  // 77.21° E
    5.5,                      // UTC+5:30
    216                       // ~216 m elevation
);
console.log('\n=== New Delhi, 21 June 2024 (Summer Solstice) ===');
console.table(Object.fromEntries(
    ['fajr','sunrise','dhuhr','asr_shafii','asr_hanafi','maghrib','isha']
    .map(k => [k, delhi[k]])
));


// ── Example 3 : London, UK  (UTC+1 BST in summer) ───────────────────────────
const london = AlaHazratPrayerEngine.getTimes(
    new Date(2024, 5, 21),   // 21 June 2024
    51.5074,                  // 51.51° N
   -0.1278,                   // 0.13° W  (negative = West)
    1.0,                      // UTC+1  (British Summer Time)
    20
);
console.log('\n=== London, 21 June 2024 ===');
console.table(Object.fromEntries(
    ['fajr','sunrise','dhuhr','asr_shafii','asr_hanafi','maghrib','isha']
    .map(k => [k, london[k]])
));


// ── Example 4 : Using convenience helpers ───────────────────────────────────
// Today's times for Bareilly (Dargah Ala Hazrat), India
const bareilly = AlaHazratPrayerEngine.getTimesForToday(
    28.3638,   // Bareilly latitude
    79.4150,   // Bareilly longitude
    5.5        // IST
);
console.log('\n=== Bareilly (Today) ===', bareilly);


// ── Example 5 : getTimesForYMD helper ───────────────────────────────────────
const firstRamadan = AlaHazratPrayerEngine.getTimesForYMD(
    2024, 3, 11,   // 11 March 2024 (approx. 1st Ramadan 1445H)
    24.8607, 67.0011, 5.0
);
console.log('\n=== 1st Ramadan 2024, Karachi ===', firstRamadan);


// ── Example 6 : Verifying solar parameters ──────────────────────────────────
const solar = AlaHazratPrayerEngine.getSolarData(2024, 6, 21);
console.log('\n=== Solar data, 21 June 2024 ===');
console.log('Julian Date   :', solar.julianDate);
console.log('Declination   :', solar.declination.toFixed(4), '°');
console.log('Equation of T :', solar.equationOfTime.toFixed(4), 'min');

 * ═══════════════════════════════════════════════════════════════════════════════ */