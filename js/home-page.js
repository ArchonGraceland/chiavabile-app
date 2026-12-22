import { esc } from "./sanitize.js?v=__BUILD__";
import { HERO, CHAPTERS } from "./home-artworks.js?v=__BUILD__";

const plate = (work, cls = "") => `
  <figure class="home-plate ${cls}">
    <img
      src="img/art/${work.file}-1200.jpg"
      srcset="img/art/${work.file}-600.jpg 600w, img/art/${work.file}-1200.jpg 1200w"
      sizes="(max-width: 700px) 100vw, 62vw"
      width="1200" height="900"
      alt="${esc(work.alt)}" loading="lazy" decoding="async" />
    <figcaption class="home-caption">
      <span class="home-caption-artist">${esc(work.artist)}</span>,
      <em>${esc(work.title)}</em>, ${esc(work.year)}.
      <span class="home-caption-credit">${esc(work.collection)}</span>
    </figcaption>
  </figure>`;

const chapterHtml = (chapter) => `
  <section class="home-chapter" id="home-${chapter.id}">
    <header class="home-chapter-head">
      <span class="home-chapter-number">${esc(chapter.kicker)}</span>
      <h2 class="home-chapter-title">${esc(chapter.title)}</h2>
      <p class="home-chapter-lede">${esc(chapter.lede)}</p>
    </header>
    <div class="home-plates">
      ${chapter.works.map((work, i) => plate(work, i % 5 === 0 ? "home-plate--wide" : "")).join("")}
    </div>
    <p class="home-note">${esc(chapter.note)}</p>
  </section>`;

export function renderHome(container) {
  container.innerHTML = `
    <div class="home">
      <header class="home-hero">
        <img class="home-hero-img"
          src="img/art/${HERO.file}-1200.jpg"
          srcset="img/art/${HERO.file}-600.jpg 600w, img/art/${HERO.file}-1200.jpg 1200w"
          sizes="100vw" width="1200" height="545" alt="${esc(HERO.alt)}" fetchpriority="high" />
        <div class="home-hero-copy">
          <p class="home-kicker">A short history of looking</p>
          <h1 class="home-title">The body was never a neutral fact.</h1>
          <p class="home-lede">Five centuries of artists drew the male body as a promise of what a man could be. Walk through it, then come meet some.</p>
          <a class="home-scroll" href="#home-measure">Begin</a>
        </div>
        <p class="home-hero-credit">${esc(HERO.artist)}, <em>${esc(HERO.title)}</em>, ${esc(HERO.year)}. ${esc(HERO.collection)}</p>
      </header>

      ${CHAPTERS.map(chapterHtml).join("")}

      <section class="home-coda">
        <p class="home-kicker">The walk continues</p>
        <h2 class="home-coda-title">The deck is the next room.</h2>
        <p class="home-coda-lede">chiavabile is a dating app for men who like men. The same bodies, uncorrected, on a coarse neighbourhood grid.</p>
        <ul class="home-values">
          <li>Your key stays on your device.</li>
          <li>Photos stay on your device or on a server you choose.</li>
          <li>Only a rough grid is published, never GPS.</li>
          <li>Likes are not blurred and chats are end-to-end encrypted.</li>
        </ul>
        <div class="home-actions">
          <button type="button" class="btn btn-primary" id="startBrowsingBtn">I am 18 or over, start</button>
          <button type="button" class="btn btn-secondary" id="openSyncFromLandingBtn">Restore an existing key</button>
        </div>
        <p class="home-fine">18+. One profile per person. Nudity is welcome.</p>
      </section>

      <details class="home-credits">
        <summary>Credits</summary>
        <p class="home-fine">All plates are public domain, from Wikimedia Commons. Some titles are shortened. Caillebotte's <em>The Wrestlers</em> is represented by Eakins's painting of the same subject.</p>
        <ul>
          ${[...CHAPTERS.flatMap((c) => c.works), HERO].map((w) => `<li>${esc(w.artist)}, <em>${esc(w.title)}</em>, ${esc(w.year)}. ${esc(w.collection)}.</li>`).join("")}
        </ul>
      </details>
    </div>`;

  const reveal = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        reveal.unobserve(entry.target);
      }
    }
  }, { rootMargin: "0px 0px -12% 0px" });
  container.querySelectorAll(".home-plate, .home-chapter-head").forEach((el) => reveal.observe(el));
}
