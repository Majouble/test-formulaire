/* PRISME — administration, onglet « Formulaires » : formulaires/panneau-sous-colonnes.js
   Panneau de réglages d'un bloc : champs d'une question « tableau » (colonnes de la table liée), suppression d'une
   colonne, question formule.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, formulaire-courant, colonnes-roles, apercu,
   mode-test, panneau-question, panneau-parties, panneau-sous-colonnes, sites-esr, tableaux, gestion, description,
   saisie-etablissement, demarrage. Les fichiers partagent leurs noms (scripts classiques, sans import) : au
   chargement, un fichier ne fait que définir ;
   demarrage.js branche les événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : reglagesSousColonne, descriptionSousColonne, dessinerSousColonnes, supprimerColonne, panneauFormule.
   Utilise :
     fondations : $, esc, estVideValeur, etatFormulaires, identifiant, message, typeBase,
     donnees : actions, ajouterColonne, colonnesDe, ecrireStructure, lireMeta, modifierColonne,
       renommerLibelleColonne, retirerColonneDeTable,
     formulaire-courant : blocs, lireReperes, sauver,
     colonnes-roles : colonneEtablissement, metaCourante,
     apercu : choisir, deplacer, dessinerApercu, retirerBloc,
     mode-test : sousColonnes, valeurFormuleTestPossible,
     panneau-question : dessinerCondition, dessinerPanneau, modifierOptions,
     panneau-parties : majBloc, optionsParties,
     description : choixFormatQuestion,
     saisie-etablissement : colonnesEtabProposees, sourceColonneEtablissement, tableEtablissements.
   Modifie etatFormulaires : choisi, colonnesEtablissementTest, etablissementTest, etablissementsTest, meta. */
/* ---------- champs d'une question « tableau » (colonnes de la table liée) ---------- */
function reglagesSousColonne(description) {
  const reperes = lireReperes(description);
  return {
    ordre: reperes.ordre ?? null,
    court: !!reperes.court,
    auto: !!reperes.auto,
    masque: !!reperes.masque,
    obligatoire: !!reperes.obligatoire,
    confidentiel: !!reperes.confidentiel,
    condition: reperes.condition
      ? `${reperes.condition.ref}${reperes.condition.op === "rempli" ? " n'est pas vide" : reperes.condition.op === "vide" ? " est vide" : ` ${reperes.condition.op} ${(reperes.condition.valeurs || []).join(", ")}`}`
      : "",
    aide: reperes.aide,
    autres: (description.match(/\[(liste|boutons|positif|min[^\]]*|max[^\]]*|couleur[^\]]*)\]/gi) || []).join(" "),
  };
}
function descriptionSousColonne(reglages) {
  return [
    reglages.obligatoire ? "*" : "",
    reglages.ordre != null ? `[ordre ${reglages.ordre}]` : "",
    reglages.court ? "[court]" : "",
    reglages.auto ? "[auto]" : "",
    reglages.masque ? "[masqué]" : "",
    reglages.condition ? `[si ${reglages.condition}]` : "",
    reglages.autres || "",
    reglages.confidentiel ? "[confidentiel]" : "",
    reglages.aide || "",
  ]
    .filter(Boolean)
    .join(" ");
}
function dessinerSousColonnes(bloc) {
  const table = bloc.reglages.tableau.table,
    colonnes = sousColonnes(table);
  const element = $("pa-sous");
  if (!Object.keys(colonnesDe(table)).length) {
    element.innerHTML = `<p class="avert">La table « ${esc(table)} » est introuvable.</p>`;
    return;
  }
  const noms = {
    Choice: "Choix unique",
    ChoiceList: "Choix multiple",
    Text: "Texte",
    Int: "Nombre",
    Numeric: "Nombre",
    Bool: "Oui / Non",
    Date: "Date",
    DateTime: "Date et heure",
  };
  element.innerHTML =
    colonnes
      .map((colonne, i) => {
        const reglages = reglagesSousColonne(colonne.description),
          type = typeBase(colonne.type);
        return (
          `<div class="sous-col${reglages.masque ? " masque-sc" : ""}" data-col="${esc(colonne.colId)}"><div class="ligne-sc"><span class="ordre-sc">` +
          `<button type="button" class="icone sc-monter" data-sens="-1"${i === 0 ? " disabled" : ""} aria-label="Monter le champ ${esc(colonne.libelle)}" title="Monter">↑</button>` +
          `<button type="button" class="icone sc-descendre" data-sens="1"${i === colonnes.length - 1 ? " disabled" : ""} aria-label="Descendre le champ ${esc(colonne.libelle)}" title="Descendre">↓</button></span>` +
          `<input type="text" class="sc-lib" value="${esc(colonne.libelle)}" aria-label="Libellé du champ"><small class="note" style="white-space:nowrap">${esc(noms[type] || type)}</small>
    <button type="button" class="icone sc-suppr" aria-label="Supprimer le champ ${esc(colonne.libelle)}">✕</button></div>
    ${type === "Choice" || type === "ChoiceList" ? `<input type="text" class="choix-sc" value="${esc((colonne.opts.choices || []).join(", "))}" aria-label="Choix, séparés par des virgules" placeholder="Choix, séparés par des virgules">` : ""}
    <div class="opts"><label title="Le champ n'apparaît pas dans le formulaire ; ses valeurs restent dans la table"><input type="checkbox" class="sc-masque"${reglages.masque ? " checked" : ""}> masqué</label><label><input type="checkbox" class="sc-oblig"${reglages.obligatoire ? " checked" : ""}> obligatoire</label><label><input type="checkbox" class="sc-conf"${reglages.confidentiel ? " checked" : ""}> confidentiel</label>${type === "Text" ? `<label><input type="checkbox" class="sc-court"${reglages.court ? " checked" : ""}> sur une seule ligne</label><label title="Rempli à partir des autres champs de la ligne (modifiable par l'agent)"><input type="checkbox" class="sc-auto"${reglages.auto ? " checked" : ""}> texte automatique</label>` : ""}</div>
    <input type="text" class="cond-sc" value="${esc(reglages.condition)}" placeholder="Afficher si… (ex. Catégorie = Personnel)" aria-label="Condition d'affichage du champ"></div>`
        );
      })
      .join("") || `<p class="note">Aucun champ pour l'instant.</p>`;
  element.querySelectorAll(".sous-col").forEach((blocSousColonne) => {
    const colId = blocSousColonne.dataset.col,
      colonne = colonnesDe(table)[colId];
    const majDesc = async () => {
      const reglages = reglagesSousColonne(colonne.description);
      reglages.obligatoire = blocSousColonne.querySelector(".sc-oblig").checked;
      reglages.confidentiel = blocSousColonne.querySelector(".sc-conf").checked;
      reglages.condition = blocSousColonne.querySelector(".cond-sc").value.trim();
      const caseCourt = blocSousColonne.querySelector(".sc-court");
      if (caseCourt) reglages.court = caseCourt.checked;
      const caseAuto = blocSousColonne.querySelector(".sc-auto");
      if (caseAuto) reglages.auto = caseAuto.checked;
      reglages.masque = blocSousColonne.querySelector(".sc-masque").checked;
      try {
        await modifierColonne(table, colId, { description: descriptionSousColonne(reglages) });
        majBloc(bloc);
      } catch (erreur) {
        message(`Réglage refusé : ${erreur.message || erreur}`, "err");
      }
    };
    blocSousColonne.querySelector(".sc-oblig").addEventListener("change", majDesc);
    blocSousColonne.querySelector(".sc-conf").addEventListener("change", majDesc);
    blocSousColonne.querySelector(".sc-masque").addEventListener("change", majDesc);
    if (blocSousColonne.querySelector(".sc-court"))
      blocSousColonne.querySelector(".sc-court").addEventListener("change", majDesc);
    if (blocSousColonne.querySelector(".sc-auto"))
      blocSousColonne.querySelector(".sc-auto").addEventListener("change", majDesc);
    // Monter / descendre : toutes les colonnes de la table reçoivent leur numéro [ordre N]
    blocSousColonne.querySelectorAll("[data-sens]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const liste = sousColonnes(table),
          i = liste.findIndex((colonneListe) => colonneListe.colId === colId),
          j = i + +bouton.dataset.sens;
        if (i < 0 || j < 0 || j >= liste.length) return;
        [liste[i], liste[j]] = [liste[j], liste[i]];
        try {
          await ecrireStructure(
            liste.map((colonneListe, numero) => [
              "ModifyColumn",
              table,
              colonneListe.colId,
              {
                description: descriptionSousColonne({
                  ...reglagesSousColonne(colonneListe.description),
                  ordre: numero + 1,
                }),
              },
            ]),
          );
          majBloc(bloc);
          dessinerSousColonnes(bloc);
          const nouveauBouton = $("pa-sous").querySelector(
            `.sous-col[data-col="${CSS.escape(colId)}"] [data-sens="${bouton.dataset.sens}"]`,
          );
          const cibleFocus =
            nouveauBouton && !nouveauBouton.disabled
              ? nouveauBouton
              : $("pa-sous").querySelector(`.sous-col[data-col="${CSS.escape(colId)}"] .sc-lib`);
          if (cibleFocus) cibleFocus.focus();
        } catch (erreur) {
          message(`Déplacement refusé : ${erreur.message || erreur}`, "err");
        }
      }),
    );
    blocSousColonne.querySelector(".cond-sc").addEventListener("change", majDesc);
    blocSousColonne.querySelector(".sc-lib").addEventListener("change", async (evenement) => {
      try {
        await renommerLibelleColonne(table, colId, evenement.target.value.trim() || colonne.libelle);
        majBloc(bloc);
      } catch (erreur) {
        message(`Renommage refusé : ${erreur.message || erreur}`, "err");
      }
    });
    const champChoix = blocSousColonne.querySelector(".choix-sc");
    if (champChoix)
      champChoix.addEventListener("change", (evenement) =>
        modifierOptions(
          colId,
          (options) => {
            options.choices = evenement.target.value.split(/\s*,\s*/).filter(Boolean);
          },
          table,
        ),
      );
    blocSousColonne.querySelector(".sc-suppr").addEventListener("click", async () => {
      if (
        !confirm(
          `Supprimer le champ « ${colonne.libelle} » de la table ${table} ? Les valeurs déjà saisies dans cette colonne seront perdues.`,
        )
      )
        return;
      try {
        await retirerColonneDeTable(table, colId);
        majBloc(bloc);
        dessinerPanneau();
      } catch (erreur) {
        message(`Suppression refusée : ${erreur.message || erreur}`, "err");
      }
    });
  });
  $("sc-ajouter").onclick = async () => {
    const libelle = $("sc-nouveau-lib").value.trim(),
      type = $("sc-nouveau-type").value;
    if (!libelle) {
      $("sc-nouveau-lib").focus();
      return;
    }
    try {
      const existants = Object.keys(colonnesDe(table));
      const colId = identifiant(libelle, existants);
      const info = { type, label: libelle, isFormula: false, untieColIdFromLabel: true };
      if (type === "Choice" || type === "ChoiceList")
        info.widgetOptions = JSON.stringify({ choices: ["Option 1", "Option 2"] });
      await ajouterColonne(table, colId, info);
      majBloc(bloc);
      dessinerPanneau();
      const champ = $("panneau").querySelector(`.sous-col[data-col="${colId}"] .choix-sc`) || $("sc-nouveau-lib");
      if (champ) champ.focus();
    } catch (erreur) {
      message(`Champ non créé : ${erreur.message || erreur}`, "err");
    }
  };
}

/* ---------- suppression de colonne (vide uniquement) ---------- */
async function supprimerColonne(bloc) {
  const colonne = etatFormulaires.meta[bloc.colonne];
  if (!colonne) return;
  const donneesTable = await Donnees.lire(etatFormulaires.courant.table);
  if (!colonne.formule && (donneesTable[colonne.colId] || []).some((valeur) => !estVideValeur(valeur))) {
    message("La colonne contient des réponses : elle ne peut pas être supprimée d'ici.", "err");
    return;
  }
  const autres = etatFormulaires.formulaires.filter(
    (formulaire) =>
      formulaire.id !== etatFormulaires.courant.id &&
      formulaire.table === etatFormulaires.courant.table &&
      String(formulaire.brouillon || formulaire.publie || "").includes(`"colonne":"${colonne.colId}"`),
  );
  if (
    !confirm(
      `Supprimer définitivement la colonne « ${colonne.libelle} » (${colonne.colId}) de la table ${etatFormulaires.courant.table} ?${autres.length ? `\nElle est aussi utilisée par : ${autres.map((formulaire) => formulaire.nom).join(", ")}.` : ""}`,
    )
  )
    return;
  try {
    etatFormulaires.courant.conf.blocs = blocs().filter((autreBloc) => autreBloc.id !== bloc.id);
    etatFormulaires.choisi = null;
    sauver();
    await actions([["RemoveColumn", etatFormulaires.courant.table, colonne.colId]]);
    await lireMeta();
    etatFormulaires.meta = metaCourante();
    dessinerApercu();
    dessinerPanneau();
    message("Colonne supprimée.", "ok");
  } catch (erreur) {
    message(`Suppression refusée : ${erreur.message || erreur}`, "err");
  }
}

/* ---------- panneau d'une question formule (donnée de la fiche ou calcul) ---------- */
function panneauFormule(bloc, colonne) {
  const panneau = $("panneau"),
    reglages = bloc.reglages,
    colonneSource = sourceColonneEtablissement(colonne),
    identifiantTable = tableEtablissements(),
    colonnesEtablissement = colonnesEtabProposees(identifiantTable);
  const calculable = !colonneSource && valeurFormuleTestPossible(colonne);
  panneau.innerHTML = `<h2>${esc(reglages.libelle || colonne.libelle)}</h2><p class="sous">${colonneSource ? "Donnée de la fiche établissement" : "Colonne formule"} · lecture seule, sans saisie</p>
  <label class="l" for="pa-libelle">Libellé</label><input type="text" id="pa-libelle" value="${esc(reglages.libelle || colonne.libelle)}">
  <label class="l" for="pa-aide">Aide affichée sous la question</label><textarea id="pa-aide">${esc(reglages.aide || "")}</textarea>
  <span class="ident" title="Identifiant de la colonne dans Grist">colonne : ${esc(colonne.colId)}</span>
  <label class="l" for="pa-section" style="margin-top:8px">Partie du formulaire</label><select id="pa-section">${optionsParties(bloc.section)}</select>
  <div class="groupe"><div class="t">Valeur affichée</div>
    ${
      colonneSource
        ? `<label class="l" for="pa-source">Information de la fiche (table ${esc(identifiantTable)})</label><select id="pa-source">${colonnesEtablissement.map((colonne) => `<option value="${esc(colonne.colId)}"${colonne.colId === colonneSource ? " selected" : ""}>${esc(colonne.libelle)}</option>`).join("")}</select>
      <p class="note" style="margin:0">Formule <code>${esc(colonne.texteFormule)}</code>. Le formulaire l'affiche dès que l'établissement est choisi ; Grist la tient à jour si la fiche change.</p>`
        : `<p class="note" style="margin:0">Formule <code>${esc(colonne.texteFormule)}</code>. ${calculable ? "Le formulaire la calcule en direct à partir des réponses." : "Le formulaire affiche la valeur enregistrée, recalculée par Grist."}</p>`
    }
  </div>
  <div class="groupe"><div class="t">Affichage conditionnel</div><div id="pa-condition"></div></div>
  <div class="groupe"><div class="t">Données et diffusion</div>
    <label class="interrupteur">Confidentiel (exclu de la description automatique) <input type="checkbox" id="pa-conf"${reglages.confidentiel ? " checked" : ""}></label>
    <label class="l" for="pa-format">Dans la description automatique</label>
    <select id="pa-format">${choixFormatQuestion(bloc)
      .map(
        ([valeurOption, libelleOption]) =>
          `<option value="${valeurOption}"${(reglages.format || "defaut") === valeurOption ? " selected" : ""}>${libelleOption}</option>`,
      )
      .join("")}</select>
  </div>
  <div class="pied-panneau"><button type="button" class="danger" id="pa-retirer">Retirer du formulaire</button><button type="button" class="danger" id="pa-supprimer">Supprimer la colonne…</button></div>`;
  $("pa-libelle").addEventListener("input", (evenement) => {
    reglages.libelle = evenement.target.value;
    panneau.querySelector("h2").textContent = evenement.target.value || colonne.libelle;
    majBloc(bloc);
    sauver();
  });
  $("pa-aide").addEventListener("input", (evenement) => {
    reglages.aide = evenement.target.value.trim();
    majBloc(bloc);
    sauver();
  });
  $("pa-section").addEventListener("change", (evenement) => {
    deplacer(bloc.id, blocs().length, evenement.target.value);
    choisir(bloc.id);
  });
  $("pa-conf").addEventListener("change", (evenement) => {
    reglages.confidentiel = evenement.target.checked;
    majBloc(bloc);
    sauver();
  });
  $("pa-format").addEventListener("change", (evenement) => {
    reglages.format = evenement.target.value === "defaut" ? undefined : evenement.target.value;
    sauver();
  });
  $("pa-retirer").addEventListener("click", () => retirerBloc(bloc));
  $("pa-supprimer").addEventListener("click", () => supprimerColonne(bloc));
  if ($("pa-source"))
    $("pa-source").addEventListener("change", async (evenement) => {
      const colonneSource = colonnesDe(identifiantTable)[evenement.target.value] || {},
        identifiantReference =
          (String(colonne.texteFormule).match(/^\s*(?:return\s+)?\$(\w+)\./) || [])[1] || colonneEtablissement();
      const info = {
        formula: `$${identifiantReference}.${evenement.target.value}`,
        type: colonneSource.type || "Any",
      };
      if (["Choice", "ChoiceList"].includes(typeBase(colonneSource.type)))
        info.widgetOptions = JSON.stringify(colonneSource.opts || {});
      try {
        await modifierColonne(etatFormulaires.courant.table, colonne.colId, info);
        etatFormulaires.meta = metaCourante();
        majBloc(bloc);
        dessinerPanneau();
      } catch (erreur) {
        message(`Modification refusée : ${erreur.message || erreur}`, "err");
      }
    });
  dessinerCondition(bloc);
}
