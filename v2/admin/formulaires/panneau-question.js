/* PRISME — administration, onglet « Formulaires » : formulaires/panneau-question.js
   Panneau de réglages d'un bloc : pièces jointes, panneau de droite et réglages de base d'une question (libellé, type,
   choix et couleurs, condition, couleur du formulaire selon la réponse).
   Chargé par admin/index.html dans l'ordre : fondations, donnees, formulaire-courant, colonnes-roles, apercu,
   mode-test, panneau-question, panneau-parties, panneau-sous-colonnes, sites-esr, tableaux, gestion, description,
   saisie-etablissement, demarrage. Les fichiers partagent leurs noms (scripts classiques, sans import) : au
   chargement, un fichier ne fait que définir ;
   demarrage.js branche les événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : formulePiecesJointes, majCopieLiens, adapterPiecesJointes, dessinerPanneau, brancherEvenementsPanneau,
       dessinerPanneauBase, dessinerChoix, texteSur, modifierOptions, renommerChoix, cibleDe, reporterAilleurs,
       dessinerPerimes, changerTypeNombre,
       dessinerCondition, dessinerCouleur.
   Utilise :
     fondations : $, COULEURS, copie, esc, etatFormulaires, maintenant, message, normaliser, typeBase,
     donnees : actions, colonnesDe, creerColonne, lireFormulaires, lireMeta, modifierLigneFormulaire,
     formulaire-courant : blocDe, blocs, colonneDeRef, libelleQuestion, partieDe, sauver,
     colonnes-roles : groupeColonnesHtml, lierRoles, metaCourante, rolesEffectifs,
     apercu : choisir, deplacer, dessinerApercu, retirerBloc, typeAffiche,
     mode-test : dessinerPanneauTest,
     panneau-parties : compterReponses, majBloc, optionsParties, panneauCommun, panneauDecor, panneauPartie,
     panneau-sous-colonnes : dessinerSousColonnes, panneauFormule, supprimerColonne,
     sites-esr : groupeSitesHtml, lierSites,
     tableaux : renommerTableTableau,
     gestion : ajouterColonneService, remplirChoixFormulaire, supprimerFormulaire,
     description : choixFormatQuestion,
     saisie-etablissement : groupePageHtml, groupeVersionHtml, lierPages, lierVersion, moduleRepartition.
   Modifie etatFormulaires : choisi, colonnesEtablissementTest, etablissementTest, etablissementsTest, meta. */
/* Pièces jointes et liens d'établissement : Grist n'accepte qu'un utilisateur à accès restreint (lien d'établissement)
 place dans une cellule un fichier envoyé dans la même session que lui ; le formulaire envoie les fichiers par l'API
 (autre session). La cellule Pièces jointes est donc une formule : elle reprend les numéros écrits par le formulaire
 dans la colonne d'envoi, en vérifiant pour chacun l'empreinte SHA-1 du contenu (fileIdent de Grist) : seul celui qui a
 le fichier en main peut le joindre, impossible d'afficher la pièce d'un autre établissement en devinant son numéro. */
const formulePiecesJointes = (envoi) =>
  [
    `# Pièces jointes envoyées par le formulaire (colonne ${envoi} : « numéro:empreinte » de chaque fichier).`,
    "# Seuls les fichiers dont l'empreinte (SHA-1 du contenu) correspond sont retenus.",
    "ids = []",
    `for x in ($${envoi} or "").split():`,
    "  n, _, h = x.partition(':')",
    "  a = _grist_Attachments.lookupOne(id=int(n)) if n.isdigit() else None",
    "  if a and len(h) >= 40 and (a.fileIdent or '').startswith(h) and a.id not in ids:",
    "    ids.append(a.id)",
    "return ids",
  ].join("\n");
// Copie des colonnes lue par les liens d'établissement (clé « schema » de Config) : à rafraîchir dès qu'une colonne
// publiée change de nature (sinon le formulaire ouvert par lien écrit encore dans l'ancienne colonne)
async function majCopieLiens() {
  try {
    const configuration = await Socle.lireConfig(),
      general = Socle.general(configuration);
    return await moduleRepartition.majSchemaPublic(
      await Socle.lireMeta(),
      configuration,
      general,
      await moduleRepartition.lireFormulairesPublies(general),
    );
  } catch (_) {
    return false; /* copie pour les liens : facultative */
  }
}
// Question Pièces jointes déjà créée en colonne simple : passe en formule avec sa colonne d'envoi (pièces déjà jointes reprises)
async function adapterPiecesJointes(bloc) {
  const colonne = etatFormulaires.meta[bloc.colonne];
  if (!colonne || colonne.formule || colonne.pjEnvoi || typeBase(colonne.type) !== "Attachments") return;
  if (
    !confirm(
      `Rendre la question « ${libelleQuestion(bloc.colonne)} » utilisable par les liens d'établissement ?\n\nUne colonne « ${colonne.libelle} (envoi) » est ajoutée ; la colonne des pièces jointes devient une formule qui la lit. Les pièces déjà jointes sont conservées.`,
    )
  )
    return;
  try {
    const envoi = await creerColonne(etatFormulaires.courant.table, `${colonne.libelle} (envoi)`, "Text", null);
    const [donneesTable, piecesJointes] = await Promise.all([
      Donnees.lire(etatFormulaires.courant.table),
      Donnees.lire("_grist_Attachments"),
    ]);
    const identifiantsPieces = new Map(
      piecesJointes.id.map((id, i) => [id, String((piecesJointes.fileIdent || [])[i] || "").replace(/\..*$/, "")]),
    );
    const ids = [],
      valeurs = [];
    donneesTable.id.forEach((id, i) => {
      const valeur = donneesTable[bloc.colonne][i],
        numeros = Array.isArray(valeur) ? valeur.slice(1).filter((numero) => typeof numero === "number") : [];
      if (numeros.length) {
        ids.push(id);
        valeurs.push(numeros.map((numero) => `${numero}:${identifiantsPieces.get(numero) || ""}`).join(" "));
      }
    });
    const listeActions = [];
    if (ids.length) listeActions.push(["BulkUpdateRecord", etatFormulaires.courant.table, ids, { [envoi]: valeurs }]);
    listeActions.push([
      "ModifyColumn",
      etatFormulaires.courant.table,
      bloc.colonne,
      { isFormula: true, formula: formulePiecesJointes(envoi) },
    ]);
    await actions(listeActions);
    await lireMeta();
    etatFormulaires.meta = metaCourante();
    dessinerApercu();
    dessinerPanneau();
    await majCopieLiens();
    message(
      `Question « ${libelleQuestion(bloc.colonne)} » adaptée aux liens d'établissement (colonne ${envoi} ajoutée${ids.length ? `, ${ids.length} réponse(s) reprise(s)` : ""}). Les formulaires déjà ouverts doivent être rechargés.`,
      "ok",
    );
  } catch (erreur) {
    message(`Adaptation refusée par Grist (${erreur.message || erreur}).`, "err");
  }
}

/* =========================================================
 Panneau de réglages
 ========================================================= */
// Panneau de droite ; quand un élément est choisi, un lien ramène aux réglages du formulaire
function dessinerPanneau() {
  dessinerPanneauBase();
  if (etatFormulaires.modeTest || !etatFormulaires.courant || !etatFormulaires.choisi) return;
  const panneau = $("panneau");
  if (!panneau.firstElementChild || panneau.querySelector("#pn-retour")) return;
  panneau.insertAdjacentHTML(
    "afterbegin",
    `<button type="button" class="lien-retour" id="pn-retour">← Réglages du formulaire</button>`,
  );
  $("pn-retour").addEventListener("click", () => choisir(null));
}
// Échap : retour aux réglages du formulaire (sauf dans un champ de saisie ou un menu ouvert)
// Clavier du panneau de réglages ; appelé une fois au démarrage
function brancherEvenementsPanneau() {
  document.addEventListener("keydown", (evenement) => {
    if (
      evenement.key !== "Escape" ||
      !etatFormulaires.choisi ||
      etatFormulaires.modeTest ||
      $("formulaires").hidden ||
      !$("menu-ajout").hidden
    )
      return;
    if (evenement.target.closest && evenement.target.closest("input, select, textarea, dialog")) return;
    choisir(null);
  });
}
function dessinerPanneauBase() {
  const panneau = $("panneau");
  if (etatFormulaires.modeTest) return dessinerPanneauTest();
  const bloc = blocDe(etatFormulaires.choisi);
  if (!etatFormulaires.courant) {
    panneau.innerHTML = "";
    return;
  }
  if (String(etatFormulaires.choisi).startsWith("partie:"))
    return panneauPartie(partieDe(etatFormulaires.choisi.slice(7)));
  if (String(etatFormulaires.choisi).startsWith("commun:")) return panneauCommun(etatFormulaires.choisi.slice(7));
  if (!bloc) {
    panneau.innerHTML = `<h2>${esc(etatFormulaires.courant.nom)}</h2><p class="sous">table ${esc(etatFormulaires.courant.table)}${etatFormulaires.courant.publieLe ? ` · publié le ${Outils.dates.dateHeure(etatFormulaires.courant.publieLe, { dateStyle: "short", timeStyle: "short" })}` : " · jamais publié"}</p>
    <div class="vide-panneau"><p>Cliquez sur une question de l'aperçu pour la régler.</p><ul>
      <li>« + Ajouter une question » apparaît au survol, entre deux blocs.</li>
      <li>Glissez un bloc par sa poignée ⋮⋮ pour le déplacer (ou Alt + ↑ / ↓ au clavier).</li>
      <li>Les modifications sont enregistrées en brouillon : les formulaires des pages ne changent qu'au clic sur « Publier ».</li></ul></div>
    <div class="groupe"><div class="t">Formulaire</div><label class="l" for="pf-nom">Nom</label><input type="text" id="pf-nom" value="${esc(etatFormulaires.courant.nom)}">
    <button type="button" class="danger" id="pf-supprimer">Supprimer ce formulaire…</button></div>${groupeVersionHtml()}${groupePageHtml()}${groupeColonnesHtml()}`;
    lierVersion(panneau);
    lierPages(panneau);
    panneau
      .querySelectorAll("[data-ajout-col]")
      .forEach((bouton) => bouton.addEventListener("click", () => ajouterColonneService(bouton.dataset.ajoutCol)));
    lierRoles(panneau);
    $("pf-nom").addEventListener("change", async () => {
      const nouveauNom = $("pf-nom").value.trim();
      if (!nouveauNom) return;
      try {
        await modifierLigneFormulaire(etatFormulaires.courant.id, { Nom: nouveauNom });
        etatFormulaires.courant.nom = nouveauNom;
        const formulaire = etatFormulaires.formulaires.find((candidat) => candidat.id === etatFormulaires.courant.id);
        if (formulaire) formulaire.nom = nouveauNom;
        remplirChoixFormulaire();
        message(
          "Nom enregistré. Les pages qui avaient choisi ce formulaire par son nom devront le choisir à nouveau.",
          "ok",
        );
      } catch (erreur) {
        message(`Nom non enregistré : ${erreur.message || erreur}`, "err");
      }
    });
    $("pf-supprimer").addEventListener("click", supprimerFormulaire);
    return;
  }
  if (bloc.genre !== "question") return panneauDecor(bloc);
  const colonne = etatFormulaires.meta[bloc.colonne],
    reglages = (bloc.reglages = bloc.reglages || {});
  if (colonne && colonne.formule) return panneauFormule(bloc, colonne);
  if (!colonne) {
    panneau.innerHTML = `<h2>Colonne absente</h2><p class="avert">La colonne « ${esc(bloc.colonne)} » n'existe plus dans la table.</p><div class="pied-panneau"><button type="button" class="danger" id="pa-retirer">Retirer du formulaire</button></div>`;
    $("pa-retirer").addEventListener("click", () => retirerBloc(bloc));
    return;
  }
  const type = typeBase(colonne.type);
  const choixPossibles = (type === "Choice" || type === "ChoiceList") && !reglages.tableau;
  const nombre = type === "Int" || type === "Numeric";
  panneau.innerHTML = `<h2>${esc(reglages.libelle || colonne.libelle)}</h2><p class="sous">${esc(typeAffiche(bloc))} · <span id="pa-nb-rep">…</span></p>
  <label class="l" for="pa-libelle">Libellé</label><input type="text" id="pa-libelle" value="${esc(reglages.libelle || colonne.libelle)}">
  <label class="l" for="pa-aide">Aide affichée sous la question</label><textarea id="pa-aide">${esc(reglages.aide || "")}</textarea>
  <span class="ident" title="Identifiant de la colonne dans Grist, fixé à la création">colonne : ${esc(colonne.colId)}</span>
  <label class="l" for="pa-section" style="margin-top:8px">Partie du formulaire</label>
  <select id="pa-section">${optionsParties(bloc.section)}</select>

  <div class="groupe"><div class="t">Saisie</div>
    ${!reglages.tableau ? `<label class="interrupteur">Réponse obligatoire <input type="checkbox" id="pa-oblig"${reglages.obligatoire ? " checked" : ""}></label>` : `<label class="interrupteur">Au moins une ligne obligatoire <input type="checkbox" id="pa-oblig"${reglages.obligatoire ? " checked" : ""}></label>`}
    ${type === "Text" && !reglages.tableau ? `<label class="l">Zone de saisie</label><div class="seg2" role="group"><button type="button" data-court="1" aria-pressed="${!!reglages.court}">Une ligne</button><button type="button" data-court="0" aria-pressed="${!reglages.court}">Plusieurs lignes</button></div>` : ""}
    ${
      nombre
        ? `<label class="l">Type de nombre</label><div class="seg2" role="group"><button type="button" data-num="Int" aria-pressed="${type === "Int"}">Entier</button><button type="button" data-num="Numeric" aria-pressed="${type === "Numeric"}">Décimal</button></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label class="l" for="pa-min">Minimum</label><input type="number" id="pa-min" value="${reglages.min ?? ""}" placeholder="aucun"></div><div><label class="l" for="pa-max">Maximum</label><input type="number" id="pa-max" value="${reglages.max ?? ""}" placeholder="aucun"></div></div>`
        : ""
    }
    ${type === "Choice" ? `<label class="l" for="pa-affichage">Affichage</label><select id="pa-affichage"><option value="">Automatique (boutons jusqu'à 5 choix)</option><option value="boutons"${reglages.affichage === "boutons" ? " selected" : ""}>Boutons</option><option value="liste"${reglages.affichage === "liste" ? " selected" : ""}>Liste déroulante</option></select>` : ""}
    ${type === "Bool" ? `<label class="l" for="pa-affichage">Affichage</label><select id="pa-affichage"><option value="">Boutons Oui / Non</option><option value="case"${reglages.affichage === "case" ? " selected" : ""}>Case à cocher</option></select>` : ""}
  </div>
  ${
    choixPossibles
      ? `<div class="groupe"><div class="t">Choix proposés</div><div id="pa-choix"></div><button type="button" class="ajout-lien" id="pa-ajout-choix">+ Ajouter un choix</button><div id="pa-perimes" class="perimes" hidden></div>
    <p class="note" style="margin:6px 0 0">Les choix et leurs couleurs sont enregistrés tout de suite dans la colonne Grist. Renommer un choix met à jour les réponses déjà saisies et les réglages des widgets qui le citent (formulaires publiés, tableaux de bord, point de situation, extractions…).</p></div>`
      : ""
  }
  ${
    reglages.tableau
      ? `<div class="groupe"><div class="t">Table des lignes</div>
    <div class="ligne-sc"><input type="text" id="pa-table-nom" value="${esc(reglages.tableau.table)}" aria-label="Nom de la table des lignes" style="flex:1">
      <button type="button" class="secondaire petit" id="pa-table-renommer">Renommer la table</button></div>
    <p class="note" style="margin:4px 0 0">Renomme la table dans Grist (lignes, références et formules suivent) et dans tous les formulaires qui l'utilisent, brouillons et versions publiées.</p></div>
    <div class="groupe"><div class="t">Champs de chaque ligne (table ${esc(reglages.tableau.table)})</div><div id="pa-sous"></div>
    <div class="sous-col"><div class="ligne-sc"><input type="text" id="sc-nouveau-lib" placeholder="Nouveau champ (ex. Fonction)"><select id="sc-nouveau-type" style="width:auto;margin:0">
      <option value="Choice">Choix unique</option><option value="ChoiceList">Choix multiple</option><option value="Text">Texte</option><option value="Int">Nombre</option><option value="Bool">Oui / Non</option><option value="Date">Date</option></select>
      <button type="button" class="secondaire petit" id="sc-ajouter">Ajouter</button></div></div>
    <label class="l" for="pa-lignes">Nombre de lignes fixé par</label><select id="pa-lignes"><option value="">— (lignes ajoutées à la main)</option>${blocs()
      .filter(
        (bloc) =>
          bloc.genre === "question" &&
          etatFormulaires.meta[bloc.colonne] &&
          ["Int", "Numeric"].includes(typeBase(etatFormulaires.meta[bloc.colonne].type)),
      )
      .map(
        (bloc) =>
          `<option value="${esc(bloc.colonne)}"${reglages.tableau.lignes === bloc.colonne ? " selected" : ""}>${esc(libelleQuestion(bloc.colonne))}</option>`,
      )
      .join("")}</select></div>`
      : ""
  }

  ${reglages.tableau ? groupeSitesHtml(bloc) : ""}
  ${
    type === "Attachments"
      ? `<div class="groupe"><div class="t">Pièces jointes</div>${
          colonne && colonne.pjEnvoi
            ? `<p class="note" style="margin:0">Utilisable par tous, liens d'établissement compris : le formulaire écrit dans la colonne « ${esc((etatFormulaires.meta[colonne.pjEnvoi] || {}).libelle || colonne.pjEnvoi)} » et ne sont retenus que les fichiers qu'il a envoyés (empreinte vérifiée).</p>`
            : `<p class="note" style="margin:0 0 6px">Les liens d'établissement ne peuvent pas joindre de fichier à cette question (Grist : « cannot access attachment »).</p><button type="button" class="secondaire petit" id="pa-pj-adapter">Rendre utilisable par les liens d'établissement</button>`
        }</div>`
      : ""
  }
  <div class="groupe"><div class="t">Affichage conditionnel</div><div id="pa-condition"></div></div>
  ${!reglages.tableau && type !== "Text" && type !== "Ref" && type !== "RefList" && type !== "Attachments" ? `<div class="groupe"><div class="t">Couleur du formulaire</div><div id="pa-couleur"></div></div>` : ""}
  <div class="groupe"><div class="t">Données et diffusion</div>
    <label class="interrupteur">Confidentiel (exclu de la description automatique) <input type="checkbox" id="pa-conf"${reglages.confidentiel ? " checked" : ""}></label>
    <label class="l" for="pa-format">Dans la description automatique</label>
    <select id="pa-format">${choixFormatQuestion(bloc)
      .map(
        ([valeur, libelle]) =>
          `<option value="${valeur}"${(reglages.format || "defaut") === valeur ? " selected" : ""}>${libelle}</option>`,
      )
      .join("")}</select>
  </div>
  <div class="pied-panneau"><button type="button" class="danger" id="pa-retirer">Retirer du formulaire</button><button type="button" class="danger" id="pa-supprimer" disabled>Supprimer la colonne…</button></div>`;
  // champs simples
  const lier = (id, evenement, ecouteur) => {
    const element = $(id);
    if (element) element.addEventListener(evenement, ecouteur);
  };
  lier("pa-libelle", "input", (evenement) => {
    reglages.libelle = evenement.target.value;
    panneau.querySelector("h2").textContent = evenement.target.value || colonne.libelle;
    majBloc(bloc);
    sauver();
  });
  lier("pa-aide", "input", (evenement) => {
    reglages.aide = evenement.target.value.trim();
    majBloc(bloc);
    sauver();
  });
  lier("pa-section", "change", (evenement) => {
    deplacer(bloc.id, blocs().length, evenement.target.value);
    choisir(bloc.id);
  });
  lier("pa-oblig", "change", (evenement) => {
    reglages.obligatoire = evenement.target.checked;
    majBloc(bloc);
    sauver();
  });
  lier("pa-conf", "change", (evenement) => {
    reglages.confidentiel = evenement.target.checked;
    majBloc(bloc);
    sauver();
  });
  lier("pa-format", "change", (evenement) => {
    reglages.format = evenement.target.value === "defaut" ? undefined : evenement.target.value;
    sauver();
  });
  lier("pa-affichage", "change", (evenement) => {
    reglages.affichage = evenement.target.value || undefined;
    majBloc(bloc);
    sauver();
  });
  lier("pa-min", "input", (evenement) => {
    reglages.min = evenement.target.value === "" ? undefined : parseFloat(evenement.target.value);
    sauver();
  });
  lier("pa-max", "input", (evenement) => {
    reglages.max = evenement.target.value === "" ? undefined : parseFloat(evenement.target.value);
    sauver();
  });
  lier("pa-lignes", "change", (evenement) => {
    reglages.tableau.lignes = evenement.target.value || null;
    majBloc(bloc);
    sauver();
  });
  lier("pa-table-renommer", "click", () => renommerTableTableau(bloc, $("pa-table-nom").value));
  lier("pa-pj-adapter", "click", () => adapterPiecesJointes(bloc));
  lier("pa-table-nom", "keydown", (evenement) => {
    if (evenement.key === "Enter") {
      evenement.preventDefault();
      renommerTableTableau(bloc, evenement.target.value);
    }
  });
  panneau.querySelectorAll("[data-court]").forEach((bouton) =>
    bouton.addEventListener("click", () => {
      reglages.court = bouton.dataset.court === "1";
      dessinerPanneau();
      majBloc(bloc);
      sauver();
    }),
  );
  panneau
    .querySelectorAll("[data-num]")
    .forEach((bouton) => bouton.addEventListener("click", () => changerTypeNombre(bloc, bouton.dataset.num)));
  lier("pa-retirer", "click", () => retirerBloc(bloc));
  lier("pa-supprimer", "click", () => supprimerColonne(bloc));
  if (choixPossibles) dessinerChoix(bloc);
  if (reglages.tableau) {
    dessinerSousColonnes(bloc);
    lierSites(bloc);
  }
  dessinerCondition(bloc);
  if ($("pa-couleur")) dessinerCouleur(bloc);
  compterReponses(bloc);
}

/* ---------- choix et couleurs ---------- */
function dessinerChoix(bloc) {
  const colonne = etatFormulaires.meta[bloc.colonne],
    choix = colonne.opts.choices || [],
    optionsChoix = colonne.opts.choiceOptions || {};
  $("pa-choix").innerHTML =
    choix
      .map((texteChoix, i) => {
        const couleur = (optionsChoix[texteChoix] || {}).fillColor;
        return `<div class="choix-edit" data-i="${i}"><button type="button" class="icone" data-ch="haut" aria-label="Monter ${esc(texteChoix)}" ${i === 0 ? "disabled" : ""}>↑</button>
    <input type="color" value="${couleur || "#ffffff"}" aria-label="Couleur de ${esc(texteChoix)}" title="${couleur ? "Couleur du choix" : "Sans couleur (cliquez pour en choisir une)"}">
    <input type="text" value="${esc(texteChoix)}" aria-label="Choix ${i + 1}">
    ${couleur ? `<button type="button" class="icone" data-ch="sans" title="Retirer la couleur" aria-label="Retirer la couleur de ${esc(texteChoix)}">◌</button>` : ""}
    <button type="button" class="icone" data-ch="suppr" aria-label="Supprimer le choix ${esc(texteChoix)}">✕</button></div>`;
      })
      .join("") || `<p class="note">Aucun choix.</p>`;
  dessinerPerimes(bloc);
  $("pa-choix")
    .querySelectorAll(".choix-edit")
    .forEach((blocChoix) => {
      const i = +blocChoix.dataset.i,
        ancien = choix[i];
      blocChoix
        .querySelector("input[type=text]")
        .addEventListener("change", (evenement) => renommerChoix(bloc, ancien, evenement.target.value.trim()));
      blocChoix.querySelector("input[type=color]").addEventListener("change", (evenement) =>
        modifierOptions(bloc, (options) => {
          options.choiceOptions = options.choiceOptions || {};
          options.choiceOptions[ancien] = {
            ...(options.choiceOptions[ancien] || {}),
            fillColor: evenement.target.value,
            textColor: texteSur(evenement.target.value),
          };
        }),
      );
      blocChoix.querySelectorAll("[data-ch]").forEach((bouton) =>
        bouton.addEventListener("click", () => {
          if (bouton.dataset.ch === "suppr") {
            if (
              confirm(
                `Supprimer le choix « ${ancien} » ? Les réponses déjà saisies le conservent, mais il ne sera plus proposé.`,
              )
            )
              modifierOptions(bloc, (options) => {
                options.choices = (options.choices || []).filter((texteChoix) => texteChoix !== ancien);
                if (options.choiceOptions) delete options.choiceOptions[ancien];
              });
          } else if (bouton.dataset.ch === "sans")
            modifierOptions(bloc, (options) => {
              if (options.choiceOptions) delete options.choiceOptions[ancien];
            });
          else if (bouton.dataset.ch === "haut" && i > 0)
            modifierOptions(bloc, (options) => {
              const liste = options.choices;
              [liste[i - 1], liste[i]] = [liste[i], liste[i - 1]];
            });
        }),
      );
    });
  $("pa-ajout-choix").onclick = () => {
    const nom = prompt("Nouveau choix :");
    if (!nom || !nom.trim()) return;
    modifierOptions(bloc, (options) => {
      options.choices = [...(options.choices || []), nom.trim()];
    });
  };
}
function texteSur(hex) {
  const correspondance = String(hex).match(/^#?([0-9a-f]{6})$/i);
  if (!correspondance) return "#161616";
  const [rouge, vert, bleu] = [0, 2, 4].map((i) => parseInt(correspondance[1].slice(i, i + 2), 16));
  return 0.299 * rouge + 0.587 * vert + 0.114 * bleu > 150 ? "#161616" : "#FFFFFF";
}
async function modifierOptions(blocOuColonne, modifier, table) {
  const tableCible = table || etatFormulaires.courant.table,
    colonnes = colonnesDe(tableCible),
    colonne = colonnes[blocOuColonne.colonne || blocOuColonne];
  const options = copie(colonne.opts || {});
  modifier(options);
  try {
    await actions([["ModifyColumn", tableCible, colonne.colId, { widgetOptions: JSON.stringify(options) }]]);
    await lireMeta();
    etatFormulaires.meta = metaCourante();
    if (typeof blocOuColonne === "object" && blocOuColonne.genre === "commun") {
      dessinerApercu();
      dessinerPanneau();
    } else if (typeof blocOuColonne === "object") {
      majBloc(blocOuColonne);
      dessinerPanneau();
    } else dessinerPanneau();
  } catch (erreur) {
    message(`Modification refusée : ${erreur.message || erreur}`, "err");
  }
}
async function renommerChoix(bloc, ancien, nouveau) {
  if (!nouveau || nouveau === ancien) return;
  const colonne = etatFormulaires.meta[bloc.colonne];
  if ((colonne.opts.choices || []).includes(nouveau)) {
    if (!(colonne.opts.choices || []).includes(ancien)) return; // renommage déjà fait (événement répété)
    message(`Le choix « ${nouveau} » existe déjà.`, "err");
    dessinerPanneau();
    return;
  }
  const options = copie(colonne.opts);
  options.choices = options.choices.map((texteChoix) => (texteChoix === ancien ? nouveau : texteChoix));
  if (options.choiceOptions && options.choiceOptions[ancien]) {
    options.choiceOptions[nouveau] = options.choiceOptions[ancien];
    delete options.choiceOptions[ancien];
  }
  try {
    // RenameChoices met aussi à jour les réponses déjà enregistrées (versions récentes de Grist)
    try {
      await actions([["RenameChoices", etatFormulaires.courant.table, colonne.colId, { [ancien]: nouveau }]]);
    } catch (_) {
      message(
        "Ancien choix conservé dans les réponses déjà saisies (version de Grist sans renommage des choix).",
        "err",
      );
    }
    await actions([
      ["ModifyColumn", etatFormulaires.courant.table, colonne.colId, { widgetOptions: JSON.stringify(options) }],
    ]);
    // les conditions qui citaient l'ancien choix suivent
    for (const bloc of blocs()) {
      const condition = bloc.reglages && bloc.reglages.condition;
      if (condition && colonneDeRef(condition.ref) === colonne)
        condition.valeurs = (condition.valeurs || []).map((valeur) => (valeur === ancien ? nouveau : valeur));
    }
    // brouillon écrit tout de suite (sans attendre sauver) : le report ci-dessous relit les formulaires dans Grist
    clearTimeout(etatFormulaires.minuterie);
    await etatFormulaires.enregistrementEnCours;
    await actions([
      [
        "UpdateRecord",
        etatFormulaires.tableFormulaires,
        etatFormulaires.courant.id,
        { Brouillon: JSON.stringify(etatFormulaires.courant.conf), Modifie_le: maintenant() },
      ],
    ]);
    const compteRendu = await reporterAilleurs(colonne, ancien, nouveau);
    sauver();
    await lireMeta();
    etatFormulaires.meta = metaCourante();
    dessinerApercu();
    dessinerPanneau();
    if (compteRendu) message(compteRendu.texte, compteRendu.type);
  } catch (erreur) {
    message(`Renommage refusé : ${erreur.message || erreur}`, "err");
  }
}
// Choix renommé : les réglages des widgets qui citaient l'ancien intitulé suivent (autres formulaires de la table et
// versions publiées, tableaux de bord, point de situation, extractions, fiche établissement, cartographie, atlas…), puisque
// les réponses déjà saisies portent désormais le nouvel intitulé (règles : commun/metier/intitules.js).
// Renvoie le compte rendu à afficher ({ texte, type }), ou null si aucun réglage ne citait ce choix.
const cibleDe = (colonne) => ({
  table: etatFormulaires.courant.table,
  colonne: colonne.colId,
  libelle: colonne.libelle,
  qualification: colonne.colId === (rolesEffectifs().Qualification || "Qualification"),
});
async function reporterAilleurs(colonne, ancien, nouveau) {
  try {
    const resultat = await Socle.reporterIntitule(cibleDe(colonne), ancien, nouveau);
    if (!resultat.changements) return null;
    // version publiée du formulaire courant relue (le report a pu la modifier)
    await lireFormulaires();
    const relu = etatFormulaires.formulaires.find((formulaire) => formulaire.id === etatFormulaires.courant.id);
    if (relu) etatFormulaires.courant.publie = relu.publie;
    if (window.OngletTableauDeBord && window.OngletTableauDeBord.relire) window.OngletTableauDeBord.relire();
    return {
      texte: `« ${ancien} » renommé « ${nouveau} » ; ${resultat.changements} réglage${resultat.changements > 1 ? "s" : ""} mis à jour : ${resultat.endroits.join(", ")}.`,
      type: "ok",
    };
  } catch (erreur) {
    return {
      texte: `Choix renommé, mais les réglages des autres widgets n'ont pas pu être mis à jour (${erreur.message || erreur}) : utilisez « Intitulés à remplacer » sous les choix.`,
      type: "err",
    };
  }
}
// Intitulés cités par les réglages des widgets pour cette colonne mais absents de ses choix (renommés dans Grist, ou
// avant la 2.63.0-alpha.4) : listés sous les choix, chacun remplaçable par un choix actuel
async function dessinerPerimes(bloc) {
  const zone = $("pa-perimes"),
    colonne = etatFormulaires.meta[bloc.colonne];
  if (!zone || !colonne) return;
  let perimes = [];
  try {
    perimes = await Socle.intitulesPerimes(cibleDe(colonne), colonne.opts.choices || []);
  } catch (_) {
    perimes = [];
  }
  if (!zone.isConnected) return; // panneau redessiné entre-temps
  zone.hidden = !perimes.length;
  if (!perimes.length) return;
  const choix = colonne.opts.choices || [];
  zone.innerHTML = `<div class="t">Intitulés à remplacer</div>
    <p class="note" style="margin:0 0 6px">Ces intitulés sont encore cités par des réglages, mais ne sont plus des choix de la colonne : ce qu'ils filtrent ne compte plus rien.</p>
    ${perimes
      .map(
        (
          perime,
          i,
        ) => `<div class="perime" data-i="${i}"><b>« ${esc(perime.valeur)} »</b> <span class="note">(${esc(perime.endroits.join(", "))})</span><br>
      remplacer par <select aria-label="Nouvel intitulé de « ${esc(perime.valeur)} »"><option value="">choisir…</option>${choix.map((texteChoix) => `<option value="${esc(texteChoix)}">${esc(texteChoix)}</option>`).join("")}</select>
      <button type="button" class="secondaire petit">Remplacer</button></div>`,
      )
      .join("")}`;
  zone.querySelectorAll(".perime").forEach((ligne) =>
    ligne.querySelector("button").addEventListener("click", async () => {
      const perime = perimes[+ligne.dataset.i],
        nouveau = ligne.querySelector("select").value;
      if (!nouveau) return message("Choisissez le nouvel intitulé.", "err");
      const compteRendu = await reporterAilleurs(colonne, perime.valeur, nouveau);
      // le formulaire courant a pu changer (conditions) : relu depuis sa ligne
      const relu = etatFormulaires.formulaires.find((formulaire) => formulaire.id === etatFormulaires.courant.id);
      if (relu && relu.brouillon) etatFormulaires.courant.conf = JSON.parse(relu.brouillon);
      dessinerApercu();
      dessinerPanneau();
      if (compteRendu) message(compteRendu.texte, compteRendu.type);
    }),
  );
}
async function changerTypeNombre(bloc, type) {
  const colonne = etatFormulaires.meta[bloc.colonne];
  if (typeBase(colonne.type) === type) return;
  if (
    (bloc._reponses || 0) > 0 &&
    type === "Int" &&
    !confirm("Passer en nombre entier arrondit les valeurs décimales déjà saisies. Continuer ?")
  )
    return;
  try {
    await actions([["ModifyColumn", etatFormulaires.courant.table, colonne.colId, { type }]]);
    await lireMeta();
    etatFormulaires.meta = metaCourante();
    majBloc(bloc);
    dessinerPanneau();
  } catch (erreur) {
    message(`Changement de type refusé : ${erreur.message || erreur}`, "err");
  }
}

/* ---------- condition construite avec des menus ---------- */
function dessinerCondition(bloc) {
  const reglages = bloc.reglages,
    condition = reglages.condition || null,
    element = $("pa-condition");
  const autres = blocs().filter(
    (autreBloc) =>
      autreBloc.genre === "question" &&
      autreBloc.id !== bloc.id &&
      etatFormulaires.meta[autreBloc.colonne] &&
      !(autreBloc.reglages && autreBloc.reglages.tableau),
  );
  const horsForm = Object.values(etatFormulaires.meta)
    .filter(
      (colonne) =>
        !autres.some((autreBloc) => autreBloc.colonne === colonne.colId) &&
        colonne.colId !== bloc.colonne &&
        colonne.colId !== "id",
    )
    .sort((colonneA, colonneB) => colonneA.pos - colonneB.pos);
  const identifiantReference = condition ? (colonneDeRef(condition.ref) || {}).colId : "";
  element.innerHTML = `<div class="condition"><label class="l" for="pc-col">Afficher cette question si</label>
  <select id="pc-col"><option value="">— toujours affichée —</option>
    ${autres.length ? `<optgroup label="Questions du formulaire">${autres.map((autreBloc) => `<option value="${esc(autreBloc.colonne)}"${identifiantReference === autreBloc.colonne ? " selected" : ""}>${esc(libelleQuestion(autreBloc.colonne))}</option>`).join("")}</optgroup>` : ""}
    <optgroup label="Autres colonnes de la table">${horsForm.map((colonne) => `<option value="${esc(colonne.colId)}"${identifiantReference === colonne.colId ? " selected" : ""}>${esc(colonne.libelle)}</option>`).join("")}</optgroup></select>
  <div id="pc-suite"></div></div>`;
  $("pc-col").addEventListener("change", (evenement) => {
    reglages.condition = evenement.target.value ? { ref: evenement.target.value, op: "=", valeurs: [] } : undefined;
    const colonneChoisie = etatFormulaires.meta[evenement.target.value];
    if (colonneChoisie && !["Choice", "ChoiceList", "Bool"].includes(typeBase(colonneChoisie.type)))
      reglages.condition.op = "rempli";
    if (colonneChoisie && typeBase(colonneChoisie.type) === "Bool") reglages.condition.valeurs = ["Oui"];
    majBloc(bloc);
    sauver();
    dessinerCondition(bloc);
  });
  if (!condition || !identifiantReference) return;
  const colonneRef = etatFormulaires.meta[identifiantReference],
    type = typeBase(colonneRef.type);
  const operateurs = ["Choice", "ChoiceList"].includes(type)
    ? [
        ["=", "est l'un de"],
        ["!=", "n'est pas"],
        ["rempli", "est renseigné"],
        ["vide", "est vide"],
      ]
    : type === "Bool"
      ? [["=", "est"]]
      : ["Int", "Numeric"].includes(type)
        ? [
            ["rempli", "est renseigné"],
            ["vide", "est vide"],
            [">", "est supérieur à"],
            [">=", "est au moins"],
            ["<", "est inférieur à"],
            ["<=", "est au plus"],
            ["=", "est égal à"],
            ["!=", "est différent de"],
          ]
        : [
            ["rempli", "est renseigné"],
            ["vide", "est vide"],
            ["=", "est égal à"],
            ["!=", "est différent de"],
          ];
  let valeurs = "";
  if (condition.op !== "rempli" && condition.op !== "vide") {
    if (["Choice", "ChoiceList"].includes(type))
      valeurs = `<div class="valeurs-c">${(colonneRef.opts.choices || []).map((texteChoix) => `<label><input type="checkbox" value="${esc(texteChoix)}"${(condition.valeurs || []).includes(texteChoix) ? " checked" : ""}> ${esc(texteChoix)}</label>`).join("")}</div>`;
    else if (type === "Bool")
      valeurs = `<select id="pc-bool"><option${(condition.valeurs || [])[0] !== "Non" ? " selected" : ""}>Oui</option><option${(condition.valeurs || [])[0] === "Non" ? " selected" : ""}>Non</option></select>`;
    else
      valeurs = `<input type="${["Int", "Numeric"].includes(type) ? "number" : "text"}" id="pc-val" value="${esc((condition.valeurs || []).join(", "))}" placeholder="valeur">`;
  }
  $("pc-suite").innerHTML =
    `<select id="pc-op">${operateurs.map(([valeur, libelle]) => `<option value="${valeur}"${condition.op === valeur ? " selected" : ""}>${libelle}</option>`).join("")}</select>${valeurs}
  ${condition.ref && !blocs().some((autreBloc) => autreBloc.colonne === identifiantReference) ? `<p class="note" style="margin:4px 0 0">Colonne hors formulaire : sa valeur est celle déjà enregistrée (dernière version du signalement).</p>` : ""}`;
  $("pc-op").addEventListener("change", (evenement) => {
    condition.op = evenement.target.value;
    if (condition.op === "rempli" || condition.op === "vide") condition.valeurs = [];
    majBloc(bloc);
    sauver();
    dessinerCondition(bloc);
  });
  $("pc-suite")
    .querySelectorAll(".valeurs-c input")
    .forEach((caseACocher) =>
      caseACocher.addEventListener("change", () => {
        condition.valeurs = [...$("pc-suite").querySelectorAll(".valeurs-c input:checked")].map((i) => i.value);
        majBloc(bloc);
        sauver();
      }),
    );
  if ($("pc-bool"))
    $("pc-bool").addEventListener("change", (evenement) => {
      condition.valeurs = [evenement.target.value];
      majBloc(bloc);
      sauver();
    });
  if ($("pc-val"))
    $("pc-val").addEventListener("input", (evenement) => {
      condition.valeurs = evenement.target.value.split(/\s*,\s*/).filter(Boolean);
      majBloc(bloc);
      sauver();
    });
}

/* ---------- couleur du formulaire selon la réponse ---------- */
function dessinerCouleur(bloc) {
  const reglages = bloc.reglages,
    colonne = etatFormulaires.meta[bloc.colonne],
    type = typeBase(colonne.type),
    element = $("pa-couleur");
  if (type === "Choice" || type === "ChoiceList") {
    element.innerHTML = `<label class="interrupteur">Colorer le formulaire selon la réponse <input type="checkbox" id="pk-choix"${reglages.couleur === "choix" ? " checked" : ""}></label>
    <p class="note" style="margin:0">Couleurs prises dans les choix ci-dessus. Plusieurs réponses : la première dans l'ordre des choix l'emporte.</p>`;
    $("pk-choix").addEventListener("change", (evenement) => {
      reglages.couleur = evenement.target.checked ? "choix" : undefined;
      sauver();
    });
    return;
  }
  const regles = Array.isArray(reglages.couleur) ? reglages.couleur : [];
  const operateursCouleur =
    type === "Bool"
      ? [
          ["Oui", "si Oui"],
          ["Non", "si Non"],
        ]
      : type === "Date" || type === "DateTime"
        ? [
            ["renseigné", "si renseignée"],
            ["vide", "si vide"],
          ]
        : [
            [">", "au-delà de"],
            [">=", "à partir de"],
            ["<", "en dessous de"],
            ["<=", "jusqu'à"],
            ["=", "égal à"],
          ];
  const decoupe = (cle) => {
    const correspondance = String(cle).match(/^(>=|<=|>|<|=)?\s*(.*)$/);
    return type === "Bool" || type === "Date" || type === "DateTime"
      ? [cle, ""]
      : [correspondance[1] || "=", correspondance[2]];
  };
  element.innerHTML =
    regles
      .map((regle, i) => {
        const [operateur, valeur] = decoupe(regle.cle);
        const hex = COULEURS[normaliser(regle.couleur)] || regle.couleur;
        return `<div class="choix-edit" data-i="${i}"><select class="pk-op" style="width:auto;margin:0">${operateursCouleur.map(([symbole, libelle]) => `<option value="${symbole}"${symbole === operateur ? " selected" : ""}>${libelle}</option>`).join("")}</select>
    ${type === "Bool" || type === "Date" || type === "DateTime" ? "" : `<input type="number" class="pk-val" value="${esc(valeur)}" style="width:80px;margin:0">`}
    <input type="color" class="pk-coul" value="${/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#ce0500"}" aria-label="Couleur"><button type="button" class="icone pk-suppr" aria-label="Supprimer">✕</button></div>`;
      })
      .join("") +
    `<button type="button" class="ajout-lien" id="pk-ajout">+ Ajouter ${type === "Bool" || type === "Date" || type === "DateTime" ? "une couleur" : "un seuil"}</button>
   <p class="note" style="margin:4px 0 0">La première règle qui s'applique l'emporte.</p>`;
  const relire = () => {
    reglages.couleur = [...element.querySelectorAll(".choix-edit")]
      .map((ligne) => {
        const operateur = ligne.querySelector(".pk-op").value,
          valeur = ligne.querySelector(".pk-val") ? ligne.querySelector(".pk-val").value : "";
        const cle =
          type === "Bool" || type === "Date" || type === "DateTime"
            ? operateur
            : operateur === "="
              ? valeur
              : `${operateur}${valeur}`;
        return { cle, couleur: ligne.querySelector(".pk-coul").value };
      })
      .filter((regle) => regle.cle !== "" && regle.cle !== ">" && regle.cle !== "<");
    if (!reglages.couleur.length) reglages.couleur = undefined;
    sauver();
  };
  element.querySelectorAll("select, input").forEach((champ) => champ.addEventListener("change", relire));
  element.querySelectorAll(".pk-suppr").forEach((bouton) =>
    bouton.addEventListener("click", () => {
      bouton.closest(".choix-edit").remove();
      relire();
      dessinerCouleur(bloc);
    }),
  );
  $("pk-ajout").addEventListener("click", () => {
    reglages.couleur = [
      ...regles,
      {
        cle: type === "Bool" ? "Oui" : type === "Date" || type === "DateTime" ? "renseigné" : ">0",
        couleur: "#ce0500",
      },
    ];
    sauver();
    dessinerCouleur(bloc);
  });
}
