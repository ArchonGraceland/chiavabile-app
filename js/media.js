/**
 * chiavabile - media pipeline.
 *
 * Every photo is scrubbed of EXIF, scaled, hashed and stored locally first.
 * Depending on the media mode it is then uploaded to public Blossom servers,
 * to the member's own Blossom server, or kept local as a small thumbnail.
 */

const DEFAULT_MAX = 1600;
const LOCAL_MAX = 480;
const LOCAL_MAX_BYTES = 14 * 1024;

const ChiavabileMedia = {
  async sha256Hex(buffer) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  },

  async compress(file, maxDimension, quality) {
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    if (width > maxDimension || height > maxDimension) {
      if (width > height) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      } else {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("Could not encode the image.");
    return { blob, width, height };
  },

  /**
   * Scrubs metadata and returns the full blob plus its hash and a preview URL.
   */
  async scrubExifAndCompress(file, maxDimension = DEFAULT_MAX, quality = 0.8) {
    if (!file.type.startsWith("image/")) throw new Error("That file is not an image.");
    const { blob, width, height } = await this.compress(file, maxDimension, quality);
    const buffer = await blob.arrayBuffer();
    const sha256Hex = await this.sha256Hex(buffer);
    const dataUrl = await this.blobToDataUrl(blob);
    return { blob, dataUrl, sha256Hex, width, height };
  },

  async blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  },

  /**
   * Builds a thumbnail small enough to live inside a relay profile.
   * Steps down quality, then dimension, until it fits the byte cap.
   */
  async makeLocalThumb(blob) {
    const bitmap = await createImageBitmap(blob);
    const steps = [
      [LOCAL_MAX, 0.6], [LOCAL_MAX, 0.5], [400, 0.5], [360, 0.45], [320, 0.4],
    ];
    try {
      for (const [size, quality] of steps) {
        let { width, height } = bitmap;
        if (width > size || height > size) {
          if (width > height) {
            height = Math.round((height * size) / width);
            width = size;
          } else {
            width = Math.round((width * size) / height);
            height = size;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d", { alpha: false }).drawImage(bitmap, 0, 0, width, height);
        const small = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (!small) continue;
        if (small.size <= LOCAL_MAX_BYTES) return this.blobToDataUrl(small);
      }
      const tiny = await this.compress(blob, 240, 0.35);
      return this.blobToDataUrl(tiny.blob);
    } finally {
      bitmap.close?.();
    }
  },

  createBlossomAuthEvent(sha256Hex, sizeBytes, secretKey, action = "upload") {
    const NT = window.NostrTools;
    const now = Math.floor(Date.now() / 1000);
    return NT.finalizeEvent({
      kind: 24242,
      created_at: now,
      tags: [
        ["t", action],
        ["x", sha256Hex],
        ["size", String(sizeBytes)],
        ["expiration", String(now + 3600)],
      ],
      content: "chiavabile photo upload",
    }, secretKey);
  },

  async uploadBlob(blob, sha256Hex, secretKey, settings) {
    const servers = window.ChiavabileMediaSettings.uploadTargets(settings);
    if (!servers.length || !secretKey || !window.NostrTools) return [];
    const authHeader = "Nostr " + btoa(JSON.stringify(this.createBlossomAuthEvent(sha256Hex, blob.size, secretKey)));
    const uploaded = [];
    for (const server of servers) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(`${server}/upload`, {
          method: "PUT",
          headers: { Authorization: authHeader, "Content-Type": "image/jpeg" },
          body: blob,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        let url = "";
        try {
          url = (await res.json()).url || "";
        } catch {
          url = `${server}/${sha256Hex}.jpg`;
        }
        if (url) uploaded.push({ url, server });
      } catch (err) {
        console.warn(`Upload failed on ${server}:`, err.message);
      }
    }
    return uploaded;
  },

  async deleteRemote(url, sha256Hex, secretKey) {
    if (!url || !secretKey) return false;
    try {
      const { origin } = new URL(url);
      const auth = this.createBlossomAuthEvent(sha256Hex, 0, secretKey, "delete");
      const res = await fetch(`${origin}/${sha256Hex}.jpg`, {
        method: "DELETE",
        headers: { Authorization: "Nostr " + btoa(JSON.stringify(auth)) },
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  /** Resolves a broken remote photo from the on-device copy. */
  async localFallback(sha256) {
    if (!sha256) return "";
    const db = window.OpenDateDB || window.DB;
    const record = db ? await db.getBlob(sha256) : null;
    if (!record?.blob) return "";
    return URL.createObjectURL(record.blob);
  },

  async requestPersistence() {
    if (!navigator.storage?.persist) return "unsupported";
    if (await navigator.storage.persisted()) return "granted";
    return (await navigator.storage.persist()) ? "granted" : "denied";
  },
};

window.ChiavabileMedia = ChiavabileMedia;
window.OpenDateMedia = ChiavabileMedia;
window.MediaEngine = ChiavabileMedia;
