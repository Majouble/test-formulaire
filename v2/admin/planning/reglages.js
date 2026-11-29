/* PRISME — administration, onglet « Planning » : planning/reglages.js
   Réglages (clé « planning » de Config) : critères de périmètre, fonctions (lignes du tableau, ordre, affichage,
   saisie), modèles de journée.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : carteReglages, lierCriteres, changerCriteres, lierReglages.
   Utilise :
     fondations : dire, echapperHtml, elementDeId, etatPlanning, repartition.
     ecritures : enregistrerReglages.
     demarrage : dessiner.
   Modifie etatPlanning : config, reglagesEdites, reglagesOuverts. */
"use strict";

function carteReglages() {
  const copieReglages = etatPlanning.reglagesEdites || {
    ...JSON.parse(JSON.stringify(etatPlanning.reglages)),
    fonctions: etatPlanning.reglages.fonctions.map((reglageFonction) => ({
      ...reglageFonction,
      ancien: reglageFonction.nom,
    })),
  };
  etatPlanning.reglagesEdites = copieReglages;
  return `<section class="carte"><details id="pl-reglages"${etatPlanning.reglagesOuverts ? " open" : ""}><summary><strong>Réglages : périmètres, fonctions et modèles de journée</strong></summary>
    <div class="eq-lib" style="margin-top:8px">Périmètres définis selon</div>
    <p class="aide">Les critères proposés pour le périmètre de chaque agent sur un créneau (un établissement en fait partie s'il remplit chaque critère coché).</p>
    <div class="eq-criteres">${
      repartition
        .criteres(etatPlanning.referentiel, etatPlanning.config)
        .map(
          (critere) =>
            `<span class="crit">${echapperHtml(repartition.libelleCritere(etatPlanning.referentiel, critere))}<button type="button" data-crit-retirer="${echapperHtml(critere)}" title="Retirer ce critère" aria-label="Retirer ${echapperHtml(repartition.libelleCritere(etatPlanning.referentiel, critere))}">×</button></span>`,
        )
        .join("") || `<span class="vide">aucun critère : chaque agent couvre tous les établissements</span>`
    }
      ${(() => {
        const criteresAjoutables = repartition.criteresAjoutables(etatPlanning.referentiel, etatPlanning.config);
        return criteresAjoutables.length
          ? `<select id="pl-crit-ajouter" aria-label="Ajouter un critère"><option value="">+ critère…</option>${criteresAjoutables.map((critere) => `<option value="${echapperHtml(critere)}">${echapperHtml(repartition.libelleCritere(etatPlanning.referentiel, critere))} (${etatPlanning.referentiel.valeurs[critere].length})</option>`).join("")}</select>`
          : "";
      })()}</div>
    ${etatPlanning.referentiel.absent ? `<p class="avert">Le référentiel « ${echapperHtml(etatPlanning.referentiel.table)} » est introuvable : terminez l'installation.</p>` : ""}
    <div class="eq-lib" style="margin-top:14px">Fonctions : lignes du tableau</div>
    <p class="aide">Une ligne par fonction, dans cet ordre (↑ ↓). « Ligne affichée » : la fonction a sa ligne dans le tableau. « Saisit » : les agents de cette fonction ont une page de saisie (cochée d'office dans Équipe › Pages de saisie) et comptent pour la couverture des créneaux. Renommer une fonction met à jour le planning.</p>
    ${copieReglages.fonctions
      .map(
        (reglageFonction, i) => `<div class="pl-reg-ligne" data-fonction="${i}">
      <button type="button" class="pl-mini" data-monter-fonction="${i}"${i ? "" : " disabled"} aria-label="Monter">↑</button>
      <button type="button" class="pl-mini" data-descendre-fonction="${i}"${i < copieReglages.fonctions.length - 1 ? "" : " disabled"} aria-label="Descendre">↓</button>
      <input type="text" data-champ="nom" value="${echapperHtml(reglageFonction.nom)}" aria-label="Nom de la fonction">
      <label class="pl-case" title="Lettre tapée dans la vue Grille (vide : l'initiale)">code <input type="text" data-champ="code" value="${echapperHtml(reglageFonction.code || "")}" maxlength="2" size="2" style="width:3.2em;text-transform:uppercase" aria-label="Code de la fonction dans la grille"></label>
      <label class="pl-case"><input type="checkbox" data-champ="ligne"${reglageFonction.ligne ? " checked" : ""}> ligne affichée</label>
      <label class="pl-case"><input type="checkbox" data-champ="saisie"${reglageFonction.saisie ? " checked" : ""}> saisit</label>
      ${reglageFonction.ancien && reglageFonction.ancien !== reglageFonction.nom.trim() ? `<small class="aide">renommée (« ${echapperHtml(reglageFonction.ancien)} »)</small>` : ""}
      <button type="button" class="pl-mini danger" data-suppr-fonction="${i}" aria-label="Supprimer la fonction">×</button></div>`,
      )
      .join("")}
    <button type="button" class="lien" id="pl-plus-fonction">+ fonction</button>
    <div class="eq-lib" style="margin-top:14px">Modèles de journée</div>
    ${copieReglages.modeles
      .map(
        (
          modele,
          i,
        ) => `<div class="pl-reg-modele" data-modele="${i}"><div class="pl-reg-ligne"><input type="text" data-champ="nom" value="${echapperHtml(modele.nom)}" aria-label="Nom du modèle">
        <button type="button" class="pl-mini danger" data-suppr-modele="${i}" aria-label="Supprimer le modèle">×</button></div>
      ${modele.creneaux
        .map(
          (
            creneau,
            j,
          ) => `<div class="pl-reg-ligne pl-reg-creneau" data-creneau="${j}"><input type="text" data-champ="nom" value="${echapperHtml(creneau.nom)}" aria-label="Nom du créneau">
        <input type="time" data-champ="debut" value="${echapperHtml(creneau.debut)}" aria-label="Début"><input type="time" data-champ="fin" value="${echapperHtml(creneau.fin)}" aria-label="Fin">
        <button type="button" class="pl-mini danger" data-suppr-creneau="${j}" aria-label="Supprimer le créneau">×</button></div>`,
        )
        .join("")}
      <button type="button" class="lien" data-plus-creneau="${i}">+ créneau</button></div>`,
      )
      .join("")}
    <button type="button" class="lien" id="pl-plus-modele">+ modèle</button>
    <div class="boutons"><button class="primaire" id="pl-reg-enregistrer">Enregistrer les réglages</button><span class="statut" id="pl-reg-statut" role="status"></span></div>
    </details></section>`;
}
function lierCriteres() {
  const listeCriteres = elementDeId("pl-crit-ajouter");
  if (listeCriteres)
    listeCriteres.addEventListener("change", async () => {
      if (!listeCriteres.value) return;
      await changerCriteres([
        ...repartition.criteres(etatPlanning.referentiel, etatPlanning.config),
        listeCriteres.value,
      ]);
    });
  etatPlanning.racine.querySelectorAll("[data-crit-retirer]").forEach((bouton) =>
    bouton.addEventListener("click", async () => {
      const critere = bouton.dataset.critRetirer;
      if (
        !confirm(
          `Ne plus proposer le critère « ${repartition.libelleCritere(etatPlanning.referentiel, critere)} » ? Les périmètres déjà enregistrés sur le planning restent inchangés.`,
        )
      )
        return;
      await changerCriteres(
        repartition.criteres(etatPlanning.referentiel, etatPlanning.config).filter((k) => k !== critere),
      );
    }),
  );
}
async function changerCriteres(liste) {
  try {
    etatPlanning.config = await repartition.enregistrerCriteres(etatPlanning.config, liste);
  } catch (erreur) {
    dire("pl-reg-statut", `Critères non enregistrés : ${erreur.message || erreur}`, true);
    return;
  }
  etatPlanning.reglagesOuverts = true;
  dessiner();
}
function lierReglages() {
  const details = elementDeId("pl-reglages"),
    copieReglages = etatPlanning.reglagesEdites;
  details.addEventListener("toggle", () => {
    etatPlanning.reglagesOuverts = details.open;
  });
  details.addEventListener("input", (evenement) => {
    const cible = evenement.target,
      ligneFonction = cible.closest("[data-fonction]"),
      ligneModele = cible.closest("[data-modele]"),
      ligneCreneau = cible.closest("[data-creneau]");
    if (ligneFonction) {
      const reglageFonction = copieReglages.fonctions[+ligneFonction.dataset.fonction];
      if (cible.dataset.champ === "nom") reglageFonction.nom = cible.value;
      if (cible.dataset.champ === "code")
        reglageFonction.code = cible.value
          .toUpperCase()
          .replace(/[^A-Z]/g, "")
          .slice(0, 2);
      if (cible.dataset.champ === "saisie") reglageFonction.saisie = cible.checked;
      if (cible.dataset.champ === "ligne") reglageFonction.ligne = cible.checked;
      return;
    }
    if (ligneModele && ligneCreneau) {
      copieReglages.modeles[+ligneModele.dataset.modele].creneaux[+ligneCreneau.dataset.creneau][cible.dataset.champ] =
        cible.value;
      return;
    }
    if (ligneModele && cible.dataset.champ === "nom")
      copieReglages.modeles[+ligneModele.dataset.modele].nom = cible.value;
  });
  details.addEventListener("change", (evenement) => {
    const cible = evenement.target,
      ligneFonction = cible.closest("[data-fonction]");
    if (ligneFonction && (cible.dataset.champ === "saisie" || cible.dataset.champ === "ligne"))
      copieReglages.fonctions[+ligneFonction.dataset.fonction][cible.dataset.champ] = cible.checked;
  });
  details.addEventListener("click", (evenement) => {
    const bouton = evenement.target.closest("button");
    if (!bouton) return;
    const ligneModele = bouton.closest("[data-modele]");
    const echanger = (i, j) => {
      [copieReglages.fonctions[i], copieReglages.fonctions[j]] = [
        copieReglages.fonctions[j],
        copieReglages.fonctions[i],
      ];
    };
    if (bouton.id === "pl-plus-fonction") copieReglages.fonctions.push({ nom: "", saisie: false, ligne: true });
    else if (bouton.dataset.monterFonction != null)
      echanger(+bouton.dataset.monterFonction, +bouton.dataset.monterFonction - 1);
    else if (bouton.dataset.descendreFonction != null)
      echanger(+bouton.dataset.descendreFonction, +bouton.dataset.descendreFonction + 1);
    else if (bouton.dataset.supprFonction != null) copieReglages.fonctions.splice(+bouton.dataset.supprFonction, 1);
    else if (bouton.id === "pl-plus-modele")
      copieReglages.modeles.push({
        nom: "Nouveau modèle",
        creneaux: [{ nom: "Journée", debut: "09:00", fin: "18:00" }],
      });
    else if (bouton.dataset.supprModele != null) copieReglages.modeles.splice(+bouton.dataset.supprModele, 1);
    else if (bouton.dataset.plusCreneau != null)
      copieReglages.modeles[+bouton.dataset.plusCreneau].creneaux.push({ nom: "", debut: "08:00", fin: "13:00" });
    else if (bouton.dataset.supprCreneau != null && ligneModele)
      copieReglages.modeles[+ligneModele.dataset.modele].creneaux.splice(+bouton.dataset.supprCreneau, 1);
    else if (bouton.id === "pl-reg-enregistrer") {
      enregistrerReglages();
      return;
    } else return;
    dessiner();
  });
}
