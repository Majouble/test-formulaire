/* =====================================================================
   Administration v2 — onglet « Établissements » : accès des établissements par lien personnel (link key)
   ---------------------------------------------------------------------
   Principe (Grist) : chaque établissement du référentiel a une clé secrète (colonne UUID, formule
   d'initialisation UUID()) et un lien (colonne Lien : SELF_HYPERLINK(page=…, LinkKey_Etab=$UUID)).
   Le lien ouvre la page des établissements avec le paramètre ?Etab_=<clé> ; l'attribut utilisateur « Etab »
   (onglet Accès) retrouve la ligne du référentiel dont la clé est celle du lien, et les règles ne laissent voir
   que cet établissement et ses signalements (sans visas ni auteur). Le widget de saisie passe alors de lui-même
   en mode établissement (une seule ligne visible, clé illisible).
   Mise en place : clés et liens, page des établissements, règles (onglet Accès), partage public du document.
   Publipostage : sélection d'établissements, message, fichier CSV pour la fusion (Outlook / Word, n8n…).
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;
  const { cle: CLE, lien: LIEN } = repartition.LIEN;
  const MAX_LIGNES = 200;
  const MESSAGE_DEFAUT = {
    objet: "Signalement concernant {nom} : accès à votre formulaire",
    corps:
      "Bonjour,\n\nUn espace de suivi des signalements a été ouvert pour {nom} ({uai}). Il vous permet de signaler un événement, puis de consulter, compléter et suivre vos signalements :\n\n{lien}\n\nCe lien est propre à votre établissement : merci de ne pas le diffuser en dehors de l'équipe de direction.\n\nCordialement,",
  };

  let config, general, meta, formulaires, groupes, pages, attributs, racine;
  let choix = 0; // groupe (référentiel) affiché dans le publipostage
  let donnees = null; // { table, t, ref, roles } du groupe choisi
  let filtre = { crit: {}, recherche: "", avecMail: true, sansCle: false };
  let message = null;

  /* ---------- Lecture ---------- */
  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    meta = await Socle.lireMeta();
    formulaires = await repartition.lireFormulairesPublies(general);
    groupes = repartition.groupesLiens(meta, config, general, formulaires);
    pages = (await repartition.lirePagesEtab()) || [];
    // formule du lien d'avant la 2.0.3 (sans « page seule ») : mise à jour d'office
    const anciennes = groupes.filter(
      (groupe) =>
        groupe.lien &&
        memeFormule(
          groupe.formuleLien,
          repartition.ancienneFormuleLien(groupe.attribut, pageDe(groupe) ? pageDe(groupe).viewRef : null),
        ),
    );
    if (anciennes.length)
      try {
        await Donnees.ecrire(
          anciennes.map((groupe) => ["ModifyColumn", groupe.table, LIEN, { formula: formuleAttendue(groupe) }]),
        );
        meta = await Socle.lireMeta();
        groupes = repartition.groupesLiens(meta, config, general, formulaires);
      } catch (_) {
        /* droits insuffisants : proposé dans l'étape « Formule du lien » */
      }
    attributs = await lireAttributs();
    if (await repartition.majSchemaPublic(meta, config, general, formulaires)) config = await Socle.lireConfig(); // copie des colonnes pour les liens
    message = { ...MESSAGE_DEFAUT, ...((config && config.valeurs.liens && config.valeurs.liens.message) || {}) };
    if (choix >= groupes.length) choix = 0;
    await chargerDonnees();
  }
  // attributs utilisateur en place (null : règles illisibles)
  async function lireAttributs() {
    try {
      const regles = await Donnees.lire("_grist_ACLRules");
      return (regles.id || [])
        .map((_, i) => {
          try {
            return regles.userAttributes[i] ? JSON.parse(regles.userAttributes[i]) : null;
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean);
    } catch (_) {
      return null;
    }
  }
  async function chargerDonnees() {
    const groupe = groupes[choix];
    if (!groupe) {
      donnees = null;
      return;
    }
    try {
      const tableDonnees = await Donnees.lire(groupe.table);
      const referentiel = await repartition.lireReferentiel({ ...general, referentiel: groupe.table }, config);
      const roles = referentiel.roles || {};
      const colonneDuRole = (role, defaut) => roles[role] || (tableDonnees[defaut] ? defaut : null);
      donnees = {
        table: groupe.table,
        t: tableDonnees,
        ref: referentiel,
        cols: {
          nom: colonneDuRole("Nom", "Nom"),
          uai: colonneDuRole("UAI", "UAI"),
          commune: colonneDuRole("Commune", "Commune"),
          mail: colonneDuRole("Mail", "Mail"),
        },
      };
      donnees.valeurs = valeursColonnes(groupe.table, tableDonnees);
    } catch (erreur) {
      donnees = { table: groupe.table, erreur: erreur.message || String(erreur) };
    }
  }
  // Valeurs de chaque colonne texte ou liste de choix du référentiel, sans plafond : { colId: [{ v, n }] }
  const valeursCellule = (contenu) =>
    (Array.isArray(contenu) ? (contenu[0] === "L" ? contenu.slice(1) : contenu) : [contenu])
      .map((texte) => (texte == null ? "" : String(texte).trim()))
      .filter(Boolean);
  function valeursColonnes(table, tableDonnees) {
    const out = {},
      colonnes = (meta[table] && meta[table].colonnes) || {};
    for (const colonne of Object.values(colonnes)) {
      if (
        !/^(Text|Choice|ChoiceList|Any)$/.test(String(colonne.type).split(":")[0]) ||
        !tableDonnees[colonne.colId] ||
        /^(lat|lon|lng)/i.test(colonne.colId)
      )
        continue;
      const compte = new Map();
      tableDonnees[colonne.colId].forEach((cellule) =>
        valeursCellule(cellule).forEach((texte) => compte.set(texte, (compte.get(texte) || 0) + 1)),
      );
      if (colonne.type === "Any" && [...compte.keys()].some((texte) => texte.length > 120)) continue; // formules au texte long
      out[colonne.colId] = [...compte.entries()]
        .map(([texte, nombre]) => ({ v: texte, n: nombre }))
        .sort((entreeA, entreeB) => entreeA.v.localeCompare(entreeB.v, "fr", { numeric: true }));
    }
    return out;
  }
  const libelleColonne = (identifiantColonne) => {
    const role = Object.entries(donnees.ref.roles || {}).find(([, colonneRole]) => colonneRole === identifiantColonne);
    const colonneMeta = meta[donnees.table] && meta[donnees.table].colonnes[identifiantColonne];
    return role
      ? repartition.libelleCritere(donnees.ref, identifiantColonne)
      : (colonneMeta && colonneMeta.label) || identifiantColonne;
  };
  const pageDe = (groupe) => pages.find((page) => page.referentiel === groupe.table) || null;
  const formuleAttendue = (groupe) =>
    repartition.formuleLien(groupe.attribut, pageDe(groupe) ? pageDe(groupe).viewRef : null);
  const memeFormule = (formuleA, formuleB) =>
    String(formuleA || "").replace(/\s+/g, "") === String(formuleB || "").replace(/\s+/g, "");
  const attributEnPlace = (groupe) =>
    (attributs || []).some(
      (attribut) =>
        attribut.name === groupe.attribut &&
        attribut.tableId === groupe.table &&
        attribut.lookupColId === CLE &&
        attribut.charId === `LinkKey.${groupe.attribut}`,
    );
  const lisible = (contenu) =>
    contenu !== null && contenu !== undefined && contenu !== "" && !(Array.isArray(contenu) && contenu[0] === "C"); // ["C"] : valeur censurée

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (!groupes.length) {
      racine.innerHTML = `<div class="bandeau info">Aucun formulaire d'établissement publié : publiez d'abord le formulaire (onglet Formulaires). Les liens ouvrent la page de ce formulaire, limitée à l'établissement.</div>`;
      return;
    }
    racine.innerHTML = `${groupes.map((groupe, k) => carteMiseEnPlace(groupe, k)).join("")}${cartePublipostage()}`;
    lier();
  }

  function carteMiseEnPlace(groupe, k) {
    const page = pageDe(groupe),
      tableDonnees = donnees && donnees.table === groupe.table && donnees.t ? donnees.t : null;
    const sansCle =
      tableDonnees && groupe.cle
        ? tableDonnees.id.filter((_, i) => !lisible((tableDonnees[CLE] || [])[i])).length
        : null;
    const formuleOk = groupe.lien && memeFormule(groupe.formuleLien, formuleAttendue(groupe));
    const etape = (
      fait,
      titre,
      detail,
      bouton,
    ) => `<li class="li-etape"><span class="pastille ${fait ? "ok" : "manque"}">${fait ? "fait" : "à faire"}</span>
      <div><strong>${titre}</strong>${detail ? `<div class="detail">${detail}</div>` : ""}${bouton && !fait ? `<div class="boutons" style="margin-top:6px">${bouton}</div>` : ""}</div></li>`;
    const forms = groupe.formulaires;
    const choixForm =
      forms.length > 1
        ? `<select id="li-form-${k}">${forms.map((formulaire) => `<option value="${esc(formulaire.nom)}">${esc(formulaire.nom)}</option>`).join("")}</select>`
        : "";
    return `<section class="carte"><h2>Mise en place — ${esc(groupe.table)}${groupes.length > 1 ? ` (lien « ${esc(groupe.attribut)}_ »)` : ""}</h2>
      <p class="aide">Formulaire${forms.length > 1 ? "s" : ""} : ${forms.map((formulaire) => `<strong>${esc(formulaire.nom)}</strong>`).join(", ")}. Chaque établissement de la table ${esc(groupe.table)} reçoit une clé secrète et un lien qui n'ouvre que ses propres signalements.</p>
      <ol class="li-etapes">
        ${etape(
          !!(groupe.cle && groupe.lien),
          "1. Clés et liens dans le référentiel",
          groupe.cle && groupe.lien
            ? `Colonnes ${esc(groupe.table)}.${CLE} (clé, créée pour chaque nouvel établissement) et ${esc(groupe.table)}.${LIEN} (adresse du lien).`
            : `Ajoute ${!groupe.cle ? `${esc(groupe.table)}.${CLE} (clé secrète tirée au hasard pour chaque établissement, puis pour chaque nouvel établissement)` : ""}${!groupe.cle && !groupe.lien ? " et " : ""}${!groupe.lien ? `${esc(groupe.table)}.${LIEN} (formule qui compose le lien)` : ""}.`,
          `<button class="primaire" data-act="colonnes" data-g="${k}">Ajouter ${[!groupe.cle && CLE, !groupe.lien && LIEN].filter(Boolean).join(" et ")}</button>`,
        )}
        ${
          groupe.cle && sansCle
            ? etape(
                false,
                `${sansCle} établissement(s) sans clé`,
                "Établissements ajoutés avant la colonne ou importés avec une clé vide : sans clé, pas de lien.",
                `<button class="primaire" data-act="cles" data-g="${k}">Générer les clés manquantes</button>`,
              )
            : ""
        }
        ${etape(
          !!page,
          "2. Page des établissements",
          page
            ? `Page « ${esc(page.page)} » (n° ${page.viewRef}), formulaire « ${esc(page.formulaire)} ». Elle ne montre rien aux personnes sans lien ; avec un lien, seul l'établissement concerné.`
            : "Page avec le widget de saisie, ouverte par les liens. Sans lien, elle ne montre rien ; les pages de l'équipe ne sont pas modifiées.",
          `${choixForm}<button class="primaire" data-act="page" data-g="${k}">Créer la page des établissements</button>`,
        )}
        ${
          groupe.lien
            ? etape(
                formuleOk,
                "3. Lien vers cette page",
                formuleOk
                  ? `Formule <code>${esc(groupe.formuleLien)}</code>.`
                  : `Formule actuelle <code>${esc(groupe.formuleLien || "—")}</code> ; attendue <code>${esc(formuleAttendue(groupe))}</code>.`,
                `<button class="primaire" data-act="formule" data-g="${k}">Mettre à jour la formule</button>`,
              )
            : ""
        }
        ${etape(
          attributs !== null && attributEnPlace(groupe),
          "4. Règles d'accès",
          attributs === null
            ? "Règles illisibles : seul un propriétaire du document peut les appliquer (onglet Accès)."
            : attributEnPlace(groupe)
              ? `Attribut utilisateur « ${esc(groupe.attribut)} » en place (clé du lien → ligne de ${esc(groupe.table)}). Après toute modification des formulaires, réappliquez les règles dans l'onglet Accès.`
              : "Onglet Accès, « Appliquer les règles » : elles ajoutent l'attribut « " +
                esc(groupe.attribut) +
                " » et limitent chaque lien à son établissement (signalements sans visas, référentiel réduit à sa ligne, clé illisible).",
          `<button class="secondaire" data-act="onglet-acces">Ouvrir l'onglet Accès</button>`,
        )}
        <li class="li-etape"><span class="pastille reco">dans Grist</span><div><strong>5. Partage public du document</strong>
          <div class="detail">Une fois les règles appliquées et vérifiées : bouton « Partager » de Grist, « Accès public » en <strong>Éditeur</strong>. Les personnes sans lien ni place dans l'équipe ne voient alors aucune donnée ; avec un lien, seulement leur établissement.
          Avant d'ouvrir ce partage, testez un lien avec un compte qui n'est ni propriétaire ni dans l'équipe (un propriétaire voit tout, même avec un lien).</div></div></li>
      </ol>
      <span class="statut" id="li-statut-${k}" role="status"></span></section>`;
  }

  // Lignes du référentiel retenues par le filtre
  function lignesFiltrees() {
    if (!donnees || !donnees.t) return [];
    const { t: tableDonnees, cols: colonnes } = donnees,
      recherche = Socle.normaliser(filtre.recherche);
    const crit = Object.entries(filtre.crit).filter(([, choisies]) => choisies && choisies.size);
    return tableDonnees.id
      .map((id, i) => i)
      .filter((i) => {
        if (filtre.avecMail && colonnes.mail && !String(tableDonnees[colonnes.mail][i] || "").trim()) return false;
        if (filtre.sansCle && lisible((tableDonnees[CLE] || [])[i])) return false;
        for (const [identifiantColonne, valeursChoisies] of crit)
          if (
            !valeursCellule(tableDonnees[identifiantColonne] ? tableDonnees[identifiantColonne][i] : null).some(
              (texte) => valeursChoisies.has(texte),
            )
          )
            return false;
        if (recherche) {
          const texteLigne = Socle.normaliser(
            [colonnes.nom, colonnes.uai, colonnes.commune]
              .filter(Boolean)
              .map((identifiantColonne) => tableDonnees[identifiantColonne][i])
              .join(" "),
          );
          if (!recherche.split(/\s+/).every((mot) => texteLigne.includes(mot))) return false;
        }
        return true;
      });
  }
  // Filtres du publipostage : colonnes du référentiel aux valeurs peu nombreuses (au plus 200), hors références,
  // clé, lien et adresse. Par défaut : académie, département, circonscription, type, public / privé, nature ;
  // la liste choisie est gardée dans la clé « liens » de Config (filtres).
  const ROLES_FILTRES = [
    "Academie",
    "Departement",
    "Nom_circonscription",
    "Type",
    "Statut_public_prive",
    "Libelle_nature",
  ];
  const MAX_PUCES = 30;
  function filtresDisponibles() {
    const { cols: colonnes } = donnees,
      exclues = new Set([CLE, LIEN, colonnes.mail, colonnes.nom, colonnes.uai].filter(Boolean));
    return Object.keys(donnees.valeurs || {}).filter((identifiantColonne) => !exclues.has(identifiantColonne));
  }
  function filtresAffiches() {
    const dispo = filtresDisponibles(),
      enr = config && config.valeurs.liens && config.valeurs.liens.filtres;
    if (Array.isArray(enr)) return enr.filter((identifiantColonne) => dispo.includes(identifiantColonne));
    const roles = donnees.ref.roles || {};
    const parDefaut = [
      ...ROLES_FILTRES.map((role) => roles[role] || (dispo.includes(role) ? role : null)),
      ...repartition.criteres(donnees.ref, config),
    ].filter((identifiantColonne) => identifiantColonne && dispo.includes(identifiantColonne));
    return [...new Set(parDefaut)];
  }
  async function enregistrerFiltres(liste) {
    try {
      await Socle.ecrireConfig("liens", { ...((config && config.valeurs.liens) || {}), filtres: liste });
      config = await Socle.lireConfig();
    } catch (_) {
      /* droits insuffisants : réglage non gardé */
    }
  }
  const valeur = (identifiantColonne, i) =>
    identifiantColonne && donnees.t[identifiantColonne] ? String(donnees.t[identifiantColonne][i] ?? "") : "";
  const lienDe = (i) => (donnees.t[LIEN] && lisible(donnees.t[LIEN][i]) ? String(donnees.t[LIEN][i]) : "");
  const remplir = (modele, i) =>
    String(modele || "").replace(/\{(nom|uai|commune|lien|situation)\}/g, (_, k) =>
      k === "lien" ? lienDe(i) : k === "situation" ? general.situation || "" : valeur(donnees.cols[k], i),
    );

  function cartePublipostage() {
    const selecteurGroupe =
      groupes.length > 1
        ? `<label class="champ"><span>Référentiel</span><select id="li-groupe">${groupes.map((groupeCandidat, k) => `<option value="${k}"${k === choix ? " selected" : ""}>${esc(groupeCandidat.table)}</option>`).join("")}</select></label>`
        : "";
    if (!donnees || donnees.erreur)
      return `<section class="carte"><h2>Publipostage</h2>${selecteurGroupe}<p class="avert">${esc(donnees ? `Table ${donnees.table} illisible : ${donnees.erreur}` : "Référentiel illisible.")}</p></section>`;
    const groupe = groupes[choix];
    if (!groupe.cle || !groupe.lien)
      return `<section class="carte"><h2>Publipostage</h2>${selecteurGroupe}<p class="vide">Ajoutez d'abord les clés et les liens (étape 1 ci-dessus).</p></section>`;
    const { ref: referentiel, cols: colonnes } = donnees;
    const criteres = filtresAffiches(),
      ajoutables = filtresDisponibles().filter((identifiantColonne) => !criteres.includes(identifiantColonne));
    const lignes = lignesFiltrees(),
      total = donnees.t.id.length;
    const sansLien = lignes.filter((i) => !lienDe(i)).length;
    // un filtre par colonne : boutons si peu de valeurs, sinon liste déroulante et valeurs choisies
    const puces = (identifiantColonne) => {
      const valeurs = donnees.valeurs[identifiantColonne] || [],
        pris = filtre.crit[identifiantColonne] || new Set();
      const bouton = (entree) =>
        `<button type="button" class="puce-ps${pris.has(entree.v) ? " on" : ""}" data-crit="${esc(identifiantColonne)}" data-val="${esc(entree.v)}">${esc(entree.v)} <small>${entree.n}</small></button>`;
      // au-delà de 30 valeurs : saisie avec suggestions (on tape quelques lettres), valeurs choisies en boutons
      const corps = !valeurs.length
        ? `<span class="vide">colonne vide${identifiantColonne === "Nom_circonscription" ? " : relancez l'import de l'annuaire (onglet Référentiel) pour la remplir" : ""}</span>`
        : valeurs.length <= MAX_PUCES
          ? valeurs.map(bouton).join("")
          : `${valeurs
              .filter((entree) => pris.has(entree.v))
              .map(bouton)
              .join(
                "",
              )}<input type="text" list="li-dl-${esc(identifiantColonne)}" data-crit-saisie="${esc(identifiantColonne)}" placeholder="${pris.size ? "Ajouter une valeur…" : `Taper pour choisir parmi ${valeurs.length} valeurs…`}">
          <datalist id="li-dl-${esc(identifiantColonne)}">${valeurs
            .filter((entree) => !pris.has(entree.v))
            .map((entree) => `<option value="${esc(entree.v)}">${entree.n} établissement(s)</option>`)
            .join("")}</datalist>`;
      return `<div class="li-crit"><span class="li-crit-nom">${esc(libelleColonne(identifiantColonne))}</span><div class="puces-ps">${corps}</div>
        <button type="button" class="lien-btn li-retirer" data-retirer-filtre="${esc(identifiantColonne)}" title="Retirer ce filtre">×</button></div>`;
    };
    const apercu = lignes
      .slice(0, MAX_LIGNES)
      .map((i) => {
        const mail = valeur(colonnes.mail, i),
          lien = lienDe(i);
        const href =
          mail && lien
            ? `mailto:${encodeURIComponent(mail)}?subject=${encodeURIComponent(remplir(message.objet, i))}&body=${encodeURIComponent(remplir(message.corps, i))}`
            : "";
        return `<tr><td><strong>${esc(valeur(colonnes.nom, i))}</strong></td><td>${esc(valeur(colonnes.uai, i))}</td><td>${esc(valeur(colonnes.commune, i))}</td><td>${mail ? esc(mail) : `<span class="pastille manque">sans adresse</span>`}</td>
        <td>${lien ? `<span class="pastille ok">lien</span>` : `<span class="pastille manque">sans clé</span>`}</td>
        <td class="li-actions">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener" title="Ouvrir le message dans la messagerie">✉</a>` : ""}
          ${lien ? `<button type="button" class="lien-btn" data-copier="${i}" title="Copier le lien">Copier</button>` : ""}
          <button type="button" class="lien-btn" data-revoquer="${donnees.t.id[i]}" title="Nouvelle clé : l'ancien lien ne fonctionne plus">Nouvelle clé</button></td></tr>`;
      })
      .join("");
    return `<section class="carte"><h2>Publipostage</h2>
      <p class="aide">Choisissez les établissements, ajustez le message, puis téléchargez le fichier CSV pour une fusion de courriels (Word et Outlook, ou un flux n8n) : une ligne par établissement, avec son adresse, son lien et le message déjà rempli. Pour quelques envois, ✉ ouvre le message dans votre messagerie.</p>
      ${selecteurGroupe}
      ${criteres.map(puces).join("")}
      ${
        groupe.table === general.referentiel &&
        meta[groupe.table] &&
        !meta[groupe.table].colonnes.Nom_circonscription &&
        !(referentiel.roles || {}).Nom_circonscription
          ? `<div class="li-crit"><span class="li-crit-nom">Circonscription</span><span class="vide">colonne Nom_circonscription absente du référentiel : relancez l'import de l'annuaire (onglet Référentiel), qui la crée et la remplit.</span></div>`
          : ""
      }
      ${
        ajoutables.length
          ? `<div class="li-crit"><span class="li-crit-nom"></span><select id="li-ajout-filtre"><option value="">+ Ajouter un filtre…</option>${ajoutables.map((identifiantColonne) => `<option value="${esc(identifiantColonne)}">${esc(libelleColonne(identifiantColonne))}</option>`).join("")}</select>
        ${(config.valeurs.liens || {}).filtres ? `<button type="button" class="lien-btn" id="li-filtres-defaut">Filtres par défaut</button>` : ""}</div>`
          : ""
      }
      <div class="li-filtres">
        <input type="text" id="li-recherche" placeholder="Nom, UAI ou commune" value="${esc(filtre.recherche)}">
        ${colonnes.mail ? `<label><input type="checkbox" id="li-avec-mail"${filtre.avecMail ? " checked" : ""}> Avec une adresse seulement</label>` : ""}
        <label><input type="checkbox" id="li-sans-cle"${filtre.sansCle ? " checked" : ""}> Sans clé seulement</label>
        ${Object.values(filtre.crit).some((choisies) => choisies && choisies.size) || filtre.recherche ? `<button type="button" class="lien-btn" id="li-effacer">Effacer les filtres</button>` : ""}
      </div>
      <p><strong>${lignes.length}</strong> établissement(s) retenu(s) sur ${total}${sansLien ? ` — <span class="pastille manque">${sansLien} sans lien</span> (clé manquante, ou lien pas encore calculé par Grist)` : ""}.</p>
      <details class="li-message"${message.objet !== MESSAGE_DEFAUT.objet || message.corps !== MESSAGE_DEFAUT.corps ? " open" : ""}><summary><strong>Message</strong> <small>(repères : {nom}, {uai}, {commune}, {lien}, {situation})</small></summary>
        <label class="champ"><span>Objet</span><input type="text" id="li-objet" value="${esc(message.objet)}"></label>
        <label class="champ"><span>Texte</span><textarea id="li-corps" rows="9">${esc(message.corps)}</textarea></label>
        <div class="boutons"><button class="secondaire" id="li-msg-enregistrer">Enregistrer le message</button><button class="secondaire" id="li-msg-defaut">Message par défaut</button><span class="statut" id="li-msg-statut"></span></div>
      </details>
      <div class="boutons">
        <button class="primaire" id="li-csv"${lignes.length ? "" : " disabled"}>Télécharger le fichier CSV (${lignes.length})</button>
        <button class="secondaire" id="li-csv-voir"${lignes.length ? "" : " disabled"}>Afficher pour copier</button>
        ${window.OngletCampagnes ? `<button class="secondaire" id="li-campagne"${lignes.length ? "" : " disabled"} title="Solliciter ces établissements et suivre leurs réponses (carte « Campagnes » ci-dessous)">Lancer une campagne sur cette sélection (${lignes.length})…</button>` : ""}
        <span class="statut" id="li-statut" role="status"></span>
      </div>
      <textarea id="li-sortie" rows="6" readonly hidden></textarea>
      <div id="li-confirmation" class="ac-confirmation" hidden></div>
      ${
        lignes.length
          ? `<table class="eq-table li-table"><thead><tr><th>Établissement</th><th>UAI</th><th>Commune</th><th>Adresse</th><th>Lien</th><th></th></tr></thead><tbody>${apercu}</tbody></table>
        ${lignes.length > MAX_LIGNES ? `<p class="aide">${MAX_LIGNES} premiers affichés ; le fichier CSV contient les ${lignes.length}.</p>` : ""}`
          : `<p class="vide">Aucun établissement ne correspond.</p>`
      }
    </section>`;
  }

  /* ---------- Fichier CSV ---------- */
  function csv() {
    const proteger = (contenu) => {
      const texte = String(contenu ?? "");
      return /[";\n\r]/.test(texte) ? `"${texte.replace(/"/g, '""')}"` : texte;
    };
    const { cols: colonnes } = donnees;
    const lignes = lignesFiltrees().filter((i) => lienDe(i));
    const entete = ["UAI", "Nom", "Commune", "Mail", "Lien", "Objet", "Message"];
    const corps = lignes.map((i) =>
      [
        valeur(colonnes.uai, i),
        valeur(colonnes.nom, i),
        valeur(colonnes.commune, i),
        valeur(colonnes.mail, i),
        lienDe(i),
        remplir(message.objet, i),
        remplir(message.corps, i),
      ]
        .map(proteger)
        .join(";"),
    );
    return { texte: "﻿" + [entete.join(";"), ...corps].join("\r\n") + "\r\n", n: lignes.length };
  }
  function telecharger() {
    const { texte, n: nombre } = csv();
    if (!nombre) {
      dire("li-statut", "Aucun établissement retenu n'a de lien.", true);
      return;
    }
    const ancre = document.createElement("a");
    ancre.href = URL.createObjectURL(new Blob([texte], { type: "text/csv;charset=utf-8" }));
    ancre.download = `liens-etablissements-${Outils.dates.aujourdhui()}.csv`;
    document.body.appendChild(ancre);
    ancre.click();
    setTimeout(() => {
      URL.revokeObjectURL(ancre.href);
      ancre.remove();
    }, 1500);
    dire(
      "li-statut",
      `${nombre} établissement(s) dans le fichier. Si le téléchargement ne démarre pas, utilisez « Afficher pour copier ».`,
    );
  }

  /* ---------- Écritures ---------- */
  const dire = (id, texte, erreur) => {
    const statut = $(id);
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  const uuid = () =>
    window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (caractere) => {
          const hasard = crypto.getRandomValues(new Uint8Array(1))[0] % 16;
          return (caractere === "x" ? hasard : (hasard & 3) | 8).toString(16);
        });
  async function ajouterColonnes(k) {
    const groupe = groupes[k];
    try {
      if (!groupe.cle) {
        // formule UUID() calculée pour chaque ligne, puis convertie en données : elle reste formule d'initialisation (nouveaux établissements)
        await Donnees.ecrire([
          ["AddColumn", groupe.table, CLE, { type: "Text", isFormula: true, formula: "UUID()", label: CLE }],
        ]);
        await Donnees.ecrire([["ModifyColumn", groupe.table, CLE, { isFormula: false, formula: "UUID()" }]]);
      }
      if (!groupe.lien)
        await Donnees.ecrire([
          [
            "AddColumn",
            groupe.table,
            LIEN,
            { type: "Text", isFormula: true, formula: formuleAttendue(groupe), label: LIEN },
          ],
        ]);
      await recharger();
      dire(`li-statut-${k}`, "Colonnes ajoutées.");
    } catch (erreur) {
      dire(`li-statut-${k}`, `Ajout refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function genererCles(k) {
    const groupe = groupes[k];
    try {
      const tableDonnees = await Donnees.lire(groupe.table),
        ids = tableDonnees.id.filter((_, i) => !lisible((tableDonnees[CLE] || [])[i]));
      for (let j = 0; j < ids.length; j += 500) {
        const lot = ids.slice(j, j + 500);
        await Donnees.ecrire([["BulkUpdateRecord", groupe.table, lot, { [CLE]: lot.map(uuid) }]]);
      }
      await recharger();
      dire(`li-statut-${k}`, `${ids.length} clé(s) générée(s).`);
    } catch (erreur) {
      dire(`li-statut-${k}`, `Écriture refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function creerPage(k) {
    const groupe = groupes[k],
      selecteurFormulaire = $(`li-form-${k}`),
      formulaire =
        groupe.formulaires.find(
          (candidat) => candidat.nom === (selecteurFormulaire ? selecteurFormulaire.value : groupe.formulaires[0].nom),
        ) || groupe.formulaires[0];
    try {
      const tablesGrist = await Donnees.lire("_grist_Tables"),
        tref = tablesGrist.id[tablesGrist.tableId.indexOf(formulaire.table)];
      const resultat = await Donnees.ecrire([["CreateViewSection", tref, 0, "custom", null, null]]);
      const vueCreee = (resultat && resultat.retValues && resultat.retValues[0]) || {};
      if (!vueCreee.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
      const sections = await Donnees.lire("_grist_Views_section"),
        i = sections.id.indexOf(vueCreee.sectionRef);
      const { o: options, cv: vuePerso } = repartition.optionsVue(i >= 0 ? sections.options[i] : "");
      let url;
      try {
        url = new URL("../saisie/", location.href).href;
      } catch (_) {
        url = "https://majouble.github.io/test-formulaire/v2/saisie/";
      }
      const nom =
        groupes.length > 1 || groupe.formulaires.length > 1
          ? `Signalement — ${formulaire.nom}`
          : "Signalement — établissements";
      options.customView = JSON.stringify({
        ...vuePerso,
        mode: "url",
        url,
        access: "full",
        widgetOptions: { ...(vuePerso.widgetOptions || {}), formulaire: formulaire.nom, etablissements: groupe.table },
      });
      const actions = [
        ["UpdateRecord", "_grist_Views_section", vueCreee.sectionRef, { options: JSON.stringify(options), title: nom }],
        ["UpdateRecord", "_grist_Views", vueCreee.viewRef, { name: nom }],
      ];
      // le lien vise cette page
      if (groupe.lien)
        actions.push([
          "ModifyColumn",
          groupe.table,
          LIEN,
          { formula: repartition.formuleLien(groupe.attribut, vueCreee.viewRef) },
        ]);
      await Donnees.ecrire(actions);
      await recharger();
      dire(`li-statut-${k}`, `Page « ${nom} » créée${groupe.lien ? " ; les liens l'ouvrent désormais" : ""}.`);
    } catch (erreur) {
      dire(`li-statut-${k}`, `Création refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  async function majFormule(k) {
    const groupe = groupes[k];
    try {
      await Donnees.ecrire([["ModifyColumn", groupe.table, LIEN, { formula: formuleAttendue(groupe) }]]);
      await recharger();
      dire(`li-statut-${k}`, "Formule mise à jour.");
    } catch (erreur) {
      dire(`li-statut-${k}`, `Modification refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  function revoquer(id) {
    const i = donnees.t.id.indexOf(id),
      nom = valeur(donnees.cols.nom, i) || `ligne ${id}`;
    const zone = $("li-confirmation");
    zone.hidden = false;
    zone.innerHTML = `<p>Donner une nouvelle clé à « ${esc(nom)} » ? Son lien actuel cessera de fonctionner : il faudra lui envoyer le nouveau.</p>
      <div class="boutons"><button class="primaire" id="li-oui">Oui, nouvelle clé</button><button class="secondaire" id="li-non">Annuler</button></div>`;
    zone.scrollIntoView({ block: "nearest" });
    $("li-non").addEventListener("click", () => {
      zone.hidden = true;
    });
    $("li-oui").addEventListener("click", async () => {
      try {
        await Donnees.ecrire([["UpdateRecord", donnees.table, id, { [CLE]: uuid() }]]);
        await recharger();
        dire("li-statut", `Nouvelle clé pour « ${nom} ».`);
      } catch (erreur) {
        dire("li-statut", `Écriture refusée par Grist (${erreur.message || erreur}).`, true);
      }
    });
  }
  async function enregistrerMessage() {
    try {
      await Socle.ecrireConfig("liens", { ...((config && config.valeurs.liens) || {}), message });
      config = await Socle.lireConfig();
      dire("li-msg-statut", "Message enregistré (repris par le bouton ✉ des pages de saisie).");
    } catch (erreur) {
      dire("li-msg-statut", `Enregistrement refusé (${erreur.message || erreur}).`, true);
    }
  }

  /* ---------- Événements ---------- */
  function lier() {
    racine.querySelectorAll("[data-act]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const k = Number(bouton.dataset.g),
          action = bouton.dataset.act;
        bouton.disabled = true;
        const fin = () => {
          bouton.disabled = false;
        };
        if (action === "colonnes") ajouterColonnes(k).finally(fin);
        else if (action === "cles") genererCles(k).finally(fin);
        else if (action === "page") creerPage(k).finally(fin);
        else if (action === "formule") majFormule(k).finally(fin);
        else if (action === "onglet-acces") {
          fin();
          const boutonAcces = document.querySelector('nav button[data-onglet="acces"]');
          if (boutonAcces) boutonAcces.click();
        }
      }),
    );
    if ($("li-groupe"))
      $("li-groupe").addEventListener("change", async (evenement) => {
        choix = Number(evenement.target.value);
        filtre.crit = {};
        await chargerDonnees();
        dessiner();
      });
    racine.querySelectorAll("[data-crit]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const identifiantColonne = bouton.dataset.crit,
          texte = bouton.dataset.val,
          ensemble = filtre.crit[identifiantColonne] || (filtre.crit[identifiantColonne] = new Set());
        if (ensemble.has(texte)) ensemble.delete(texte);
        else ensemble.add(texte);
        dessiner();
      }),
    );
    racine.querySelectorAll("[data-crit-saisie]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const identifiantColonne = inp.dataset.critSaisie,
          entree = (donnees.valeurs[identifiantColonne] || []).find(
            (candidate) => Socle.normaliser(candidate.v) === Socle.normaliser(inp.value),
          );
        if (!entree) {
          inp.value = "";
          inp.placeholder = "Valeur inconnue : choisissez dans la liste";
          return;
        }
        (filtre.crit[identifiantColonne] || (filtre.crit[identifiantColonne] = new Set())).add(entree.v);
        dessiner();
        const champ = racine.querySelector(`[data-crit-saisie="${CSS.escape(identifiantColonne)}"]`);
        if (champ) champ.focus();
      }),
    );
    racine.querySelectorAll("[data-retirer-filtre]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const identifiantColonne = bouton.dataset.retirerFiltre;
        delete filtre.crit[identifiantColonne];
        await enregistrerFiltres(filtresAffiches().filter((autre) => autre !== identifiantColonne));
        dessiner();
      }),
    );
    if ($("li-ajout-filtre"))
      $("li-ajout-filtre").addEventListener("change", async (evenement) => {
        if (!evenement.target.value) return;
        await enregistrerFiltres([...filtresAffiches(), evenement.target.value]);
        dessiner();
      });
    if ($("li-filtres-defaut"))
      $("li-filtres-defaut").addEventListener("click", async () => {
        const reglagesLiens = { ...((config && config.valeurs.liens) || {}) };
        delete reglagesLiens.filtres;
        try {
          await Socle.ecrireConfig("liens", reglagesLiens);
          config = await Socle.lireConfig();
        } catch (_) {
          /* droits insuffisants */
        }
        dessiner();
      });
    const champRecherche = $("li-recherche");
    if (champRecherche)
      champRecherche.addEventListener("input", () => {
        filtre.recherche = champRecherche.value;
        clearTimeout(lier.t);
        lier.t = setTimeout(() => {
          const position = champRecherche.selectionStart;
          dessiner();
          const champ = $("li-recherche");
          champ.focus();
          champ.setSelectionRange(position, position);
        }, 250);
      });
    if ($("li-avec-mail"))
      $("li-avec-mail").addEventListener("change", (evenement) => {
        filtre.avecMail = evenement.target.checked;
        dessiner();
      });
    if ($("li-sans-cle"))
      $("li-sans-cle").addEventListener("change", (evenement) => {
        filtre.sansCle = evenement.target.checked;
        dessiner();
      });
    if ($("li-effacer"))
      $("li-effacer").addEventListener("click", () => {
        filtre.crit = {};
        filtre.recherche = "";
        dessiner();
      });
    if ($("li-objet"))
      $("li-objet").addEventListener("input", (evenement) => {
        message.objet = evenement.target.value;
      });
    if ($("li-corps"))
      $("li-corps").addEventListener("input", (evenement) => {
        message.corps = evenement.target.value;
      });
    if ($("li-msg-enregistrer")) $("li-msg-enregistrer").addEventListener("click", enregistrerMessage);
    if ($("li-msg-defaut"))
      $("li-msg-defaut").addEventListener("click", () => {
        message = { ...MESSAGE_DEFAUT };
        $("li-objet").value = message.objet;
        $("li-corps").value = message.corps;
      });
    if ($("li-csv")) $("li-csv").addEventListener("click", telecharger);
    // Campagne (2.41) : la sélection du publipostage devient la cible d'une campagne suivie dans la carte « Campagnes »
    if ($("li-campagne"))
      $("li-campagne").addEventListener("click", () => window.OngletCampagnes.preparer(selection()));
    if ($("li-csv-voir"))
      $("li-csv-voir").addEventListener("click", () => {
        const sortie = $("li-sortie"),
          { texte, n: nombre } = csv();
        sortie.value = texte.replace(/^\uFEFF/, "");
        sortie.hidden = false;
        sortie.select();
        dire("li-statut", `${nombre} ligne(s) : copiez le texte dans un fichier .csv.`);
      });
    racine.querySelectorAll("[data-copier]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const lien = lienDe(Number(bouton.dataset.copier));
        try {
          await navigator.clipboard.writeText(lien);
          bouton.textContent = "Copié";
        } catch (_) {
          const sortie = $("li-sortie");
          sortie.hidden = false;
          sortie.value = lien;
          sortie.select();
        }
      }),
    );
    racine
      .querySelectorAll("[data-revoquer]")
      .forEach((bouton) => bouton.addEventListener("click", () => revoquer(Number(bouton.dataset.revoquer))));
  }

  // Sélection en cours du publipostage : critères et message, pour une campagne
  function selection() {
    const groupe = groupes[choix];
    return {
      referentiel: groupe ? groupe.table : "",
      crit: Object.fromEntries(
        Object.entries(filtre.crit)
          .filter(([, choisies]) => choisies && choisies.size)
          .map(([identifiantColonne, choisies]) => [identifiantColonne, [...choisies]]),
      ),
      libelles: Object.fromEntries(
        Object.keys(filtre.crit).map((identifiantColonne) => [
          identifiantColonne,
          donnees && donnees.ref ? libelleColonne(identifiantColonne) : identifiantColonne,
        ]),
      ),
      recherche: filtre.recherche || "",
      avecMail: !!filtre.avecMail,
      n: lignesFiltrees().length,
      message: { ...message },
    };
  }
  async function recharger() {
    await charger();
    dessiner();
  }
  async function afficher() {
    racine = $("liens-contenu") || $("liens");
    racine.innerHTML = `<div class="bandeau info">Lecture du référentiel…</div>`;
    try {
      await charger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    dessiner();
  }
  window.OngletLiens = { afficher };
})();
