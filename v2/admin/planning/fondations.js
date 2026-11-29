/* PRISME — administration, onglet « Planning » : planning/fondations.js
   Fondations : référentiel de répartition, noms des jours et des mois, état de l'onglet (etatPlanning), calculs sur
   les dates et les heures (jours du calendrier, instants à l'heure de Paris), messages.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : repartition, echapperHtml, elementDeId, JOURS, MOIS, etatPlanning, pad, isoLocal, dateDe, plusJours,
     lundiDe, aujourdhui, dateGrist, isoDeGrist, instant, hhmm, heure, plage, jourCourt, jourLong, duree,
     jourDuCreneau, heures, bornes, dire, maintenantEnSecondes. */
"use strict";

const repartition = window.Repartition;
const { esc: echapperHtml, $: elementDeId } = Outils;
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

/* ---------- état ----------
   Tout ce qui change pendant l'utilisation de l'onglet est rangé dans etatPlanning. Une modification s'écrit
   « etatPlanning.nom = … » : chercher ce texte montre tous les endroits qui la font. */
const etatPlanning = {
  config: null,
  general: null,
  referentiel: null,
  agents: null,
  planning: null,
  reglages: null,
  racine: null,
  emargements: null, // null : pas de table Emargements
  lundi: null, // premier jour de la semaine affichée (AAAA-MM-JJ)
  edition: null, // { mode: "cellule", jour, fonction, lignes, origine } ou { mode: "jour", jour, creneaux }
  vue: Outils.stockage.lire("socle-v2-planning-vue") === "grille" ? "grille" : "fonction", // vue affichée (mémorisée)
  grille: null, // vue Grille : { lundi, cases: Map("agent|créneau" → {f, ch}), orig, sel, filtre, message }
  suivi: null, // agent dont le détail est affiché
  reglagesEdites: null, // copie des réglages en cours de modification
  reglagesOuverts: false,
  manquantes: [],
};

/* ---------- Dates ----------
   Jours du calendrier (« AAAA-MM-JJ ») : calculs sur des dates locales (dateDe, plusJours…), qui ne dépendent pas
   du fuseau du poste. Instants (début et fin des créneaux, en secondes) : toujours à l'heure de Paris. */
const pad = (nombre) => String(nombre).padStart(2, "0");
const isoLocal = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dateDe = (iso) => {
  const [annee, mois, j] = iso.split("-").map(Number);
  return new Date(annee, mois - 1, j);
};
const plusJours = (iso, nombre) => {
  const date = dateDe(iso);
  date.setDate(date.getDate() + nombre);
  return isoLocal(date);
};
const lundiDe = (iso) => {
  const date = dateDe(iso);
  return plusJours(iso, -((date.getDay() + 6) % 7));
};
const aujourdhui = () => Outils.dates.aujourdhui();
const dateGrist = (iso) => {
  const [annee, mois, j] = iso.split("-").map(Number);
  return Date.UTC(annee, mois - 1, j) / 1000;
};
const isoDeGrist = (secondes) => new Date(secondes * 1000).toISOString().slice(0, 10);
const instant = (iso, hhmm) => {
  const [heureSaisie, minuteSaisie] = String(hhmm || "0:0")
    .split(":")
    .map(Number);
  return Outils.dates.instant(iso, heureSaisie || 0, minuteSaisie || 0) / 1000;
};
const hhmm = (secondes) => {
  const parties = Outils.dates.parties(secondes);
  return `${pad(parties.heures)}:${pad(parties.minutes)}`;
};
const heure = (secondes) => {
  const parties = Outils.dates.parties(secondes);
  return `${parties.heures} h${parties.minutes ? ` ${pad(parties.minutes)}` : ""}`;
};
const plage = (creneau) =>
  creneau.debut && creneau.fin ? `${heure(creneau.debut)}–${heure(creneau.fin)}` : "horaires à préciser";
const jourCourt = (iso) => {
  const date = dateDe(iso);
  return `${JOURS[date.getDay()].slice(0, 3)}. ${date.getDate()}`;
};
const jourLong = (iso) => {
  const date = dateDe(iso);
  return `${JOURS[date.getDay()]} ${date.getDate()} ${MOIS[date.getMonth()]}`;
};
const duree = (nombreHeures) => {
  const minutesTotales = Math.round(nombreHeures * 60);
  return `${Math.floor(minutesTotales / 60)} h${minutesTotales % 60 ? ` ${pad(minutesTotales % 60)}` : ""}`;
};
const jourDuCreneau = (creneau) =>
  creneau.date ? isoDeGrist(creneau.date) : creneau.debut ? Outils.dates.jour(creneau.debut) : "";
const heures = (creneau) =>
  creneau.debut && creneau.fin && creneau.fin > creneau.debut ? (creneau.fin - creneau.debut) / 3600 : 0;
// Fin avant début : le créneau finit le lendemain (créneau de nuit)
const bornes = (iso, debut, fin) => {
  const debutEnSecondes = instant(iso, debut);
  let finEnSecondes = instant(iso, fin);
  if (finEnSecondes <= debutEnSecondes) finEnSecondes = instant(plusJours(iso, 1), fin);
  return [debutEnSecondes, finEnSecondes];
};
const dire = (id, texte, erreur) => {
  const zone = elementDeId(id);
  if (zone) {
    zone.textContent = texte;
    zone.className = `statut${erreur ? " err" : " ok"}`;
  }
};
const maintenantEnSecondes = () => Date.now() / 1000;
