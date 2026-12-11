/**
 * OpenDate - Geographic Privacy & 4-Character Geohash Engine
 * Exact street coordinates are never sent to any relay.
 * Discovery is indexed on a coarse 4-character geohash grid (~25 mi x 12 mi box)
 * with a 9-cell bounding box neighbor query to eliminate border boundary misses.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

const OFFLINE_HUBS = [
  { name: 'Roma', lat: 41.9028, lon: 12.4964 },
  { name: 'Milano', lat: 45.4642, lon: 9.1900 },
  { name: 'Bologna', lat: 44.4949, lon: 11.3426 },
  { name: 'Firenze', lat: 43.7696, lon: 11.2558 },
  { name: 'Napoli', lat: 40.8518, lon: 14.2681 },
  { name: 'Torino', lat: 45.0703, lon: 7.6869 },
  { name: 'Palermo', lat: 38.1157, lon: 13.3615 },
  { name: 'Catania', lat: 37.5079, lon: 15.0830 },
  { name: 'Bari', lat: 41.1171, lon: 16.8719 },
  { name: 'Venezia', lat: 45.4408, lon: 12.3155 },
  { name: 'Paris', lat: 48.8566, lon: 2.3522 },
  { name: 'Berlin', lat: 52.5200, lon: 13.4050 },
  { name: 'Madrid', lat: 40.4168, lon: -3.7038 },
  { name: 'Barcelona', lat: 41.3874, lon: 2.1686 },
  { name: 'London', lat: 51.5074, lon: -0.1278 },
  { name: 'New York', lat: 40.7128, lon: -74.0060 }
];

const OpenDateGeo = {
  /**
   * Encodes latitude and longitude into a geohash of specified length.
   * @param {number} latitude
   * @param {number} longitude
   * @param {number} precision Default 4 chars (~25 mi box)
   * @returns {string}
   */
  encode(latitude, longitude, precision = 4) {
    let latInterval = [-90.0, 90.0];
    let lonInterval = [-180.0, 180.0];
    let isEven = true;
    let bit = 0;
    let ch = 0;
    let geohash = '';

    while (geohash.length < precision) {
      if (isEven) {
        const mid = (lonInterval[0] + lonInterval[1]) / 2;
        if (longitude > mid) {
          ch |= (1 << (4 - bit));
          lonInterval[0] = mid;
        } else {
          lonInterval[1] = mid;
        }
      } else {
        const mid = (latInterval[0] + latInterval[1]) / 2;
        if (latitude > mid) {
          ch |= (1 << (4 - bit));
          latInterval[0] = mid;
        } else {
          latInterval[1] = mid;
        }
      }

      isEven = !isEven;
      if (bit < 4) {
        bit++;
      } else {
        geohash += BASE32[ch];
        bit = 0;
        ch = 0;
      }
    }

    return geohash;
  },

  /**
   * Decodes a geohash to its center lat, lon, and bounding errors.
   * @param {string} geohash
   * @returns {{latitude: number, longitude: number, latErr: number, lonErr: number}}
   */
  decode(geohash) {
    let isEven = true;
    let latInterval = [-90.0, 90.0];
    let lonInterval = [-180.0, 180.0];

    for (let i = 0; i < geohash.length; i++) {
      const cd = BASE32.indexOf(geohash[i]);
      if (cd === -1) continue;

      for (let j = 0; j < 5; j++) {
        const mask = 1 << (4 - j);
        if (isEven) {
          const mid = (lonInterval[0] + lonInterval[1]) / 2;
          if (cd & mask) {
            lonInterval[0] = mid;
          } else {
            lonInterval[1] = mid;
          }
        } else {
          const mid = (latInterval[0] + latInterval[1]) / 2;
          if (cd & mask) {
            latInterval[0] = mid;
          } else {
            latInterval[1] = mid;
          }
        }
        isEven = !isEven;
      }
    }

    const latitude = (latInterval[0] + latInterval[1]) / 2;
    const longitude = (lonInterval[0] + lonInterval[1]) / 2;
    const latErr = (latInterval[1] - latInterval[0]) / 2;
    const lonErr = (lonInterval[1] - lonInterval[0]) / 2;

    return { latitude, longitude, latErr, lonErr };
  },

  /**
   * Calculates the center 4-char geohash and its 8 surrounding perimeter cells (9 cells total).
   * @param {string} centerHash 4-character geohash
   * @returns {string[]} Array of 9 unique 4-character geohashes
   */
  getGeohashWith8Neighbors(centerHash) {
    if (!centerHash || centerHash.length < 4) return [centerHash || 'sr2y'];
    const hash = centerHash.slice(0, 4);
    const { latitude, longitude, latErr, lonErr } = this.decode(hash);

    const latDeltas = [-2 * latErr, 0, 2 * latErr];
    const lonDeltas = [-2 * lonErr, 0, 2 * lonErr];
    const neighbors = new Set();

    for (const dLat of latDeltas) {
      for (const dLon of lonDeltas) {
        const nLat = Math.max(-89.9, Math.min(89.9, latitude + dLat));
        const nLon = Math.max(-179.9, Math.min(179.9, longitude + dLon));
        neighbors.add(this.encode(nLat, nLon, 4));
      }
    }

    return Array.from(neighbors);
  },

  /**
   * Tier 1: Zero-Click IP Geolocation Fallback
   * Uses AbortController with 2-second timeout to prevent UI freezes.
   * @returns {Promise<{label: string, geohash: string}|null>}
   */
  async getIpLocation() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch('https://get.geojs.io/v1/ip/geo.json', { signal: controller.signal });
      clearTimeout(timeoutId);

      if (!res.ok) return null;
      const data = await res.json();
      const lat = parseFloat(data.latitude);
      const lon = parseFloat(data.longitude);
      const city = data.city || data.region || '';
      const region = data.region || '';
      const country = data.country || '';
      const label = city && country && country !== 'Italy'
        ? `${city}, ${country}`
        : (city || region || 'Regional area');
      const geohash = this.encode(lat, lon, 4);
      return { label, geohash };
    } catch (e) {
      // Quietly return null on timeout, CORS, or offline
      return null;
    }
  },

  /**
   * Tier 2: Search by City or 5-Digit US ZIP
   * @param {string} query
   * @returns {Promise<{label: string, geohash: string}|null>}
   */
  async searchLocation(query) {
    const q = (query || '').trim();
    if (!q) return null;

    // A: Check offline hub dictionary
    const hubMatch = OFFLINE_HUBS.find(h => h.name.toLowerCase().includes(q.toLowerCase()));
    if (hubMatch) {
      return {
        label: hubMatch.name,
        geohash: this.encode(hubMatch.lat, hubMatch.lon, 4)
      };
    }

    // B: 5-digit postal code, Italy first then the US
    if (/^\d{5}$/.test(q)) {
      for (const country of ['it', 'us']) {
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 2500);
          const res = await fetch(`https://api.zippopotam.us/${country}/${q}`, { signal: controller.signal });
          clearTimeout(timeoutId);
          if (!res.ok) continue;
          const data = await res.json();
          const place = data.places && data.places[0];
          if (!place) continue;
          const lat = parseFloat(place.latitude);
          const lon = parseFloat(place.longitude);
          const city = place['place name'] || '';
          const region = place['state abbreviation'] || place.state || '';
          const label = country === 'it' ? `${city}, ${region}` : `${city}, ${region}`;
          return { label, geohash: this.encode(lat, lon, 4) };
        } catch (err) {
          console.warn('Postal lookup error:', err);
        }
      }
    }

    // C: Live Nationwide City Geocoder via OpenStreetMap Nominatim
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&q=${encodeURIComponent(q)}&limit=1`;
      const res = await fetch(url, { signal: controller.signal, headers: { 'Accept': 'application/json', 'Accept-Language': 'en,it' } });
      clearTimeout(timeoutId);

      if (res.ok) {
        const items = await res.json();
        if (items && items.length > 0) {
          const item = items[0];
          const lat = parseFloat(item.lat);
          const lon = parseFloat(item.lon);
          const address = item.address || {};
          const city = address.city || address.town || address.village || address.municipality || '';
          const country = address.country || '';
          const label = city && country && country !== 'Italia' ? `${city}, ${country}` : (city || item.display_name || 'Regional area');
          return { label, geohash: this.encode(lat, lon, 4) };
        }
      }
    } catch (err) {
      console.warn('Nominatim lookup error:', err);
    }

    return null;
  },

  /**
   * Tier 3: Optional One-Tap Device GPS
   * @returns {Promise<{label: string, geohash: string}>}
   */
  async getDeviceLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        return reject(new Error('Geolocation is not supported by your browser.'));
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          const geohash = this.encode(lat, lon, 4);
          resolve({ label: 'Current Device Location', geohash });
        },
        (err) => reject(err),
        { timeout: 6000, enableHighAccuracy: false }
      );
    });
  }
};

window.OpenDateGeo = OpenDateGeo;
window.Geo = OpenDateGeo;
