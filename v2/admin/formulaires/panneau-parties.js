/* PRISME — administration, onglet « Formulaires » : formulaires/panneau-parties.js
   Panneau de réglages d'un bloc : partie (dont la partie réservée aux services), titre, texte, colonnes communes,
   décor, mise à jour d'un bloc et nombre de réponses.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, formulaire-courant, colonnes-roles, apercu,
   mode-test, panneau-question, panneau-parties, panneau-sous-colonnes, sites-esr, tableaux, gestion, description,
   saisie-etablissement, demarrage. Les fichiers partagent leurs noms (scripts classiques, sans import) : au
   chargement, un fichier ne fait que définir ;
   demarrage.js branche les événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : optionsParties, ajouterPartie, ajouterPartieReservee, panneauPartieReservee, panneauPartie,
       panneauCommun, panneauDecor, majBloc, compterReponses.
   Utilise :
     fondations : $, ECHELONS_RESERVES, PARTIES_DEFAUT, PARTIE_RESERVEE, ROLES, copie, esc, estVideValeur,
       etatFormulaires, lisible, message,
     donnees : lireValeursColonne, modifierColonne,
     formulaire-courant : blocs, majEtat, parties, sauver,
     colonnes-roles : metaCourante,
     apercu : blocHtml, choisir, deplacer, dessinerApercu, etapeEtablissement, ouvrirMenu, retirerBloc,
     panneau-question : dessinerChoix, dessinerPanneau,
     gestion : analyserReferentiel, appliquerReferentiel,
     description : panneauDescription,
     saisie-etablissement : groupesEtablissementHtml, lierEtablissement, saisieEffective, tableEtablissements.
   Modifie etatFormulaires : choisi, colonnesEtablissementTest, etablissementTest, etablissementsTest, meta. */
const optionsParties = (partieChoisie) =>
  parties()
    .map(
      (partie) =>
        `<option value="${esc(partie.id)}"${(partieChoisie || "q") === partie.id ? " selected" : ""}>${esc(partie.nom)}${partie.role === "q" ? "" : partie.role === "r" ? " (réservé)" : " (visa)"}</option>`,
    )
    .join("");
function ajouterPartie() {
  const nom = prompt("Nom de la nouvelle partie :", "Nouvelle partie");
  if (!nom || !nom.trim()) return;
  const listeParties =
    etatFormulaires.courant.conf.parties || (etatFormulaires.courant.conf.parties = copie(PARTIES_DEFAUT));
  const nouvellePartie = { id: "p" + Date.now().toString(36), nom: nom.trim(), role: "q", titre: true };
  const dernierIndexQuestion = listeParties.map((partie) => partie.role).lastIndexOf("q");
  listeParties.splice(dernierIndexQuestion + 1, 0, nouvellePartie);
  etatFormulaires.choisi = `partie:${nouvellePartie.id}`;
  sauver();
  dessinerApercu();
  dessinerPanneau();
}
// Partie réservée aux services : une seule par formulaire, placée après les visas
function ajouterPartieReservee() {
  const listeParties =
    etatFormulaires.courant.conf.parties || (etatFormulaires.courant.conf.parties = copie(PARTIES_DEFAUT));
  if (listeParties.some((partie) => partie.role === "r")) return;
  listeParties.push(copie(PARTIE_RESERVEE));
  etatFormulaires.choisi = "partie:r";
  sauver();
  dessinerApercu();
  dessinerPanneau();
}
function panneauPartieReservee(partie) {
  const panneau = $("panneau"),
    nombreBlocs = blocs().filter((bloc) => (bloc.section || "q") === partie.id).length,
    echelons = Array.isArray(partie.echelons) ? partie.echelons : [];
  panneau.innerHTML = `<h2>Partie : ${esc(partie.nom)}</h2><p class="sous">${esc(ROLES.r)} · ${nombreBlocs} bloc${nombreBlocs > 1 ? "s" : ""}</p>
  <label class="l" for="pp-nom">Nom</label><input type="text" id="pp-nom" value="${esc(partie.nom)}">
  <p class="note">Questions que seuls les services renseignent, dans l'onglet « Compléments » du widget de saisie. L'établissement ne les voit jamais, ni dans son formulaire ni dans Grist (règles d'accès).
    Les réponses portent sur la dernière version du dossier et sont reprises dans les versions suivantes, y compris quand l'établissement publie un suivi.</p>
  <div class="groupe"><div class="t">Qui les renseigne</div>
    ${ECHELONS_RESERVES.map(([cle, libelle]) => `<label class="interrupteur">${esc(libelle)} <input type="checkbox" data-echelon="${cle}"${echelons.includes(cle) ? " checked" : ""}></label>`).join("")}
    <p class="note" style="margin:6px 0 0">Échelon et périmètre des agents : onglet Validation (viseurs). Les propriétaires et les agents mobilisés au planning peuvent toujours les renseigner.</p></div>
  <div class="pied-panneau">${nombreBlocs ? `<span class="note">Pour supprimer la partie, retirez d'abord ses questions (ou déplacez-les).</span>` : `<button type="button" class="danger" id="pp-suppr">Supprimer la partie</button>`}</div>`;
  $("pp-nom").addEventListener("input", (evenement) => {
    partie.nom = evenement.target.value;
    panneau.querySelector("h2").textContent = `Partie : ${partie.nom}`;
    const entete = document.querySelector(`[data-partie="${partie.id}"]`);
    if (entete) entete.firstChild.textContent = partie.nom + " ";
    sauver();
  });
  panneau.querySelectorAll("[data-echelon]").forEach((caseEchelon) =>
    caseEchelon.addEventListener("change", () => {
      partie.echelons = ECHELONS_RESERVES.map(([cle]) => cle).filter(
        (cle) => panneau.querySelector(`[data-echelon="${cle}"]`).checked,
      );
      sauver();
    }),
  );
  if ($("pp-suppr"))
    $("pp-suppr").addEventListener("click", () => {
      etatFormulaires.courant.conf.parties = etatFormulaires.courant.conf.parties.filter(
        (autrePartie) => autrePartie !== partie,
      );
      etatFormulaires.choisi = null;
      sauver();
      dessinerApercu();
      dessinerPanneau();
    });
}
function panneauPartie(partie) {
  if (partie.role === "r") return panneauPartieReservee(partie);
  const panneau = $("panneau"),
    partiesQuestions = parties().filter((autrePartie) => autrePartie.role === "q"),
    k = partiesQuestions.indexOf(partie);
  const nombreBlocs = blocs().filter((bloc) => (bloc.section || "q") === partie.id).length;
  panneau.innerHTML = `<h2>Partie : ${esc(partie.nom)}</h2><p class="sous">${esc(ROLES[partie.role])} · ${nombreBlocs} bloc${nombreBlocs > 1 ? "s" : ""}</p>
  <label class="l" for="pp-nom">Nom</label><input type="text" id="pp-nom" value="${esc(partie.nom)}">
  ${
    partie.role === "q"
      ? `<label class="interrupteur">Afficher le nom en titre dans le formulaire <input type="checkbox" id="pp-titre"${partie.titre ? " checked" : ""}></label>
    <div style="display:flex;gap:8px;margin-top:8px"><button type="button" class="secondaire petit" id="pp-haut"${k <= 0 ? " disabled" : ""}>↑ Monter</button><button type="button" class="secondaire petit" id="pp-bas"${k >= partiesQuestions.length - 1 ? " disabled" : ""}>↓ Descendre</button></div>`
      : `<p class="note">Ce nom remplace « ${partie.role === "vd" ? "Échelon départemental" : "Échelon académique"} » dans l'onglet Visas du widget de saisie. Les questions de cette partie ne sont visibles que des échelons concernés.</p>`
  }
  <div class="pied-panneau">${partie.role === "q" && partiesQuestions.length > 1 ? `<button type="button" class="danger" id="pp-suppr">Supprimer la partie…</button>` : "<span></span>"}</div>`;
  $("pp-nom").addEventListener("input", (evenement) => {
    partie.nom = evenement.target.value;
    panneau.querySelector("h2").textContent = `Partie : ${partie.nom}`;
    const entete = document.querySelector(`[data-partie="${partie.id}"]`);
    if (entete) entete.firstChild.textContent = partie.nom + " ";
    sauver();
  });
  const caseTitre = $("pp-titre");
  if (caseTitre)
    caseTitre.addEventListener("change", (evenement) => {
      partie.titre = evenement.target.checked;
      sauver();
      dessinerApercu();
    });
  const bouger = (decalage) => {
    const listeParties = etatFormulaires.courant.conf.parties,
      i = listeParties.indexOf(partie),
      cible = listeParties.indexOf(partiesQuestions[k + decalage]);
    [listeParties[i], listeParties[cible]] = [listeParties[cible], listeParties[i]];
    sauver();
    dessinerApercu();
    dessinerPanneau();
  };
  if ($("pp-haut")) $("pp-haut").addEventListener("click", () => bouger(-1));
  if ($("pp-bas")) $("pp-bas").addEventListener("click", () => bouger(1));
  if ($("pp-suppr"))
    $("pp-suppr").addEventListener("click", () => {
      const partieDestination = partiesQuestions[k === 0 ? 1 : k - 1];
      if (
        nombreBlocs &&
        !confirm(
          `Supprimer la partie « ${partie.nom} » ? Ses ${nombreBlocs} bloc(s) rejoindront la partie « ${partieDestination.nom} ».`,
        )
      )
        return;
      blocs().forEach((bloc) => {
        if ((bloc.section || "q") === partie.id) bloc.section = partieDestination.id;
      });
      etatFormulaires.courant.conf.parties = etatFormulaires.courant.conf.parties.filter(
        (autrePartie) => autrePartie !== partie,
      );
      etatFormulaires.choisi = null;
      sauver();
      dessinerApercu();
      dessinerPanneau();
    });
}
function panneauCommun(colId) {
  const panneau = $("panneau"),
    colonne = etatFormulaires.meta[colId];
  if (colId === "Description") return panneauDescription();
  const textes = {
    Site: "Site, campus ou bâtiment concerné, en saisie libre et facultative. Il est repris dans l'en-tête de la description automatique et dans le repérage des doublons (même établissement, même site, même date des faits).",
    Etablissement: `Recherche de l'établissement par son nom ou son UAI (${etatFormulaires.courant.type === "etablissement" && saisieEffective().annuaires.length ? "référentiel du document, puis annuaires en ligne cochés ci-dessous" : "référentiel du document"}), complétion automatique de ses informations, mail et lien d'accès. Le premier enregistrement crée le signalement ; les suivants en créent des mises à jour (versions).`,
    Date_faits:
      "Jour des faits signalés, aujourd'hui par défaut. Sert au classement des versions, au décompte des jours de mobilisation et au point de situation.",
    Description:
      "Rédigée automatiquement à partir des réponses ; son format se règle en cliquant sur la description de l'aperçu, et pour chaque question dans « Données et diffusion ».",
    Qualification: "Qualification du signalement, obligatoire. Ses choix et leurs couleurs se règlent ici.",
  };
  panneau.innerHTML = `<h2>${esc(colonne ? colonne.libelle : colId)}</h2><p class="sous">Champ commun du questionnaire établissement · colonne ${esc(colId)}</p><p class="note">${esc(textes[colId] || "")}</p>
  ${
    colId === "Qualification" && colonne
      ? `<div class="groupe"><div class="t">Choix proposés</div><div id="pa-choix"></div><button type="button" class="ajout-lien" id="pa-ajout-choix">+ Ajouter un choix</button><div id="pa-perimes" class="perimes" hidden></div></div>
    <div class="groupe"><div class="t">Couleur du formulaire</div><label class="interrupteur">Colorer le formulaire selon la qualification <input type="checkbox" id="pq-couleur"${/\[\s*couleurs?\b/i.test(colonne.description) ? " checked" : ""}></label>
    <p class="note" style="margin:0">Enregistré tout de suite dans la colonne (repère [couleur]). Donnez une couleur à chaque choix ci-dessus (carré de couleur).</p></div>`
      : ""
  }
  ${
    colId === "Etablissement"
      ? `<div class="groupe"><div class="t">Référentiel</div><p class="note" style="margin:0 0 8px">Table <b>${esc(tableEtablissements() || "?")}</b> (référence de la colonne Etablissement).</p>
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:4px"><select id="pc-ref" aria-label="Autre référentiel" style="margin:0">${etatFormulaires.tables
      .filter(
        (identifiantTable) =>
          identifiantTable !== etatFormulaires.courant.table && identifiantTable !== etatFormulaires.tableFormulaires,
      )
      .map(
        (identifiantTable) =>
          `<option value="${esc(identifiantTable)}"${identifiantTable === tableEtablissements() ? " selected" : ""}>${esc(identifiantTable)}</option>`,
      )
      .join("")}</select>
      <button type="button" class="secondaire petit" id="pc-ref-ok">Changer</button></div><p class="note" id="pc-ref-info" style="margin:0 0 8px"></p>
    ${tableEtablissements() ? `<button type="button" class="secondaire petit" id="pc-ajout-etab">+ Afficher une donnée de la fiche…</button><p class="note" style="margin:6px 0 0">Effectif, région académique, tutelle… : affichée en lecture seule dès que l'établissement est choisi, et reprise dans la description si besoin.</p>` : ""}</div>
    ${groupesEtablissementHtml()}`
      : ""
  }`;
  if (colId === "Etablissement") lierEtablissement(panneau);
  if ($("pc-ref")) {
    const majInfo = async () => {
      const tableChoisie = $("pc-ref").value,
        i = $("pc-ref-info");
      if (tableChoisie === tableEtablissements()) {
        i.textContent = "";
        $("pc-ref-ok").disabled = true;
        return;
      }
      i.textContent = "Vérification…";
      const analyse = await analyserReferentiel(etatFormulaires.courant.table, tableChoisie);
      if ($("pc-ref").value !== tableChoisie) return;
      i.textContent = analyse.erreur || analyse.texte;
      i.classList.toggle("avert", !!analyse.erreur);
      $("pc-ref-ok").disabled = !!analyse.erreur;
    };
    $("pc-ref-ok").disabled = true;
    $("pc-ref").addEventListener("change", majInfo);
    $("pc-ref-ok").addEventListener("click", async () => {
      const analyse = await analyserReferentiel(etatFormulaires.courant.table, $("pc-ref").value);
      if (analyse.erreur) {
        $("pc-ref-info").textContent = analyse.erreur;
        return;
      }
      if (!confirm(`Rattacher le formulaire au référentiel « ${$("pc-ref").value} » ?\n${analyse.texte}`)) return;
      try {
        await appliquerReferentiel(etatFormulaires.courant.table, analyse);
        etatFormulaires.meta = metaCourante();
        etatFormulaires.etablissementsTest = null;
        etatFormulaires.etablissementTest = null;
        etatFormulaires.colonnesEtablissementTest = {};
        dessinerApercu();
        dessinerPanneau();
        message(`Référentiel des établissements : ${analyse.cible}.`, "ok");
      } catch (erreur) {
        message(`Changement refusé : ${erreur.message || erreur}`, "err");
      }
    });
  }
  if ($("pc-ajout-etab"))
    $("pc-ajout-etab").addEventListener("click", () => {
      const partieQuestions = parties().find((partie) => partie.role === "q"),
        premier = blocs().findIndex((bloc) => (bloc.section || "q") === partieQuestions.id);
      const ancre =
        document.querySelector(`[data-section-feuille="${partieQuestions.id}"] [data-ajout]`) || $("pc-ajout-etab");
      ouvrirMenu(partieQuestions.id, premier < 0 ? blocs().length : premier, ancre);
      etapeEtablissement();
    });
  if (colId === "Qualification" && colonne) {
    dessinerChoix({ id: "commun:Qualification", genre: "commun", colonne: "Qualification" });
    $("pq-couleur").addEventListener("change", async (evenement) => {
      const sans = colonne.description.replace(/\[\s*couleurs?\b[^\]]*\]\s*/gi, "").trim();
      try {
        await modifierColonne(etatFormulaires.courant.table, etatFormulaires.meta.Qualification.colId, {
          description: evenement.target.checked ? `[couleur] ${sans}`.trim() : sans,
        });
        etatFormulaires.meta = metaCourante();
      } catch (erreur) {
        message(`Réglage refusé : ${erreur.message || erreur}`, "err");
      }
    });
  }
}
function panneauDecor(bloc) {
  const panneau = $("panneau");
  panneau.innerHTML = `<h2>${bloc.genre === "titre" ? "Titre de section" : "Texte d'information"}</h2><p class="sous">Bloc d'affichage, sans colonne ni réponse.</p>
  <label class="l" for="pd-texte">${bloc.genre === "titre" ? "Titre" : "Texte"}</label>
  ${bloc.genre === "titre" ? `<input type="text" id="pd-texte" value="${esc(bloc.texte || "")}">` : `<textarea id="pd-texte" style="min-height:110px">${esc(bloc.texte || "")}</textarea>`}
  <label class="l" for="pd-section">Partie du formulaire</label>
  <select id="pd-section">${optionsParties(bloc.section)}</select>
  <div class="pied-panneau"><button type="button" class="danger" id="pd-retirer">Retirer du formulaire</button></div>`;
  $("pd-texte").addEventListener("input", (evenement) => {
    bloc.texte = evenement.target.value;
    majBloc(bloc);
    sauver();
  });
  $("pd-section").addEventListener("change", (evenement) => {
    deplacer(bloc.id, blocs().length, evenement.target.value);
    choisir(bloc.id);
  });
  $("pd-retirer").addEventListener("click", () => retirerBloc(bloc));
}
function majBloc(bloc) {
  // redessine un seul bloc de l'aperçu (sans perdre la saisie du panneau)
  const element = document.querySelector(`[data-bloc="${bloc.id}"]`);
  if (!element) return;
  const conteneur = document.createElement("div");
  conteneur.innerHTML = blocHtml(bloc);
  element.replaceWith(conteneur.firstElementChild);
  majEtat();
}
async function compterReponses(bloc) {
  const element = $("pa-nb-rep");
  if (!element) return;
  try {
    const nombre = (await lireValeursColonne(etatFormulaires.courant.table, bloc.colonne)).filter(
      (valeur) => lisible(valeur) && !estVideValeur(valeur),
    ).length;
    if (!$("pa-nb-rep")) return;
    element.textContent = `${nombre} réponse${nombre > 1 ? "s" : ""} enregistrée${nombre > 1 ? "s" : ""}`;
    const boutonSupprimer = $("pa-supprimer");
    if (boutonSupprimer) {
      boutonSupprimer.disabled = nombre > 0;
      boutonSupprimer.title =
        nombre > 0
          ? "La colonne contient des réponses : elle ne peut pas être supprimée d'ici"
          : "Supprimer définitivement la colonne vide";
    }
    bloc._reponses = nombre;
  } catch (_) {
    element.textContent = "réponses non lisibles";
  }
}
