/* ============================================================
   EducMaths — Onglet Cartes mémoire & session de révision
   Module extrait de js/app-cours.js (window.EM_COURS_FLASHCARDS).
   ============================================================ */

(function (global) {
let activeCtx = null;
let FLASHCARDS_CTRL = null;
const getSubject = () => activeCtx?.getSubject?.();
const getCourse = () => activeCtx?.getCourse?.();
const getSlug = () => activeCtx?.getSlug?.();
const getCourseId = () => activeCtx?.getCourseId?.();
const getProgress = () => activeCtx?.getProgress?.();
const courseContextBlocks = (...args) => activeCtx.courseContextBlocks(...args);

/* ---------------- Cartes mémoire (EV-15) ---------------- */

function renderFlashcardText(el, raw) {
  if (!el) return;
  el.innerHTML = EM_COMMON.escapeHtml(String(raw ?? "")).replace(/\n/g, "<br>");
  if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(el);
}

function fmtFlashcardStatus(card) {
  if (!card) return "";
  if (EM_FLASHCARDS.isDue(card)) return { label: "À réviser", due: true };
  const ms = Date.parse(card.dueAt || "");
  if (Number.isNaN(ms)) return { label: "À réviser", due: true };
  const days = Math.max(1, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
  return { label: days === 1 ? "Demain" : `Dans ${days} j`, due: false };
}

function closeFlashcardReview() {
  const m = document.getElementById("flashcard-review-modal");
  if (m) m.remove();
}

function openFlashcardReview(cards) {
  closeFlashcardReview();
  const queue = EM_FLASHCARDS.sortForReview(cards).slice(0, 20);
  if (!queue.length) {
    EM_COMMON.toast("Aucune carte à réviser pour ce cours.");
    return;
  }
  let index = 0;
  let revealed = false;
  let reviewed = 0;

  const modal = document.createElement("div");
  modal.id = "flashcard-review-modal";
  modal.setAttribute("data-page-modal", "");
  modal.style.cssText = "position:fixed; inset:0; z-index:1000; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center; padding:16px;";
  const render = async () => {
    if (index >= queue.length) {
      modal.innerHTML = `<div role="dialog" aria-label="Révision terminée" style="background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); width:min(540px,100%); padding:24px; text-align:center;">
        <div style="font-size:32px; margin-bottom:8px;">🎉</div>
        <h3 style="margin:0 0 8px;">Session terminée</h3>
        <p style="color:var(--muted); margin:0 0 18px;">${reviewed} carte(s) revue(s). Les prochains rappels SM-2 ont été mis à jour.</p>
        <button type="button" class="btn primary" id="flashcard-review-close">Terminer</button>
      </div>`;
      modal.querySelector("#flashcard-review-close")?.addEventListener("click", () => {
        closeFlashcardReview();
        FLASHCARDS_CTRL?.renderList?.();
      });
      return;
    }
    const card = queue[index];
    const pct = Math.round(((index) / queue.length) * 100);
    modal.innerHTML = `<div role="dialog" aria-label="Carte mémoire" class="fc-modal-shell">
      <div class="fc-modal-head">
        <div>
          <b style="font-size:13.5px;">🃏 Révision ${index + 1} / ${queue.length}</b>
          <div style="font-size:11.5px; color:var(--muted);">${EM_COMMON.escapeHtml(getSubject()?.shortName || getSubject()?.name || card.slug || "")}</div>
        </div>
        <button type="button" class="btn sm ghost" id="flashcard-review-cancel" aria-label="Fermer">✕</button>
      </div>
      <div class="fc-progress-track"><span style="width:${pct}%"></span></div>
      <div class="fc-modal-body">
        <div class="fc-stage">
          <div class="fc-card ${revealed ? "is-flipped" : ""}" id="fc-modal-card" role="button" tabindex="0" aria-label="Retourner la carte">
            <div class="fc-face fc-front">
              <div class="fc-face-top">
                <span class="fc-pill">QUESTION</span>
                <span class="fc-pill is-due">${EM_FLASHCARDS.isDue(card) ? "À réviser" : "Révision libre"}</span>
              </div>
              <div class="fc-face-content" id="fc-modal-front-text"></div>
              <div class="fc-face-hint">Cliquez sur la carte pour voir la réponse</div>
            </div>
            <div class="fc-face fc-back">
              <div class="fc-face-top">
                <span class="fc-pill is-answer">RÉPONSE</span>
                <span class="fc-face-hint-inline">Cliquez pour revenir</span>
              </div>
              <div class="fc-face-content fc-answer-content" id="fc-modal-back-text"></div>
            </div>
          </div>
        </div>
      </div>
      <div class="fc-modal-foot">
        ${revealed ? `
          <div class="fc-rate-row">
            <button type="button" class="btn sm danger" data-quality="1">✗ À revoir</button>
            <button type="button" class="btn sm" data-quality="3">~ Difficile</button>
            <button type="button" class="btn sm primary" data-quality="4">✓ Correct</button>
            <button type="button" class="btn sm success" data-quality="5">★ Facile</button>
          </div>
        ` : `<button type="button" class="btn primary" id="flashcard-reveal">Afficher la réponse</button>`}
      </div>
    </div>`;
    renderFlashcardText(modal.querySelector("#fc-modal-front-text"), card.front);
    renderFlashcardText(modal.querySelector("#fc-modal-back-text"), card.back);
    const flip = () => {
      revealed = !revealed;
      const cardEl = modal.querySelector("#fc-modal-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", revealed);
      const foot = modal.querySelector(".fc-modal-foot");
      if (foot) {
        foot.innerHTML = revealed
          ? `<div class="fc-rate-row">
              <button type="button" class="btn sm danger" data-quality="1">✗ À revoir</button>
              <button type="button" class="btn sm" data-quality="3">~ Difficile</button>
              <button type="button" class="btn sm primary" data-quality="4">✓ Correct</button>
              <button type="button" class="btn sm success" data-quality="5">★ Facile</button>
            </div>`
          : `<button type="button" class="btn primary" id="flashcard-reveal">Afficher la réponse</button>`;
        bindFootActions();
      }
    };
    const bindFootActions = () => {
      modal.querySelector("#flashcard-reveal")?.addEventListener("click", flip);
      modal.querySelectorAll("[data-quality]").forEach((b) => b.addEventListener("click", async () => {
        const quality = Number(b.dataset.quality);
        b.disabled = true;
        const updated = EM_FLASHCARDS.scheduleCard(card, quality);
        await EM_DB.saveFlashcard(updated);
        reviewed += 1;
        index += 1;
        revealed = false;
        await render();
      }));
    };
    bindFootActions();
    modal.querySelector("#flashcard-review-cancel")?.addEventListener("click", () => {
      closeFlashcardReview();
      FLASHCARDS_CTRL?.renderList?.();
    });
    const cardEl = modal.querySelector("#fc-modal-card");
    cardEl?.addEventListener("click", flip);
    cardEl?.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); flip(); }
    });
  };
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeFlashcardReview();
      FLASHCARDS_CTRL?.renderList?.();
    }
  });
  document.body.appendChild(modal);
  render();
}

function initFlashcardsTab(ctx) {
  if (ctx) activeCtx = ctx;
  const listEl = document.getElementById("flashcards-list");
  const deckEl = document.getElementById("flashcards-deck");
  const metaEl = document.getElementById("flashcards-meta");
  const countEl = document.getElementById("flashcards-manage-count");
  const detailsEl = document.getElementById("flashcards-manage-details");
  const shuffleBtn = document.getElementById("shuffle-flashcards-btn");
  const reviewBtn = document.getElementById("review-flashcards-btn");
  if (!listEl || !metaEl || !EM_FLASHCARDS || !EM_DB.saveFlashcard) return null;

  let deckCards = [];
  let deckIndex = 0;
  let deckFlipped = false;

  const renderDeck = () => {
    if (!deckEl) return;
    if (!deckCards.length) {
      deckEl.innerHTML = `<div class="fc-empty">
        <div style="font-size:30px; margin-bottom:8px;">🃏</div>
        <div style="font-weight:600; margin-bottom:4px;">Aucune carte mémoire pour ce cours</div>
        <div style="font-size:13px; color:var(--muted);">Clique sur « Générer des cartes » pour créer un paquet à partir du résumé ou des notes.</div>
      </div>`;
      return;
    }
    if (deckIndex >= deckCards.length) deckIndex = 0;
    if (deckIndex < 0) deckIndex = deckCards.length - 1;
    const card = deckCards[deckIndex];
    const st = fmtFlashcardStatus(card);
    const pct = Math.round(((deckIndex + 1) / deckCards.length) * 100);

    deckEl.innerHTML = `
      <div class="fc-stage">
        <div class="fc-card ${deckFlipped ? "is-flipped" : ""}" id="fc-deck-card" role="button" tabindex="0" aria-label="Retourner la carte mémoire">
          <div class="fc-face fc-front">
            <div class="fc-face-top">
              <span class="fc-pill">QUESTION</span>
              <span class="fc-pill ${st.due ? "is-due" : "is-ok"}">${EM_COMMON.escapeHtml(st.label)}</span>
            </div>
            <div class="fc-face-content" id="fc-deck-front-text"></div>
            <div class="fc-face-hint">Cliquez pour voir la réponse</div>
          </div>
          <div class="fc-face fc-back">
            <div class="fc-face-top">
              <span class="fc-pill is-answer">RÉPONSE</span>
              <span class="fc-face-hint-inline">Cliquez pour voir la question</span>
            </div>
            <div class="fc-face-content fc-answer-content" id="fc-deck-back-text"></div>
          </div>
        </div>
      </div>

      <div class="fc-deck-rate" id="fc-deck-rate" ${deckFlipped ? "" : "hidden"}>
        <span class="fc-rate-label">Comment s'est passée cette carte ?</span>
        <div class="fc-rate-row">
          <button type="button" class="btn sm danger" data-deck-quality="1">✗ À revoir</button>
          <button type="button" class="btn sm" data-deck-quality="3">~ Difficile</button>
          <button type="button" class="btn sm primary" data-deck-quality="4">✓ Correct</button>
          <button type="button" class="btn sm success" data-deck-quality="5">★ Facile</button>
        </div>
      </div>

      <div class="fc-nav-row">
        <button type="button" class="btn sm" id="fc-prev-btn" aria-label="Carte précédente">← Précédent</button>
        <div class="fc-nav-progress">
          <span class="fc-counter">${deckIndex + 1} / ${deckCards.length}</span>
          <div class="fc-progress-track"><span style="width:${pct}%"></span></div>
        </div>
        <button type="button" class="btn sm" id="fc-next-btn" aria-label="Carte suivante">Suivant →</button>
      </div>
      <div class="fc-kbd-hint">Astuce : ← / → pour naviguer · Espace pour retourner</div>
    `;

    renderFlashcardText(deckEl.querySelector("#fc-deck-front-text"), card.front);
    renderFlashcardText(deckEl.querySelector("#fc-deck-back-text"), card.back);

    const toggleFlip = () => {
      deckFlipped = !deckFlipped;
      const cardEl = deckEl.querySelector("#fc-deck-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", deckFlipped);
      const rateEl = deckEl.querySelector("#fc-deck-rate");
      if (rateEl) rateEl.hidden = !deckFlipped;
    };

    const cardEl = deckEl.querySelector("#fc-deck-card");
    cardEl?.addEventListener("click", toggleFlip);
    cardEl?.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); toggleFlip(); }
    });
    deckEl.querySelector("#fc-prev-btn")?.addEventListener("click", () => {
      deckIndex = (deckIndex - 1 + deckCards.length) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    });
    deckEl.querySelector("#fc-next-btn")?.addEventListener("click", () => {
      deckIndex = (deckIndex + 1) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    });
    deckEl.querySelectorAll("[data-deck-quality]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const quality = Number(btn.dataset.deckQuality);
        btn.disabled = true;
        const updated = EM_FLASHCARDS.scheduleCard(card, quality);
        await EM_DB.saveFlashcard(updated);
        deckCards[deckIndex] = updated;
        deckFlipped = false;
        if (deckIndex < deckCards.length - 1) deckIndex += 1;
        else deckIndex = 0;
        const due = EM_FLASHCARDS.dueCount(deckCards);
        metaEl.textContent = `${deckCards.length} carte(s) · ${due} à réviser aujourd'hui`;
        renderDeck();
        renderManageList();
        EM_COMMON.toast(quality < 3 ? "Carte remise à revoir demain" : "Rappel SM-2 enregistré ✓", 1800);
      });
    });
  };

  const renderManageList = () => {
    if (countEl) countEl.textContent = String(deckCards.length);
    if (detailsEl) detailsEl.hidden = !deckCards.length;
    listEl.innerHTML = deckCards.map((c, idx) => {
      const st = fmtFlashcardStatus(c);
      return `<div class="fc-manage-item" data-card-row="${idx}">
        <div class="fc-manage-main">
          <div class="fc-manage-q" data-q-idx="${idx}"></div>
          <div class="fc-manage-meta">
            <span class="fc-pill ${st.due ? "is-due" : "is-ok"}">${EM_COMMON.escapeHtml(st.label)}</span>
            <button type="button" class="btn sm ghost" data-toggle-ans="${idx}">Voir la réponse</button>
            <button type="button" class="btn sm ghost" data-jump-card="${idx}">Afficher dans le paquet</button>
          </div>
          <div class="fc-manage-a" data-a-idx="${idx}" hidden></div>
        </div>
        <button type="button" class="btn sm ghost danger" data-delete-card="${EM_COMMON.escapeHtml(String(c.id))}" aria-label="Supprimer cette carte">🗑</button>
      </div>`;
    }).join("");

    deckCards.forEach((c, idx) => {
      renderFlashcardText(listEl.querySelector(`[data-q-idx="${idx}"]`), c.front);
      renderFlashcardText(listEl.querySelector(`[data-a-idx="${idx}"]`), c.back);
    });

    listEl.querySelectorAll("[data-toggle-ans]").forEach((b) => {
      b.addEventListener("click", () => {
        const a = listEl.querySelector(`[data-a-idx="${b.dataset.toggleAns}"]`);
        if (!a) return;
        a.hidden = !a.hidden;
        b.textContent = a.hidden ? "Voir la réponse" : "Masquer la réponse";
      });
    });
    listEl.querySelectorAll("[data-jump-card]").forEach((b) => {
      b.addEventListener("click", () => {
        deckIndex = Number(b.dataset.jumpCard) || 0;
        deckFlipped = false;
        renderDeck();
        deckEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
    listEl.querySelectorAll("[data-delete-card]").forEach((b) => b.addEventListener("click", async () => {
      await EM_DB.deleteFlashcard(b.dataset.deleteCard);
      await renderList();
    }));
  };

  const syncGenFlashcardsBtnState = () => {
    const genBtn = document.getElementById("gen-flashcards-btn");
    if (!genBtn || genBtn.disabled) return;
    const count = deckCards.length;
    EM_COMMON.setAiActionButtonState?.(genBtn, {
      state: count > 0 ? "done" : "idle",
      label: count > 0 ? `✓ ${count} carte(s) · Générer plus` : "🤖 Générer des cartes",
      stateNote: count > 0 ? `Ce cours contient déjà ${count} carte(s) mémoire` : "",
    });
  };

  const renderList = async () => {
    const cards = await EM_DB.getFlashcardsForCourse(getSlug(), getCourseId());
    deckCards = EM_FLASHCARDS.sortForReview(cards);
    if (deckIndex >= deckCards.length) deckIndex = 0;
    deckFlipped = false;
    const due = EM_FLASHCARDS.dueCount(deckCards);
    metaEl.textContent = deckCards.length
      ? `${deckCards.length} carte(s) · ${due} à réviser aujourd'hui`
      : "Aucune carte pour ce cours. Génère-les depuis le résumé ou les notes.";
    if (shuffleBtn) shuffleBtn.disabled = deckCards.length < 2;
    if (reviewBtn) reviewBtn.disabled = !deckCards.length;
    syncGenFlashcardsBtnState();
    renderDeck();
    renderManageList();
    return deckCards;
  };
  renderList();

  if (shuffleBtn) {
    shuffleBtn.addEventListener("click", () => {
      if (deckCards.length < 2) return;
      for (let i = deckCards.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deckCards[i], deckCards[j]] = [deckCards[j], deckCards[i]];
      }
      deckIndex = 0;
      deckFlipped = false;
      renderDeck();
      EM_COMMON.toast("Cartes mélangées 🔀", 1400);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const panel = document.getElementById("panel-cartes");
    if (!panel || !panel.classList.contains("active")) return;
    if (document.getElementById("flashcard-review-modal")) return;
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;
    if (!deckCards.length) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      deckIndex = (deckIndex + 1) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      deckIndex = (deckIndex - 1 + deckCards.length) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    } else if (e.key === " " && tag !== "button" && tag !== "a") {
      e.preventDefault();
      deckFlipped = !deckFlipped;
      const cardEl = deckEl?.querySelector("#fc-deck-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", deckFlipped);
      const rateEl = deckEl?.querySelector("#fc-deck-rate");
      if (rateEl) rateEl.hidden = !deckFlipped;
    }
  });

  document.getElementById("gen-flashcards-btn").addEventListener("click", async () => {
    const btn = document.getElementById("gen-flashcards-btn");
    if (!btn || btn.disabled) return;
    if (deckCards.length > 0) {
      if (!EM_COMMON.confirmAiRerun?.(`Ce cours contient déjà ${deckCards.length} flashcard(s).\nGénérer de nouvelles cartes avec l’IA consommera des tokens. Continuer ?`)) {
        return;
      }
    }
    btn.disabled = true;
    btn.textContent = "Génération...";
    try {
      const text = (getProgress().resume?.text || "").trim();
      let contextText = text;
      if (!contextText) {
        const blocks = await courseContextBlocks();
        contextText = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
      }
      if (!contextText) throw new Error("Ajoute d'abord un résumé ou des notes au cours.");
      const cards = await EM_FLASHCARDS.generateFromContext({
        slug: getSlug(), courseId: getCourseId(),
        subjectName: getSubject()?.name || "", courseTitle: getCourse()?.title || "",
        contextText, count: 6,
      });
      for (const c of cards) await EM_DB.saveFlashcard(c);
      await renderList();
      EM_COMMON.toast(`${cards.length} cartes générées ✅`);
    } catch (err) {
      EM_COMMON.toast("Erreur : " + (err?.message || err), 5000);
    } finally {
      btn.disabled = false;
      syncGenFlashcardsBtnState();
    }
  });

  document.getElementById("review-flashcards-btn").addEventListener("click", async () => {
    const cards = await EM_DB.getFlashcardsForCourse(getSlug(), getCourseId());
    const due = cards.filter((c) => EM_FLASHCARDS.isDue(c));
    openFlashcardReview(due.length ? due : EM_FLASHCARDS.sortForReview(cards));
  });

  FLASHCARDS_CTRL = { renderList };
  return FLASHCARDS_CTRL;
}


global.EM_COURS_FLASHCARDS = {
  initFlashcardsTab,
  openFlashcardReview,
  closeFlashcardReview,
};
})(window);
