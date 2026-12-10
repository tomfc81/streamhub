// Lecteur intégré Frembed (facultatif : réglage « Lecteur intégré », désactivé par défaut).
// Une iframe vers frembed.rest (https://frembed.rest/api-docs) dans une fenêtre par-dessus la fiche.
//
// Ce que le lecteur permet (documentation Frembed) : un seul message vers la page, « episode_change » (saison et
// épisode choisis dans le lecteur). Ni progression, ni reprise à la seconde, ni commande, ni bouton retour : StreamHub
// retient donc seulement le dernier épisode ouvert, et ajoute sa propre croix de fermeture.
//
// À savoir : service tiers (contenu et publicité hors de StreamHub). Un titre que Frembed n'a pas laisse le lecteur
// vide, sans message d'erreur. Le domaine « peut changer » (https://frembed.rest/api/domain, sans CORS, donc
// interrogeable seulement depuis un serveur) : s'il change, modifier ORIGIN ici ET « frame-src » dans index.html.
// La Content-Security-Policy n'autorise que cette adresse. Rien n'est envoyé sauf l'identifiant TMDB du titre (et
// l'adresse du site, comme pour toute iframe) ; le dernier épisode ouvert reste dans ce navigateur (jamais synchronisé).

export const ORIGIN = 'https://frembed.rest';
const PROGRESS_KEY = 'streamhub:frembed';
const PROGRESS_MAX = 200;

// ---------- Dernier épisode ouvert (local) ----------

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
    /* stockage indisponible : pas de « reprendre », c'est tout */
  }
}

// { season, episode } du dernier épisode ouvert pour cette série, ou null
export const savedProgress = (type, id) => readProgress()[`${type}:${id}`] ?? null;

function saveProgress(type, id, season, episode) {
  const all = readProgress();
  all[`${type}:${id}`] = { season, episode, at: Date.now() };
  writeProgress(all);
}

// ---------- Adresse du lecteur ----------

// Série : « sa » et « epi » sont obligatoires, sans eux le lecteur reste vide
export function embedUrl({ type, id, season = 1, episode = 1 }) {
  return type === 'tv' ? `${ORIGIN}/embed/serie/${id}?sa=${season}&epi=${episode}` : `${ORIGIN}/embed/movie/${id}`;
}

const validNumber = (n) => Number.isInteger(n) && n >= 0 && n < 10000;

// ---------- Fenêtre du lecteur ----------

let openDialog = null;

// onStart({ season, episode }) : le titre (ou l'épisode) est ouvert ; sert à l'historique.
export function openPlayer({ type, id, season, episode, title, onStart }) {
  closePlayer();
  const saved = type === 'tv' ? savedProgress(type, id) : null;
  let current = type === 'tv' ? { season: season ?? saved?.season ?? 1, episode: episode ?? saved?.episode ?? 1 } : {};

  const dialog = document.createElement('dialog');
  dialog.className = 'embed-player';
  dialog.setAttribute('aria-label', title ? `Lecteur : ${title}` : 'Lecteur');

  const bar = document.createElement('div');
  bar.className = 'embed-bar';
  const label = document.createElement('span');
  label.className = 'embed-title';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'embed-close';
  close.setAttribute('aria-label', 'Fermer le lecteur');
  close.textContent = '✕';
  bar.append(label, close);
  const refreshLabel = () => {
    label.textContent = [title, type === 'tv' ? `S${current.season} E${current.episode}` : ''].filter(Boolean).join(' · ');
  };
  refreshLabel();

  const frame = document.createElement('iframe');
  // Pas d'attribut sandbox : certains hébergeurs vidéo le détectent et refusent la lecture (documentation Frembed)
  frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  frame.allowFullscreen = true;
  frame.title = title || 'Lecteur';
  dialog.append(bar, frame);

  const note = (s, e) => {
    if (type === 'tv') saveProgress(type, id, s, e);
    onStart?.(type === 'tv' ? { season: s, episode: e } : {});
  };

  // Le seul message documenté : « episode_change ». L'origine n'est pas donnée par Frembed (et le lecteur peut
  // changer de domaine) : on n'accepte que les messages venant de NOTRE iframe (ev.source), jamais d'une autre fenêtre.
  const onMessage = (ev) => {
    if (ev.source !== frame.contentWindow || !ev.data || ev.data.type !== 'episode_change') return;
    const s = Number(ev.data.season);
    const e = Number(ev.data.episode);
    if (type !== 'tv' || !validNumber(s) || !validNumber(e)) return;
    current = { season: s, episode: e };
    refreshLabel();
    note(s, e);
  };

  window.addEventListener('message', onMessage);
  close.addEventListener('click', closePlayer);
  // Clic sur le fond (hors lecteur) : fermer
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) closePlayer();
  });
  const cleanup = () => {
    window.removeEventListener('message', onMessage);
    frame.src = 'about:blank'; // coupe la lecture
    dialog.remove();
    if (openDialog === dialog) openDialog = null;
  };
  dialog.addEventListener('close', cleanup);
  dialog._cleanup = cleanup;

  frame.src = embedUrl({ type, id, ...current });
  document.body.append(dialog);
  dialog.showModal();
  openDialog = dialog;
  close.focus({ preventScroll: true });
  note(current.season, current.episode); // ouvert = noté dans l'historique tout de suite (pas de message de progression)
}

export function closePlayer() {
  if (!openDialog) return;
  const d = openDialog;
  openDialog = null;
  d.close();
  d._cleanup?.();
}
