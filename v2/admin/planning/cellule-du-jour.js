/* PRISME — administration, onglet « Planning » : planning/cellule-du-jour.js
   Cellule du jour et suivi individuel : créneaux du jour, prévu / émargé (émargements rapprochés des créneaux),
   créneaux et heures par agent.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : emargementsDe, finE, heuresE, emargementsSur, plageE, etatEmargement, carteDuJour, carteSuivi.
   Utilise :
     fondations : aujourdhui, duree, echapperHtml, etatPlanning, heure, heures, isoLocal, jourCourt, jourDuCreneau,
       jourLong, plage, plusJours.
     donnees : affectationsDe, agentDe, creneauxDu, nomsTables, perimetreAffectation, resume, texteChamps.
     tableau-semaine : alertesCreneau. */
"use strict";

/* ---------- Émargement ---------- */
const emargementsDe = (agentId) =>
  (etatPlanning.emargements || []).filter((emargement) => emargement.agent === agentId && emargement.debut);
const finE = (emargement) => emargement.fin || Date.now() / 1000;
const heuresE = (emargement) => Math.max(0, finE(emargement) - emargement.debut) / 3600;
// Émargements d'un agent qui couvrent un créneau (même créneau noté, ou chevauchement des horaires)
const emargementsSur = (agentId, creneau) =>
  emargementsDe(agentId).filter(
    (emargement) =>
      emargement.creneau === creneau.id ||
      (creneau.debut && creneau.fin && emargement.debut < creneau.fin && finE(emargement) > creneau.debut),
  );
const plageE = (emargement) => `${heure(emargement.debut)}–${emargement.fin ? heure(emargement.fin) : "…"}`;
function etatEmargement(agentId, creneau) {
  if (!etatPlanning.emargements) return "";
  const instantActuel = Date.now() / 1000,
    emargementsCouvrants = emargementsSur(agentId, creneau);
  if (emargementsCouvrants.length)
    return emargementsCouvrants
      .map((emargement) =>
        emargement.fin
          ? `<span class="pastille">émargé ${echapperHtml(plageE(emargement))}</span>`
          : `<span class="pastille ok">en service depuis ${echapperHtml(heure(emargement.debut))}</span>`,
      )
      .join(" ");
  if (creneau.debut <= instantActuel) return `<span class="pastille manque">non émargé</span>`;
  return "";
}
function carteDuJour() {
  const iso = aujourdhui(),
    instantActuel = Date.now() / 1000,
    creneauxDuJour = creneauxDu(iso);
  const html = creneauxDuJour
    .map((creneau) => {
      const etat =
        creneau.debut <= instantActuel && instantActuel < creneau.fin
          ? `<span class="pastille ok">en cours</span>`
          : instantActuel < creneau.debut
            ? `<span class="pastille">à venir</span>`
            : `<span class="pastille">terminé</span>`;
      const alertes = alertesCreneau(creneau),
        affs = affectationsDe(creneau.id);
      const ordre = (nomFonction) => {
        const i = etatPlanning.reglages.fonctions.findIndex((reglageFonction) => reglageFonction.nom === nomFonction);
        return i < 0 ? 99 : i;
      };
      return `<div class="pl-jour-creneau${creneau.debut <= instantActuel && instantActuel < creneau.fin ? " en-cours" : ""}"><div><strong>${echapperHtml(creneau.nom)}</strong> ${echapperHtml(plage(creneau))} ${etat}</div>
      <ul>${affs
        .sort((affectationA, affectationB) => ordre(affectationA.fonction) - ordre(affectationB.fonction))
        .map((affectation) => {
          const agent = agentDe(affectation.agent);
          return `<li><strong>${echapperHtml(agent ? agent.nom : "?")}</strong> · ${echapperHtml(affectation.fonction || "fonction ?")} · ${echapperHtml(texteChamps(Socle.champsDe(affectation)))} · ${echapperHtml(resume(perimetreAffectation(affectation).perimetre))}${agent && agent.telephone ? ` · ${echapperHtml(agent.telephone)}` : ""} ${etatEmargement(affectation.agent, creneau)}</li>`;
        })
        .join("")}</ul>
      ${alertes.map((alerte) => `<p class="avert">${echapperHtml(alerte)}</p>`).join("")}</div>`;
    })
    .join("");
  // Services ouverts : hors planning du jour, ou restés ouverts (oubli de fin de service)
  const ouverts = (etatPlanning.emargements || []).filter((emargement) => emargement.debut && !emargement.fin);
  const prevus = new Set(
    creneauxDuJour.flatMap((creneau) => affectationsDe(creneau.id).map((affectation) => affectation.agent)),
  );
  const horsPlanning = ouverts.filter((emargement) => !prevus.has(emargement.agent));
  const anciens = ouverts.filter((emargement) => instantActuel - emargement.debut > 14 * 3600);
  return `<section class="carte"><h2>Cellule du jour — ${echapperHtml(jourLong(iso))}</h2>
    ${creneauxDuJour.length ? html : `<p class="vide">Aucun créneau aujourd'hui.</p>`}
    ${horsPlanning.length ? `<p class="aide">En service hors planning du jour : ${horsPlanning.map((emargement) => `${echapperHtml((agentDe(emargement.agent) || { nom: "?" }).nom)} (depuis ${echapperHtml(heure(emargement.debut))})`).join(", ")}.</p>` : ""}
    ${
      anciens.length
        ? `<div class="avert">Services ouverts depuis plus de 14 h (fin de service oubliée ?) :
      ${anciens.map((emargement) => `${echapperHtml((agentDe(emargement.agent) || { nom: "?" }).nom)}, ${echapperHtml(jourLong(isoLocal(new Date(emargement.debut * 1000))))} ${echapperHtml(heure(emargement.debut))} <button type="button" class="lien" data-clore="${emargement.id}">clore à la fin du créneau</button>`).join(" ; ")}</div>`
        : ""
    }
    ${etatPlanning.emargements === null ? `<p class="aide">Émargement : la table ${echapperHtml(nomsTables().emargements)} n'existe pas encore (bandeau « Compléter les tables »).</p>` : ""}</section>`;
}

function carteSuivi() {
  const instantActuel = Date.now() / 1000,
    jours = new Set([...Array(7)].map((_, i) => plusJours(etatPlanning.lundi, i)));
  const parAgent = new Map();
  const parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
  for (const affectation of etatPlanning.planning.affectations) {
    const creneau = parId.get(affectation.creneau);
    if (!creneau) continue;
    if (!parAgent.has(affectation.agent)) parAgent.set(affectation.agent, []);
    parAgent.get(affectation.agent).push({ a: affectation, c: creneau });
  }
  const lignes = etatPlanning.agents
    .filter((agent) => agent.actif || parAgent.has(agent.id))
    .map((agent) => {
      const mobilisations = parAgent.get(agent.id) || [],
        sem = mobilisations.filter((mobilisation) => jours.has(jourDuCreneau(mobilisation.c)));
      const faits = mobilisations.filter((mobilisation) => mobilisation.c.fin <= instantActuel),
        prochain = mobilisations
          .filter((mobilisation) => mobilisation.c.fin > instantActuel)
          .sort((mobilisationA, mobilisationB) => mobilisationA.c.debut - mobilisationB.c.debut)[0];
      const emSem = emargementsDe(agent.id).filter((emargement) =>
        jours.has(isoLocal(new Date(emargement.debut * 1000))),
      );
      const manques = faits.filter(
        (mobilisation) => jours.has(jourDuCreneau(mobilisation.c)) && !emargementsSur(agent.id, mobilisation.c).length,
      ).length;
      return `<tr data-suivi="${agent.id}" class="eq-ligne${etatPlanning.suivi === agent.id ? " choisi" : ""}" tabindex="0"><td><strong>${echapperHtml(agent.nom)}</strong></td>
      <td>${sem.length}</td><td>${duree(sem.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))}</td>
      ${etatPlanning.emargements ? `<td>${duree(emSem.reduce((total, emargement) => total + heuresE(emargement), 0))}${manques ? ` <span class="pastille manque">${manques} non émargé${manques > 1 ? "s" : ""}</span>` : ""}</td>` : ""}
      <td>${faits.length} · ${duree(faits.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))}</td>
      <td>${prochain ? `${echapperHtml(jourCourt(jourDuCreneau(prochain.c)))} ${echapperHtml(prochain.c.nom)} (${echapperHtml(heure(prochain.c.debut))})` : `<span class="vide">—</span>`}</td></tr>`;
    })
    .join("");
  let detail = "";
  const agentSuivi = etatPlanning.suivi != null ? agentDe(etatPlanning.suivi) : null;
  if (agentSuivi) {
    const mobilisations = (parAgent.get(agentSuivi.id) || []).sort(
      (mobilisationA, mobilisationB) => (mobilisationB.c.debut || 0) - (mobilisationA.c.debut || 0),
    );
    const ems = emargementsDe(agentSuivi.id),
      couverts = new Set(
        mobilisations.flatMap(({ c: creneau }) =>
          emargementsSur(agentSuivi.id, creneau).map((emargement) => emargement.id),
        ),
      );
    const hors = ems
      .filter((emargement) => !couverts.has(emargement.id))
      .sort((emargementA, emargementB) => emargementB.debut - emargementA.debut);
    detail = `<div class="pl-detail"><h3>${echapperHtml(agentSuivi.nom)} — ${mobilisations.length} créneau${mobilisations.length > 1 ? "x" : ""}, ${duree(mobilisations.reduce((total, mobilisation) => total + heures(mobilisation.c), 0))} prévues${etatPlanning.emargements ? `, ${duree(ems.reduce((total, emargement) => total + heuresE(emargement), 0))} émargées` : ""}</h3>
      ${
        mobilisations.length
          ? `<table><thead><tr><th>Jour</th><th>Créneau</th><th>Fonction</th><th>Périmètre</th><th>Prévu</th>${etatPlanning.emargements ? "<th>Émargé</th>" : ""}</tr></thead><tbody>
        ${mobilisations
          .map(({ a: affectation, c: creneau }) => {
            const perimetreAffecte = perimetreAffectation(affectation),
              emargementsCouvrants = emargementsSur(agentSuivi.id, creneau);
            return `<tr${creneau.fin <= instantActuel ? "" : ` class="avenir"`}><td>${echapperHtml(jourLong(jourDuCreneau(creneau)))}</td><td>${echapperHtml(creneau.nom)} ${echapperHtml(plage(creneau))}</td><td>${echapperHtml(affectation.fonction)}</td>
          <td>${echapperHtml(resume(perimetreAffecte.perimetre))}</td><td>${duree(heures(creneau))}</td>
          ${etatPlanning.emargements ? `<td>${emargementsCouvrants.length ? emargementsCouvrants.map((emargement) => `${echapperHtml(plageE(emargement))} (${duree(heuresE(emargement))})`).join("<br>") : creneau.debut <= instantActuel ? `<span class="pastille manque">non émargé</span>` : ""}</td>` : ""}</tr>`;
          })
          .join("")}</tbody></table>`
          : `<p class="vide">Aucun créneau.</p>`
      }
      ${hors.length ? `<p class="aide">Émargements hors créneau prévu : ${hors.map((emargement) => `${echapperHtml(jourLong(isoLocal(new Date(emargement.debut * 1000))))} ${echapperHtml(plageE(emargement))}`).join(" ; ")}.</p>` : ""}</div>`;
  }
  return `<section class="carte"><h2>Suivi individuel</h2>
    <p class="aide">Créneaux et heures prévus au planning, par agent ; heures émargées depuis les pages de saisie (« Je prends mon service »). « Effectués » compte les créneaux terminés. Cliquez sur un agent pour le détail.</p>
    <table class="eq-table"><thead><tr><th>Agent</th><th>Créneaux (semaine affichée)</th><th>Heures prévues (semaine)</th>${etatPlanning.emargements ? "<th>Heures émargées (semaine)</th>" : ""}<th>Créneaux effectués</th><th>Prochain créneau</th></tr></thead><tbody>${lignes}</tbody></table>
    ${etatPlanning.emargements ? `<p class="aide">L'émargement est un traitement de données personnelles sur les agents : à inscrire au registre des traitements, avec une durée de conservation, et à porter à la connaissance des agents.</p>` : ""}
    ${detail}</section>`;
}
