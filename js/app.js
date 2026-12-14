/**
 * chiavabile - application controller.
 * Forked from OpenDate (MIT). Nostr identity, local IndexedDB, Blossom media.
 */

import { esc, jsArg, safeImageUrl, int } from "./sanitize.js?v=__BUILD__";
import * as Schema from "./schema.js?v=__BUILD__";
import * as MediaSettings from "./media-settings.js?v=__BUILD__";
import * as Deeds from "./deeds.js?v=__BUILD__";

class ChiavabileApp {
  constructor() {
    this.identity = null;
    this.options = window.OPENDATE_OPTIONS || {};
    this.currentGeohash = 'sr2y';
    this.locationLabel = 'Roma';
    this.activeTab = 'discover';
    this.candidateQueue = [];
    this.allCandidates = [];
    this.pinnedPubkey = null;
    this.currentCandidatePhotoIndex = 0;
    this.discoverFilters = this.getDefaultFilters();
    this.activeLikeCandidate = null;
    this.activeLikeTarget = 'Profile';
    this.activeChatPartner = null;
    this.activeCameraStream = null;
    this.myProfile = null;
    this.toastTimeout = null;
    this.isQrVisible = false;
    this.activeReportTarget = null;
    this.discoveryTokens = new Map();
    this.regionalRelaySubscription = null;
    this.deedSubscription = null;
    this.seedDeedSubscription = null;
    this.deedView = { mode: "list" };
    this.deeds = null;
    this.deedRsvps = {};
    this.deedLastByHost = {};
    this.deedDoneForm = false;
    this.mediaSettings = null;
    this.onboardingStep = 0;
    this.userPreferences = {
      dealbreakerSmoking: false,
      dealbreakerDrugs: false
    };
  }

  async init() {
    // 1. Immediately bind DOM events
    this.bindEvents();

    // 2. Set immediate location badge
    this.updateLocationBadge();

    // 3. Load dynamic taxonomies from options.js
    this.options = window.OPENDATE_OPTIONS || {};

    // 4. Initialize local database
    const db = window.OpenDateDB || window.DB;
    if (db) {
      await db.init();
      const savedGeo = await db.get('user_geohash');
      const savedLabel = await db.get('user_location_label');
      if (savedGeo && savedLabel) {
        this.currentGeohash = savedGeo;
        this.locationLabel = savedLabel;
        this.updateLocationBadge();
      }

      const savedFilters = await db.get('discover_filters');
      if (savedFilters) {
        this.discoverFilters = Object.assign(this.getDefaultFilters(), savedFilters);
      } else {
        this.discoverFilters = this.getDefaultFilters();
      }

      this.myProfile = await db.get('my_profile');
      if (!this.myProfile) {
        this.myProfile = this.createDefaultProfile();
        await db.set('my_profile', this.myProfile);
      }

      const prefs = await db.get('user_dealbreaker_prefs');
      if (prefs) this.userPreferences = prefs;
      this.mediaSettings = await MediaSettings.getMediaSettings();
    } else {
      this.myProfile = this.createDefaultProfile();
    }

    // 5. Initialize Sovereign Cryptographic Identity
    const crypto = window.OpenDateCrypto || window.CryptoEngine;
    if (crypto && window.NostrTools) {
      try {
        this.identity = await crypto.getOrCreateIdentity();
      } catch (err) {
        console.warn('Identity initialization warning:', err);
      }
    }

    if (this.identity && db) {
      const seen = (await db.get("device_profiles")) || [];
      if (!seen.includes(this.identity.pubkey)) {
        seen.push(this.identity.pubkey);
        await db.set("device_profiles", seen);
        if (seen.length > 1) this.showToast("Another profile has used this device.");
      }
    }

    // Check for mobile QR login hash (#login=nsec...) or a profile link
    await this.checkLoginHash();
    window.addEventListener('hashchange', () => this.handleHashRoute());

    // 6. Load real candidates & incoming likes
    await this.loadCandidates();
    await this.loadDeeds();
    await this.updateLikesCount();
    this.syncOwnProfileFromRelays();
    this.renewOwnProfile();

    // 7. Render initial active view, then open any deep link
    this.render();
    await this.handleHashRoute();

    // 8. Check first-time visitor landing modal
    await this.checkLandingModal();

    // 9. Non-blocking background IP geolocation
    this.fetchBackgroundIpLocation();

    // 10. Listen for incoming gift wraps from Nostr relays (Likes & DMs)
    this.initRelaySubscriptions();
  }

  createDefaultProfile() {
    return Schema.defaultProfile(this.locationLabel, this.currentGeohash);
  }

  async fetchBackgroundIpLocation() {
    const db = window.OpenDateDB || window.DB;
    const savedGeo = db ? await db.get('user_geohash') : null;
    const manualAt = db ? await db.get('user_geo_manual_at') : 0;
    if (savedGeo && manualAt && Date.now() - manualAt < 7 * 86400000) return;

    const geo = window.OpenDateGeo || window.Geo;
    if (geo && geo.getIpLocation) {
      try {
        const ipLoc = await geo.getIpLocation();
        if (ipLoc && ipLoc.geohash !== this.currentGeohash) {
          this.currentGeohash = ipLoc.geohash;
          this.locationLabel = ipLoc.label;
          this.updateLocationBadge();
          if (db) {
            await db.set('user_geohash', this.currentGeohash);
            await db.set('user_location_label', this.locationLabel);
            await db.set('user_geo_manual_at', Date.now());
          }
          if (this.myProfile && !this.myProfile.locationLabel) {
            this.myProfile.locationLabel = ipLoc.label;
            this.myProfile.geohash = ipLoc.geohash;
            if (db) await db.set('my_profile', this.myProfile);
          }
          await this.loadCandidates();
          if (this.activeTab === 'discover') this.renderDiscoverView();
        }
      } catch (e) {}
    }
  }

  initRelaySubscriptions() {
    const relay = window.OpenDateRelay || window.RelayEngine;
    const crypto = window.OpenDateCrypto || window.CryptoEngine;
    const moderation = window.OpenDateModeration || window.ModerationEngine;
    const db = window.OpenDateDB || window.DB;

    if (!relay || !crypto || !this.identity || !this.identity.pubkey) return;

    relay.subscribeIncomingGiftWraps(this.identity.pubkey, async (wrapEvent) => {
      const unwrapped = await crypto.unwrapGiftWrap(wrapEvent, this.identity.secretKey);
      if (!unwrapped || !unwrapped.rumor) return;

      // Drop if sender is blocked
      if (moderation && await moderation.isBlocked(unwrapped.senderPubkey)) {
        return;
      }

      let data;
      try {
        data = JSON.parse(unwrapped.rumor.content);
      } catch {
        data = unwrapped.rumor;
      }
      if (!data || typeof data !== 'object') return;

      // Inbound Transparent Like & Note
      if (data.type === 'opendate_like') {
        if (db) {
          await db.saveLike({
            id: wrapEvent.id,
            senderPubkey: unwrapped.senderPubkey,
            senderProfile: data.senderProfile || {},
            targetItem: data.targetItem || 'Profile',
            note: data.note || '',
            created_at: wrapEvent.created_at
          });
        }
        await window.ChiavabileReputation?.recordIncomingLike();
        this.showToast('You received a new transparent like.');
        await this.updateLikesCount();
        if (this.activeTab === 'likes') this.renderLikesView();
      }

      // Inbound Direct Message
      if (data.type === 'opendate_chat') {
        if (db) {
          await db.saveMessage({
            id: data.id || wrapEvent.id,
            conversationPubkey: unwrapped.senderPubkey,
            senderPubkey: unwrapped.senderPubkey,
            text: data.text || '',
            created_at: data.created_at || wrapEvent.created_at
          });
        }
        this.showToast('New message received.');
        if (this.activeTab === 'chats') {
          if (this.activeChatPartner && this.activeChatPartner.pubkey === unwrapped.senderPubkey) {
            this.renderThreadView(this.activeChatPartner);
          } else {
            this.renderChatsView();
          }
        }
      }
    });
  }

  updateLocationBadge() {
    const el = document.getElementById('locationLabel');
    if (el) el.textContent = `Near ${this.locationLabel}`;
  }

  async checkLandingModal() {
    const db = window.OpenDateDB || window.DB;
    const visited = db ? await db.get('visited_landing') : false;
    const modal = document.getElementById('landingModal');
    if (!visited && modal) modal.classList.remove('hidden');
  }

  bindEvents() {
    // Navigation Tabs
    const tabs = document.querySelectorAll('.tab-btn');
    tabs.forEach(btn => {
      btn.addEventListener('click', () => {
        tabs.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        this.activeTab = btn.dataset.tab;
        this.activeChatPartner = null;
        this.render();
      });
    });

    // Location Dialog
    const locBtn = document.getElementById('locationBtn');
    const locModal = document.getElementById('locationModal');
    const closeLocBtn = document.getElementById('closeLocModal');
    const saveLocBtn = document.getElementById('saveLocBtn');
    const gpsBtn = document.getElementById('gpsBtn');

    if (locBtn && locModal) {
      locBtn.addEventListener('click', () => {
        locModal.classList.remove('hidden');
        document.getElementById('locInput')?.focus();
      });
    }
    if (closeLocBtn && locModal) {
      closeLocBtn.addEventListener('click', () => locModal.classList.add('hidden'));
    }

    if (saveLocBtn) {
      saveLocBtn.addEventListener('click', async () => {
        const input = document.getElementById('locInput');
        const query = input ? input.value.trim() : '';
        if (!query) {
          this.showToast('Please enter a City, State or 5-digit US ZIP.');
          return;
        }

        const geo = window.OpenDateGeo || window.Geo;
        if (geo) {
          const result = await geo.searchLocation(query);
          if (result) {
            this.currentGeohash = result.geohash;
            this.locationLabel = result.label;
            const db = window.OpenDateDB || window.DB;
            if (db) {
              await db.set('user_geohash', this.currentGeohash);
              await db.set('user_location_label', this.locationLabel);
              await db.set('user_geo_manual_at', Date.now());
            }
            this.updateLocationBadge();
            if (locModal) locModal.classList.add('hidden');
            this.showToast(`Updated search region to ${result.label}`);
            await this.loadCandidates();
            await this.loadDeeds();
            if (this.activeTab === 'discover') this.renderDiscoverView();
            if (this.activeTab === 'deeds') this.renderDeedsView();
          } else {
            this.showToast('Region not found. Try a valid US ZIP or City, State.');
          }
        }
      });
    }

    if (gpsBtn) {
      gpsBtn.addEventListener('click', async () => {
        const geo = window.OpenDateGeo || window.Geo;
        if (!navigator.geolocation) {
          this.showToast('GPS is not supported on this device. Please type your city or ZIP below.');
          return;
        }

        try {
          this.showToast('Reading device coordinates...');
          const result = await geo.getDeviceLocation();
          this.currentGeohash = result.geohash;
          this.locationLabel = result.label;
          const db = window.OpenDateDB || window.DB;
          if (db) {
            await db.set('user_geohash', this.currentGeohash);
            await db.set('user_location_label', this.locationLabel);
            await db.set('user_geo_manual_at', Date.now());
          }
          this.updateLocationBadge();
          if (locModal) locModal.classList.add('hidden');
          this.showToast('Updated search region from device coordinates.');
          await this.loadCandidates();
          await this.loadDeeds();
          if (this.activeTab === 'discover') this.renderDiscoverView();
          if (this.activeTab === 'deeds') this.renderDeedsView();
        } catch (err) {
          this.showToast('GPS unavailable on this desktop. Please enter your City or ZIP code.');
        }
      });
    }

    // Landing Dialog
    const closeLandingBtn = document.getElementById('closeLandingBtn');
    const startBrowsingBtn = document.getElementById('startBrowsingBtn');
    const openSyncFromLandingBtn = document.getElementById('openSyncFromLandingBtn');

    const dismissLanding = async () => {
      const db = window.OpenDateDB || window.DB;
      if (db) await db.set('visited_landing', true);
      document.getElementById('landingModal')?.classList.add('hidden');
    };

    if (closeLandingBtn) closeLandingBtn.addEventListener('click', dismissLanding);
    if (startBrowsingBtn) {
      startBrowsingBtn.addEventListener('click', async () => {
        await dismissLanding();
        const db = window.OpenDateDB || window.DB;
        const ack = db ? await db.get('key_ack') : false;
        if (!ack) this.showKeyModal();
        else this.switchTab('discover');
      });
    }
    if (openSyncFromLandingBtn) {
      openSyncFromLandingBtn.addEventListener('click', async () => {
        await dismissLanding();
        this.showKeyModal();
      });
    }

    document.getElementById('keySavedBtn')?.addEventListener('click', async () => {
      const code = document.getElementById('inviteInput')?.value || '';
      if (code && window.ChiavabileReputation) {
        const inviter = await window.ChiavabileReputation.redeemInvite(code);
        if (inviter) this.myProfile.invited_by = inviter;
        else this.showToast('Invite code not found. You can still continue.');
      }
      const db = window.OpenDateDB || window.DB;
      if (db) await db.set('key_ack', true);
      document.getElementById('keyModal')?.classList.add('hidden');
      this.switchTab('discover');
    });
    document.getElementById('copyKeyBtn')?.addEventListener('click', async () => {
      if (this.identity?.nsec) await navigator.clipboard.writeText(this.identity.nsec);
      this.showToast('Key copied.');
    });
    document.getElementById('downloadKeyBtn')?.addEventListener('click', () => this.downloadKey());
    document.getElementById('restoreKeyBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('restoreKeyInput');
      const status = document.getElementById('keyStatus');
      try {
        const crypto = window.OpenDateCrypto || window.CryptoEngine;
        this.identity = await crypto.importIdentity(input.value.trim());
        const db = window.OpenDateDB || window.DB;
        if (db) await db.set('key_ack', true);
        document.getElementById('keyModal')?.classList.add('hidden');
        this.showToast('Key restored.');
        await this.loadCandidates();
        this.switchTab('discover');
      } catch (err) {
        if (status) status.textContent = err.message;
      }
    });

    // Header Action Buttons
    document.getElementById('howItWorksBtn')?.addEventListener('click', () => {
      this.openHowItWorksModal();
    });

    const closeHowItWorksBtn = document.getElementById('closeHowItWorksBtn');
    const dismissHowItWorksBtn = document.getElementById('dismissHowItWorksBtn');
    const dismissHowItWorks = () => {
      document.getElementById('howItWorksModal')?.classList.add('hidden');
    };
    if (closeHowItWorksBtn) closeHowItWorksBtn.addEventListener('click', dismissHowItWorks);
    if (dismissHowItWorksBtn) dismissHowItWorksBtn.addEventListener('click', dismissHowItWorks);

    document.getElementById('syncBtn')?.addEventListener('click', () => {
      this.switchTab('safety');
    });

    // Discover Filters Modal Actions
    document.getElementById('closeFilterModalBtn')?.addEventListener('click', () => {
      document.getElementById('filterModal')?.classList.add('hidden');
    });

    // Like Modal Actions
    const closeLikeModal = document.getElementById('closeLikeModal');
    const cancelLikeBtn = document.getElementById('cancelLikeBtn');
    const confirmLikeBtn = document.getElementById('confirmLikeBtn');

    const dismissLikeModal = () => {
      document.getElementById('likeNoteModal')?.classList.add('hidden');
      this.activeLikeCandidate = null;
      this.activeLikeTarget = 'Profile';
    };

    if (closeLikeModal) closeLikeModal.addEventListener('click', dismissLikeModal);
    if (cancelLikeBtn) cancelLikeBtn.addEventListener('click', dismissLikeModal);

    if (confirmLikeBtn) {
      confirmLikeBtn.addEventListener('click', async () => {
        const noteInput = document.getElementById('likeNoteInput');
        const note = noteInput ? noteInput.value.trim() : '';
        await this.sendLikeToCandidate(this.activeLikeCandidate, note, this.activeLikeTarget);
        dismissLikeModal();
      });
    }

    // Share Date Plan Modal Actions
    const closeSharePlanBtn = document.getElementById('closeSharePlanBtn');
    const cancelSharePlanBtn = document.getElementById('cancelSharePlanBtn');
    const confirmSharePlanBtn = document.getElementById('confirmSharePlanBtn');

    const dismissSharePlanModal = () => {
      document.getElementById('sharePlanModal')?.classList.add('hidden');
    };

    if (closeSharePlanBtn) closeSharePlanBtn.addEventListener('click', dismissSharePlanModal);
    if (cancelSharePlanBtn) cancelSharePlanBtn.addEventListener('click', dismissSharePlanModal);

    if (confirmSharePlanBtn) {
      confirmSharePlanBtn.addEventListener('click', async () => {
        const loc = document.getElementById('planLocation')?.value.trim() || 'Local Area';
        const notes = document.getElementById('planNotes')?.value.trim() || 'Meetup';
        const moderation = window.OpenDateModeration || window.ModerationEngine;
        if (moderation && this.activeChatPartner) {
          await moderation.shareDatePlan(this.activeChatPartner.name, this.activeChatPartner.pubkey, loc, notes);
          this.showToast('Date plan dispatched.');
        }
        dismissSharePlanModal();
      });
    }

    // Report & Unmatch Modal Actions
    const closeReportBtn = document.getElementById('closeReportBtn');
    const cancelReportBtn = document.getElementById('cancelReportBtn');
    const unmatchOnlyBtn = document.getElementById('unmatchOnlyBtn');
    const confirmReportBtn = document.getElementById('confirmReportBtn');

    const dismissReportModal = () => {
      document.getElementById('reportModal')?.classList.add('hidden');
    };

    if (closeReportBtn) closeReportBtn.addEventListener('click', dismissReportModal);
    if (cancelReportBtn) cancelReportBtn.addEventListener('click', dismissReportModal);

    if (unmatchOnlyBtn) {
      unmatchOnlyBtn.addEventListener('click', async () => {
        if (!this.activeChatPartner) {
          dismissReportModal();
          return;
        }
        const partnerName = this.activeChatPartner.name || 'User';
        const partnerPubkey = this.activeChatPartner.pubkey;
        const db = window.OpenDateDB || window.DB;
        if (db) {
          await db.deleteConversation(partnerPubkey);
          await db.deleteLike(partnerPubkey);
          const allLikes = await db.getAllLikes();
          for (const l of allLikes) {
            if (l.senderPubkey === partnerPubkey || l.id === partnerPubkey) {
              await db.deleteLike(l.id);
            }
          }
          await db.set('unmatched_' + partnerPubkey, true);
        }
        this.showToast(`Silently unmatched with ${partnerName}.`);
        this.activeChatPartner = null;
        dismissReportModal();
        await this.updateLikesCount();
        this.renderChatsView();
      });
    }

    if (confirmReportBtn) {
      confirmReportBtn.addEventListener('click', async () => {
        const reason = document.getElementById('reportReasonSelect')?.value || 'other';
        const notes = document.getElementById('reportNotesInput')?.value.trim() || '';
        if (notes.length < 40) return this.showToast('Add one line, at least 40 characters, saying what happened.');
        const moderation = window.OpenDateModeration || window.ModerationEngine;

        const target = this.activeReportTarget || (this.activeChatPartner ? {
          pubkey: this.activeChatPartner.pubkey,
          name: this.activeChatPartner.name,
          source: 'chat'
        } : null);

        if (!target || !moderation) {
          dismissReportModal();
          return;
        }

        const targetPubkey = target.pubkey;
        const targetName = target.name || 'User';
        const secretKey = this.identity?.secretKey;
        const reporterProfile = this.myProfile;
        const isDiscover = target.source === 'discover';

        // 1. Instant local relief: mute, unmatch, clean DB and purge from view
        const db = window.OpenDateDB || window.DB;
        if (db) {
          await db.deleteConversation(targetPubkey);
          await db.deleteLike(targetPubkey);
          await db.set('unmatched_' + targetPubkey, true);
        }
        await moderation.blockUser(targetPubkey, secretKey);

        if (isDiscover) {
          this.candidateQueue = this.candidateQueue.filter(x => x.pubkey !== targetPubkey);
          if (this.allCandidates) {
            this.allCandidates = this.allCandidates.filter(x => x.pubkey !== targetPubkey);
          }
          this.renderDiscoverView();
        } else {
          this.activeChatPartner = null;
          await this.updateLikesCount();
          this.renderChatsView();
          if (target.source === 'deed') {
            this.deedView = { mode: 'list' };
            this.renderDeedsView();
          }
        }

        dismissReportModal();
        this.activeReportTarget = null;

        // 2. Discover rate-limiting quota check (max 3 per 24 hours)
        if (isDiscover) {
          const quota = await moderation.checkDiscoverReportQuota();
          if (!quota.allowed) {
            this.showToast(`Daily Discover report limit reached (3/24h). ${targetName} blocked locally.`);
            return;
          }
          await moderation.recordDiscoverReportUsage();
        }

        this.showToast(`Blocked ${targetName}. Mining ${isDiscover ? '22-bit' : '20-bit'} PoW report in background...`);

        // 3. Silent background action: tiered PoW + proximity/interaction gating + relay broadcast
        const options = {
          source: isDiscover ? 'discover' : 'chat',
          targetGeohash: target.geohash || this.currentGeohash,
          reporterGeohash: this.currentGeohash,
          difficulty: isDiscover ? 22 : 20,
          discoveryToken: isDiscover ? this.getDiscoveryToken(targetPubkey) : null,
          reporterScore: (await db?.get("reporter_weight")) || 0
        };

        moderation.queueBackgroundReport(targetPubkey, reason, notes, secretKey, reporterProfile, options).then(async (ok) => {
          if (ok) {
            await window.ChiavabileReputation?.invalidate(targetPubkey);
            await new Promise((resolve) => setTimeout(resolve, 1200));
            if (window.ChiavabileReputation && (await window.ChiavabileReputation.reports(targetPubkey)) >= 3) {
              const blocked = (await db?.get('community_suppressed_pubkeys')) || [];
              if (db) {
                await db.set('community_suppressed_pubkeys', [...new Set([...blocked, targetPubkey])]);
                await db.set('reporter_weight', ((await db.get('reporter_weight')) || 0) + 1);
              }
            }
            console.log(`[Moderation] ${isDiscover ? 'Discover (22-bit)' : 'Chat (20-bit)'} PoW report broadcast for ${targetPubkey}`);
          }
        }).catch(err => {
          console.warn('[Moderation] Background report error:', err);
        });
      });
    }

    // Live Camera Verification Modal Actions
    const closeCameraBtn = document.getElementById('closeCameraBtn');
    const cancelCameraIntroBtn = document.getElementById('cancelCameraIntroBtn');
    const cancelCameraStreamBtn = document.getElementById('cancelCameraStreamBtn');
    const dismissCameraErrorBtn = document.getElementById('dismissCameraErrorBtn');
    const startCameraBtn = document.getElementById('startCameraBtn');
    const retryCameraBtn = document.getElementById('retryCameraBtn');
    const captureCameraBtn = document.getElementById('captureCameraBtn');

    const stopCamera = () => {
      if (this.activeCameraStream) {
        this.activeCameraStream.getTracks().forEach(t => t.stop());
        this.activeCameraStream = null;
      }
      document.getElementById('cameraModal')?.classList.add('hidden');
    };

    if (closeCameraBtn) closeCameraBtn.addEventListener('click', stopCamera);
    if (cancelCameraIntroBtn) cancelCameraIntroBtn.addEventListener('click', stopCamera);
    if (cancelCameraStreamBtn) cancelCameraStreamBtn.addEventListener('click', stopCamera);
    if (dismissCameraErrorBtn) dismissCameraErrorBtn.addEventListener('click', stopCamera);

    const showCameraError = (title, desc) => {
      document.getElementById('cameraIntroStep')?.classList.add('hidden');
      document.getElementById('cameraStreamStep')?.classList.add('hidden');
      const errStep = document.getElementById('cameraErrorStep');
      const titleEl = document.getElementById('cameraErrorTitle');
      const descEl = document.getElementById('cameraErrorDesc');
      if (titleEl) titleEl.textContent = title;
      if (descEl) descEl.textContent = desc;
      if (errStep) errStep.classList.remove('hidden');
    };

    const initiateCameraStream = async () => {
      const video = document.getElementById('liveCameraVideo');
      const moderation = window.OpenDateModeration || window.ModerationEngine;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showCameraError(
          'Camera Not Supported',
          'Your browser does not support media device streaming. You can verify your profile from a smartphone browser.'
        );
        return;
      }

      try {
        const stream = await moderation.startLiveCamera(video);
        this.activeCameraStream = stream;
        document.getElementById('cameraIntroStep')?.classList.add('hidden');
        document.getElementById('cameraErrorStep')?.classList.add('hidden');
        document.getElementById('cameraStreamStep')?.classList.remove('hidden');
      } catch (err) {
        let title = 'No Camera Detected';
        let desc = 'We could not detect an available webcam or selfie camera on this computer. You can continue exploring chiavabile and verify your profile later on a phone or device with a camera.';

        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          title = 'Camera Permission Needed';
          desc = 'Camera access was blocked by your browser. Please allow camera permissions in your browser URL bar or settings, then tap Try Again.';
        }

        showCameraError(title, desc);
      }
    };

    if (startCameraBtn) startCameraBtn.addEventListener('click', initiateCameraStream);
    if (retryCameraBtn) retryCameraBtn.addEventListener('click', initiateCameraStream);

    if (captureCameraBtn) {
      captureCameraBtn.addEventListener('click', async () => {
        const video = document.getElementById('liveCameraVideo');
        const moderation = window.OpenDateModeration || window.ModerationEngine;
        if (!video || !moderation || !this.activeCameraStream) return;
        const selfieDataUrl = moderation.captureLiveSelfie(video, this.activeCameraStream);
        this.cameraGesture = this.cameraGesture || ["Blink once", "Turn your head left", "Hold up three fingers", "Touch your ear"][Math.floor(Math.random() * 4)];
        this.activeCameraStream = null;
        try {
          const blob = await (await fetch(selfieDataUrl)).blob();
          const sha = await window.OpenDateMedia.sha256Hex(await blob.arrayBuffer());
          const img = new Image();
          img.src = selfieDataUrl;
          await img.decode();
          const settings = this.mediaSettings || await MediaSettings.getMediaSettings();
          const slot = (this.myProfile.photos || []).findIndex((photo) => !photo);
          await this.addPhotoBlob(blob, sha, img.naturalWidth, img.naturalHeight, slot < 0 ? 0 : slot, settings);
          this.myProfile.verifiedSelfie = true;
          this.myProfile.verifiedAt = Math.floor(Date.now() / 1000);
          this.myProfile.todayPhotoTs = Math.floor(Date.now() / 1000);
          await window.OpenDateDB.set('my_profile', this.myProfile);
          const { profile } = Schema.trimForPublish(this.myProfile);
          if (this.identity?.secretKey) await window.OpenDateRelay.publishProfile(profile, this.myProfile.geohash || this.currentGeohash, this.identity.secretKey);
          document.getElementById('cameraModal')?.classList.add('hidden');
          this.showToast('Camera verified.');
          this.render();
        } catch (err) {
          console.error('Verification photo error:', err);
          this.showToast('Could not save the selfie.');
        }
      });
    }
  }

  switchTab(tabKey) {
    this.debugMode = false;
    const tabs = document.querySelectorAll('.tab-btn');
    tabs.forEach(b => {
      const isMatch = b.dataset.tab === tabKey;
      b.classList.toggle('active', isMatch);
      b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    this.activeTab = tabKey;
    this.activeChatPartner = null;
    this.render();
    if (tabKey === 'profile') {
      this.syncOwnProfileFromRelays();
    }
    if (tabKey === 'deeds') {
      this.loadDeeds().then(() => {
        if (this.activeTab === 'deeds') this.renderDeedsView();
      });
    }
  }

  async syncOwnProfileFromRelays() {
    if (!this.identity?.pubkey) return;
    const relay = window.OpenDateRelay || window.RelayEngine;
    if (!relay || !relay.fetchProfileByPubkey) return;

    try {
      const remoteProfile = await relay.fetchProfileByPubkey(this.identity.pubkey);
      if (remoteProfile) {
        const localUpdated = this.myProfile?.updated_at || 0;
        const remoteUpdated = remoteProfile.updated_at || remoteProfile.created_at || 0;
        if (!this.myProfile?.name || remoteUpdated >= localUpdated) {
          this.myProfile = Object.assign({}, this.myProfile, remoteProfile);
          this.myProfile.updated_at = remoteUpdated;
          const db = window.OpenDateDB || window.DB;
          if (db) await db.set('my_profile', this.myProfile);
          if (this.activeTab === 'profile') this.renderProfileView();
        }
      }
    } catch (e) {
      console.warn('Own profile sync error:', e);
    }
  }

  async updateLikesCount() {
    const db = window.OpenDateDB || window.DB;
    const likes = db ? await db.getAllLikes() : [];
    const countEl = document.getElementById('likesCount');
    if (countEl) countEl.textContent = likes.length.toString();
  }

  /**
   * Real production candidate loading:
   * 1. Loads cached profiles from local IndexedDB.
   * 2. Subscribes to live Nostr relays for the 9-cell geohash perimeter.
   * 3. Discards candidate if it matches the current user's own pubkey or blocked list.
   * 4. Filters candidates using the mutual dealbreaker engine.
   */
  async renewOwnProfile() {
    const p = this.myProfile;
    if (!p?.name || !this.identity?.secretKey) return;
    if (p.updated_at && Date.now() / 1000 - p.updated_at < 20 * 86400) return;
    p.updated_at = Math.floor(Date.now() / 1000);
    const { profile } = Schema.trimForPublish(p);
    await window.OpenDateRelay.publishProfile(profile, p.geohash || this.currentGeohash, this.identity.secretKey);
    await window.OpenDateDB.set("my_profile", p);
  }

  async loadCandidates() {
    const db = window.OpenDateDB || window.DB;
    const geo = window.OpenDateGeo || window.Geo;
    const relay = window.OpenDateRelay || window.RelayEngine;
    const moderation = window.OpenDateModeration || window.ModerationEngine;
    const dealbreakers = window.OpenDateDealbreakers || window.DealbreakerEngine;

    let candidateList = [];

    // 1. Read locally cached profiles from IndexedDB
    if (db) {
      const cached = await db.getAllProfiles();
      candidateList = cached || [];
    }

    // 2. Query live public Nostr relays for the 9-cell geohash bounding box
    if (relay && geo && this.currentGeohash) {
      const boundingCells = this.discoverFilters?.cells === 1
        ? [this.currentGeohash]
        : geo.getGeohashWith8Neighbors(this.currentGeohash);

      if (this.regionalRelaySubscription) {
        try { this.regionalRelaySubscription.close(); } catch (e) {}
      }

      this.regionalRelaySubscription = relay.subscribeRegionalProfiles(boundingCells, (incoming) => this.ingestCandidate(incoming));
      if (this.seedRelaySubscription) {
        try { this.seedRelaySubscription.close(); } catch (e) {}
      }
      if (relay.subscribeTestProfiles) {
        this.seedRelaySubscription = relay.subscribeTestProfiles((incoming) => this.ingestCandidate(incoming));
      }
    }

    // 3. Filter candidates
    const myPubkey = this.identity?.pubkey;
    const unblocked = [];
    for (const c of candidateList) {
      if (myPubkey && c.pubkey === myPubkey) continue;
      if (moderation && await moderation.isBlocked(c.pubkey)) continue;
      if (moderation && await moderation.isSuppressedByCommunity(c.pubkey)) continue;
      if (window.ChiavabileReputation && await window.ChiavabileReputation.hidden(c.pubkey)) continue;
      unblocked.push(c);
    }

    this.allCandidates = unblocked;
    this.applyFiltersToQueue();
  }

  async ingestCandidate(incoming) {
    const db = window.OpenDateDB || window.DB;
    const moderation = window.OpenDateModeration || window.ModerationEngine;

    if (this.identity && incoming.pubkey === this.identity.pubkey) return;
    const profile = Schema.normalizeProfile(incoming);
    profile.pubkey = incoming.pubkey;
    profile.created_at = incoming.created_at;

    if (moderation && (await moderation.isBlocked(profile.pubkey) || await moderation.isSuppressedByCommunity(profile.pubkey))) return;
    if (window.ChiavabileReputation && await window.ChiavabileReputation.hidden(profile.pubkey)) return;

    if (db) await db.saveProfile(profile);

    if (!this.allCandidates) this.allCandidates = [];
    const existingIdx = this.allCandidates.findIndex(c => c.pubkey === profile.pubkey);
    if (existingIdx === -1) {
      this.allCandidates.push(profile);
      if (this.candidateMatchesFilters(profile)) {
        this.candidateQueue.push(profile);
        this.sortQueue();
        if (this.activeTab === 'discover') this.renderDiscoverView();
      }
      if (this.debugMode) this.renderDebugView(false);
      return;
    }

    const existing = this.allCandidates[existingIdx];
    const incomingTime = profile.updated_at || profile.created_at || 0;
    const existingTime = existing.updated_at || existing.created_at || 0;
    if (incomingTime < existingTime) return;

    this.allCandidates[existingIdx] = profile;
    const qIdx = this.candidateQueue.findIndex(c => c.pubkey === profile.pubkey);
    const matches = this.candidateMatchesFilters(profile);
    if (qIdx !== -1) {
      if (matches) {
        this.candidateQueue[qIdx] = profile;
      } else {
        this.candidateQueue.splice(qIdx, 1);
      }
      if (this.activeTab === 'discover') this.renderDiscoverView();
    } else if (matches) {
      this.candidateQueue.push(profile);
      this.sortQueue();
      if (this.activeTab === 'discover') this.renderDiscoverView();
    }
  }

  render() {
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));

    const currentPanel = document.getElementById(`view-${this.activeTab}`);
    if (currentPanel) currentPanel.classList.remove('hidden');

    switch (this.activeTab) {
      case 'discover':
        try {
          this.renderDiscoverView();
        } catch (err) {
          this.renderDiscoverError(err);
        }
        break;
      case 'likes':
        this.renderLikesView();
        break;
      case 'chats':
        if (this.activeChatPartner) {
          this.renderThreadView(this.activeChatPartner);
        } else {
          this.renderChatsView();
        }
        break;
      case 'deeds':
        this.renderDeedsView().catch((err) => this.renderDeedsError(err));
        break;
      case 'profile':
        this.renderProfileView();
        break;
      case 'safety':
        this.renderSafetyView();
        break;
    }
  }

  renderDiscoverError(err) {
    const container = document.getElementById('discoverContainer');
    if (!container) return;
    console.error('Discover render failed:', err);
    container.innerHTML = `
      <div class="state-box">
        <div class="state-title">The deck did not render</div>
        <div class="state-desc">${esc(String(err && err.message || err))}</div>
        <div style="display: flex; gap: 8px; justify-content: center; margin-top: 12px;">
          <button type="button" class="btn btn-secondary" onclick="window.app.loadCandidates().then(() => window.app.renderDiscoverView())">Try Again</button>
          <a class="btn btn-primary" href="#/debug">Debug Report</a>
        </div>
      </div>`;
  }

  renderDebugView(reload = true) {
    const container = document.getElementById('discoverContainer');
    if (!container) return;
    const paint = (note) => {
      const relay = window.OpenDateRelay;
      const report = {
        build: (document.querySelector('.app-foot')?.textContent.match(/build (\w+)/) || [])[1] || '',
        ua: navigator.userAgent,
        geohash: this.currentGeohash,
        label: this.locationLabel,
        identity: this.identity?.pubkey || null,
        serviceWorker: Boolean(navigator.serviceWorker?.controller),
        relays: relay?.relays ? relay.relays() : [],
        filters: this.discoverFilters,
        allCandidates: (this.allCandidates || []).length,
        queue: this.candidateQueue.length,
        seeds: (this.allCandidates || []).filter((c) => c.testProfile).length,
        errors: window.__bootErrors || [],
      };
      container.innerHTML = `
        <div class="state-box">
          <div class="state-title">Debug</div>
          <pre style="white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; font-size: 12px; line-height: 1.5;">${esc(JSON.stringify(report, null, 2))}${note ? `\n\n${esc(note)}` : ''}</pre>
        </div>`;
    };
    paint('');
    if (reload) this.loadCandidates().then(() => paint('reload finished')).catch((e) => paint(`reload failed: ${e}`));
  }

  renderDiscoverView() {
    if (this.debugMode) return;
    const container = document.getElementById('discoverContainer');
    if (!container) return;

    const activeFilterCount = this.getActiveFilterCount();
    this.seedCount = (this.allCandidates || []).filter((c) => c.testProfile).length;
    const toolbarHtml = `
      <div class="discover-toolbar">
        <div style="display: flex; align-items: baseline; gap: 8px;">
          <h1 class="discover-title">Discover</h1>
          <span class="discover-candidate-count">${this.candidateQueue.length} nearby · ${this.seedCount || 0} test</span>
        </div>
        <button type="button" class="filter-trigger-btn ${activeFilterCount > 0 ? 'has-active' : ''}" onclick="window.app.openFilterModal()" aria-label="Filter candidates">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle;">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
          </svg>
          <span>Filter</span>
          ${activeFilterCount > 0 ? `<span class="filter-count-badge">${activeFilterCount}</span>` : ''}
        </button>
      </div>
    `;

    if (this.candidateQueue.length === 0) {
      container.innerHTML = `
        ${toolbarHtml}
        <div class="state-box">
          <div class="state-title">No Profiles Match Your Filters</div>
          <div class="state-desc">
            ${this.discoverFilters?.testOnly
              ? 'No test profiles are loaded yet. They stream from the relays, so check the connection and tap Refresh Region.'
              : activeFilterCount > 0
              ? `You have ${activeFilterCount} active filter${activeFilterCount > 1 ? 's' : ''} applied near ${esc(this.locationLabel)}. Try broadening your criteria to see more candidates.`
              : `No one has published in this grid yet. Nearby is a rough neighbourhood cell, so try another city or be the first here.`}
          </div>
          <div style="display: flex; gap: 8px; justify-content: center; margin-top: 12px; flex-wrap: wrap;">
            ${activeFilterCount > 0 ? `
              <button type="button" class="btn btn-primary" onclick="window.app.openFilterModal()">
                Adjust Filters
              </button>
              <button type="button" class="btn btn-secondary" onclick="window.app.resetDiscoverFilters()">
                Reset Filters
              </button>
            ` : `
              <button type="button" class="btn btn-secondary" onclick="window.app.loadCandidates().then(() => window.app.renderDiscoverView())">
                Refresh Region
              </button>
              <button type="button" class="btn btn-primary" onclick="window.app.switchTab('profile')">
                Edit My Profile
              </button>
            `}
          </div>
        </div>
      `;
      return;
    }

    const rawCandidate = this.candidateQueue[0];
    const c = Schema.normalizeProfile(rawCandidate);
    c.pubkey = rawCandidate.pubkey;
    const dealbreakers = window.OpenDateDealbreakers || window.DealbreakerEngine;
    const compat = dealbreakers ? dealbreakers.evaluateMutualCompatibility(this.myProfile, c, this.userPreferences) : { sharedInterests: [] };
    const sharedSet = new Set(compat.sharedInterests || []);
    const validPhotos = (c.photos || []).map(safeImageUrl).filter(Boolean);
    const photoCount = validPhotos.length;
    if (this.currentCandidatePhotoIndex >= photoCount) {
      this.currentCandidatePhotoIndex = 0;
    }
    const currentPhotoIdx = this.currentCandidatePhotoIndex;
    const heroPhoto = photoCount > 0 ? validPhotos[currentPhotoIdx] : null;
    const safeName = esc(c.name || 'Anonymous');
    const active = c.updated_at && Date.now() / 1000 - c.updated_at < 7 * 86400;
    const ageDays = Math.max(0, (Date.now() / 1000 - (c.first_published || c.created_at || c.updated_at || Date.now() / 1000)) / 86400);

    const formatDetailValue = (val) => {
      if (val === null || val === undefined) return null;
      if (typeof val === 'string') {
        const s = val.trim();
        if (!s || s.toLowerCase() === 'prefer not to say') return null;
        return s;
      }
      if (Array.isArray(val)) {
        const filtered = val
          .map(v => String(v || '').trim())
          .filter(v => v.length > 0 && v.toLowerCase() !== 'prefer not to say');
        if (filtered.length === 0) return null;
        return filtered.join(', ');
      }
      return String(val);
    };

    const details = [];

    if (c.bodyType) details.push({ label: 'Body', value: c.bodyType });
    if (c.position) details.push({ label: 'Position', value: c.position });
    if (c.endowment) details.push({ label: 'Endowment', value: c.endowment });
    if (c.heightCm) details.push({ label: 'Height', value: `${c.heightCm} cm` });
    if (c.relationship) details.push({ label: 'Relationship', value: c.relationship });
    if (c.lookingFor?.length) details.push({ label: 'Looking for', value: c.lookingFor.join(', ') });
    if (c.hivStatus) details.push({ label: 'HIV', value: c.hivStatus });
    if (c.prep) details.push({ label: 'PrEP', value: c.prep });
    if (c.tested) details.push({ label: 'Last tested', value: c.tested });
    if (c.condoms && c.condoms !== 'Sometimes') details.push({ label: 'Condoms', value: c.condoms });
    if (c.languages?.length) details.push({ label: 'Languages', value: c.languages.join(', ') });
    if (c.jobTitle) details.push({ label: 'Work', value: c.jobTitle });

    const filteredInterests = (c.interests || []).filter(i => {
      if (!i) return false;
      return String(i).trim().toLowerCase() !== 'prefer not to say';
    });

    const practiceRows = [
      { label: 'Body', text: c.practiceBody },
      { label: 'Mind', text: c.practiceMind },
      { label: 'Service', text: c.practiceService },
    ].filter((row) => row.text);
    const intentLabel = Schema.INTENT_LABELS[c.intent] || '';
    const lastDeed = this.deedLastByHost?.[c.pubkey];
    const selfRows = [
      ['rizz', c.selfRizz],
      ['vibe', c.selfVibe],
      ['drip', c.selfDrip],
      ['scene', c.selfScene],
    ].map(([key, score]) => {
      const band = Schema.selfBand(score);
      const axis = Schema.SELF_AXES.find((item) => item.key === key);
      return { key, score, band, label: axis.label, text: Schema.SELF_BANDS[key][band] };
    }).filter((row) => row.band);

    this.cacheDiscoveryToken(c.pubkey);

    container.innerHTML = `
      ${toolbarHtml}
      <article class="profile-card">
        <div class="profile-card-header">
          <div>
            <div class="card-title">${safeName}, ${int(c.age, 18, 99, 30)}${active ? ' <span class="online-dot" title="Active this week"></span>' : ''}${c.testProfile ? ' <span class="pill-tag seed-badge">TEST</span>' : ''}</div>
            <div class="card-subtitle">${esc(c.locationLabel || this.locationLabel)}${c.quiet ? ` · usually answers ${esc(c.quiet)}` : ''}${intentLabel ? ` <span class="intent-chip">${esc(intentLabel)}</span>` : ''}</div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${c.verifiedSelfie ? `<span class="verified-badge">Live Verified</span>` : ''}
            <button type="button" class="icon-btn" style="width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center;" onclick="window.app.openDiscoverReportModal()" title="Report or Block Candidate" aria-label="Report or Block Candidate">
              <img src="icons/block.svg" width="15" height="15" alt="" style="display: block; filter: brightness(0) invert(0.85);" />
            </button>
          </div>
        </div>

        <div class="photo-slot" id="candidatePhotoSlot" onclick="window.app.handlePhotoSlotClick(event)">
          ${heroPhoto ? `
            <img id="discoverCandidateImg" src="${heroPhoto}" alt="${safeName}" loading="eager" decoding="async" onerror="window.app.photoFallback(this)" />
            ${photoCount > 1 ? `
              <div class="photo-progress-bars">
                ${validPhotos.map((_, i) => `
                  <div class="photo-bar-segment ${i === currentPhotoIdx ? 'active' : ''}"></div>
                `).join('')}
              </div>
              <button type="button" class="photo-nav-btn photo-nav-prev" onclick="window.app.prevPhoto(event)" aria-label="Previous photo">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
              </button>
              <button type="button" class="photo-nav-btn photo-nav-next" onclick="window.app.nextPhoto(event)" aria-label="Next photo">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </button>
              <span class="photo-counter-badge" id="photoCounterBadge">${currentPhotoIdx + 1}/${photoCount}</span>
            ` : ''}
          ` : `
            <div class="photo-placeholder">
              <span style="font-size: 26px;">📷</span>
              <span>No Photo Uploaded</span>
            </div>
          `}
        </div>

        ${practiceRows.length > 0 ? `
          <div class="practice-block">
            ${practiceRows.map((row) => `
              <button type="button" class="practice-row" onclick="window.app.openLikeModalForTarget(window.app.candidateQueue[0], 'Practice: ${jsArg(row.text)}')">
                <span class="practice-label">${row.label}</span>
                <span class="practice-text">${esc(row.text)}</span>
              </button>
            `).join('')}
          </div>
          ${c.practiceNext ? `<div class="practice-next"><span>Next step</span> ${esc(c.practiceNext)}</div>` : ''}
        ` : ''}

        ${selfRows.length > 0 ? `
          <div class="self-block">
            ${selfRows.map((row) => `
              <div class="self-row">
                <span class="self-label">${row.label}</span>
                <span class="self-score">${row.score.toFixed(1)}</span>
                <span class="self-text">${esc(row.text)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}

        ${lastDeed ? `
          <button type="button" class="last-deed" onclick="window.app.openDeed('${jsArg(lastDeed.atag)}')">
            <span>Last deed</span> ${esc(lastDeed.line || 'Finished')} · ${esc(window.ChiavabileDeeds.formatDay(lastDeed.created_at))}
          </button>
        ` : ''}

        ${details.length > 0 ? `
          <div class="profile-details-list">
            ${details.map(d => `
              <div class="profile-detail-row">
                <span class="profile-detail-label">${d.label}</span>
                <span class="profile-detail-value">${esc(d.value)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}

        ${c.bio ? `<div class="bio-paragraph">${this.bioHtml(c.bio, ageDays)}</div>` : ''}

        ${filteredInterests.length > 0 ? `
          <div class="tags-cluster">
            ${filteredInterests.map(i => {
              const isShared = sharedSet.has(i);
              return `<span class="pill-tag ${isShared ? 'shared-interest' : ''}">${isShared ? '⭐ ' : ''}${esc(i)}</span>`;
            }).join('')}
          </div>
        ` : ''}

        ${(c.prompts || []).map((prompt) => `
          <div class="icebreaker-card" style="cursor: pointer;" onclick="window.app.openLikeModalForTarget(window.app.candidateQueue[0], 'Prompt: ${jsArg(prompt.q)}')">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <div class="icebreaker-q"><span class="icebreaker-label">Ask about</span> ${esc(prompt.q)}</div>
              <span style="font-size: 11px; color: var(--ink-secondary);">Tap to ask</span>
            </div>
            <div class="icebreaker-a">"${esc(prompt.a)}"</div>
          </div>
        `).join('')}

        <div id="trustStrip" class="trust-strip"></div>
        <div class="card-actions">
          <button type="button" class="btn btn-secondary" id="passBtn">Pass</button>
          <button type="button" class="btn btn-primary" id="likeBtn">Like &amp; Reply</button>
          <button type="button" class="btn btn-secondary btn-small" id="vouchBtn">Vouch</button>
        </div>
      </article>
    `;

    const slotEl = document.getElementById('candidatePhotoSlot');
    if (slotEl) {
      this.attachPhotoTouchHandlers(slotEl);
    }

    document.getElementById('passBtn')?.addEventListener('click', () => {
      this.currentCandidatePhotoIndex = 0;
      const passed = this.candidateQueue.shift();
      if (passed && this.allCandidates) {
        this.allCandidates = this.allCandidates.filter(x => x.pubkey !== passed.pubkey);
      }
      if (passed && passed.pubkey === this.pinnedPubkey) this.pinnedPubkey = null;
      this.renderDiscoverView();
    });

    document.getElementById('likeBtn')?.addEventListener('click', () => {
      this.openLikeModalForTarget(c, 'Profile');
    });
    document.getElementById('vouchBtn')?.addEventListener('click', async (event) => {
      const ok = await window.ChiavabileReputation.vouch(c.pubkey);
      if (ok) {
        c.vouched = (c.vouched || 0) + 1;
        const queued = this.candidateQueue.find((item) => item.pubkey === c.pubkey);
        if (queued) queued.vouched = c.vouched;
      }
      this.showToast(ok ? 'Vouched.' : 'Already vouched, or this is you.');
      event.target.textContent = ok ? 'Vouched' : 'Vouch';
      this.renderTrust(c);
    });
    this.renderTrust(c);
  }

  bioHtml(text, ageDays) {
    const escaped = esc(text);
    if (ageDays < 7) return escaped;
    return escaped.replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  }

  async renderTrust(c) {
    const el = document.getElementById('trustStrip');
    if (!el || !c?.pubkey) return;
    const rep = window.ChiavabileReputation;
    const [vouches, meets, hidden, ageDays] = await Promise.all([
      rep.vouches(c.pubkey), rep.meets(c.pubkey), rep.reports(c.pubkey), rep.ageDays(c),
    ]);
    const bits = [];
    if (vouches) bits.push(`<span class="trust-bit">${vouches} vouch${vouches === 1 ? '' : 'es'}</span>`);
    if (meets) bits.push(`<span class="trust-bit">${meets} met</span>`);
    if (c.replyRate) bits.push(`<span class="trust-bit">answers ${c.replyRate}%</span>`);
    if (ageDays < 7) bits.push('<span class="trust-bit trust-bit--new">New</span>');
    if (hidden) bits.push('<span class="trust-bit trust-bit--warn">Under review</span>');
    const today = c.todayPhotoTs && Date.now() / 1000 - c.todayPhotoTs < 7 * 86400;
    if (today) bits.push('<span class="trust-bit">Photo this week</span>');
    el.innerHTML = bits.join('');
  }

  async photoFallback(img) {
    if (!img || img.dataset.fallbackTried) return;
    img.dataset.fallbackTried = '1';
    const rawCandidate = this.candidateQueue[0];
    const c = Schema.normalizeProfile(rawCandidate);
    c.pubkey = rawCandidate.pubkey;
    const idx = this.currentCandidatePhotoIndex;
    const sha = c.photoMeta?.[idx]?.sha256;
    if (!sha) return;
    const url = await window.ChiavabileMedia.localFallback(sha);
    if (url) img.src = url;
  }

  nextPhoto(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const c = this.candidateQueue[0];
    if (!c) return;
    const validPhotos = (c.photos || []).filter(p => typeof p === 'string' && p.trim().length > 0);
    if (validPhotos.length <= 1) return;
    this.currentCandidatePhotoIndex = (this.currentCandidatePhotoIndex + 1) % validPhotos.length;
    this.updateDiscoverPhoto(validPhotos);
  }

  prevPhoto(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const c = this.candidateQueue[0];
    if (!c) return;
    const validPhotos = (c.photos || []).filter(p => typeof p === 'string' && p.trim().length > 0);
    if (validPhotos.length <= 1) return;
    this.currentCandidatePhotoIndex = (this.currentCandidatePhotoIndex - 1 + validPhotos.length) % validPhotos.length;
    this.updateDiscoverPhoto(validPhotos);
  }

  updateDiscoverPhoto(validPhotos) {
    const c = this.candidateQueue[0];
    if (!c) return;
    const photos = validPhotos || (c.photos || []).filter(p => typeof p === 'string' && p.trim().length > 0);
    if (photos.length === 0) return;
    const idx = Math.min(this.currentCandidatePhotoIndex, photos.length - 1);
    const img = document.getElementById('discoverCandidateImg');
    if (img) img.src = photos[idx];

    const bars = document.querySelectorAll('.photo-bar-segment');
    bars.forEach((bar, i) => {
      bar.classList.toggle('active', i === idx);
    });

    const badge = document.getElementById('photoCounterBadge');
    if (badge) badge.textContent = `${idx + 1}/${photos.length}`;
  }

  handlePhotoSlotClick(e) {
    if (e.target.closest('.photo-nav-btn')) return;
    const c = this.candidateQueue[0];
    if (!c) return;
    const validPhotos = (c.photos || []).filter(p => typeof p === 'string' && p.trim().length > 0);
    if (validPhotos.length <= 1) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    if (clickX < rect.width * 0.4) {
      this.prevPhoto(e);
    } else {
      this.nextPhoto(e);
    }
  }

  attachPhotoTouchHandlers(slotEl) {
    if (!slotEl) return;
    let startX = 0;
    let startY = 0;
    slotEl.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 1) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }
    }, { passive: true });

    slotEl.addEventListener('touchend', (e) => {
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const deltaX = endX - startX;
      const deltaY = endY - startY;
      if (Math.abs(deltaX) > 30 && Math.abs(deltaX) > Math.abs(deltaY)) {
        if (deltaX < 0) {
          this.nextPhoto();
        } else {
          this.prevPhoto();
        }
      }
    }, { passive: true });
  }

  getDefaultFilters() {
    return {
      ageMin: 18,
      ageMax: 99,
      cells: 9,
      intent: [],
      lookingFor: [],
      position: [],
      bodyType: [],
      verifiedOnly: false,
      activeOnly: false,
      showNew: true,
      vouchedOnly: false,
      sceneOpen: false,
      testOnly: false,
    };
  }

  getActiveFilterCount() {
    const f = this.discoverFilters;
    if (!f) return 0;
    let count = 0;
    if (f.ageMin > 18 || f.ageMax < 99) count++;
    if (f.cells === 1) count++;
    if (f.intent?.length) count++;
    if (f.lookingFor?.length) count++;
    if (f.position?.length) count++;
    if (f.bodyType?.length) count++;
    if (f.verifiedOnly) count++;
    if (f.activeOnly) count++;
    if (!f.showNew) count++;
    if (f.vouchedOnly) count++;
    if (f.sceneOpen) count++;
    if (f.testOnly) count++;
    return count;
  }

  candidateMatchesFilters(c) {
    if (!c) return false;
    const f = this.discoverFilters;
    if (!f) return true;
    if (c.updated_at && Date.now() / 1000 - c.updated_at > 30 * 86400) return false;
    if (!c.seed) {
      if (!c.verifiedSelfie) return false;
      if ((c.photos || []).length < 3 || String(c.bio || "").length < 120 || (c.prompts || []).length < 2) return false;
      if (!f.showNew && c.first_published && Date.now() / 1000 - c.first_published < 7 * 86400) return false;
      const ageDays = (Date.now() / 1000 - (c.first_published || c.updated_at || 0)) / 86400;
      if (ageDays >= 7 && (c.vouched || 0) < 2) return false;
      if (f.vouchedOnly && (c.vouched || 0) < 2) return false;
    if (f.testOnly && !c.testProfile) return false;
    }
    const age = c.age || 30;
    if (age < (f.ageMin || 18) || age > (f.ageMax || 99)) return false;
    if (f.verifiedOnly && !c.verifiedSelfie) return false;
    if (f.activeOnly && (!c.updated_at || Date.now() / 1000 - c.updated_at > 7 * 86400)) return false;
    if (f.intent?.length && !f.intent.includes(c.intent)) return false;
    if (f.lookingFor?.length && !(c.lookingFor || []).some((item) => f.lookingFor.includes(item))) return false;
    if (f.position?.length && !f.position.includes(c.position)) return false;
    if (f.bodyType?.length && !f.bodyType.includes(c.bodyType)) return false;
    if (f.sceneOpen && Schema.selfBand(c.selfScene) !== "high") return false;
    return true;
  }

  candidateScore(c) {
    const age = Date.now() / 1000 - (c.updated_at || 0);
    return (c.verifiedSelfie ? 4 : 0) + (c.vouched || 0) * 3 + (c.metCount || 0) * 2 + (c.replyRate || 0) / 50 + (c.updated_at ? Math.max(0, 1 - age / (7 * 86400)) : 0);
  }

  sortQueue() {
    if (this.candidateQueue.length > 10) {
      const pinned = this.pinnedPubkey;
      this.candidateQueue.sort((a, b) => {
        if (a.pubkey === pinned) return -1;
        if (b.pubkey === pinned) return 1;
        return this.candidateScore(b) - this.candidateScore(a);
      });
    }
  }

  applyFiltersToQueue() {
    const pool = this.allCandidates || [];
    this.candidateQueue = pool.filter(c => this.candidateMatchesFilters(c));
    this.sortQueue();
  }

  openFilterModal() {
    const modal = document.getElementById('filterModal');
    if (!modal) return;
    this.renderFilterModalContent();
    modal.classList.remove('hidden');
  }

  renderFilterModalContent() {
    const container = document.getElementById('filterModalBody');
    if (!container) return;
    const f = this.discoverFilters || this.getDefaultFilters();
    const chips = (key, values, single = false) => values.map((value) => `
      <button type="button" class="filter-chip ${(f[key] || []).includes(value) ? 'selected' : ''}" data-filter="${single ? 'cells' : key}" data-value="${esc(value)}">${esc(value)}</button>
    `).join('');

    container.innerHTML = `
      <div class="filter-section">
        <div class="filter-section-title">Age</div>
        <div class="filter-age-row">
          <input type="number" id="filterAgeMin" class="filter-age-input" min="18" max="99" value="${f.ageMin}" aria-label="Minimum age" />
          <span>to</span>
          <input type="number" id="filterAgeMax" class="filter-age-input" min="18" max="99" value="${f.ageMax}" aria-label="Maximum age" />
        </div>
      </div>
      <div class="filter-section">
        <div class="filter-section-title">Area</div>
        <div class="filter-chips-grid">
          <button type="button" class="filter-chip ${f.cells !== 1 ? 'selected' : ''}" data-filter="cells" data-value="9">This grid and neighbours</button>
          <button type="button" class="filter-chip ${f.cells === 1 ? 'selected' : ''}" data-filter="cells" data-value="1">This grid only</button>
        </div>
      </div>
      <div class="filter-section">
        <div class="filter-section-title">Kind of meeting</div>
        <div class="filter-chips-grid">
          ${Schema.INTENT.map((item) => `
            <button type="button" class="filter-chip ${(f.intent || []).includes(item.value) ? 'selected' : ''}" data-filter="intent" data-value="${item.value}">${esc(item.label)}</button>
          `).join('')}
        </div>
      </div>
      <div class="filter-section">
        <div class="filter-section-title">Looking for</div>
        <div class="filter-chips-grid">${chips('lookingFor', Schema.LOOKING_FOR)}</div>
      </div>
      <div class="filter-section">
        <div class="filter-section-title">Position</div>
        <div class="filter-chips-grid">${chips('position', Schema.POSITIONS)}</div>
      </div>
      <div class="filter-section">
        <div class="filter-section-title">Build</div>
        <div class="filter-chips-grid">${chips('bodyType', Schema.BODY_TYPES)}</div>
      </div>
      <div class="filter-section">
        <label class="check-row"><input type="checkbox" id="filterVerifiedOnly" ${f.verifiedOnly ? 'checked' : ''} /> Camera verified only</label>
        <label class="check-row"><input type="checkbox" id="filterActiveOnly" ${f.activeOnly ? 'checked' : ''} /> Active in the last 7 days</label>
        <label class="check-row"><input type="checkbox" id="filterShowNew" ${f.showNew ? 'checked' : ''} /> Show profiles in their first week</label>
        <label class="check-row"><input type="checkbox" id="filterVouched" ${f.vouchedOnly ? 'checked' : ''} /> Vouched by two members only</label>
        <label class="check-row"><input type="checkbox" id="filterScene" ${f.sceneOpen ? 'checked' : ''} /> Open scene only</label>
        <label class="check-row"><input type="checkbox" id="filterTestOnly" ${f.testOnly ? 'checked' : ''} /> Test profiles only</label>
      </div>
    `;

    container.querySelectorAll('[data-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.dataset.filter;
        if (key === 'cells') {
          this.discoverFilters.cells = Number(button.dataset.value);
        } else {
          const list = new Set(this.discoverFilters[key] || []);
          list.has(button.dataset.value) ? list.delete(button.dataset.value) : list.add(button.dataset.value);
          this.discoverFilters[key] = [...list];
        }
        this.renderFilterModalContent();
      });
    });
  }

  async applyDiscoverFiltersFromModal() {
    const minEl = document.getElementById('filterAgeMin');
    const maxEl = document.getElementById('filterAgeMax');
    const verifiedEl = document.getElementById('filterVerifiedOnly');
    const activeEl = document.getElementById('filterActiveOnly');
    const newEl = document.getElementById('filterShowNew');
    const vouchedEl = document.getElementById('filterVouched');
    const sceneEl = document.getElementById('filterScene');
    const testEl = document.getElementById('filterTestOnly');
    if (minEl) this.discoverFilters.ageMin = int(minEl.value, 18, 99, 18);
    if (maxEl) this.discoverFilters.ageMax = int(maxEl.value, 18, 99, 99);
    if (verifiedEl) this.discoverFilters.verifiedOnly = verifiedEl.checked;
    if (activeEl) this.discoverFilters.activeOnly = activeEl.checked;
    if (newEl) this.discoverFilters.showNew = newEl.checked;
    if (vouchedEl) this.discoverFilters.vouchedOnly = vouchedEl.checked;
    if (sceneEl) this.discoverFilters.sceneOpen = sceneEl.checked;
    if (testEl) this.discoverFilters.testOnly = testEl.checked;
    const db = window.OpenDateDB || window.DB;
    if (db) await db.set('discover_filters', this.discoverFilters);
    document.getElementById('filterModal')?.classList.add('hidden');
    this.applyFiltersToQueue();
    this.renderDiscoverView();
    this.showToast('Filters applied.');
  }

  async resetDiscoverFilters() {
    this.discoverFilters = this.getDefaultFilters();
    const db = window.OpenDateDB || window.DB;
    if (db) await db.set('discover_filters', this.discoverFilters);
    this.renderFilterModalContent();
    this.applyFiltersToQueue();
    this.renderDiscoverView();
    this.showToast('Filters reset to defaults.');
  }

  openLikeModalForTarget(candidate, targetItem = 'Profile') {
    this.activeLikeCandidate = candidate;
    this.activeLikeTarget = targetItem;
    const modal = document.getElementById('likeNoteModal');
    const desc = document.getElementById('likeTargetDesc');
    const input = document.getElementById('likeNoteInput');

    if (desc) {
      desc.textContent = targetItem === 'Profile'
        ? `Write one sentence to ${candidate.name}. A note is required now.`
        : targetItem.startsWith('Prompt:')
          ? `Ask ${candidate.name} a real question about it.`
          : `Reply to ${candidate.name}'s ${targetItem} in one sentence.`;
    }
    if (input) input.placeholder = targetItem.startsWith('Prompt:') ? 'What do you want to know?' : '';
    window.ChiavabileReputation?.likeBudget().then((budget) => {
      if (desc) desc.textContent += ` ${budget.left} likes left today.${budget.unanswered > 5 ? ' Answer two likes first.' : ''}`;
    });
    if (input) input.value = '';
    if (modal) modal.classList.remove('hidden');
  }

  async sendLikeToCandidate(candidate, note, targetItem = 'Profile') {
    if (!candidate) return;
    const rep = window.ChiavabileReputation;
    if (rep) {
      const budget = await rep.likeBudget();
      if (budget.unanswered > 5) return this.showToast('You have more than five unanswered likes. Answer two first.');
      if (budget.left <= 0) return this.showToast('Out of likes for today.');
      if (String(note || '').trim().length < 10) return this.showToast('Write at least one short sentence.');
    }

    this.showToast('Sending like...');

    const crypto = window.OpenDateCrypto || window.CryptoEngine;
    const relay = window.OpenDateRelay || window.RelayEngine;

    const rumorPayload = {
      type: 'opendate_like',
      targetItem: targetItem,
      note: note || '',
      senderProfile: Schema.compactProfileForLike(this.myProfile)
    };

    try {
      if (crypto && relay && candidate.pubkey) {
        const giftWrap = await crypto.createGiftWrap(rumorPayload, candidate.pubkey, this.identity.secretKey);
        await relay.publishEvent(giftWrap);
      }

      await rep?.recordLikeSent();
      this.showToast(`Sent like and intro note to ${candidate.name}.`);
      this.currentCandidatePhotoIndex = 0;
      this.candidateQueue.shift();
      this.renderDiscoverView();
    } catch (err) {
      console.warn('Like transmission warning:', err);
      this.currentCandidatePhotoIndex = 0;
      this.candidateQueue.shift();
      this.renderDiscoverView();
    }
  }

  async renderLikesView() {
    const container = document.getElementById('likesContainer');
    if (!container) return;

    const db = window.OpenDateDB || window.DB;
    const likes = db ? await db.getAllLikes() : [];

    if (likes.length === 0) {
      container.innerHTML = `
        <div class="state-box">
          <div class="state-title">No Incoming Likes Right Now</div>
          <div class="state-desc">
            When someone likes your profile, their full profile and intro note will appear here immediately with zero blurred paywalls.
          </div>
        </div>
      `;
      return;
    }

    const active = likes.filter(like => like.shelf !== 'later');
    const later = likes.filter(like => like.shelf === 'later');

    const item = (like) => {
      const p = Schema.normalizeProfile(like.senderProfile || {});
      const likeName = esc(p.name || 'Anonymous');
      const deferred = like.shelf === 'later';
      return `
        <article class="likes-inbox-item" id="like-${like.id}">
          <div class="profile-card-header">
            <div>
              <div class="card-title">${likeName}, ${int(p.age, 18, 99, 30)}</div>
              <div class="card-subtitle">${esc(p.locationLabel || this.locationLabel)}</div>
            </div>
            ${p.verifiedSelfie ? `<span class="verified-badge">Live Verified</span>` : ''}
          </div>

          ${like.note ? `
            <div class="intro-note-bubble">
              <div style="font-size: 11px; text-transform: uppercase; color: var(--ink-secondary); margin-bottom: 2px;">
                Target: ${esc(like.targetItem || 'Profile')}
              </div>
              <strong>Intro Note:</strong> "${esc(like.note)}"
            </div>
          ` : ''}

          <div class="bio-paragraph">${esc(p.bio || 'No bio provided.')}</div>

          <div class="tags-cluster">
            ${(p.interests || []).map(i => `<span class="pill-tag">${esc(i)}</span>`).join('')}
          </div>

          <div class="card-actions">
            <button type="button" class="btn btn-secondary" onclick="window.app.dismissLike('${jsArg(like.id)}')">
              Pass
            </button>
            ${deferred ? `
              <button type="button" class="btn btn-secondary" onclick="window.app.undeferLike('${jsArg(like.id)}')">
                Back to inbox
              </button>
            ` : `
              <button type="button" class="btn btn-secondary" onclick="window.app.deferLike('${jsArg(like.id)}')">
                Not ready
              </button>
            `}
            <button type="button" class="btn btn-primary" onclick="window.app.acceptMatch('${jsArg(like.id)}', '${jsArg(like.senderPubkey)}', '${jsArg(p.name || 'Anonymous')}', ${p.verifiedSelfie ? 'true' : 'false'})">
              Match &amp; Chat
            </button>
          </div>
        </article>
      `;
    };

    container.innerHTML = `
      <div style="font-size: 13px; color: var(--ink-secondary); margin-bottom: 8px;">
        Transparent Likes: All incoming likes and notes are 100% visible and free to match with.
      </div>
      ${active.length > 0 ? `
        <div class="likes-list">${active.map(item).join('')}</div>
      ` : `
        <div class="state-box">
          <div class="state-title">Nothing New</div>
          <div class="state-desc">The likes below are waiting in Later.</div>
        </div>
      `}
      ${later.length > 0 ? `
        <div class="likes-section-head">Later <span>${later.length}</span></div>
        <div class="likes-list">${later.map(item).join('')}</div>
      ` : ''}
    `;
  }

  async setLikeShelf(id, shelf) {
    const db = window.OpenDateDB || window.DB;
    if (!db) return;
    const like = (await db.getAllLikes()).find(item => item.id === id);
    if (!like) return;
    if (shelf) like.shelf = shelf;
    else delete like.shelf;
    await db.saveLike(like);
    this.renderLikesView();
  }

  async deferLike(id) {
    await this.setLikeShelf(id, 'later');
    this.showToast('Moved to Later.');
  }

  async undeferLike(id) {
    await this.setLikeShelf(id, null);
    this.showToast('Back in the inbox.');
  }

  async dismissLike(id) {
    const db = window.OpenDateDB || window.DB;
    if (db) await db.deleteLike(id);
    await window.ChiavabileReputation?.recordAnsweredLike();
    await this.updateLikesCount();
    this.renderLikesView();
    this.showToast('Passed like.');
  }

  async acceptMatch(likeId, partnerPubkey, partnerName, partnerVerified = false) {
    const db = window.OpenDateDB || window.DB;
    await window.ChiavabileReputation?.recordAnsweredLike();
    if (db) {
      await db.deleteLike(likeId);
      const fetched = await window.OpenDateRelay?.fetchProfileByPubkey(partnerPubkey);
      if (fetched) await db.saveProfile({ ...Schema.normalizeProfile(fetched), pubkey: partnerPubkey });
      await db.saveMessage({
        id: 'msg_' + Date.now(),
        conversationPubkey: partnerPubkey,
        senderPubkey: partnerPubkey,
        text: 'You matched. Say something.',
        system: true,
        created_at: Math.floor(Date.now() / 1000)
      });
    }
    await this.updateLikesCount();
    this.showToast(`Matched with ${partnerName}!`);
    this.activeChatPartner = { pubkey: partnerPubkey, name: partnerName, verified: partnerVerified };
    this.switchTab('chats');
  }

  async renderChatsView() {
    const container = document.getElementById('chatsContainer');
    if (!container) return;

    const db = window.OpenDateDB || window.DB;
    const moderation = window.OpenDateModeration || window.ModerationEngine;

    let conversations = [];
    if (db) {
      const allProfiles = await db.getAllProfiles();
      const profileMap = new Map(allProfiles.map(p => [p.pubkey, p]));

      // Query database for all unique conversation messages
      try {
        const rawDb = await db.init();
        if (rawDb && rawDb.objectStoreNames.contains('messages')) {
          const tx = rawDb.transaction('messages', 'readonly');
          const store = tx.objectStore('messages');
          const allMsgs = await new Promise(res => {
            const req = store.getAll();
            req.onsuccess = () => res(req.result || []);
            req.onerror = () => res([]);
          });

          const groups = new Map();
          for (const m of allMsgs) {
            const pk = m.conversationPubkey;
            if (!pk) continue;
            if (moderation && await moderation.isBlocked(pk)) continue;
            if (await db.get('unmatched_' + pk)) continue;
            if (!groups.has(pk)) groups.set(pk, []);
            groups.get(pk).push(m);
          }

          groups.forEach((msgs, pk) => {
            msgs.sort((a, b) => a.created_at - b.created_at);
            const real = msgs.filter((msg) => !msg.system);
            const lastMsg = msgs[msgs.length - 1];
            const lastReal = real.length ? real[real.length - 1].created_at : 0;
            const matchedAt = msgs[0]?.created_at || 0;
            if (!lastReal && Date.now() / 1000 - matchedAt > 7 * 86400) return;
            if (lastReal && Date.now() / 1000 - lastReal > 7 * 86400) return;
            const partnerProfile = profileMap.get(pk) || {};
            conversations.push({
              partnerPubkey: pk,
              partnerName: partnerProfile.name || (pk.slice(0, 8) + '...'),
              partnerVerified: !!partnerProfile.verifiedSelfie,
              lastMessage: lastMsg.text,
              timestamp: lastMsg.created_at
            });
          });
        }
      } catch (e) {
        console.warn('Conversation query error:', e);
      }
    }

    if (conversations.length === 0) {
      container.innerHTML = `
        <div class="state-box">
          <div class="state-title">No Active Matches Yet</div>
          <div class="state-desc">
            When you match with someone from the Discover feed or accept a like in your inbox, your private encrypted conversation will appear here.
          </div>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div style="font-size: 13px; color: var(--ink-secondary); margin-bottom: 8px;">
        Direct Messages: End-to-end encrypted. Camera roll uploads are disabled to keep chats respectful and safe; text and reaction GIFs are supported.
      </div>

      <div class="chat-list">
        ${conversations.map(item => `
          <article class="chat-item" onclick="window.app.openChatThread('${jsArg(item.partnerPubkey)}', '${jsArg(item.partnerName)}', ${item.partnerVerified})">
            <div class="chat-item-main">
              <div class="chat-avatar">${esc(item.partnerName.slice(0, 1))}</div>
              <div>
                <div class="chat-info-name">
                  <span>${esc(item.partnerName)}</span>
                  ${item.partnerVerified ? `<span class="verified-badge" style="font-size: 9px; padding: 1px 5px;">Verified</span>` : ''}
                </div>
                <div class="chat-info-preview">${esc(item.lastMessage)}</div>
              </div>
            </div>
            <div style="font-size: 11px; color: var(--ink-secondary);">
              Active
            </div>
          </article>
        `).join('')}
      </div>
    `;
  }

  async isSlowChat(pubkey) {
    const db = window.OpenDateDB || window.DB;
    const map = db ? await db.get('chat_slow') : null;
    return Boolean(map?.[pubkey]);
  }

  async toggleSlowChat() {
    const partner = this.activeChatPartner;
    const db = window.OpenDateDB || window.DB;
    if (!partner || !db) return;
    const map = (await db.get('chat_slow')) || {};
    if (map[partner.pubkey]) delete map[partner.pubkey];
    else map[partner.pubkey] = true;
    await db.set('chat_slow', map);
    this.renderThreadView(partner);
  }

  openChatThread(partnerPubkey, partnerName, partnerVerified = false) {
    this.activeChatPartner = { pubkey: partnerPubkey, name: partnerName, verified: partnerVerified };
    this.renderThreadView(this.activeChatPartner);
  }

  async renderThreadView(partner) {
    const container = document.getElementById('chatsContainer');
    if (!container || !partner) return;

    const db = window.OpenDateDB || window.DB;
    const chatEngine = window.OpenDateChat || window.ChatEngine;
    const msgs = db ? await db.getMessages(partner.pubkey) : [];

    const hasScamPattern = msgs.some(m => m.senderPubkey === partner.pubkey && chatEngine?.detectScamPatterns(m.text).suspicious);
    const slow = await this.isSlowChat(partner.pubkey);

    container.innerHTML = `
      <div class="thread-container">
        <!-- Thread Header -->
        <div class="thread-header">
          <div class="thread-header-left">
            <button type="button" class="back-to-chats-btn" onclick="window.app.backToChatsList()" aria-label="Back to match list">&larr;</button>
            <div>
              <div style="font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 6px;">
                <span>${esc(partner.name)}</span>
                ${partner.verified ? `<span class="verified-badge" style="font-size: 9px; padding: 1px 5px;">Verified</span>` : ''}
              </div>
              <div style="font-size: 11px; color: var(--ink-secondary);">${slow ? 'In no hurry · ' : ''}End-to-End Encrypted</div>
            </div>
          </div>

          <div style="display: flex; gap: 6px; align-items: center;">
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.toggleSlowChat()" aria-pressed="${slow}">
              ${slow ? 'Slow mode on' : 'Slow mode'}
            </button>
            <button type="button" class="icon-btn" style="width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center;" onclick="window.app.openSharePlanModal()" title="Share Date Plan with Trusted Contact" aria-label="Share Date Plan">
              <img src="icons/share.svg" width="16" height="16" alt="" style="display: block; filter: brightness(0) invert(0.85);" />
            </button>
            <button type="button" class="icon-btn" style="width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center;" onclick="window.app.openReportModal()" title="Unmatch, Report or Block User" aria-label="Unmatch, Report or Block User">
              <img src="icons/block.svg" width="16" height="16" alt="" style="display: block; filter: brightness(0) invert(0.85);" />
            </button>
          </div>
        </div>

        <!-- Scammer Pattern Alert -->
        ${hasScamPattern ? `
          <div class="scam-warning-box">
            <span>⚠️</span>
            <span>
              <strong>Safety Warning:</strong> A message in this thread mentions off-platform contact details or financial keywords. Never send money, gift cards, or crypto to anyone you meet online.
            </span>
          </div>
        ` : ''}

        <!-- Message Thread -->
        <div class="thread-messages-area" id="threadScrollArea">
          ${msgs.map(m => {
            const isMine = (m.senderPubkey === this.identity?.pubkey || m.isMine);
            const isGif = chatEngine && chatEngine.isWhitelistedGif(m.text);
            const gifUrl = isGif && chatEngine ? chatEngine.normalizeGifUrl(m.text) : m.text;
            const timeStr = new Date(m.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            return `
              <div class="message-row ${isMine ? 'mine' : 'theirs'}">
                ${m.system ? `<div class="message-system">${esc(m.text)}</div>` : isGif ? `
                  <div class="message-gif">
                    <img src="${safeImageUrl(gifUrl) || 'icons/block.svg'}" alt="Reaction GIF" loading="lazy" />
                  </div>
                ` : `
                  <div class="message-bubble">${esc(m.text)}</div>
                `}
                <div class="message-time">${timeStr}</div>
              </div>
            `;
          }).join('')}
        </div>

        <!-- Thread Input Bar -->
        <div class="thread-input-bar">
          <input type="text" id="chatInput" class="thread-text-input" placeholder="Type a message or paste a Tenor / Giphy link..." autocomplete="off" />
          <button type="button" class="btn btn-primary" style="min-height: 44px; padding: 0 16px;" onclick="window.app.sendChatMessage()">
            Send
          </button>
        </div>
      </div>
    `;

    const scrollEl = document.getElementById('threadScrollArea');
    if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;

    document.getElementById('chatInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.sendChatMessage();
      }
    });
  }

  backToChatsList() {
    this.activeChatPartner = null;
    this.renderChatsView();
  }

  async sendChatMessage() {
    const input = document.getElementById('chatInput');
    const text = input ? input.value.trim() : '';
    if (!text) return;

    input.value = '';
    await this.dispatchMessage(text);
  }

  async dispatchMessage(text) {
    if (!this.activeChatPartner) return;

    const chatEngine = window.OpenDateChat || window.ChatEngine;
    const relay = window.OpenDateRelay || window.RelayEngine;
    const db = window.OpenDateDB || window.DB;

    const msgs = db ? (await db.getMessages(this.activeChatPartner.pubkey)).filter((m) => !m.system) : [];
    const trimmed = text.trim();
    if (!msgs.length && trimmed.length < 15) return this.showToast('First message: say a little more than hi.');
    if (msgs.length >= 2 && msgs.slice(-2).every((m) => m.senderPubkey === this.identity?.pubkey)) {
      return this.showToast('Two in a row. Wait for a reply.');
    }
    const budget = await window.ChiavabileReputation?.messageBudget();
    if (budget?.limited && budget.left <= 0) return this.showToast('New accounts get 10 messages a day.');

    const cleanText = chatEngine && chatEngine.normalizeGifUrl ? chatEngine.normalizeGifUrl(trimmed) : trimmed;
    const now = Math.floor(Date.now() / 1000);
    const msgObj = {
      id: 'msg_' + Date.now(),
      conversationPubkey: this.activeChatPartner.pubkey,
      senderPubkey: this.identity?.pubkey || 'me',
      isMine: true,
      text: cleanText,
      created_at: now
    };

    if (db) await db.saveMessage(msgObj);
    await window.ChiavabileReputation?.recordMessageSent();

    try {
      if (chatEngine && relay && this.identity?.secretKey) {
        const { recipientWrap, selfWrap } = await chatEngine.createDualGiftWrapMessage(
          text,
          this.activeChatPartner.pubkey,
          this.identity.secretKey
        );
        await relay.publishEvent(recipientWrap);
        await relay.publishEvent(selfWrap);
      }
    } catch (err) {
      console.warn('Relay transmission warning:', err);
    }

    this.renderThreadView(this.activeChatPartner);
  }

  /* ---------------- Deeds board ---------------- */

  async loadDeeds() {
    const relay = window.OpenDateRelay || window.RelayEngine;
    const geo = window.OpenDateGeo || window.Geo;
    const Deeds = window.ChiavabileDeeds;
    if (!Deeds) return;

    this.deeds = await Deeds.list();
    this.deedRsvps = await Deeds.allRsvps();
    this.deedLastByHost = {};
    for (const done of Object.values(await Deeds.allDone())) {
      const prev = this.deedLastByHost[done.host];
      if (!prev || (done.created_at || 0) > (prev.created_at || 0)) this.deedLastByHost[done.host] = done;
    }

    if (!this.identity?.pubkey) return;
    if (this.deedSubscription) {
      try { this.deedSubscription.close(); } catch {}
    }
    if (this.seedDeedSubscription) {
      try { this.seedDeedSubscription.close(); } catch {}
    }

    const cells = geo && this.currentGeohash
      ? (this.discoverFilters?.cells === 1 ? [this.currentGeohash] : geo.getGeohashWith8Neighbors(this.currentGeohash))
      : [];
    if (!relay || !cells.length) return;

    this.deedSubscription = relay.subscribeDeeds(cells, {
      onDeed: (event) => this.ingestDeed(event),
      onRsvp: (event) => this.ingestDeedRsvp(event),
      onDone: (event) => this.ingestDeedDone(event),
    });
    if (relay.subscribeSeedDeeds) {
      this.seedDeedSubscription = relay.subscribeSeedDeeds((event) => this.ingestDeed(event, true));
    }
  }

  async ingestDeed(event, seed = false) {
    const Deeds = window.ChiavabileDeeds;
    const deed = Deeds.parseDeed(event);
    if (!deed || !Deeds.isVisible(deed)) return;
    if (seed) {
      deed.seed = true;
      // Seed deeds show in every region, so pull their RSVPs and result too.
      const atag = Deeds.deedAtag(deed.host, deed.slug);
      const relay = window.OpenDateRelay || window.RelayEngine;
      const [rsvps, dones] = await Promise.all([
        relay?.fetchEvents({ kinds: [30085], '#a': [atag] }, 30) || [],
        relay?.fetchEvents({ kinds: [30086], '#a': [atag] }, 5) || [],
      ]);
      for (const item of rsvps) {
        const rsvp = Deeds.parseRsvp(item);
        if (rsvp) await Deeds.saveRsvp(rsvp);
      }
      for (const item of dones) {
        const done = Deeds.parseDone(item);
        if (done) {
          await Deeds.saveDone({ ...done, host: deed.host });
          this.deedLastByHost[deed.host] = { ...done, host: deed.host };
        }
      }
    }
    await Deeds.saveDeed(deed);
    if (this.activeTab === 'deeds') this.renderDeedsView();
  }

  async ingestDeedRsvp(event) {
    const Deeds = window.ChiavabileDeeds;
    const rsvp = Deeds.parseRsvp(event);
    if (!rsvp) return;
    await Deeds.saveRsvp(rsvp);
    this.deedRsvps = await Deeds.allRsvps();
    if (this.activeTab === 'deeds') this.renderDeedsView();
  }

  async ingestDeedDone(event) {
    const Deeds = window.ChiavabileDeeds;
    const done = Deeds.parseDone(event);
    if (!done) return;
    const { host } = Deeds.parseAtag(done.atag);
    await Deeds.saveDone({ ...done, host });
    this.deedLastByHost[host] = { ...done, host };
    if (this.activeTab === 'deeds') this.renderDeedsView();
    if (this.activeTab === 'discover') this.renderDiscoverView();
  }

  profileName(pubkey) {
    if (!pubkey) return 'Host';
    if (pubkey === this.identity?.pubkey) return this.myProfile?.name || 'You';
    if (this.deedHostNames?.[pubkey]) return this.deedHostNames[pubkey];
    return (this.allCandidates || []).find((c) => c.pubkey === pubkey)?.name || pubkey.slice(0, 6);
  }

  /** Names do not travel with a deed; look one up once for the page. */
  async hostNameFor(pubkey) {
    const known = this.profileName(pubkey);
    if (known !== pubkey.slice(0, 6)) return known;
    const remote = await (window.OpenDateRelay || window.RelayEngine)?.fetchProfileByPubkey?.(pubkey);
    if (!remote?.name) return known;
    this.deedHostNames = { ...(this.deedHostNames || {}), [pubkey]: remote.name };
    return remote.name;
  }

  async openDeed(atag) {
    this.deedDoneForm = false;
    this.deedView = { mode: 'deed', atag };
    this.switchTab('deeds');
  }

  openDeedComposer() {
    this.deedDoneForm = false;
    this.deedDraft = window.ChiavabileDeeds.emptyDeed(this.locationLabel, this.currentGeohash);
    this.deedView = { mode: 'compose' };
    this.renderDeedsView();
  }

  renderDeedsError(err) {
    const container = document.getElementById('deedsContainer');
    if (!container) return;
    console.error('Deeds render failed:', err);
    container.innerHTML = `
      <div class="state-box">
        <div class="state-title">The board did not render</div>
        <div class="state-desc">${esc(String(err?.message || err))}</div>
        <div style="margin-top: 12px;">
          <button type="button" class="btn btn-secondary" onclick="window.app.deedView = { mode: 'list' }; window.app.renderDeedsView()">Try again</button>
        </div>
      </div>
    `;
  }

  async renderDeedsView() {
    const container = document.getElementById('deedsContainer');
    if (!container) return;
    const Deeds = window.ChiavabileDeeds;
    if (!Deeds) return;
    const token = (this.deedRenderToken = (this.deedRenderToken || 0) + 1);
    if (this.deedView?.mode === 'compose') return this.renderDeedComposer(container);
    if (this.deedView?.mode === 'deed') return this.renderDeedPage(container, this.deedView.atag);

    const at = Math.floor(Date.now() / 1000);
    const visible = (await Deeds.list()).filter((deed) => Deeds.isVisible(deed, at));
    if (token !== this.deedRenderToken) return;
    const rsvps = await Deeds.allRsvps();
    if (token !== this.deedRenderToken) return;
    const order = { live: 0, soon: 1, open: 2, past: 3 };
    const byStart = (a, b) => (order[Deeds.deedState(a, at)] - order[Deeds.deedState(b, at)]) || (a.start - b.start);
    const mine = visible.filter((deed) => deed.host === this.identity?.pubkey).sort(byStart);
    const open = visible.filter((deed) => deed.host !== this.identity?.pubkey).sort(byStart);
    const doneCount = Object.values(this.deedLastByHost).filter((done) => done.host === this.identity?.pubkey).length;
    const hostable = Deeds.canHost(this.myProfile || {}, mine.length, doneCount);
    const soon = open.filter((deed) => Deeds.needsHands(deed, rsvps[Deeds.deedAtag(deed.host, deed.slug)] || [], at));
    const rest = open.filter((deed) => !soon.includes(deed));

    const card = (deed) => {
      const own = deed.host === this.identity?.pubkey;
      const atag = Deeds.deedAtag(deed.host, deed.slug);
      const rows = rsvps[atag] || [];
      const left = Deeds.seatsLeft(deed, rows);
      const state = Deeds.deedState(deed, at);
      const hosting = this.profileName(deed.host);
      return `
        <article class="deed-card">
          <div class="deed-card__top">
            <span class="deed-when">${esc(Deeds.formatWhen(deed.start, at))}${state === 'live' ? ' · on now' : ''}</span>
            <span class="deed-seats ${left === 0 ? 'is-full' : ''}">${left === 0 ? 'full' : `${left} of ${deed.seats} seats`}</span>
          </div>
          <h3 class="deed-card__title">${esc(deed.title)}</h3>
          <p class="deed-card__task">${esc(deed.task)}</p>
          <p class="deed-card__place">${esc(deed.place)} · for ${esc(deed.beneficiary)}</p>
          <div class="deed-card__foot">
            <span class="deed-host">${own ? 'You host' : esc(hosting)}</span>
            ${Deeds.needsHands(deed, rows, at) ? '<span class="deed-hands">Needs hands</span>' : ''}
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.openDeed('${jsArg(atag)}')">Details</button>
          </div>
        </article>
      `;
    };

    container.innerHTML = `
      <div class="deeds-head">
        <div>
          <h1 class="discover-title">Deeds</h1>
          <p class="fine">A job, a time box, a beneficiary who asked. Two hours of company with a result.</p>
        </div>
        ${hostable.ok
          ? '<button type="button" class="btn btn-primary btn-small" onclick="window.app.openDeedComposer()">Host a deed</button>'
          : `<span class="fine deeds-host-note">${esc(hostable.reason)}</span>`}
      </div>
      ${visible.length === 0 ? `
        <div class="state-box">
          <div class="state-title">No deeds on the board</div>
          <div class="state-desc">Nothing near ${esc(this.locationLabel)} in the next two months. Start one: name a job someone asked for, pick a time, and leave the rest to the men who show up.</div>
        </div>
      ` : ''}
      ${soon.length > 0 ? `
        <div class="deeds-section-head">Needs hands <span>${soon.length}</span></div>
        ${soon.map(card).join('')}
      ` : ''}
      ${mine.length > 0 ? `
        <div class="deeds-section-head">Yours <span>${mine.length}</span></div>
        ${mine.map(card).join('')}
      ` : ''}
      ${rest.length > 0 ? `
        <div class="deeds-section-head">Coming up <span>${rest.length}</span></div>
        ${rest.map(card).join('')}
      ` : ''}
    `;
  }

  async renderDeedComposer(container) {
    const Deeds = window.ChiavabileDeeds;
    const draft = this.deedDraft || Deeds.emptyDeed(this.locationLabel, this.currentGeohash);
    const when = new Date(draft.start * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const day = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
    const time = `${pad(when.getHours())}:${pad(when.getMinutes())}`;

    container.innerHTML = `
      <div class="deeds-head">
        <h1 class="discover-title">Host a deed</h1>
        <button type="button" class="btn btn-secondary btn-small" onclick="window.app.deedView = { mode: 'list' }; window.app.renderDeedsView()">Back</button>
      </div>
      <p class="fine">Every field is required. A deed is a small promise: someone asked, you set a time, men take a job.</p>
      <form id="deedForm" class="form-section">
        <div class="form-group">
          <label class="form-label" for="deedTitle">The job</label>
          <input class="form-input" id="deedTitle" maxlength="60" value="${esc(draft.title)}" placeholder="River sweep, east bank" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="deedBeneficiary">Who asked</label>
          <input class="form-input" id="deedBeneficiary" maxlength="40" value="${esc(draft.beneficiary)}" placeholder="Riverkeeper" required />
          <span class="fine">A person or group. Not a virtue.</span>
        </div>
        <div class="form-group">
          <label class="form-label" for="deedTask">What gets finished</label>
          <textarea class="form-textarea" id="deedTask" maxlength="160" rows="2" required>${esc(draft.task)}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="deedPlace">Where</label>
          <input class="form-input" id="deedPlace" maxlength="60" value="${esc(draft.place)}" placeholder="East river bank, 96th St" required />
          <span class="fine">A label and the neighbourhood cell. No street number needed while the board is public.</span>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="deedDay">Day</label>
            <input class="form-input" id="deedDay" type="date" value="${day}" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="deedTime">Start</label>
            <input class="form-input" id="deedTime" type="time" value="${time}" required />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="deedMinutes">Minutes</label>
            <input class="form-input" id="deedMinutes" type="number" min="60" max="180" step="15" value="${draft.minutes}" inputmode="numeric" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="deedSeats">Seats</label>
            <input class="form-input" id="deedSeats" type="number" min="2" max="8" value="${draft.seats}" inputmode="numeric" required />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="deedTools">What to bring</label>
          <input class="form-input" id="deedTools" maxlength="120" value="${esc(draft.tools)}" placeholder="Gloves and bags are on site" />
        </div>
        <div class="form-group">
          <label class="form-label" for="deedRole">Your role on the day</label>
          <input class="form-input" id="deedRole" maxlength="160" value="${esc(draft.role)}" placeholder="I hand out kit and keep the count" />
          <span class="fine">Guests should not have to decide where to stand.</span>
        </div>
        <div class="form-group">
          <span class="form-label">Theme, if any</span>
          <div class="chips">
            ${Deeds.THEMES.map((theme) => `<button type="button" class="chip ${draft.theme === theme ? 'selected' : ''}" data-deed-theme="${theme}">${theme}</button>`).join('')}
          </div>
        </div>
        <p class="fine" id="deedFormHint"></p>
        <div style="display: flex; gap: 8px;">
          <button type="submit" class="btn btn-primary">Put it on the board</button>
          <button type="button" class="btn btn-secondary" onclick="window.app.deedView = { mode: 'list' }; window.app.renderDeedsView()">Cancel</button>
        </div>
      </form>
    `;

    container.querySelectorAll('[data-deed-theme]').forEach((button) => {
      button.addEventListener('click', () => {
        const theme = button.dataset.deedTheme;
        this.deedDraft.theme = this.deedDraft.theme === theme ? '' : theme;
        container.querySelectorAll('[data-deed-theme]').forEach((other) => {
          other.classList.toggle('selected', other.dataset.deedTheme === this.deedDraft.theme);
        });
      });
    });

    document.getElementById('deedForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const value = (id) => document.getElementById(id)?.value ?? '';
      const start = Math.floor(new Date(`${value('deedDay')}T${value('deedTime')}`).getTime() / 1000);
      const deed = Deeds.normalizeDeed({
        ...this.deedDraft,
        title: value('deedTitle'),
        beneficiary: value('deedBeneficiary'),
        task: value('deedTask'),
        place: value('deedPlace'),
        start,
        minutes: value('deedMinutes'),
        seats: value('deedSeats'),
        tools: value('deedTools'),
        role: value('deedRole'),
        geohash: this.currentGeohash,
      });
      const errors = Deeds.validateDeed(deed);
      const hint = document.getElementById('deedFormHint');
      if (errors.length) {
        if (hint) hint.textContent = errors.join(' ');
        return;
      }
      deed.slug = crypto.randomUUID().slice(0, 10);
      const saved = await Deeds.publishDeed(deed);
      if (!saved) return this.showToast('Could not publish the deed.');
      const open = (await Deeds.mine()).filter((item) => Deeds.isVisible(item));
      if (open.length > 2) this.showToast('Saved. New hosts cap at two open deeds.');
      this.deedView = { mode: 'deed', atag: Deeds.deedAtag(saved.host, saved.slug) };
      this.renderDeedsView();
      this.showToast('Deed is on the board.');
    });
  }

  async renderDeedPage(container, atag) {
    const Deeds = window.ChiavabileDeeds;
    const token = this.deedRenderToken;
    const deed = await Deeds.getDeed(atag);
    if (token && token !== this.deedRenderToken) return;
    const back = `<button type="button" class="btn btn-secondary btn-small" onclick="window.app.deedView = { mode: 'list' }; window.app.deedDoneForm = false; window.app.renderDeedsView()">Back</button>`;
    if (!deed) {
      container.innerHTML = `<div class="deeds-head"><h1 class="discover-title">Deed</h1>${back}</div>
        <div class="state-box"><div class="state-title">This deed is gone</div><div class="state-desc">It was withdrawn, or the relay no longer has it.</div></div>`;
      return;
    }

    const at = Math.floor(Date.now() / 1000);
    const state = Deeds.deedState(deed, at);
    const rows = await Deeds.rsvps(atag);
    if (token && token !== this.deedRenderToken) return;
    const left = Deeds.seatsLeft(deed, rows);
    const mine = deed.host === this.identity?.pubkey;
    const hosting = this.profileName(deed.host);
    const unknownHost = hosting === deed.host.slice(0, 6);
    const npub = window.NostrTools?.nip19?.npubEncode?.(deed.host) || '';
    const latest = rows.filter((row) => row.pubkey === this.identity?.pubkey).sort((a, b) => b.created_at - a.created_at)[0];
    const joined = Boolean(latest && latest.state !== 'out');
    const done = await Deeds.doneFor(atag);
    if (token && token !== this.deedRenderToken) return;
    const attendees = [...Deeds.attendeeSet(rows)];
    const closed = state === 'past' || state === 'live';

    const script = [
      `Be at ${esc(deed.place)} five minutes early. <span data-host-name>${esc(hosting)}</span> brings ${esc(deed.tools || 'the extra kit')}.`,
      'Say your name, take one job, and ask who asked for it.',
      `Stop when ${esc(deed.task)} is visibly finished. ${deed.minutes} minutes on the clock.`,
    ];

    container.innerHTML = `
      <div class="deeds-head">
        <span class="pill-tag">${state === 'live' ? 'On now' : esc(Deeds.formatWhen(deed.start, at))}</span>
        ${back}
      </div>
      <article class="deed-page">
        <h1 class="deed-page__title">${esc(deed.title)}</h1>
        <p class="deed-page__beneficiary">For ${esc(deed.beneficiary)} · ${esc(deed.place)} · ${deed.minutes} minutes</p>
        <p class="fine">Hosted by <a href="#u=${esc(npub)}"><span data-host-name>${esc(hosting)}</span></a></p>

        <div class="deed-seat-row">
          <span class="deed-seats ${left === 0 ? 'is-full' : ''}">${left === 0 ? 'All seats taken' : `${left} of ${deed.seats} seats left`}</span>
          <span class="deed-guests">${attendees.length ? attendees.slice(0, 8).map((pubkey) => `<span class="deed-initial">${esc(Deeds.initialOf(this.profileName(pubkey)))}</span>`).join('') : '<span class="fine">No hands yet</span>'}${attendees.length > 8 ? ` <span class="fine">+${attendees.length - 8}</span>` : ''}</span>
        </div>

        <h2 class="deed-page__head">The job</h2>
        <p>${esc(deed.task)}</p>

        <h2 class="deed-page__head">First ten minutes</h2>
        <ol class="deed-script">${script.map((line) => `<li>${line}</li>`).join('')}</ol>

        ${deed.role ? `<h2 class="deed-page__head">Host role</h2><p>${esc(deed.role)}</p>` : ''}

        ${done ? `
          <div class="deed-done">
            <span class="deed-done__label">Done ${esc(Deeds.formatDay(done.created_at))}</span>
            <p>${esc(done.line || 'Finished.')}</p>
            ${done.photo ? `<img class="deed-done__photo" src="${esc(safeImageUrl(done.photo))}" alt="The finished job" loading="lazy" />` : ''}
          </div>
        ` : ''}

        <div class="deed-actions">
          ${mine ? `
            ${state !== 'past' ? `<button type="button" class="btn btn-secondary btn-small" onclick="window.app.deedDoneForm = !window.app.deedDoneForm; window.app.renderDeedsView()">Mark as done</button>` : ''}
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.withdrawDeed('${jsArg(atag)}')">Withdraw</button>
          ` : `
            ${state !== 'past' && left > 0 ? (joined
              ? `<button type="button" class="btn btn-secondary" onclick="window.app.setDeedRsvp('${jsArg(atag)}', 'out')">Can't make it</button>`
              : `<button type="button" class="btn btn-primary" onclick="window.app.setDeedRsvp('${jsArg(atag)}', 'in')">I'm in</button>`) : ''}
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.openDeedReport('${jsArg(atag)}')">Report</button>
          `}
          <a class="btn btn-secondary btn-small" href="#u=${esc(npub)}">Host profile</a>
        </div>
        ${joined && !mine ? '<p class="fine">You are on the list. The host sees a count and initials, nothing else.</p>' : ''}
        ${mine && closed ? '<p class="fine">Past deeds stay visible for three hours after the start.</p>' : ''}

        ${mine && this.deedDoneForm ? `
          <form id="deedDoneForm" class="deed-done-form">
            <label class="form-label" for="deedDoneLine">What got finished</label>
            <textarea class="form-textarea" id="deedDoneLine" maxlength="160" rows="2" required placeholder="Eleven bags, weighed and left at the boathouse."></textarea>
            <label class="form-label" for="deedDonePhoto">Photo, optional</label>
            <input class="form-input" id="deedDonePhoto" type="file" accept="image/jpeg,image/png,image/webp" />
            <p class="fine" id="deedDoneHint"></p>
            <div style="display: flex; gap: 8px;">
              <button type="submit" class="btn btn-primary btn-small">Record it</button>
              <button type="button" class="btn btn-secondary btn-small" onclick="window.app.deedDoneForm = false; window.app.renderDeedsView()">Cancel</button>
            </div>
          </form>
        ` : ''}
      </article>
    `;

    if (unknownHost) {
      const alive = () => this.activeTab === 'deeds' && this.deedView?.mode === 'deed' && this.deedView.atag === atag;
      this.hostNameFor(deed.host).then((name) => {
        if (name === hosting || !alive()) return;
        container.querySelectorAll('[data-host-name]').forEach((el) => { el.textContent = name; });
      });
    }

    document.getElementById('deedDoneForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const line = document.getElementById('deedDoneLine')?.value.trim() || '';
      const hint = document.getElementById('deedDoneHint');
      if (line.length < 10) {
        if (hint) hint.textContent = 'One line, at least ten characters, saying what got finished.';
        return;
      }
      const file = document.getElementById('deedDonePhoto')?.files?.[0];
      let photo = '';
      if (file) {
        try {
          const media = window.ChiavabileMedia;
          const scrubbed = await media.scrubExifAndCompress(file, 1200, 0.8);
          const uploaded = await media.uploadBlob(scrubbed.blob, scrubbed.sha256Hex, this.identity?.secretKey, this.mediaSettings);
          photo = uploaded[0]?.url || '';
        } catch (err) {
          console.warn('Deed photo failed:', err);
        }
      }
      const record = await Deeds.markDone(deed, line, photo);
      if (!record) return this.showToast('Could not record the deed.');
      this.deedLastByHost[deed.host] = record;
      this.deedDoneForm = false;
      this.showToast('Recorded.');
      this.renderDeedsView();
    });
  }

  async setDeedRsvp(atag, state) {
    const Deeds = window.ChiavabileDeeds;
    const deed = await Deeds.getDeed(atag);
    if (!deed) return;
    const rsvp = await Deeds.rsvp(deed, state);
    if (!rsvp) return this.showToast('Could not reach a relay.');
    this.deedRsvps = await Deeds.allRsvps();
    this.renderDeedsView();
    this.showToast(state === 'in' ? 'You are on the list.' : 'Seat released.');
  }

  async withdrawDeed(atag) {
    const Deeds = window.ChiavabileDeeds;
    const deed = await Deeds.getDeed(atag);
    if (!deed) return;
    const ok = await Deeds.deleteDeed(deed);
    if (!ok) return this.showToast('Only the host can withdraw this deed.');
    this.deedView = { mode: 'list' };
    this.renderDeedsView();
    this.showToast('Deed withdrawn.');
  }

  async openDeedReport(atag) {
    const Deeds = window.ChiavabileDeeds;
    const deed = await Deeds.getDeed(atag);
    if (!deed) return;
    this.activeReportTarget = {
      pubkey: deed.host,
      name: this.profileName(deed.host),
      geohash: deed.geohash || this.currentGeohash,
      source: 'deed',
    };
    document.getElementById('reportModalTitle')?.replaceChildren('Report the host');
    document.getElementById('reportModalDesc')?.replaceChildren('Block the host and send a community report. The deed stays visible for others.');
    document.getElementById('silentUnmatchSection')?.classList.add('hidden');
    document.getElementById('silentUnmatchDivider')?.classList.add('hidden');
    document.getElementById('reportModal')?.classList.remove('hidden');
  }

  openSharePlanModal() {
    const modal = document.getElementById('sharePlanModal');
    if (modal) modal.classList.remove('hidden');
  }

  cacheDiscoveryToken(pubkey) {
    if (!pubkey) return '';
    if (!this.discoveryTokens) this.discoveryTokens = new Map();
    const hourBucket = Math.floor(Date.now() / 3600000);
    const token = 'dt_' + pubkey.slice(0, 10) + '_' + hourBucket;
    this.discoveryTokens.set(pubkey, token);
    return token;
  }

  getDiscoveryToken(pubkey) {
    if (!pubkey) return '';
    if (!this.discoveryTokens) this.discoveryTokens = new Map();
    return this.discoveryTokens.get(pubkey) || this.cacheDiscoveryToken(pubkey);
  }

  openDiscoverReportModal() {
    if (!this.candidateQueue || this.candidateQueue.length === 0) return;
    const c = this.candidateQueue[0];
    this.activeReportTarget = {
      pubkey: c.pubkey,
      name: c.name || 'Candidate',
      geohash: c.geohash || this.currentGeohash,
      source: 'discover'
    };

    this.cacheDiscoveryToken(c.pubkey);

    const titleEl = document.getElementById('reportModalTitle');
    if (titleEl) titleEl.textContent = 'Report or Block Candidate';

    const descEl = document.getElementById('reportModalDesc');
    if (descEl) descEl.textContent = 'Block this candidate from your Discover deck. Submitting computes a 22-bit PoW community report with regional proximity proof in background.';

    document.getElementById('silentUnmatchSection')?.classList.add('hidden');
    document.getElementById('silentUnmatchDivider')?.classList.add('hidden');

    const modal = document.getElementById('reportModal');
    if (modal) modal.classList.remove('hidden');
  }

  openReportModal() {
    if (!this.activeChatPartner) return;
    this.activeReportTarget = {
      pubkey: this.activeChatPartner.pubkey,
      name: this.activeChatPartner.name,
      source: 'chat'
    };

    const titleEl = document.getElementById('reportModalTitle');
    if (titleEl) titleEl.textContent = 'Unmatch or Report Account';

    const descEl = document.getElementById('reportModalDesc');
    if (descEl) descEl.textContent = 'Block this user permanently and submit a community safety flag to protect others.';

    document.getElementById('silentUnmatchSection')?.classList.remove('hidden');
    document.getElementById('silentUnmatchDivider')?.classList.remove('hidden');

    const modal = document.getElementById('reportModal');
    if (modal) modal.classList.remove('hidden');
  }

  openHowItWorksModal() {
    const modal = document.getElementById('howItWorksModal');
    if (modal) modal.classList.remove('hidden');
  }

  openLiveCameraModal() {
    const modal = document.getElementById('cameraModal');
    if (!modal) return;

    this.cameraGesture = ["Blink once", "Turn your head left", "Hold up three fingers", "Touch your ear"][Math.floor(Math.random() * 4)];
    const gesture = document.getElementById('cameraGesture');
    if (gesture) gesture.textContent = this.cameraGesture.toLowerCase();
    document.getElementById('cameraIntroStep')?.classList.remove('hidden');
    document.getElementById('cameraStreamStep')?.classList.add('hidden');
    document.getElementById('cameraErrorStep')?.classList.add('hidden');

    modal.classList.remove('hidden');
  }

  renderProfileView() {
    const container = document.getElementById('profileContainer');
    if (!container) return;

    const p = Schema.normalizeProfile(this.myProfile);
    const photos = p.photos.map(safeImageUrl).filter(Boolean);
    const mode = this.mediaSettings?.mode || 'defaults';
    const maxPhotos = mode === 'local' ? Schema.MAX_LOCAL_PHOTOS : Schema.MAX_PHOTOS;
    const chosen = (list, value) => (list.includes(value) ? 'selected' : '');
    const chip = (list, key, values) => values.map((value) => `
      <button type="button" class="chip ${value === p[key] ? 'selected' : ''}" data-single="${key}" data-value="${esc(value)}">${esc(value)}</button>
    `).join('');
    const multi = (list, key, values) => values.map((value) => `
      <button type="button" class="chip ${(p[key] || []).includes(value) ? 'selected' : ''}" data-multi="${key}" data-value="${esc(value)}">${esc(value)}</button>
    `).join('');

    container.innerHTML = `
      <form id="profileForm" class="form-section">
        <div class="section-head">
          <h2>My profile</h2>
          ${p.verifiedSelfie ? '<span class="verified-badge">Camera verified</span>' : `
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.openLiveCameraModal()">Verify / today photo</button>`}
        </div>
        <p class="fine">Published to public relays. It expires after 30 days unless you save it again.</p>

        <section class="form-block">
          <div class="block-head"><h3>Photos</h3><span class="mono">${photos.length}/${maxPhotos}</span></div>
          <div class="policy-banner">
            ${mode === 'local'
              ? 'Local mode: small thumbnails are published. Full photos stay on this device. Up to three photos.'
              : mode === 'own'
                ? 'Own server mode: photos upload only to the server in Settings, with optional public mirrors.'
                : 'Photos are scrubbed of GPS and camera data, then uploaded to public Blossom servers. Nudity is welcome.'}
            <a href="#/settings">Media settings</a>
          </div>
          <div class="photo-grid-container" id="photoGrid">
            ${Array.from({ length: maxPhotos }, (_, idx) => {
              const photoUrl = photos[idx];
              return `
                <div class="photo-grid-slot ${idx === 0 ? 'primary-slot' : ''}" data-slot="${idx}">
                  <button type="button" class="photo-slot-hit" data-slot="${idx}" aria-label="${photoUrl ? `Replace photo ${idx + 1}` : `Add photo ${idx + 1}`}">
                    ${photoUrl ? `
                      <img src="${photoUrl}" alt="Photo ${idx + 1}" loading="lazy" decoding="async" />
                    ` : `
                      <span class="photo-slot-plus">+</span>
                      <span class="photo-slot-label">${idx === 0 ? 'Cover' : `#${idx + 1}`}</span>
                    `}
                  </button>
                  ${photoUrl ? `<button type="button" class="photo-slot-delete" data-delete="${idx}" title="Remove photo" aria-label="Remove photo ${idx + 1}">&times;</button>` : ""}
                </div>`;
            }).join('')}
          </div>
          <input type="file" id="photoFileInput" class="hidden" accept="image/jpeg,image/png,image/webp,image/heic" />
          <p class="fine" id="photoStatus"></p>
        </section>

        <section class="form-block">
          <h3>Basics</h3>
          <div class="form-group">
            <label class="form-label" for="profName">Name</label>
            <input class="form-input" id="profName" maxlength="30" value="${esc(p.name)}" required autocomplete="nickname" />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="profAge">Age</label>
              <input class="form-input" id="profAge" type="number" min="18" max="99" value="${p.age}" inputmode="numeric" />
            </div>
            <div class="form-group">
              <label class="form-label" for="profHeight">Height, cm</label>
              <input class="form-input" id="profHeight" type="number" min="140" max="220" value="${p.heightCm || ''}" inputmode="numeric" placeholder="180" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="profLocation">Home city</label>
            <div class="inline-field">
              <input class="form-input" id="profLocation" value="${esc(p.locationLabel)}" placeholder="Roma" />
              <button type="button" class="btn btn-secondary btn-small" id="profGps">GPS</button>
            </div>
            <span class="fine">Only a coarse neighbourhood grid is published.</span>
          </div>
          <div class="form-group">
            <label class="form-label" for="profQuiet">Quiet hours</label>
            <input class="form-input" id="profQuiet" maxlength="20" value="${esc(p.quiet)}" placeholder="18-22" />
            <span class="fine">Shown as "usually answers 18-22". Leave blank to hide.</span>
          </div>
          <div class="form-row">
            <div class="form-group"><label class="form-label" for="profAgeMin">Match age from</label><input class="form-input" id="profAgeMin" type="number" min="18" max="99" value="${p.ageMin}" /></div>
            <div class="form-group"><label class="form-label" for="profAgeMax">to</label><input class="form-input" id="profAgeMax" type="number" min="18" max="99" value="${p.ageMax}" /></div>
          </div>
        </section>

        <section class="form-block">
          <h3>Body</h3>
          <div class="form-group"><span class="form-label">Build</span><div class="chips">${chip('bodyType', 'bodyType', Schema.BODY_TYPES)}</div></div>
          <div class="form-group"><span class="form-label">Position</span><div class="chips">${chip('position', 'position', Schema.POSITIONS)}</div></div>
          <div class="form-group"><span class="form-label">Endowment</span><div class="chips">${chip('endowment', 'endowment', Schema.ENDOWMENT)}</div></div>
          <div class="form-group"><span class="form-label">Relationship</span><div class="chips">${chip('relationship', 'relationship', Schema.RELATIONSHIP)}</div></div>
        </section>

        <section class="form-block">
          <h3>Looking for</h3>
          <div class="chips">${multi('lookingFor', 'lookingFor', Schema.LOOKING_FOR)}</div>
        </section>

        <section class="form-block">
          <h3>Practice</h3>
          <p class="fine">What you are doing now. Concrete beats impressive.</p>
          <div class="form-group">
            <label class="form-label" for="profPracticeBody">Body</label>
            <input class="form-input" id="profPracticeBody" maxlength="80" value="${esc(p.practiceBody)}" placeholder="Bench twice a week, aiming for 100 kg" />
          </div>
          <div class="form-group">
            <label class="form-label" for="profPracticeMind">Mind</label>
            <input class="form-input" id="profPracticeMind" maxlength="80" value="${esc(p.practiceMind)}" placeholder="Italian, twenty minutes a day" />
          </div>
          <div class="form-group">
            <label class="form-label" for="profPracticeService">Service</label>
            <input class="form-input" id="profPracticeService" maxlength="80" value="${esc(p.practiceService)}" placeholder="Saturday river sweep with Riverkeeper" />
            <span class="fine">A group deed, two hours, one result. Someone ends up better off.</span>
            <div class="deed-ideas" id="deedIdeas">
              ${Schema.DEED_IDEAS.map((idea) => `
                <button type="button" class="deed-idea" data-deed="${esc(idea.text)}"><span>${idea.theme}</span>${esc(idea.text)}</button>
              `).join('')}
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="profPracticeNext">Next step</label>
            <input class="form-input" id="profPracticeNext" maxlength="80" value="${esc(p.practiceNext)}" placeholder="Book the Saturday slot" />
          </div>
          <div class="form-group">
            <span class="form-label">Kind of meeting</span>
            <div class="chips">
              ${Schema.INTENT.map((item) => `
                <button type="button" class="chip ${item.value === p.intent ? 'selected' : ''}" data-single="intent" data-value="${item.value}">${esc(item.label)}</button>
              `).join('')}
            </div>
          </div>
        </section>

        <section class="form-block">
          <h3>The scale</h3>
          <p class="fine">Sixteen statements, one minute. One means "not me", five means "very me". Honest beats flattering; the score is a sketch.</p>
          <div class="self-form">
            ${Schema.SELF_ITEMS.map((item, index) => `
              <div class="self-item">
                <span class="self-question">${esc(item.text)}</span>
                <div class="self-picks" role="group" aria-label="${esc(item.text)}">
                  ${[1, 2, 3, 4, 5].map((n) => `
                    <button type="button" class="self-pick ${Number(p.selfAnswers[index]) === n ? 'selected' : ''}" data-self="${index}" data-value="${n}" aria-label="${n} of 5">${n}</button>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>
          <p class="fine" id="selfStatus">${Schema.SELF_AXES.map((axis) => {
            const score = p[`self${axis.key[0].toUpperCase()}${axis.key.slice(1)}`];
            return score ? `${axis.label} ${score.toFixed(1)}` : '';
          }).filter(Boolean).join(' · ') || 'Four answers per axis and it scores.'}</p>
        </section>

        <section class="form-block">
          <h3>Sexual health</h3>
          <div class="form-group"><span class="form-label">HIV status</span><div class="chips">${chip('hivStatus', 'hivStatus', Schema.HIV_STATUS)}</div></div>
          <div class="form-group"><span class="form-label">Last tested</span><div class="chips">${chip('tested', 'tested', Schema.TESTED)}</div></div>
          <div class="form-group"><span class="form-label">PrEP</span><div class="chips">${chip('prep', 'prep', Schema.PREP)}</div></div>
          <div class="form-group"><span class="form-label">Condoms</span><div class="chips">${chip('condoms', 'condoms', Schema.YES_NO)}</div></div>
        </section>

        <section class="form-block">
          <h3>About</h3>
          <div class="form-group"><span class="form-label">Languages</span><div class="chips">${multi('languages', 'languages', Schema.LANGUAGES)}</div></div>
          <div class="form-group">
            <label class="form-label" for="profJob">Work</label>
            <input class="form-input" id="profJob" maxlength="60" value="${esc(p.jobTitle)}" placeholder="Architect, teacher, student" />
          </div>
          <div class="form-group">
            <label class="form-label" for="profBio">Bio <span id="bioCount" class="mono">${p.bio.length}/500</span></label>
            <textarea class="form-textarea" id="profBio" rows="4" maxlength="500" placeholder="A few honest sentences.">${esc(p.bio)}</textarea>
          </div>
        </section>

        <section class="form-block">
          <h3>Ask me a question</h3>
          <p class="fine">Two questions a reader can ask, each pointing at something in this profile. Specific beats clever; tap an idea, then make it yours.</p>
          ${[0, 1].map((idx) => {
            const prompt = p.prompts[idx] || { q: '', a: '' };
            return `
              <div class="prompt-edit">
                <label class="form-label" for="promptQ_${idx}">Question ${idx + 1}</label>
                <input class="form-input" id="promptQ_${idx}" maxlength="${Schema.PROMPT_Q_LIMIT}" value="${esc(prompt.q)}" placeholder="The tattoo on my arm" />
                <div class="prompt-ideas">
                  ${Schema.PROMPT_IDEAS.map((idea) => `
                    <button type="button" class="prompt-idea" data-prompt-idea="${esc(idea)}" data-slot="${idx}">${esc(idea)}</button>
                  `).join('')}
                </div>
                <input class="form-input" id="promptA_${idx}" maxlength="200" value="${esc(prompt.a)}" placeholder="Your answer, in one line" />
              </div>`;
          }).join('')}
        </section>

        <label class="check-row"><input type="checkbox" id="profPaused" ${p.paused ? 'checked' : ''} /> Pause my profile</label>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">Save and publish</button>
        </div>
        <p class="fine" id="profileErrors" role="alert"></p>
      </form>
    `;

    const grid = document.getElementById('photoGrid');
    grid?.addEventListener('click', (event) => {
      const del = event.target.closest('[data-delete]');
      if (del) {
        event.stopPropagation();
        this.deletePhoto(Number(del.dataset.delete));
        return;
      }
      const slot = event.target.closest('[data-slot]');
      if (slot) this.triggerPhotoUpload(Number(slot.dataset.slot));
    });
    container.querySelectorAll('[data-single]').forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.dataset.single;
        this.syncFormDraft();
        this.myProfile[key] = this.myProfile[key] === button.dataset.value ? '' : button.dataset.value;
        this.renderProfileView();
      });
    });
    container.querySelectorAll('[data-multi]').forEach((button) => {
      button.addEventListener('click', () => {
        this.syncFormDraft();
        const key = button.dataset.multi;
        const list = new Set(this.myProfile[key] || []);
        list.has(button.dataset.value) ? list.delete(button.dataset.value) : list.add(button.dataset.value);
        this.myProfile[key] = [...list];
        this.renderProfileView();
      });
    });

    container.querySelectorAll('[data-self]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.self);
        this.syncFormDraft();
        this.myProfile.selfAnswers = this.myProfile.selfAnswers || [];
        this.myProfile.selfAnswers[index] = Number(button.dataset.value);
        this.renderProfileView();
      });
    });

    container.querySelectorAll('[data-prompt-idea]').forEach((button) => {
      button.addEventListener('click', () => {
        const field = document.getElementById(`promptQ_${button.dataset.slot}`);
        if (field) {
          field.value = button.dataset.promptIdea;
          field.focus();
        }
      });
    });

    document.getElementById('deedIdeas')?.addEventListener('click', (event) => {
      const idea = event.target.closest('[data-deed]');
      if (!idea) return;
      const field = document.getElementById('profPracticeService');
      if (field) field.value = idea.dataset.deed;
    });
    document.getElementById('profGps')?.addEventListener('click', () => this.detectProfileLocation());
    document.getElementById('profBio')?.addEventListener('input', (event) => {
      document.getElementById('bioCount').textContent = `${event.target.value.length}/500`;
    });
    document.getElementById('profileForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveProfileFromForm();
    });
  }

  syncFormDraft() {
    const value = (id) => document.getElementById(id)?.value ?? "";
    if (!document.getElementById("profName")) return;
    this.myProfile.name = value("profName").trim();
    this.myProfile.age = int(value("profAge"), 18, 99, 30);
    this.myProfile.ageMin = int(value("profAgeMin"), 18, 99, 18);
    this.myProfile.ageMax = int(value("profAgeMax"), 18, 99, 99);
    this.myProfile.heightCm = int(value("profHeight"), 0, 220, 0);
    this.myProfile.jobTitle = value("profJob").trim();
    this.myProfile.bio = value("profBio");
    this.myProfile.practiceBody = value("profPracticeBody").trim();
    this.myProfile.practiceMind = value("profPracticeMind").trim();
    this.myProfile.practiceService = value("profPracticeService").trim();
    this.myProfile.practiceNext = value("profPracticeNext").trim();
    this.myProfile.quiet = value("profQuiet").trim();
    this.myProfile.locationLabel = value("profLocation").trim();
    this.myProfile.paused = Boolean(document.getElementById("profPaused")?.checked);
    this.myProfile.prompts = [0, 1].map((idx) => ({
      q: document.getElementById(`promptQ_${idx}`)?.value || "",
      a: (document.getElementById(`promptA_${idx}`)?.value || "").trim(),
    })).filter((prompt) => prompt.q && prompt.a);
  }

  async saveProfileFromForm() {
    const value = (id) => document.getElementById(id)?.value?.trim() ?? "";
    const p = this.myProfile = Schema.normalizeProfile({
      ...this.myProfile,
      name: value('profName'),
      age: int(value('profAge'), 18, 99, 30),
      ageMin: int(value('profAgeMin'), 18, 99, 18),
      ageMax: int(value('profAgeMax'), 18, 99, 99),
      heightCm: int(value('profHeight'), 0, 220, 0),
      jobTitle: value('profJob'),
      bio: value('profBio'),
      practiceBody: value('profPracticeBody'),
      practiceMind: value('profPracticeMind'),
      practiceService: value('profPracticeService'),
      practiceNext: value('profPracticeNext'),
      quiet: value('profQuiet'),
      selfAnswers: this.myProfile.selfAnswers || [],
      intent: this.myProfile.intent,
      paused: Boolean(document.getElementById('profPaused')?.checked),
      prompts: [0, 1].map((idx) => ({
        q: document.getElementById(`promptQ_${idx}`)?.value || "",
        a: value(`promptA_${idx}`),
      })).filter((prompt) => prompt.q && prompt.a),
    });
    if (p.ageMax < p.ageMin) p.ageMax = p.ageMin;

    const locInput = value('profLocation');
    if (locInput && locInput !== p.locationLabel) {
      const geo = window.OpenDateGeo || window.Geo;
      const res = geo ? await geo.searchLocation(locInput) : null;
      if (res) {
        p.locationLabel = res.label;
        p.geohash = res.geohash;
      } else {
        p.locationLabel = locInput;
      }
    }
    if (!p.geohash) {
      p.geohash = this.currentGeohash;
      p.locationLabel = p.locationLabel || this.locationLabel;
    }

    const errors = Schema.validateProfile(p);
    const mediaError = document.getElementById('profileErrors');
    if (errors.length) {
      console.log('SAVE ERR', errors);
      if (mediaError) mediaError.textContent = errors.join(' ');
      this.showToast(errors[0]);
      return;
    }
    if (this.mediaSettings?.mode === 'own' && !MediaSettings.normalizeServer(this.mediaSettings.ownServer) && p.photos.some((url) => !Schema.isLocalPhoto(url))) {
      this.showToast('Set your own media server in Settings first.');
      return;
    }

    p.updated_at = Math.floor(Date.now() / 1000);
    if (!p.first_published) p.first_published = p.updated_at;
    const rep = window.ChiavabileReputation;
    if (rep) p.replyRate = await rep.replyRate();
    const db = window.OpenDateDB || window.DB;
    if (db) await db.set('my_profile', p);

    const relay = window.OpenDateRelay || window.RelayEngine;
    if (relay && this.identity?.secretKey) {
      const { profile, dropped, bytes } = Schema.trimForPublish(p);
      if (bytes > Schema.PUBLISH_BUDGET) {
        if (mediaError) mediaError.textContent = 'Profile is too large for the relays. Switch to a media server or remove photos.';
        this.showToast('Profile too large to publish.');
        return;
      }
      await relay.publishProfile(profile, p.geohash, this.identity.secretKey);
      if (dropped.length) this.showToast(`Published without ${dropped.length} local photo${dropped.length > 1 ? 's' : ''}: relay size limit.`);
      else this.showToast('Profile published.');
      if (db && !(await db.get('published_once'))) {
        await db.set('published_once', true);
        this.switchTab('discover');
      }
    }
    if (mediaError) mediaError.textContent = '';
  }

  async detectProfileLocation() {
    const geo = window.OpenDateGeo || window.Geo;
    if (!geo) return;
    const input = document.getElementById('profLocation');
    this.showToast('Detecting location...');
    try {
      let loc = null;
      if (navigator.geolocation) {
        loc = await geo.getDeviceLocation();
      }
      if (!loc && geo.getIpLocation) {
        loc = await geo.getIpLocation();
      }
      if (loc) {
        if (input) input.value = loc.label;
        if (this.myProfile) {
          this.myProfile.locationLabel = loc.label;
          this.myProfile.geohash = loc.geohash;
        }
        this.showToast(`Set home location to ${loc.label}`);
      }
    } catch (e) {
      this.showToast('Could not detect device location. Please enter city or ZIP.');
    }
  }

  async addPhotoBlob(blob, sha256Hex, width, height, slotIndex, settings) {
    const media = window.OpenDateMedia;
    const db = window.OpenDateDB;
    await db.putBlob(sha256Hex, blob, { width, height, bytes: blob.size });
    let url = "";
    let local = false;
    if (settings.mode === "local") {
      url = await media.makeLocalThumb(blob);
      local = true;
    } else {
      const uploaded = await media.uploadBlob(blob, sha256Hex, this.identity?.secretKey, settings);
      if (uploaded.length) url = uploaded[0].url;
      else { url = await media.makeLocalThumb(blob); local = true; }
    }
    this.myProfile.photos ||= [];
    this.myProfile.photoMeta ||= [];
    this.myProfile.photos[slotIndex] = url;
    this.myProfile.photoMeta[slotIndex] = {
      sha256: sha256Hex, local, w: width, h: height, bytes: blob.size,
      server: local ? "" : new URL(url).origin,
    };
    await db.set("my_profile", this.myProfile);
    return { local };
  }

  triggerPhotoUpload(slotIndex) {
    this.syncFormDraft();
    const fileInput = document.getElementById('photoFileInput');
    if (!fileInput) return;

    fileInput.onchange = async (event) => {
      const file = event.target.files?.[0];
      fileInput.value = '';
      if (!file) return;

      const settings = await MediaSettings.getMediaSettings();
      this.mediaSettings = settings;
      const media = window.OpenDateMedia;
      const status = document.getElementById('photoStatus');
      const setStatus = (text) => { if (status) status.textContent = text; };

      if (settings.mode === 'local' && slotIndex >= (this.myProfile.photos || []).length && (this.myProfile.photos || []).length >= Schema.MAX_LOCAL_PHOTOS) {
        this.showToast(`Local mode holds ${Schema.MAX_LOCAL_PHOTOS} photos. Add a media server for more.`);
        return;
      }
      if (settings.mode === 'own' && !MediaSettings.normalizeServer(settings.ownServer)) {
        this.showToast('Set your own media server in Settings first.');
        return;
      }

      setStatus('Scrubbing metadata...');
      try {
        await media.requestPersistence();
        const { blob, sha256Hex, width, height } = await media.scrubExifAndCompress(file);
        setStatus(settings.mode === 'local' ? 'Building thumbnail...' : 'Uploading...');
        const { local } = await this.addPhotoBlob(blob, sha256Hex, width, height, slotIndex, settings);
        setStatus('');
        this.showToast(local ? 'Photo kept on this device.' : 'Photo uploaded.');
        this.renderProfileView();
      } catch (err) {
        console.error('Photo processing error:', err);
        setStatus('');
        this.showToast(err.message || 'Could not add that photo.');
      }
    };

    fileInput.click();
  }

  async deletePhoto(slotIndex) {
    this.syncFormDraft();
    const url = this.myProfile?.photos?.[slotIndex];
    const meta = this.myProfile?.photoMeta?.[slotIndex];
    if (!url) return;
    this.myProfile.photos.splice(slotIndex, 1);
    this.myProfile.photoMeta?.splice(slotIndex, 1);
    const db = window.OpenDateDB;
    if (db) {
      if (meta?.sha256) await db.deleteBlob(meta.sha256);
      await db.set('my_profile', this.myProfile);
    }
    if (meta?.sha256 && !meta.local) window.OpenDateMedia.deleteRemote(url, meta.sha256, this.identity?.secretKey);
    this.showToast('Photo removed.');
    this.renderProfileView();
  }

  toggleInterestedIn(gender) {
    if (!this.myProfile.interestedIn) this.myProfile.interestedIn = [];
    const idx = this.myProfile.interestedIn.indexOf(gender);
    if (idx >= 0) {
      this.myProfile.interestedIn.splice(idx, 1);
    } else {
      this.myProfile.interestedIn.push(gender);
    }
    this.renderProfileView();
  }

  toggleIntent(intent) {
    if (!this.myProfile.intents) this.myProfile.intents = [];
    const idx = this.myProfile.intents.indexOf(intent);
    if (idx >= 0) {
      this.myProfile.intents.splice(idx, 1);
    } else {
      this.myProfile.intents.push(intent);
    }
    this.renderProfileView();
  }

  toggleInterest(interest) {
    if (!this.myProfile.interests) this.myProfile.interests = [];
    const idx = this.myProfile.interests.indexOf(interest);
    if (idx >= 0) {
      this.myProfile.interests.splice(idx, 1);
    } else {
      this.myProfile.interests.push(interest);
    }
    this.renderProfileView();
  }

  async renderSafetyView() {
    const container = document.getElementById('safetyContainer');
    if (!container) return;

    if (!this.identity) {
      const crypto = window.OpenDateCrypto || window.CryptoEngine;
      if (crypto && window.NostrTools) {
        try { this.identity = await crypto.getOrCreateIdentity(); } catch {}
      }
    }

    const npub = this.identity?.npub || '';
    const nsec = this.identity?.nsec || '';
    const media = this.mediaSettings || MediaSettings.defaultMediaSettings();
    const relay = window.OpenDateRelay;
    const relays = (relay?.relays() || []).join('\n');
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
    const blobs = await (window.OpenDateDB?.getAllBlobs() || []);
    const localBytes = blobs.reduce((sum, item) => sum + (item.bytes || item.blob?.size || 0), 0);
    const radio = (mode, label, text) => `
      <label class="radio-card">
        <input type="radio" name="mediaMode" value="${mode}" ${media.mode === mode ? 'checked' : ''} />
        <span><b>${label}</b><small>${text}</small></span>
      </label>`;

    container.innerHTML = `
      <div class="form-section">
        <h2>Settings</h2>

        <section class="form-block">
          <h3>Visibility</h3>
          <p class="fine" id="visibilityStatus">Checking reports…</p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="appealBtn">Appeal</button>
          </div>
        </section>

        <section class="form-block">
          <h3>Photo hosting</h3>
          <p class="fine">Every photo is scrubbed and kept on this device first. Choose where the published copy lives.</p>
          <div class="radio-stack">
            ${radio('defaults', 'Public Blossom servers', 'Works now, no setup. Primal and nostr.build hold the copy.')}
            ${radio('own', 'My own server', 'Uploads only to your Blossom server. You can still mirror to the public defaults.')}
            ${radio('local', 'This device only', 'No upload. A small thumbnail is published; full photos stay here.')}
          </div>
          <div class="form-group">
            <label class="form-label" for="ownServer">Own media server</label>
            <div class="inline-field">
              <input class="form-input" id="ownServer" value="${esc(media.ownServer)}" placeholder="https://media.example.com" inputmode="url" />
              <button type="button" class="btn btn-secondary btn-small" id="testMediaServer">Test</button>
            </div>
            <span class="fine">A Blossom BUD-01 server. A self-host kit is in the <a href="host.html">host guide</a>.</span>
          </div>
          <label class="check-row"><input type="checkbox" id="mirrorDefaults" ${media.mirrorToDefaults ? 'checked' : ''} /> Also mirror uploads to the public defaults</label>
          <p class="fine" id="mediaStatus" role="status"></p>
        </section>

        <section class="form-block">
          <h3>Invites</h3>
          <p class="fine" id="inviteStatus">Three a month. If an invitee collects three upheld reports in their first month, you lose one next month.</p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="createInvite">New code</button>
          </div>
          <div id="inviteList" class="fine"></div>
        </section>

        <section class="form-block">
          <h3>Jury duty</h3>
          <p class="fine">Profiles hidden by three reports wait for nearby votes. Hide or keep.</p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="juryLoad">Load cases</button>
          </div>
          <div id="juryList" class="jury-list"></div>
        </section>

        <section class="form-block">
          <h3>Relays</h3>
          <p class="fine">One WebSocket per line. Three or more, and at least one high-capacity relay. Relays see your public profile and encrypted envelopes.</p>
          <textarea class="form-textarea" id="relayList" rows="4" spellcheck="false" aria-label="Relay list, one per line">${esc(relays)}</textarea>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="checkRelays">Check connections</button>
            <button type="button" class="btn btn-primary btn-small" id="saveRelays">Save relays</button>
          </div>
          <p class="fine" id="relayStatus" role="status"></p>
        </section>

        <section class="form-block">
          <h3>Storage on this device</h3>
          <p class="fine">${persisted ? 'Persistent storage is granted.' : 'The browser has not granted persistent storage, so it can evict photos.'} ${blobs.length} original${blobs.length === 1 ? '' : 's'}, ${Math.round(localBytes / 1024)} KB.</p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="requestPersist">Ask for persistent storage</button>
            <button type="button" class="btn btn-secondary btn-small" id="clearBlobs">Clear local originals</button>
          </div>
        </section>

        <section class="form-block">
          <h3>Recovery key</h3>
          <p class="fine">This key is the account. Without it there is no reset. Keep a copy off this device.</p>
          <div class="form-group">
            <label class="form-label">Public ID</label>
            <input type="text" class="form-input" value="${esc(npub)}" readonly aria-label="Public account ID" />
          </div>
          <div class="form-group">
            <label class="form-label">Private key</label>
            <input type="password" id="nsecDisplay" class="form-input" value="${esc(nsec)}" readonly aria-label="Private recovery key" />
            <div class="form-actions">
              <button type="button" class="btn btn-secondary btn-small" onclick="window.app.toggleNsecVisibility()">Reveal</button>
              <button type="button" class="btn btn-secondary btn-small" onclick="window.app.downloadKey()">Download key</button>
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" id="toggleQrBtn" onclick="window.app.toggleMobileLoginQr()">${this.isQrVisible ? 'Hide' : 'Show'} phone sync QR</button>
          </div>
          <div id="mobileQrWrapper" class="${this.isQrVisible ? '' : 'hidden'} qr-wrap">
            <div class="qr-box"><div id="mobileLoginQrCode"></div></div>
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.copyMobileLoginLink()">Copy sync link</button>
            <p class="fine">Anyone with this code or link gets the account.</p>
          </div>
          <div class="form-group" style="margin-top:12px">
            <label class="form-label" for="importKeyInput">Restore from key</label>
            <input type="text" id="importKeyInput" class="form-input" placeholder="nsec1…" autocomplete="off" />
            <div class="form-actions"><button type="button" class="btn btn-secondary btn-small" onclick="window.app.handleKeyImport()">Restore</button></div>
          </div>
        </section>

        <section class="form-block">
          <h3>Backup</h3>
          <p class="fine">JSON backup of profile, likes, chats and local photo blobs.</p>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary btn-small" onclick="window.app.exportDataBackup()">Export</button>
            <button type="button" class="btn btn-secondary btn-small" onclick="document.getElementById('backupFileInput').click()">Import</button>
            <input type="file" id="backupFileInput" accept=".json,application/json" class="hidden" onchange="window.app.handleBackupImport(event)" />
          </div>
        </section>

        <section class="form-block">
          <h3>Verification</h3>
          ${this.myProfile?.verifiedSelfie
            ? '<p><span class="verified-badge">Camera verified</span> <span class="fine">A live selfie was captured. This is not an ID check.</span></p>'
            : '<button type="button" class="btn btn-secondary btn-small" onclick="window.app.openLiveCameraModal()">Take a verification selfie</button>'}
        </section>

        <section class="form-block">
          <h3>About</h3>
          <p class="fine">chiavabile is free and open source. <a href="open-source.html">Source</a> · <a href="privacy.html">Privacy</a> · <a href="rules.html">Rules</a> · <a href="host.html">Host photos</a></p>
          <button type="button" class="btn btn-secondary btn-small" onclick="window.app.openHowItWorksModal()">How it works</button>
        </section>
      </div>
    `;

    container.querySelectorAll('input[name="mediaMode"]').forEach((input) => {
      input.addEventListener('change', () => this.saveMediaForm());
    });
    document.getElementById('ownServer')?.addEventListener('change', () => this.saveMediaForm());
    document.getElementById('mirrorDefaults')?.addEventListener('change', () => this.saveMediaForm());
    document.getElementById('testMediaServer')?.addEventListener('click', () => this.testMediaServer());
    document.getElementById('saveRelays')?.addEventListener('click', () => this.saveRelaySettings());
    document.getElementById('checkRelays')?.addEventListener('click', () => this.checkRelayHealth());
    document.getElementById('createInvite')?.addEventListener('click', () => this.createInvite());
    document.getElementById('appealBtn')?.addEventListener('click', () => this.fileAppeal());
    this.renderVisibility();
    document.getElementById('juryLoad')?.addEventListener('click', () => this.loadJuryCases());
    this.renderInvites();
    document.getElementById('requestPersist')?.addEventListener('click', async () => {
      const state = await window.OpenDateMedia.requestPersistence();
      this.showToast(state === 'granted' ? 'Persistent storage granted.' : 'Persistent storage was not granted.');
      this.renderSafetyView();
    });
    document.getElementById('clearBlobs')?.addEventListener('click', async () => {
      for (const record of await window.OpenDateDB.getAllBlobs()) await window.OpenDateDB.deleteBlob(record.sha256);
      this.showToast('Local originals cleared.');
      this.renderSafetyView();
    });

    if (this.isQrVisible) setTimeout(() => this.renderMobileLoginQr(), 40);
  }

  showKeyModal() {
    const modal = document.getElementById('keyModal');
    const value = document.getElementById('keyValue');
    if (value) value.textContent = this.identity?.nsec || '';
    modal?.classList.remove('hidden');
    const box = document.getElementById('keyQr');
    if (box && window.QRCode && this.identity?.nsec) {
      box.innerHTML = '';
      new QRCode(box, {
        text: `${location.origin}${location.pathname}#login=${this.identity.nsec}`,
        width: 168,
        height: 168,
        correctLevel: QRCode.CorrectLevel.M,
      });
    }
  }

  async renderVisibility() {
    const el = document.getElementById("visibilityStatus");
    const button = document.getElementById("appealBtn");
    if (!el || !this.identity) return;
    const count = await window.ChiavabileReputation.reports(this.identity.pubkey);
    const hidden = count >= 3 && !(await window.ChiavabileReputation.hasAppeal(this.identity.pubkey));
    el.textContent = hidden
      ? `${count} recent reports. Hidden from the deck until a jury or appeal clears it.`
      : count ? `${count} recent reports. Visible.` : "No recent reports.";
    if (button) button.style.display = hidden ? "inline-flex" : "none";
  }

  async fileAppeal() {
    await window.ChiavabileReputation.appeal();
    this.showToast("Appeal published.");
    this.renderVisibility();
  }

  async renderInvites() {
    const list = document.getElementById('inviteList');
    const status = document.getElementById('inviteStatus');
    const rep = window.ChiavabileReputation;
    if (!list || !rep) return;
    let penalty = 0;
    for (const candidate of (this.allCandidates || []).slice(0, 80)) {
      if (candidate.invited_by === this.identity?.pubkey && (await rep.reports(candidate.pubkey)) >= 3) penalty++;
      if (penalty >= 3) break;
    }
    await window.OpenDateDB.set("invite_penalty", penalty);
    const left = await rep.invitesLeft();
    if (status) status.textContent = `${left} invite${left === 1 ? '' : 's'} left this month.${penalty ? ` ${penalty} held for bad invitees.` : ""}`;
    const issued = (await window.OpenDateDB.get('invites_issued')) || [];
    const month = new Date().toISOString().slice(0, 7);
    list.innerHTML = issued.filter((item) => item.startsWith(month)).map((item) => {
      const code = item.split(":")[1];
      return `<button type="button" class="invite-code" data-code="${esc(code)}">${esc(code)}</button>`;
    }).join(" ");
    list.querySelectorAll("[data-code]").forEach((button) => button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(button.dataset.code);
      this.showToast("Invite copied.");
    }));
  }

  async createInvite() {
    const code = await window.ChiavabileReputation.createInvite();
    if (!code) return this.showToast("No invites left this month.");
    await navigator.clipboard.writeText(code).catch(() => {});
    this.showToast(`Invite ${code} copied.`);
    this.renderInvites();
  }

  async loadJuryCases() {
    const list = document.getElementById("juryList");
    if (!list) return;
    list.textContent = "Loading…";
    const rep = window.ChiavabileReputation;
    const pool = (await window.OpenDateDB.getAllProfiles()).slice(0, 80);
    const cases = [];
    for (const c of pool) {
      const count = await rep.reports(c.pubkey);
      if (count >= 3) cases.push({ c, count });
      if (cases.length >= 5) break;
    }
    if (!cases.length) {
      list.textContent = "No cases nearby.";
      return;
    }
    list.innerHTML = cases.map(({ c, count }) => `
      <div class="jury-case">
        <strong>${esc(c.name || "Anonymous")}</strong>
        <span class="fine">${count} reports</span>
        <button type="button" class="btn btn-secondary btn-small" data-jury="hide" data-pub="${esc(c.pubkey)}">Hide</button>
        <button type="button" class="btn btn-primary btn-small" data-jury="keep" data-pub="${esc(c.pubkey)}">Keep</button>
      </div>`).join("");
    list.querySelectorAll("[data-jury]").forEach((button) => button.addEventListener("click", async () => {
      const keep = button.dataset.jury === "keep";
      await rep.juryVote(button.dataset.pub, null, keep);
      await rep.recordJuryVote(button.dataset.pub, keep);
      const store = window.OpenDateDB;
      if (!keep) {
        const list = (await store.get("community_suppressed_pubkeys")) || [];
        await store.set("community_suppressed_pubkeys", [...new Set([...list, button.dataset.pub])]);
      } else {
        await store.set("reporter_weight", ((await store.get("reporter_weight")) || 0) - 1);
      }
      this.showToast(`Voted ${button.dataset.jury}.`);
      this.loadJuryCases();
    }));
  }

  async saveMediaForm() {
    const mode = document.querySelector('input[name="mediaMode"]:checked')?.value || 'defaults';
    const ownServer = MediaSettings.normalizeServer(document.getElementById('ownServer')?.value || '');
    const mirrorToDefaults = Boolean(document.getElementById('mirrorDefaults')?.checked);
    const status = document.getElementById('mediaStatus');
    if (mode === 'own' && !ownServer) {
      if (status) status.textContent = 'Enter an https server URL before switching to own mode.';
    }
    this.mediaSettings = await MediaSettings.saveMediaSettings({
      ...(this.mediaSettings || MediaSettings.defaultMediaSettings()),
      mode, ownServer, mirrorToDefaults,
    });
    if (status) status.textContent = 'Saved.';
  }

  async testMediaServer() {
    const status = document.getElementById('mediaStatus');
    const server = MediaSettings.normalizeServer(document.getElementById('ownServer')?.value || '');
    if (!server) {
      if (status) status.textContent = 'Enter an https server URL first.';
      return;
    }
    if (status) status.textContent = 'Testing…';
    try {
      const res = await fetch(`${server}/.well-known/blossom`, { signal: AbortSignal.timeout(8000) });
      if (status) status.textContent = res.ok ? 'Server answered. Save a photo to confirm uploads.' : `Server answered ${res.status}.`;
    } catch {
      if (status) status.textContent = 'Could not reach the server. Check the URL and CORS.';
    }
  }

  async saveRelaySettings() {
    const list = (document.getElementById('relayList')?.value || '').split(/\s+/).filter(Boolean);
    const status = document.getElementById('relayStatus');
    if (list.some((url) => !/^wss:\/\//i.test(url))) {
      if (status) status.textContent = 'Every relay must start with wss://';
      return;
    }
    await window.OpenDateRelay.saveRelays(list);
    if (status) status.textContent = 'Relays saved.';
    await this.loadCandidates();
  }

  async checkRelayHealth() {
    const status = document.getElementById('relayStatus');
    if (status) status.textContent = 'Checking…';
    const results = await window.OpenDateRelay.checkRelays();
    if (status) status.textContent = Object.entries(results).map(([url, state]) => `${state === 'ok' ? 'OK' : 'FAIL'} ${url}`).join(' · ');
  }

  downloadKey() {
    if (!this.identity?.nsec) return;
    const blob = new Blob([`chiavabile private key\n\n${this.identity.nsec}\n\npublic id\n${this.identity.npub}\n`], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'chiavabile-key.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  toggleNsecVisibility() {
    const input = document.getElementById('nsecDisplay');
    if (input) {
      input.type = input.type === 'password' ? 'text' : 'password';
    }
  }

  async handleKeyImport() {
    const input = document.getElementById('importKeyInput');
    if (!input || !input.value.trim()) return;
    try {
      const crypto = window.OpenDateCrypto || window.CryptoEngine;
      if (crypto) {
        this.identity = await crypto.importIdentity(input.value.trim());
        this.showToast('Account successfully imported.');
        this.renderSafetyView();
      }
    } catch (err) {
      this.showToast('Import error: ' + err.message);
    }
  }

  async handleHashRoute() {
    const hash = window.location.hash;
    if (!hash) return;
    if (hash.startsWith('#/settings')) {
      this.switchTab('safety');
      return;
    }
    if (hash.startsWith('#/debug')) {
      this.switchTab('discover');
      this.debugMode = true;
      this.renderDebugView();
      return;
    }
    const profileMatch = hash.match(/^#u=(npub1[0-9a-z]+)/i);
    if (profileMatch) {
      const relay = window.OpenDateRelay;
      let pubkey = profileMatch[1];
      try { pubkey = window.NostrTools.nip19.decode(pubkey).data; } catch {}
      const profile = await relay?.fetchProfileByPubkey(pubkey);
      if (profile) {
        const normalized = Schema.normalizeProfile(profile);
        normalized.pubkey = profile.pubkey;
        this.pinnedPubkey = profile.pubkey;
        this.allCandidates = [normalized, ...this.allCandidates.filter((c) => c.pubkey !== profile.pubkey)];
        this.applyFiltersToQueue();
        this.switchTab('discover');
        this.renderDiscoverView();
        return;
      }
    }
    const chatMatch = hash.match(/^#\/chats\/(npub1[0-9a-z]+)/i);
    if (chatMatch) {
      let pubkey = chatMatch[1];
      try { pubkey = window.NostrTools.nip19.decode(pubkey).data; } catch {}
      const db = window.OpenDateDB;
      const record = db ? (await db.getAllProfiles()).find((profile) => profile.pubkey === pubkey) : null;
      this.activeChatPartner = { pubkey, name: record?.name || pubkey.slice(0, 8), verified: false };
      this.switchTab('chats');
    }
  }

  async checkLoginHash() {
    if (!window.location.hash) return;
    const match = window.location.hash.match(/[#&]login=([^&]+)/);
    if (!match || !match[1]) return;

    const rawKey = decodeURIComponent(match[1]).trim();
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } else {
        window.location.hash = '';
      }
    } catch (e) {
      window.location.hash = '';
    }

    if (rawKey) {
      const crypto = window.OpenDateCrypto || window.CryptoEngine;
      if (crypto) {
        try {
          this.identity = await crypto.importIdentity(rawKey);
          this.showToast('Account successfully restored via mobile login!');
          const db = window.OpenDateDB || window.DB;
          if (db) {
            const savedProfile = await db.get('my_profile');
            if (savedProfile) this.myProfile = savedProfile;
          }
          await this.syncOwnProfileFromRelays();
        } catch (err) {
          this.showToast('Login import failed: ' + err.message);
        }
      }
    }
  }

  toggleMobileLoginQr() {
    this.isQrVisible = !this.isQrVisible;
    const wrapper = document.getElementById('mobileQrWrapper');
    const btn = document.getElementById('toggleQrBtn');
    if (!wrapper || !btn) return;

    if (this.isQrVisible) {
      wrapper.classList.remove('hidden');
      btn.textContent = 'Hide Login QR Code';
      this.renderMobileLoginQr();
    } else {
      wrapper.classList.add('hidden');
      btn.textContent = 'Show Login QR Code';
    }
  }

  renderMobileLoginQr() {
    const container = document.getElementById('mobileLoginQrCode');
    if (!container) return;
    container.innerHTML = '';

    const nsec = this.identity?.nsec || '';
    if (!nsec) {
      container.innerHTML = '<span style="color: #666; font-size: 12px;">No active key found</span>';
      return;
    }

    const originUrl = window.location.href.split('#')[0];
    const loginUrl = `${originUrl}#login=${encodeURIComponent(nsec)}`;

    if (typeof QRCode !== 'undefined') {
      try {
        new QRCode(container, {
          text: loginUrl,
          width: 180,
          height: 180,
          colorDark: '#000000',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M
        });
      } catch (err) {
        console.warn('QRCode error:', err);
        container.innerHTML = '<span style="color: #666; font-size: 12px;">Failed to render QR</span>';
      }
    } else {
      container.innerHTML = '<span style="color: #666; font-size: 12px;">QR library loading...</span>';
    }
  }

  copyMobileLoginLink() {
    const nsec = this.identity?.nsec || '';
    if (!nsec) {
      this.showToast('No active recovery key to export.');
      return;
    }
    const originUrl = window.location.href.split('#')[0];
    const loginUrl = `${originUrl}#login=${encodeURIComponent(nsec)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(loginUrl).then(() => {
        this.showToast('Mobile sync link copied to clipboard.');
      }).catch(() => {
        prompt('Copy mobile sync link:', loginUrl);
      });
    } else {
      prompt('Copy mobile sync link:', loginUrl);
    }
  }

  async exportDataBackup() {
    try {
      const db = window.OpenDateDB || window.DB;
      let likes = [];
      let profiles = [];
      let messages = [];
      let kv = [];

      if (db) {
        likes = await db.getAllLikes();
        profiles = await db.getAllProfiles();
        messages = await db.getAllMessages();
        kv = await db.getAllKV();
      }

      const backup = {
        app: 'OpenDate',
        version: 1,
        exportedAt: new Date().toISOString(),
        identity: {
          pubkey: this.identity?.pubkey || '',
          privkey: this.identity?.privkey || '',
          npub: this.identity?.npub || '',
          nsec: this.identity?.nsec || ''
        },
        profile: this.myProfile || {},
        preferences: {
          discoverFilters: this.discoverFilters || {},
          userPreferences: this.userPreferences || {}
        },
        location: {
          geohash: this.currentGeohash || '',
          label: this.locationLabel || '',
          coords: this.currentCoords || null
        },
        database: {
          likes,
          profiles,
          messages,
          kv
        }
      };

      const jsonStr = JSON.stringify(backup, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `opendate-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      this.showToast('Backup successfully exported.');
    } catch (err) {
      console.error('Backup export error:', err);
      this.showToast('Export failed: ' + err.message);
    }
  }

  async handleBackupImport(event) {
    const file = event.target?.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      if (!data || (!data.identity && !data.profile)) {
        throw new Error('Invalid OpenDate backup file format');
      }

      const db = window.OpenDateDB || window.DB;
      const crypto = window.OpenDateCrypto || window.CryptoEngine;

      // 1. Restore identity
      const keyToImport = data.identity?.nsec || data.identity?.privkey;
      if (keyToImport && crypto) {
        this.identity = await crypto.importIdentity(keyToImport);
      }

      // 2. Restore profile
      if (data.profile) {
        this.myProfile = Object.assign(this.createDefaultProfile(), data.profile);
        if (db) await db.set('my_profile', this.myProfile);
      }

      // 3. Restore preferences & filters
      if (data.preferences?.discoverFilters) {
        this.discoverFilters = Object.assign(this.getDefaultFilters(), data.preferences.discoverFilters);
        if (db) await db.set('discover_filters', this.discoverFilters);
      }
      if (data.preferences?.userPreferences) {
        this.userPreferences = data.preferences.userPreferences;
        if (db) await db.set('user_dealbreaker_prefs', this.userPreferences);
      }

      // 4. Restore location
      if (data.location?.geohash && data.location?.label) {
        this.currentGeohash = data.location.geohash;
        this.locationLabel = data.location.label;
        this.currentCoords = data.location.coords || null;
        if (db) {
          await db.set('user_geohash', this.currentGeohash);
          await db.set('user_location_label', this.locationLabel);
        }
        this.updateLocationBadge();
      }

      // 5. Restore database stores (likes, profiles, messages, kv)
      if (db && data.database) {
        await db.bulkRestore(data.database);
      }

      event.target.value = '';

      // Re-hydrate state and views
      await this.loadCandidates();
      await this.updateLikesCount();
      this.render();
      this.showToast('Backup successfully imported! All profile data, matches, and chats restored.');
    } catch (err) {
      console.error('Backup import error:', err);
      this.showToast('Import failed: ' + err.message);
      if (event.target) event.target.value = '';
    }
  }

  showToast(message) {
    const toast = document.getElementById('appToast');
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = 'block';
    if (this.toastTimeout) clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(() => {
      toast.style.display = 'none';
    }, 2800);
  }
}

// Global initialization
window.app = new ChiavabileApp();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => window.app.init());
} else {
  window.app.init();
}
