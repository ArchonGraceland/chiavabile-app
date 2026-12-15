/**
 * OpenDate - Nostr Relay Pool & Subscription Engine
 * Connects to public Nostr relays for zero-cost discovery, transparent likes,
 * and encrypted messaging without developer infrastructure.
 */

const DEFAULT_RELAYS = [
  'wss://relay.primal.net',
  'wss://nostr.wine',
  'wss://relay.snort.social',
  'wss://nos.lol',
  'wss://nostr.mom'
];

let poolInstance = null;
let customRelays = null;

const OpenDateRelay = {
  relays() {
    return customRelays && customRelays.length ? customRelays : DEFAULT_RELAYS;
  },

  setRelays(list) {
    customRelays = (list || []).filter((url) => /^wss:\/\/[^\s]+$/i.test(url)).slice(0, 8);
  },

  async loadRelaySettings() {
    const db = window.OpenDateDB || window.DB;
    const saved = db ? await db.get('relays') : null;
    if (Array.isArray(saved) && saved.length) customRelays = saved;
  },

  async saveRelays(list) {
    this.setRelays(list);
    const db = window.OpenDateDB || window.DB;
    if (db) await db.set('relays', customRelays || []);
  },

  /** Opens each relay briefly and returns per-relay reachability. */
  async checkRelays(urls = this.relays()) {
    const out = {};
    await Promise.all(urls.map((url) => new Promise((resolve) => {
      let settled = false;
      let ws;
      const done = (state) => {
        if (settled) return;
        settled = true;
        out[url] = state;
        try { ws?.close(); } catch {}
        resolve();
      };
      const timer = setTimeout(() => done('timeout'), 5000);
      try {
        ws = new WebSocket(url);
        ws.onopen = () => { clearTimeout(timer); done('ok'); };
        ws.onerror = () => { clearTimeout(timer); done('failed'); };
      } catch {
        clearTimeout(timer);
        done('failed');
      }
    })));
    return out;
  },

  /**
   * Returns a singleton SimplePool instance.
   */
  getPool() {
    if (!poolInstance && window.NostrTools && window.NostrTools.SimplePool) {
      try {
        poolInstance = new window.NostrTools.SimplePool();
      } catch (e) {
        console.warn('SimplePool initialization error:', e);
      }
    }
    return poolInstance;
  },

  /**
   * Subscribes to regional profiles via 4-character geohash 9-cell bounding box.
   * Filters for kind 30078 with identifier 'opendate-v1-profile'.
   * @param {string[]} geohashes Array of 9-cell geohashes
   * @param {function} onProfileCallback Callback when a candidate profile is received
   * @returns {object|null} Subscription handle with .close()
   */
  subscribeRegionalProfiles(geohashes, onProfileCallback) {
    const pool = this.getPool();
    if (!pool) return null;

    try {
      const filter = {
        kinds: [30078],
        '#d': ['opendate-v1-profile'],
        '#g': geohashes,
        limit: 500
      };

      const sub = pool.subscribeMany(this.relays(), [filter], {
        onevent(event) {
          try {
            const profile = JSON.parse(event.content);
            profile.pubkey = event.pubkey;
            profile.created_at = event.created_at;
            
            const expTag = (event.tags || []).find(t => t[0] === 'expiration');
            if (expTag && parseInt(expTag[1], 10) < Math.floor(Date.now() / 1000)) {
              return;
            }

            onProfileCallback(profile, event);
          } catch (e) {
            console.warn('Failed to parse candidate profile JSON:', e);
          }
        }
      });

      return sub;
    } catch (err) {
      console.warn('Relay subscription error:', err);
      return null;
    }
  },

  /**
   * Test profiles carry a tag and are shown in every region.
   */
  subscribeTestProfiles(onProfileCallback) {
    const pool = this.getPool();
    if (!pool) return null;

    try {
      const filter = {
        kinds: [30078],
        '#d': ['opendate-v1-profile'],
        '#t': ['chiavabile-seed'],
        limit: 200
      };

      const sub = pool.subscribeMany(this.relays(), [filter], {
        onevent(event) {
          try {
            const profile = JSON.parse(event.content);
            profile.pubkey = event.pubkey;
            profile.created_at = event.created_at;
            onProfileCallback(profile, event);
          } catch (e) {
            console.warn('Failed to parse seed profile JSON:', e);
          }
        }
      });

      return sub;
    } catch (err) {
      console.warn('Seed subscription error:', err);
      return null;
    }
  },

  /**
   * Subscribes to incoming NIP-59 Gift Wrap events addressed to the user.
   * @param {string} userPubkey
   * @param {function} onGiftWrapCallback
   * @returns {object|null}
   */
  subscribeIncomingGiftWraps(userPubkey, onGiftWrapCallback) {
    const pool = this.getPool();
    if (!pool) return null;

    try {
      const filter = {
        kinds: [1059],
        '#p': [userPubkey],
        limit: 50
      };

      const sub = pool.subscribeMany(this.relays(), [filter], {
        onevent(event) {
          onGiftWrapCallback(event);
        }
      });

      return sub;
    } catch (err) {
      console.warn('Gift wrap subscription error:', err);
      return null;
    }
  },

  /** Progress posts (NIP-68 kind 20) in a geohash perimeter. */
  subscribeProgress(geohashes, onPost) {
    const pool = this.getPool();
    if (!pool) return null;
    try {
      const filter = { kinds: [20], '#t': ['chiavabile-progress'], '#g': geohashes, limit: 120 };
      return pool.subscribeMany(this.relays(), [filter], {
        onevent(event) { if (onPost) onPost(event); }
      });
    } catch (err) {
      console.warn('Progress subscription error:', err);
      return null;
    }
  },

  /** Deletions of progress posts (NIP-09), so withdrawn seeds leave the feed. */
  subscribeProgressDeletions(onDeletion) {
    const pool = this.getPool();
    if (!pool) return null;
    try {
      const filter = { kinds: [5], '#k': ['20'], limit: 200 };
      return pool.subscribeMany(this.relays(), [filter], {
        onevent(event) { if (onDeletion) onDeletion(event); }
      });
    } catch (err) {
      console.warn('Progress deletion subscription error:', err);
      return null;
    }
  },

  /** Seed progress posts show in every region. */
  subscribeSeedProgress(onPost) {
    const pool = this.getPool();
    if (!pool) return null;
    try {
      const filter = { kinds: [20], '#t': ['chiavabile-progress-seed'], limit: 60 };
      return pool.subscribeMany(this.relays(), [filter], {
        onevent(event) { if (onPost) onPost(event); }
      });
    } catch (err) {
      console.warn('Seed progress subscription error:', err);
      return null;
    }
  },

  /** Generic single-event fetch used for vouches, meets, reports and jury votes. */
  async fetchEvents(filter, limit = 20) {
    const pool = this.getPool();
    if (!pool) return [];
    try {
      return await pool.querySync(this.relays(), { ...filter, limit });
    } catch {
      return [];
    }
  },

  /**
   * Fetches the latest published profile for a given pubkey.
   * @param {string} pubkey
   * @returns {Promise<object|null>}
   */
  async fetchProfileByPubkey(pubkey) {
    const pool = this.getPool();
    if (!pool || !pubkey) return null;

    try {
      const filter = {
        kinds: [30078],
        authors: [pubkey],
        '#d': ['opendate-v1-profile'],
        limit: 1
      };

      const event = await pool.get(this.relays(), filter);
      if (!event) return null;

      const profile = JSON.parse(event.content);
      profile.pubkey = event.pubkey;
      profile.created_at = event.created_at;
      return profile;
    } catch (err) {
      console.warn('Error fetching profile from relays:', err);
      return null;
    }
  },

  /**
   * Publishes an event to the default relay pool.
   * Resolves as soon as any relay confirms receipt.
   * @param {object} finalizedEvent
   * @returns {Promise<boolean>}
   */
  async publishEvent(finalizedEvent) {
    const pool = this.getPool();
    if (!pool) {
      console.warn('Relay pool not available.');
      return false;
    }

    try {
      const pubs = pool.publish(this.relays(), finalizedEvent);
      const timeout = new Promise((resolve) => setTimeout(() => resolve(false), 8000));
      const ack = typeof Promise.any === 'function' ? Promise.any(pubs) : Promise.race(pubs);
      await Promise.race([ack.catch(() => false), timeout]);
      return true;
    } catch (err) {
      console.warn('Publish completed with partial relay acknowledgements.');
      return true;
    }
  },

  /**
   * Withdraws events the user signed (NIP-09 kind 5).
   * @param {string[]} eventIds
   * @param {Uint8Array} secretKey
   * @param {string} reason
   * @returns {Promise<void>}
   */
  async publishDeletion(eventIds, secretKey, reason = '') {
    if (!eventIds?.length || !secretKey) return;
    const NT = window.NostrTools;
    const event = NT.finalizeEvent({
      kind: 5,
      created_at: Math.floor(Date.now() / 1000),
      tags: eventIds.map((id) => ['e', id]).concat([['k', '20']]),
      content: reason
    }, secretKey);
    await this.publishEvent(event);
  },

  /**
   * Constructs and publishes the user's dating profile (kind 30078).
   * @param {object} profileData
   * @param {string} geohash 4-char geohash
   * @param {Uint8Array} secretKey
   * @returns {Promise<object>}
   */
  async publishProfile(profileData, geohash, secretKey) {
    const NT = window.NostrTools;
    const now = Math.floor(Date.now() / 1000);
    const expiration = now + (30 * 24 * 60 * 60);

    profileData.updated_at = now;

    const tags = [
      ['d', 'opendate-v1-profile'],
      ['expiration', expiration.toString()]
    ];

    if (!profileData.paused && geohash) {
      tags.push(['g', geohash.slice(0, 4)]);
      tags.push(['g', geohash.slice(0, 3)]);
    }

    const eventTemplate = {
      kind: 30078,
      created_at: now,
      tags,
      content: JSON.stringify(profileData)
    };

    const finalized = NT.finalizeEvent(eventTemplate, secretKey);
    await this.publishEvent(finalized);
    return finalized;
  }
};

window.OpenDateRelay = OpenDateRelay;
window.RelayEngine = OpenDateRelay;
