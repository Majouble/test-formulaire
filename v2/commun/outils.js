/* =====================================================================
   PRISME — petits outils communs à tous les widgets
   ---------------------------------------------------------------------
   Chargé en premier par chaque page (avant socle.js). window.Outils :
     esc(texte)      texte → HTML sûr : & < > " ' remplacés par leurs entités ; null et undefined → "".
                     À utiliser pour TOUT texte venu du document ou d'une saisie inséré par innerHTML,
                     y compris dans une valeur d'attribut entre guillemets.
     $(id)           élément de la page par son identifiant (document.getElementById).
     stockage        préférences d'affichage propres à ce navigateur (localStorage). Le stockage peut être
                     indisponible (navigation privée, politique du poste) : les fonctions ne lèvent jamais
                     d'erreur, une lecture impossible rend la valeur par défaut, une écriture impossible
                     est sans effet.
       .lire(cle, defaut)        texte enregistré, ou defaut
       .ecrire(cle, texte)
       .lireJSON(cle, defaut)    valeur enregistrée par ecrireJSON, ou defaut (absente ou illisible)
       .ecrireJSON(cle, valeur)
     dates           dates et heures, TOUJOURS à l'heure de Paris, quel que soit le fuseau du poste (un agent de
                     La Réunion ou de Guyane voit les mêmes heures qu'un agent parisien). Une valeur peut être un
                     nombre de secondes (format de Grist), de millisecondes, un objet Date ou un texte ISO.
       .date(v, options)       texte de la date (toLocaleDateString), options d'affichage au choix
       .heure(v, options)      texte de l'heure (toLocaleTimeString)
       .dateHeure(v, options)  texte de la date et de l'heure (toLocaleString)
       .parties(v)             { annee, mois (1-12), jour, heures, minutes, secondes, jourSemaine (0 = dimanche) }
       .jour(v)                jour calendaire « AAAA-MM-JJ »
       .aujourdhui()           jour calendaire d'aujourd'hui « AAAA-MM-JJ »
       .instant(jour, h, min)  millisecondes du moment où il est h:min, ce jour-là (« AAAA-MM-JJ »)
       .valeurChamp(v, avecHeure)  valeur d'un champ <input type="date"> ou "datetime-local"
       .depuisChamp(texte)     millisecondes d'une valeur de champ « AAAA-MM-JJ » ou « AAAA-MM-JJTHH:MM »
                     Les colonnes Date de Grist (jour sans heure, rangé à minuit UTC) ne passent pas par ces
                     fonctions : elles s'affichent en UTC, ce qui donne le bon jour partout.
   ===================================================================== */
(function () {
  "use strict";

  const ENTITES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (chaine) => String(chaine ?? "").replace(/[&<>"']/g, (caractere) => ENTITES[caractere]);

  const $ = (id) => document.getElementById(id);

  const stockage = {
    lire(cle, defaut = null) {
      try {
        const valeur = localStorage.getItem(cle);
        return valeur === null ? defaut : valeur;
      } catch (_) {
        return defaut; // stockage indisponible
      }
    },
    ecrire(cle, texte) {
      try {
        localStorage.setItem(cle, texte);
      } catch (_) {
        // stockage indisponible ou plein : la préférence ne sera simplement pas retenue
      }
    },
    lireJSON(cle, defaut = null) {
      try {
        const valeur = JSON.parse(localStorage.getItem(cle));
        return valeur ?? defaut;
      } catch (_) {
        return defaut; // stockage indisponible ou contenu illisible
      }
    },
    ecrireJSON(cle, valeur) {
      stockage.ecrire(cle, JSON.stringify(valeur));
    },
  };

  /* ---------- Dates à l'heure de Paris ---------- */
  const FUSEAU = "Europe/Paris";
  function enDate(valeur) {
    if (valeur == null || valeur === "") return null;
    const date =
      valeur instanceof Date
        ? valeur
        : typeof valeur === "number"
          ? new Date(Math.abs(valeur) < 1e11 ? valeur * 1000 : valeur)
          : new Date(valeur);
    return isNaN(date) ? null : date;
  }
  const texte = (methode) => (valeur, options) => {
    const date = enDate(valeur);
    return date ? date[methode]("fr-FR", { ...options, timeZone: FUSEAU }) : "";
  };
  const deux = (nombre) => String(nombre).padStart(2, "0");
  const decoupeur = new Intl.DateTimeFormat("en-GB", {
    timeZone: FUSEAU,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  function parties(valeur) {
    const date = enDate(valeur);
    if (!date) return null;
    const morceaux = Object.fromEntries(
      decoupeur.formatToParts(date).map((morceau) => [morceau.type, Number(morceau.value)]),
    );
    const resultat = {
      annee: morceaux.year,
      mois: morceaux.month,
      jour: morceaux.day,
      heures: morceaux.hour % 24,
      minutes: morceaux.minute,
      secondes: morceaux.second,
    };
    resultat.jourSemaine = new Date(Date.UTC(resultat.annee, resultat.mois - 1, resultat.jour)).getUTCDay();
    return resultat;
  }
  const jour = (valeur) => {
    const partiesDate = parties(valeur);
    return partiesDate ? `${partiesDate.annee}-${deux(partiesDate.mois)}-${deux(partiesDate.jour)}` : "";
  };
  // écart entre l'heure de Paris et UTC au moment donné (ms) : 1 h en hiver, 2 h en été
  function decalage(instantMs) {
    const partiesDate = parties(instantMs);
    return (
      Date.UTC(
        partiesDate.annee,
        partiesDate.mois - 1,
        partiesDate.jour,
        partiesDate.heures,
        partiesDate.minutes,
        partiesDate.secondes,
      ) -
      Math.floor(instantMs / 1000) * 1000
    );
  }
  function instant(jourIso, heures = 0, min = 0) {
    const [annee, mois, j] = String(jourIso).split("-").map(Number);
    const commeUTC = Date.UTC(annee, mois - 1, j, heures, min);
    const premierInstant = commeUTC - decalage(commeUTC);
    return commeUTC - decalage(premierInstant); // second calcul : juste aussi autour des changements d'heure
  }
  function valeurChamp(valeur, avecHeure) {
    const partiesDate = parties(valeur);
    if (!partiesDate) return "";
    const j = `${partiesDate.annee}-${deux(partiesDate.mois)}-${deux(partiesDate.jour)}`;
    return avecHeure ? `${j}T${deux(partiesDate.heures)}:${deux(partiesDate.minutes)}` : j;
  }
  function depuisChamp(texteChamp) {
    const correspondance = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(texteChamp || ""));
    return correspondance
      ? instant(correspondance[1], Number(correspondance[2] || 0), Number(correspondance[3] || 0))
      : null;
  }
  const dates = {
    FUSEAU,
    enDate,
    date: texte("toLocaleDateString"),
    heure: texte("toLocaleTimeString"),
    dateHeure: texte("toLocaleString"),
    parties,
    jour,
    aujourdhui: () => jour(Date.now()),
    instant,
    valeurChamp,
    depuisChamp,
  };

  window.Outils = { esc, $, stockage, dates };
})();
