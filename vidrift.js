// Lecteur intégré VidRift (facultatif : réglage « Lecteur intégré », désactivé par défaut).
// Une iframe vers embed.vidrift.net (https://vidrift.net/docs) dans une fenêtre par-dessus la fiche. La page parle au
// lecteur par postMessage : reprise de la lecture, épisode en cours, bouton retour.
//
// À savoir : le lecteur est un service tiers (publicité, contenu non maîtrisé par StreamHub). La Content-Security-Policy
// d'index.html n'autorise cette adresse (frame-src) que pour lui. Rien n'est envoyé à VidRift sauf l'identifiant TMDB
// du titre ; la progression reste dans ce navigateur (jamais synchronisée avec le compte).

export const ORIGIN = 'https://embed.vidrift.net';
const PROGRESS_KEY = 'streamhub:vidrift';
const PROGRESS_MAX = 200;

// ---------- Progression (locale) ----------

function readProgress() {
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeProgress(all) {
  const keys = Object.keys(all);
  if (keys.length > PROGRESS_MAX) {
    keys
      .sort((a, b) => (all[a].at ?? 0) - (all[b].at ?? 0))
      .slice(0, keys.length - PROGRESS_MAX)
      .forEach((k) => delete all[k]);
  }
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
  } catch {
    /* stockage indisponible : pas de reprise, c'est tout */
  }
}

// { season, episode, t, d } du dernier passage sur ce titre, ou null
export const savedProgress = (type, id) => readProgress()[`${type}:${id}`] ?? null;

function saveProgress(type, id, patch) {
  const all = readProgress();
  const key = `${type}:${id}`;
  all[key] = { ...all[key], ...patch, at: Date.now() };
  writeProgress(all);
}

// ---------- Adresse du lecteur ----------

export function embedUrl({ type, id, season = 1, episode = 1, title = '', lang = 'fr' }) {
  const path = type === 'tv' ? `tv/${id}/${season}/${episode}` : `movie/${id}`;
  const params = new URLSearchParams({ brand: 'StreamHub', exit: '1' });
  if (title) params.set('title', title);
  if (lang) params.set('sub', lang);
  return `${ORIGIN}/embed/${path}?${params}`;
}

// ---------- Fenêtre du lecteur ----------

let openDialog = null;

// onStart({ season, episode }) : le titre (ou l'épisode) vient d'être lancé ; sert à l'historique.
export function openPlayer({ type, id, season, episode, title, lang, onStart }) {
  closePlayer();
  const saved = savedProgress(type, id);
  // Série : par défaut le dernier épisode vu, sinon le premier
  const s = type === 'tv' ? (season ?? saved?.season ?? 1) : null;
  const e = type === 'tv' ? (episode ?? saved?.episode ?? 1) : null;

  const dialog = document.createElement('dialog');
  dialog.className = 'vidrift-player';
  dialog.setAttribute('aria-label', title ? `Lecteur : ${title}` : 'Lecteur');
  const frame = document.createElement('iframe');
  // Pas d'attribut sandbox : le lecteur ne démarrerait pas (voir la documentation de VidRift)
  frame.allow = 'autoplay; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.title = title || 'Lecteur';
  dialog.append(frame);

  let started = false;
  let current = { season: s, episode: e };
  const start = () => {
    if (started) return;
    started = true;
    onStart?.({ season: current.season, episode: current.episode });
  };

  const send = (msg) => frame.contentWindow?.postMessage(msg, ORIGIN);

  const onMessage = (ev) => {
    if (ev.origin !== ORIGIN || ev.source !== frame.contentWindow || !ev.data || typeof ev.data.type !== 'string') return;
    const d = ev.data;
    switch (d.type) {
      case 'vidrift:progress':
        if (type === 'tv' && Number.isFinite(d.season) && Number.isFinite(d.episode)) current = { season: d.season, episode: d.episode };
        saveProgress(type, id, { ...current, t: d.currentTime, d: d.duration });
        start();
        break;
      case 'vidrift:episode':
        // Épisode choisi dans le lecteur (ou enchaînement automatique) : le suivant est noté tout de suite
        current = { season: d.season, episode: d.episode };
        saveProgress(type, id, { ...current, t: 0, d: 0 });
        started = false;
        start();
        break;
      case 'vidrift:ended':
        saveProgress(type, id, { ...current, t: 0, d: 0 });
        break;
      case 'vidrift:exit':
        closePlayer();
        break;
    }
  };

  // Reprise : seulement sur le même épisode, et pas tout au début ni tout à la fin
  frame.addEventListener('load', () => {
    const p = savedProgress(type, id);
    if (p && p.t > 10 && (!p.d || p.d - p.t > 30) && (type !== 'tv' || (p.season === current.season && p.episode === current.episode))) {
      send({ type: 'vidrift:resume', currentTime: p.t });
    }
  });

  window.addEventListener('message', onMessage);
  // Clic sur le fond (hors lecteur) : fermer. La flèche retour du lecteur (exit=1) ferme aussi.
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) closePlayer();
  });
  dialog.addEventListener('close', () => cleanup());
  const cleanup = () => {
    window.removeEventListener('message', onMessage);
    frame.src = 'about:blank'; // coupe la lecture
    dialog.remove();
    if (openDialog === dialog) openDialog = null;
  };
  dialog._cleanup = cleanup;

  frame.src = embedUrl({ type, id, season: s, episode: e, title, lang });
  document.body.append(dialog);
  dialog.showModal();
  openDialog = dialog;
}

export function closePlayer() {
  if (!openDialog) return;
  const d = openDialog;
  openDialog = null;
  d.close();
  d._cleanup?.();
}
