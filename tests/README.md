# Tests des widgets du socle v2

Scénarios Playwright qui ouvrent les widgets (`v2/…`) dans Chromium avec un **faux Grist en mémoire** (`mock.js`, `fakeapi.js`, `mock-saisie.js`) et des documents d'essai (`donnees/`). Ils affichent ce qu'ils observent (comptes, textes, contenus écrits dans le document) et enregistrent des captures dans `sorties/`. Aucune donnée réelle : les documents d'essai sont fictifs.

## Lancer

```sh
cd tests
npm install
npx playwright install chromium     # ou : CHROMIUM=/chemin/vers/chromium
node verifier.js                    # toute la suite, comparée aux journaux de référence
node verifier.js saisie-segpa pieces-jointes   # quelques scénarios
```

## Non-régression : `verifier.js`

Chaque scénario affiche ce qu'il observe : textes affichés, comptes, contenus écrits dans le document. `verifier.js` lance la suite, retire de ces journaux ce qui change d'une exécution à l'autre (heures, dates, horodatages, identifiants aléatoires, durées) et les compare aux journaux de référence de `references/`. Un scénario est en **échec** s'il produit une erreur de page ou s'arrête, en **écart** si ce qu'il observe diffère de la référence : c'est un changement de comportement, voulu ou non.

Quand un changement est voulu, on vérifie l'écart puis on enregistre la nouvelle référence : `node verifier.js --maj saisie-segpa`. Le commit montre alors, dans `references/`, exactement ce qui a changé à l'écran ou dans le document.

`secours-mode-veille` enchaîne des étapes chronométrées qui se chevauchent : son déroulé varie d'une exécution à l'autre. Ses écarts sont affichés (« instable ») sans compter comme échec ; il est à réécrire avec des attentes explicites.

Les scénarios qui ouvrent un serveur local (ports 87xx) passent l'un après l'autre ; les autres en parallèle (`PARALLELE=4` par défaut). Les scénarios du planning (`planning-mobilisation-groupee`, `planning-vue-grille`, `equipe-et-planning-fonctions`, `equipe-filtres-memorises`) figent la date au 21/10/2026, semaine du planning d'essai.

## Fuseaux horaires : `fuseaux.js`

PRISME affiche toutes les dates et heures à l'heure de Paris, quel que soit le fuseau du poste. `fuseaux.js` lance chaque scénario deux fois en même temps, le navigateur réglé à l'heure de Paris puis à celle d'un autre fuseau (La Réunion par défaut, `FUSEAU=America/Cayenne` pour la Guyane), et vérifie que les deux journaux sont identiques, heures et dates comprises. Le scénario lui-même (Node) reste à l'heure de Paris, pour que les données d'essai soient les mêmes (`fuseau-navigateur.js`, préchargé). Les scénarios à serveur local passent l'un après l'autre : leurs heures peuvent différer d'une minute.

`lancer.sh` reste disponible : il lance la suite sans comparaison et ne signale que les erreurs de page.

Les scénarios de l'atlas (`atlas-…`) exportent un zip ; pour vérifier le rendu QGIS : `QT_QPA_PLATFORM=offscreen python3.12 qgis/rendu.py <dossier>/atlas.qgs page.png Versailles` (PyQGIS 3.34). `qgis/poids_pdf.py` mesure le poids du PDF selon la résolution ; `PYTHON=python3.12 sh qgis/refaire_modele.sh` reconstruit le modèle QGIS intégré (python3.12 : l'interpréteur qui a PyQGIS).

## Suite actuelle

Un fichier `nom.spec.js` par scénario, nommé d'après ce qu'il vérifie ; son journal de référence est `references/nom.txt`. Un scénario peut reprendre le document d'essai d'un autre (`require('./sites-esr-reprise-dernier-etat.spec')`).

| Scénario | Ce qu'il vérifie |
|---|---|
| `atlas-export` | Export « Atlas QGIS » du widget de cartographie |
| `atlas-export-colonnes-renommees` | Export « Atlas QGIS » du widget de cartographie |
| `atlas-export-jours-mobilisation` | Export « Atlas QGIS » du widget de cartographie |
| `atlas-export-derniere-version` | Export « Atlas QGIS » du widget de cartographie |
| `atlas-profils` | 2.1 : profils d'atlas (Config), tableau libre, regroupement, modèle QGIS déposé |
| `planning-mobilisation-groupee` | Planning : mobilisation de plusieurs agents d'un coup (recherche + cases à cocher), lignes repliées |
| `atlas-profils-regroupement-par-jour` | 2.1 : profils d'atlas (Config), tableau libre, regroupement, modèle QGIS déposé |
| `installation-colonnes-de-suivi` | Installation : colonnes Etat_plus_grave et Nb_jours_mobilisation proposées et créées |
| `planning-vue-grille` | Planning : vue Grille (saisie clavier, bloc, champ, coller Excel, enregistrement) |
| `equipe-et-planning-fonctions` | Équipe et fonction habituelle des agents : liste (filtre, tri, modification en ligne, import), planning (filtre, tri, groupes, Espace) |
| `equipe-filtres-memorises` | Filtres mémorisés de l'équipe et de la grille du planning : « sans équipe » après rechargement, filtre périmé oublié, « Effacer les filtres » |
| `atlas-etablissements-sous-table` | Atlas : établissements cités dans une sous-table (référence au référentiel) : points propres, pages, encarts, étiquettes |
| `a-verifier-anomalies` | Onglet « À vérifier » : sections (SEGPA), doublons, établissements, qualifications, saisies d'essai |
| `saisie-segpa` | Saisie : SEGPA choisie à la création → alerte et bascule sur le collège |
| `saisie-diagnostic` | Saisie : bouton ⚙ Diagnostic (activité, colonnes et référentiel utilisés, questions conditionnelles), sans réglage modifiable |
| `saisie-previsionnel` | Saisie : bandeau vert « Prévisionnel » (dossier saisi avant le jour de ses faits, avec ou sans mise à jour depuis ; date des faits à venir pendant la saisie) |
| `question-tableau-historisee` | Question tableau historisée : une copie des lignes par version, mouvements Ajout / Modification / Inchangée / Retrait |
| `installation-historiser-sous-table` | Installation : étape « Historiser la sous-table » puis colonnes créées |
| `sites-esr-reprise-dernier-etat` | Formulaire par site (ESR) : reprise du dernier état connu de chaque site, qualification déduite en bas, contrôle de cohérence |
| `admin-rapprochement-sites` | Admin : rapprochement des sites saisis (Référentiel), modèle de formulaire « Enseignement supérieur par site » |
| `admin-changer-modele-formulaire` | Admin : changer le modèle d'un formulaire existant (standard ↔ enseignement supérieur par site) |
| `admin-formulaire-creer` | Admin › Formulaires : création d'un formulaire (boîte « Nouveau », nouvelle table, référentiel), liste, aperçu initial, table Formulaires et colonnes créées |
| `admin-formulaire-questions` | Admin › Formulaires : ajout de questions de tous types, libellé / obligatoire / choix / minimum-maximum, titre et texte, déplacement (boutons, Alt+flèches), condition d'affichage |
| `admin-formulaire-mode-test` | Admin › Formulaires : mode « ▶ Tester », questions conditionnelles qui apparaissent / disparaissent, choix et texte contenant une virgule |
| `admin-formulaire-publier` | Admin › Formulaires : publication (état, colonne Publie, Publie_le, libellé reporté dans la colonne), puis brouillon modifié depuis la publication |
| `admin-formulaire-dupliquer` | Admin › Formulaires : duplication (même table, brouillon copié avec nouveaux identifiants, rien de publié, copie indépendante) |
| `extractions-fusion-prefixe-date` | Extractions (2.53) : colonnes fusionnées avec « Préfixer chaque valeur par sa date » — chaque entrée porte sa date : texte sur plusieurs lignes (entrées séparées par une ligne vide), choix multiples (valeur de la ligne datée), lig (ancien `run121` de main) |
| `menu-deroulant` | Menu déroulant (2.54, commun/menu-deroulant.js) : les champs à valeurs proposées ont une flèche ▾ et une vraie liste (plus le menu natif du navigateur, peu visible) — valeur d'un filtre de colonne des Extractions (plusieurs valeur (ancien `run122` de main) |
| `extractions-filtres-comptage-seuil` | Extractions (2.55) : filtres de colonnes avec comptage et seuil — « Description contient blocage, nombre de jours ≥ 3 », « somme de Blessés ≥ 5 » sur toutes les versions ou sur la dernière version de chaque dossier (réglage par fi (ancien `run123` de main) |
| `sites-file-verification` | Widget « Référentiel des sites », onglet « File de vérification » : filtres, acceptation en lot (composante interne, ligne retirée avec report des références, position), valeur choisie (Modifier), siège choisi dans le bandeau, fai (ancien `run124` de main) |
| `version-publiee-rechargement` | 2.60 : version publiée — pages appelant leurs scripts avec ?v=<version>, version.json à jour ; une page plus ancienne que la version publiée se recharge une fois avec ?v=<version> (servie en http, comme sur GitHub Pages) (ancien `run125` de main) |
| `sites-file-verification-acceptation-masse` | 2.61 : File de vérification, acceptation en masse — tous les points applicables du filtre, toutes pages confondues, écrits par lots de 150 avec l'avancement (ancien `run126` de main) |
| `fiche-configuration-depart` | 2.62 : widget Fiche établissement — configuration de départ tirée du socle, fiche réglée sur plusieurs tables (réponses, faits établissement reliés par l'UAI, bâti relié par référence, badge de liste), repère « nouveau » depuis le (ancien `run127` de main) |
| `fiche-filtres` | 2.62 : Fiche établissement — filtres. Filtres rapides (colonnes du référentiel et badges, liste à cocher avec décomptes), filtres avancés du moteur des Extractions sur les lignes d'une tuile (condition, comptage, combinaison OU),  (ancien `run128` de main) |
| `fiche-badges-valeur` | 2.62 : Fiche établissement — badges affichant une valeur (« Label CVL : Niv 3 ») et filtre rapide sur ces valeurs ; modèles de sélection (enregistrés pour le document dans Config, clé « fiche », ou pour la page sans table Config), (ancien `run129` de main) |
| `fiche-impression-synthese` | 2.62 : Fiche établissement — impression « synthèse en page 1, détail ensuite » (comme la maquette) : toutes les tuiles en synthèse sur la première page A4, le détail des tuiles qui en ont sur les pages suivantes (diffusion restrei (ancien `run130` de main) |
| `fiche-ventilation-colonnes` | 2.62 : Fiche établissement — ventilation par colonnes (une ligne par établissement, une colonne par thème : consultation lycéenne Moyens / Climat scolaire / Parcoursup), synthèse « total des colonnes comparées », légende {principa (ancien `run131` de main) |
| `partenaires-acces` | 2.62 : partenaires (consultation des fiches établissement par lien) — onglet Accès : création de la table Partenaires (clé UUID, lien vers la page des partenaires en « page seule »), tables ouvertes (clé « partenaires » de Config, (ancien `run132` de main) |
| `fiche-page-partenaires` | 2.62 : Fiche établissement sur une page des partenaires — propriétaire : choix de la fiche réglée (page = modèle de départ, ou ligne d'un partenaire), filtres enregistrés dans la ligne du partenaire ; partenaire ouvert par son lie (ancien `run133` de main) |
| `fiche-modeles-partenaires` | 2.62 : Fiche établissement, modèles sur la page des partenaires — modèles du document (ligne « fiche » de Config, lisible des partenaires) proposés au partenaire, non supprimables ; modèle par défaut appliqué à l'ouverture (celui  (ancien `run134` de main) |
| `fiche-lecture-sql` | 2.62 : Fiche établissement — lecture des tables par l'API SQL de Grist (jeton d'accès), mêmes fiches qu'avec fetchTable ; Points_situation lue pour sa seule colonne Horodatage ; SQL refusée (lien sans accès complet) : retour à fet (ancien `run136` de main) |
| `fiche-couleur-badge-valeurs-speciales` | 2.62 : Fiche etablissement - couleur de badge sur une valeur avec guillemets, virgule, double espace et retour a la ligne (valeur recopiee sans le retour a la ligne par le champ texte) ; regle sans valeur correspondante signalee. (ancien `run137` de main) |
| `fiche-partenaire-affichage-seul` | 2.62 : Fiche établissement, lien de partenaire en affichage seul (case Lecture_seule de sa ligne) : ni réglages, ni enregistrement de modèle ou de modèle par défaut, filtres appliqués sans écriture ; modèles proposés toujours appl (ancien `run138` de main) |
| `partenaires-perimetre-academique-reference` | 2.62 : partenaires, périmètre académique quand la colonne Academie des tables est une référence (vers Academies) : colonne « Academies » des partenaires créée en liste de références vers la même table, nom affiché ; périmètre déjà (ancien `run139` de main) |
| `fiche-partenaires-modeles-communs` | 2.62 : Fiche établissement, page des partenaires — les modèles communs et le modèle par défaut préparés par le propriétaire sont rangés dans Config (ligne « fiche ») : le partenaire les voit même quand Grist n'a pas gardé les opti (ancien `run140` de main) |
| `services-elements-reserves` | 2.62.0-alpha.33 : éléments réservés aux services (partie de rôle « r » du formulaire). Administration : ajout de la partie, réglage des échelons, publication (formule de reprise posée sur les colonnes réservées) ; onglet Accès (mo (ancien `run141` de main) |
| `services-donnees-structurelles` | 2.62.0-alpha.34 : données structurelles demandées aux services. Administration › Référentiel, carte « Données demandées aux services » : colonnes proposées (celles de l'annuaire grisées), ajout d'une colonne, droits de l'établisse (ancien `run142` de main) |
| `services-partenaires-lien-commun` | 2.62.0-alpha.37 : partenaires « services » (DSDEN, rectorats…) — un lien commun pour consulter la fiche établissement et le tableau de bord et compléter les fiches. Administration › Accès, carte « Partenaires : DSDEN, rectorats… » (ancien `run143` de main) |
| `fiche-filtre-a-la-volee` | 2.62.0-alpha.39/40 : Fiche établissement — « + Filtre » dans la barre : filtre ajouté à la volée sur une colonne de n'importe quelle table liée aux établissements (valeurs des lignes de l'établissement dans la période ; sans ligne (ancien `run145` de main) |
| `demandes-complements-partenaires` | 2.62.0-alpha.41 : demandes de compléments aux partenaires sur une sélection d'établissements. Extractions (filtre de qualification) et Fiche établissement (sélection) : bouton « Demander des compléments… », fenêtre commune (donnée (ancien `run146` de main) |
| `extractions-fusion-valeurs-repetees` | Extractions (2.62.0-alpha.42) : valeurs répétées des colonnes fusionnées réglables — « distinct » (défaut, comportement antérieur : une fois, à sa première date), « changements » (A, B, A), « toutes » (chaque version non vide) ; a (ancien `run147` de main) |
| `extractions-jours-par-valeur` | 2.63.0-alpha.7 et .8 : Extractions — décomptes par colonne : jours par valeur (« la plus grave du jour », vérifiée contre les durées de qualification du tableau de bord, ou n'importe quelle colonne), somme d'une colonne de nombres sur la dernière version de chaque dossier, plusieurs décomptes à la fois, libellés répétés distingués, reprise du réglage de l'alpha.7, choix des valeurs, limite annoncée, période, tri, modèle, Excel et CSV |
| `tableau-de-bord-durees-qualification` | 2.62.0-alpha.43 à .51 : durées de qualification — sources calculées « Épisodes de qualification » et « Durées par établissement » (jours avec un signalement seulement, qualification la plus grave du jour, RAS exclu), frise (Gantt) (ancien `run148` de main) ; 2.63.0-alpha.6 : choix du format des images (hauteur libre, 23,5 × 10,5 cm à 11 pt sans titre : 4 images de 9 lignes à 288 ppp), choix gardé, Échap |
| `tableau-de-bord-export-word-chiffres-cles` | 2.63.0-alpha.4 et .5 : export Word des chiffres clés (tuiles et tableau) identique à l'écran, y compris sur une source calculée ou une autre table ; en-têtes d'un tableau croisé sur une source calculée |
| `tableau-de-bord-couleurs` | 2.62.0-alpha.45 : tableau de bord — couleurs choisies par l'utilisateur (réglage « Couleurs » de chaque graphique) : séries, part d'un anneau, graphique à une série, couleurs des choix de Grist (case), frise, teinte des cartes ; r (ancien `run149` de main) |
| `referentiel-esr-v8` | Référentiel ESR v8 : import du classeur v7 puis du classeur v8 ; nouvelles colonnes (Nom court, Ministère de contrat ou de reconnaissance, Périmètre, Statut juridique, Domaine ; sites : Actif, Nom d'usage, Voie, Numéro, Occupants, (ancien `run150` de main) |
| `referentiel-esr-formules-sites` | 2.63 : référentiel ESR — cascade du « Nom calculé » des sites (nom d'usage, monosite, seul site de la commune, composante seule, voie) et « Libellé » sans répétition, posés à l'import du classeur v8 ; section « Formules du référentiel » : formules rendues anciennes, bouton « Mettre à jour les formules », puis toutes à jour |
| `sites-esr-formulaire-par-site` | Formulaire par site (2.62) : un site est proposé à tous ses occupants (colonne Occupants du référentiel des sites, liste de références vers les établissements et composantes), et le site unique d'un établissement est présélectionn (ancien `run151` de main) |
| `tableau-de-bord-cartes-animees` | 2.62.0-alpha.53 à .56 : cartes animées du tableau de bord (histogramme des dates : .56) — une image par date des colonnes (lecture, curseur, vitesse), jours sans signalement sautés, dernier état connu ou carte vide, samedis et dim (ancien `run152` de main) |
| `tableau-de-bord-eleves-concernes` | 2.62.0-alpha.57, .58 (comptage en établissements) et .59 (vue fusionnée : tableau de barres, deux histogrammes ; retour à la normale) : graphique « Élèves concernés » du tableau de bord — carte à cercles proportionnels (parts par  (ancien `run153` de main) |
| `tableau-de-bord-eleves-concernes-parametrable` | 2.62.0-alpha.60 : graphique « Élèves concernés » paramétrable — autre table source (table des sites historisée), ce qu'on compte (le site), catégorie propre (qualification du site), valeur et zone lues dans la table visée par la c (ancien `run154` de main) |
| `admin-import-fermetures` | 2.62.0-alpha.62 : import de la base des fermetures (onglet Établissements) — chaque ligne (date, UAI, état) devient le dossier du jour avec l'état comme qualification. Qualification « Partiellement ouvert » ajoutée aux choix, ordr (ancien `run155` de main) |
| `admin-reglages-saisie` | Admin : réglages de la saisie venus de son panneau ⚙ (nombres, limites et table forcée hérités, formulaire et version de chaque page, description automatique commune) ; « À vérifier » : version sur un autre établissement séparée en dossier à part |
| `referentiel-sites-recherche-adresse` | Widget « Référentiel des sites » : recherche par adresse robuste (texte nettoyé, 3 caractères minimum, coordonnées hors limites ignorées, message du service affiché) |
| `sites-esr-sites-mis-de-cote` | Formulaire par site : sites repris laissés de côté dans un nouveau signalement (✕), remis, non enregistrés, de nouveau proposés ensuite |
| `secours-kit-deux-postes` | Mode secours : kit hors ligne sur deux postes et un dossier partagé (saisie et mise à jour croisées, tableau de bord, tableau des signalements de A à Z et son .docx, rechargement, exports), copies en couches, puis réintégration dans Grist (renumérotation, références, sans doublon). Lancer d'abord `node ../outils/construire-secours.js` |
| `secours-mode-veille` | Mode veille : relais (workflow n8n rejoué par `relais-local.js`, clé du kit en en-tête) et faux Grist (`faux-grist-api.js`) ; premières copies sans dépôt manuel, copie précédente, copie anormalement vide refusée, intervalle et plage horaire, nouvelle base, panne de Grist puis du relais, mode secours, retour du réseau, second poste |
| `admin-carte-mode-secours` | Administration, carte « Mode secours » : téléchargement du kit (version), du relais n8n préréglé (API, document, chemin propre, aucune clé dans le fichier, identifiants n8n des nœuds), page de réintégration ; widgets servis en http |
| `pieces-jointes` | Pièces jointes : question « Pièces jointes » (administration, colonne simple adaptée aux liens d'établissement : colonne d'envoi + formule), photos et documents depuis le formulaire sur téléphone (photo lourde réduite, empreinte SHA-1), retrait, enregistrement dans la colonne d'envoi, mise à jour d'un dossier ; copie des colonnes pour les liens rafraîchie à l'adaptation |
| `galerie-pieces-jointes` | 2.63 : widget « Pièces jointes » — page créée depuis l'administration, inventaire dédoublonné entre versions, pièce retirée, filtres, regroupement, vignettes, visionneuse (contexte, ← →), ZIP ; SVG jamais affiché ni exécuté, refusé par la saisie ; fiche établissement : synthèse « Nombre de pièces jointes » et vignettes du détail |
| `pieces-jointes-liens-etablissement` | Pièces jointes et liens d'établissement : métadonnées illisibles, copie des colonnes périmée ou à jour : le formulaire écrit dans la colonne d'envoi, jamais dans la colonne en formule (formules strictes) ; dossier rouvert par un lien : vignette, ouverture dans un onglet, téléchargement avec les paramètres du lien (Etab_=…) et un jeton non limité, jamais placé dans la page |
| `atlas-national-superieur` | Atlas national appliqué au supérieur (85 établissements d'essai, `esr_essai.js`) : réglage « Tous risques », toutes les étiquettes gardées, pas d'abréviation scolaire devant les sigles, aucun point caché par un encart, tableau de 22 lignes |
| `veille-meteo` | 2.43 : veille météo — onglet Veille (carte, synthèse, établissements et élèves, campagne pré-ciblée, réglages, relais préréglé sans clé), relais n8n rejoué par `executeur-n8n.js` avec Météo-France, Grist et Tchap simulés, bandeau de vigilance de la saisie |
| `relais-tchap` | 2.63 : publication des signalements dans Tchap (`v2/tchap/relais-tchap-n8n.json`) rejouée par `executeur-n8n.js`, sans navigateur — deux documents (un webhook chacun : salon et colonne du titre propres, webhook absent des réglages refusé), lot de lignes comme les envoie le webhook de Grist, un message par ligne, lignes d'import écartées (auteur ou commentaire), saisies réintégrées écartées sur réglage, gras et ajouts marqués, texte de repli, aucune clé ni salon réel dans le fichier ; mises à jour en réponse au premier message du dossier (même lot, appel suivant, dossier jamais publié, envoi refusé, même numéro de dossier dans les deux documents, changement de salon, réglage `REPONSES`), mémoire dans une table n8n, ménage des fils de plus de 180 jours ; réglages lus dans une table (ligne absente, table vide, salon mal écrit) ; file d'attente (Tchap indisponible, reprises, abandon après 24 heures) |
| `jeton-tchap` | 2.63 : formulaire n8n du jeton Tchap (`v2/tchap/jeton-tchap-n8n.json`) rejoué par `executeur-n8n.js`, sans navigateur — refus en production, identifiant mal formé, jeton sans durée ou limité, mot de passe refusé, trop d'essais, serveur injoignable ; mot de passe jamais dans la page, aucune exécution conservée |
| `tableau-de-bord-ordre-colonnes` | 2.44 : tableau de bord — ordre des colonnes d'un tableau croisé : par valeur, ordre des choix dans Grist, ordre personnalisé (flèches, enregistré dans le bloc, repris par les séries du graphique), retour à l'ordre par défaut |
| `extractions-widget` | 2.45 : widget « Extractions » — page créée depuis l'onglet Tableau de bord, réglages tirés des rôles du socle, filtres, modèle enregistré pour tout le document, export Excel |
| `acces-referentiel-sites` | 2.44.5 : règles d'accès — référentiel des sites (visé par la sous-table des sites) et correspondances des sites modifiables par les agents mobilisés (compte ou lien d'invité), comme le référentiel des établissements |
| `tableau-de-bord-barres-empilees` | 2.45.1 : tableau de bord — barres horizontales empilées avec un nombre de valeurs distinctes (avant : forcées côte à côte) ; moyenne toujours côte à côte ; note du double compte seulement s'il a lieu (2.45.2) |
| `logo-prisme` | 2.46 : logo PRISME (`commun/marque.js`) — un seul logo, en haut à gauche : tableau de bord publié (barre construite par `tableau.js`), saisie sur ordinateur et téléphone, administration (pas de second logo dans l'onglet Tableau de bord) |
| `referentiel-effectifs` | 2.42 : effectifs des établissements (carte Effectifs de l'onglet Référentiel) : jeux DEPP par UAI aux champs différents, second candidat pour la voie professionnelle, somme pour un lycée polyvalent, dernière rentrée, académies couvertes ; SIES par identifiant Paysage ; colonne Effectif recopiée dans les réponses |
| `validation-et-campagnes` | 2.41 : circuit de validation (onglet Validation, viseurs, statut, règles d'accès par échelon et périmètre, file « à viser » de la saisie) et campagnes (lancement depuis le publipostage, suivi quotidien, relance CSV, « Rien à signaler » sur la page d'un établissement) |
| `admin-renommer-table-question-tableau` | Administration › Formulaires : renommer la table d'une question tableau (Grist, formulaires publiés et brouillons, profils d'atlas), nom déjà pris refusé, saisie dans la table renommée |
| `admin-renommer-choix-widgets` | 2.63.0-alpha.5 : choix renommé dans l'onglet Formulaires reporté dans tous les widgets (formulaires publiés, tableau de bord, point de situation, extractions, fiche établissement et partenaires, cartographie, atlas), autres tables intactes ; intitulés périmés signalés sous les choix et dans l'onglet Tableau de bord, remplacés partout |
| `a-verifier-modifier-supprimer` | « À vérifier » : modifier une saisie sur place, supprimer une mise à jour (lignes de sites de cette version), supprimer un dossier entier, dans l'administration et le widget « Référentiel des sites » |
| `atlas-superieur-tous-risques` | Atlas QGIS ouvert au supérieur et à tous les risques : un point par site (référentiel des sites), couleurs et formes libres (colonne au choix, valeurs gardées), pages par région académique, France métropolitaine et France entière (outre-mer en encarts), réglages prêts à l'emploi, colonne du référentiel |
| `secours-formules-de-suivi` | Kit de secours : formules de suivi recalculées pour les lignes du mode secours (dernière version, état le plus grave, jours de mobilisation ; variante MESRE), tableau de bord à jour |
| `sites-desactives` | Sites désactivés du référentiel : écartés du rapprochement, de la reprise du dernier état (revenus à la normale) et des suggestions du formulaire |
| `rapprochement-sites-anciens-noms` | Rapprochement des sites saisis dans une colonne référence aux sites (anciens noms) : administration et widget « Référentiel des sites » (tous les établissements, établissement choisi), avec le contexte des signalements (date des faits, qualification, description) |
| `sites-esr-reprise-reglable` | Formulaire par site : reprise du dernier état des sites réglable — désactivée (par défaut, et pas de sites repris d'un signalement précédent), à la demande (bouton), automatique (ancien réglage) |
| `sites-esr-site-obligatoire` | Formulaire par site : site obligatoire et nom hors référentiel, ancien nom resté en texte dans la colonne référence |
| `referentiel-sites-corriger-saisies-colonne-ref` | « Corriger les saisies » sur une colonne référence aux sites qui garde les anciens noms (`referentiel-sites-corriger-saisies` avec l'option `ref`) |
| `referentiel-sites-corriger-saisies` | Widget « Référentiel des sites » : « Corriger les saisies » (sites tapés dans une sous-table, rattachés par lot, nouveau site, correspondances) |
| `referentiel-sites-modification-par-lot` | Widget « Référentiel des sites » : modification par lot (homonymes, mots-clés, statut, renommage, désactivation) et fusion de doublons |
| `referentiel-sites-a-verifier` | Widget « Référentiel des sites » : vue « À vérifier » (établissement placé, dossier corrigé, dossier rattaché) |
| `referentiel-esr-v7` | Référentiel ESR : une école d'ingénieurs compte pour un établissement (import du classeur, puis référentiel en place) |
| `referentiel-fiche-etablissement` | Référentiel : fiche de l'établissement (effectif, tutelle, rattachement), ajout d'une information |
| `referentiel-site-hors-referentiel` | Référentiel : un site saisi hors référentiel devient un site du référentiel (nouveau site, correspondance, saisies complétées) |
| `sites-esr-cas-du-terrain` | Formulaire par site, cas du terrain : colonne du site en double, sans colonne hors référentiel, champ de recherche des sites ; contrôle du paramétrage dans l'administration |
| `referentiel-sites-widget` | Widget « Référentiel des sites » : établissement, carte, candidats IGN / OpenStreetMap / adresse (réponses simulées), ajout, placement, mots-clés, désactivation |
| `admin-relier-referentiel-sites` | Admin : tableau des sites sans colonne vers le référentiel des sites, bouton « Relier au référentiel des sites » |
| `referentiel-esr-import-classeur` | Référentiel : import du classeur du référentiel ESR (donnees/referentiel_esr_essai.xlsx, fictif, refait par donnees/fabriquer_referentiel_esr.py ; `CLASSEUR=…` pour essayer un vrai classeur), puis recherche et sites d'une composante dans le formulaire par site |
| `tableau-de-bord-series-inversees` | 2.46.1 : tableau de bord — abscisse et séries inversées (une courbe par ligne du tableau), comptes sans ligne à 0 (courbes continues), détail de la bonne case au clic sur un point |
| `a-verifier-rattacher-dossier` | 2.47 : « À vérifier » — rattacher un dossier à un autre (blocage le matin, occupation l'après-midi) : saisies devenues versions de la cible, une seule « Nouveau signalement », sites déplacés, doublon résolu |
| `sites-esr-suppression-site` | 2.50 : formulaire par site — reprise limitée aux sites du dernier dossier (ou du signalement choisi) ; suppression d'un site saisi à tort (🗑, annulable) : effacé de toutes les étapes et de la table dédiée, plus repris le lendemain |
| `extractions-colonnes-numeriques` | 2.51 : Extractions — colonnes d'identification numériques (Entier, Numérique, formule « Nombre de sites ») et dates en nombres et dates dans l'Excel ; tri numérique ; CSV à virgule décimale |
| `extractions-filtres-multiples` | 2.52 : Extractions — filtres sur plusieurs colonnes (opérateurs), combinaison en cascade ou autonomes (sans doublon, colonne « Filtres vérifiés »), focus gardé à la saisie, reprise de l'ancien filtre unique, paramètres de l'Excel |

## Fichiers d'appui

| Fichier | Rôle |
|---|---|
| `chemins.js` | Chemins du dépôt, des données d'essai, des sorties et du navigateur |
| `mock.js`, `fakeapi.js`, `mock-saisie.js` | Faux Grist en mémoire (API des widgets) |
| `faux-grist-api.js`, `relais-local.js` | Faux Grist côté serveur ; relais du mode secours rejoué localement derrière un faux webhook n8n (préflight CORS, clé du kit vérifiée comme par l'identifiant « Header Auth ») |
| `executeur-n8n.js` | Rejoue un workflow n8n comme n8n 1.x (ordre « v1 ») sans installer n8n : déclencheurs (dont formulaire), nœuds Code, HTTP Request (identifiants « Header Auth » fournis par l'essai, envois par lots), If, Compression, Respond to Webhook, Data table (lecture, écriture, suppression, sur des tables fournies par l'essai), « Always Output Data », branches parallèles dans l'ordre de n8n (du haut vers le bas) ; données statiques du workflow ; comparé à un vrai n8n 1.123 sur les trois relais : mêmes réponses, mêmes appels |
| `dossier-simule.js` | Dossier partagé simulé (kit de secours) |
| `esr_essai.js` | Établissements d'enseignement supérieur fictifs (atlas) |
| `atlas-document-essai.js` | Ancien scénario de l'atlas : les scénarios `atlas-…` y prennent la fonction `mkDoc` (document d'essai) |
