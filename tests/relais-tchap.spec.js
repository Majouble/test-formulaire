// Relais de publication des signalements dans Tchap (v2/tchap/relais-tchap-n8n.json), rejoué par executeur-n8n.js sans
// navigateur : un workflow pour deux documents Grist (webhooks scolaire et ESR, chacun son salon et sa colonne de titre),
// lot de lignes envoyé comme le webhook de Grist (un tableau de lignes, formules comprises), un message par ligne, lignes
// d'import écartées (auteur, ou commentaire à défaut), mise en forme (gras, ajouts marqués, texte de repli), saisies
// réintégrées du mode secours écartées sur réglage, aucune clé dans le fichier ; mises à jour publiées en réponse au
// premier message du dossier (mémoire dans une table n8n, une ligne par champ, salon et dossier ; mise à jour du même lot
// publiée après lui ; même numéro de dossier dans les deux documents ; envoi refusé par Tchap : exécution en échec, les
// autres messages gardés ; ménage hebdomadaire des fils de plus de 180 jours).
const fs = require("fs"), path = require("path");
const { executer } = require("./executeur-n8n");

const SALONS = { scolaire: "!salon-scolaire:tchap.test", ESR: "!salon-esr:tchap.test" };
const DEPART = { scolaire: "Grist scolaire (webhook)", ESR: "Grist ESR (webhook)" };
const brut = fs.readFileSync(path.join(__dirname, "../v2/tchap/relais-tchap-n8n.json"), "utf8");
const ligne = (id, auteur, desc, extra = {}) => ({ id, Auteur: auteur, Commentaire: "", Initial_Suivi2: `🆕 Collège n° ${id}`, Initial_Suivi: `🆕 Université n° ${id}`, Description_Word_: desc, ...extra });
const LOT = [
  ligne(11, "agent@education.gouv.fr", "**Blocage** du collège, RAS → ==Blocage==\nAccès ==fermé== par les manifestants <tous>"),
  ligne(12, "Import : base des fermetures", "Fermé selon la base des fermetures du 20/11/2026."),
  ligne(13, "", "Fermé selon la base des fermetures du 20/11/2026.", { Commentaire: "Import : base des fermetures — fermetures.csv" }),
  ligne(14, "Mode secours : Agent B", "Saisie hors ligne : ==Perturbation=="),
  ligne(15, "lien d'établissement", "Mise à jour ==de plusieurs\nlignes== ajoutées", { Initial_Suivi2: null }),
];
const champsEssai = (titreScolaire = "Initial_Suivi2") => `{ 'Grist scolaire (webhook)': { champ: 'scolaire', salon: '${SALONS.scolaire}', titre: '${titreScolaire}' }, 'Grist ESR (webhook)': { champ: 'ESR', salon: '${SALONS.ESR}', titre: 'Initial_Suivi' } }`;

// un appel du webhook d'un champ ; « tables » : tables n8n, gardées d'un appel à l'autre comme dans n8n
async function publier(remplacer, lot, { tables = { prisme_fils_tchap: [] }, refuser = [], champ = "scolaire", depart = DEPART[champ] } = {}) {
  const w = JSON.parse(brut), n = w.nodes.find((x) => x.name === "Messages");
  for (const [k, v] of Object.entries({ CHAMPS: champsEssai(), TCHAP_SERVEUR: "'https://matrix.tchap.test'", ...remplacer })) {
    const re = new RegExp(`const ${k} = (\\{[\\s\\S]*?\\n\\};|[^;\\n]*;)`);
    if (!re.test(n.parameters.jsCode)) throw new Error(`réglage ${k} introuvable`);
    n.parameters.jsCode = n.parameters.jsCode.replace(re, `const ${k} = ${v};`);
  }
  const envois = [];
  const requete = async (o) => {
    const ligne = Number((o.url.match(/prisme-\w+-(\d+)-/) || [])[1]);
    envois.push({ ...o, ligne, noeud: o.noeud });
    if (refuser.includes(ligne)) return { statusCode: 429, statusMessage: "Too Many Requests", headers: {}, body: { errcode: "M_LIMIT_EXCEEDED" } };
    return { statusCode: 200, statusMessage: "OK", headers: {}, body: { event_id: `$evenement-${champ}-${ligne}` } };
  };
  const tchap = w.nodes.find((x) => x.name === "Tchap").credentials.httpHeaderAuth.name;
  let echec = "";
  try {
    await executer(w, { depart, elements: [{ json: { headers: {}, params: {}, query: {}, body: lot } }], identifiants: { [tchap]: { name: "Authorization", value: "Bearer jeton" } }, requete, tables });
  } catch (e) { echec = e.message.replace(/^nœud « Bilan » : /, ""); }
  envois.echec = echec;
  return envois;
}
const montrer = (titre, envois, detail = true) => {
  console.log(`${titre} : ${envois.length} message(s)${envois.echec ? ` — échec : ${envois.echec}` : ""}`);
  for (const e of envois) {
    const c = JSON.parse(e.body), rep = ((c["m.relates_to"] || {})["m.in_reply_to"] || {}).event_id;
    console.log(`   ${e.noeud} : ${e.method} ${e.url.replace(/prisme-(\w+)-\d+-\d+$/, "prisme-$1-<ligne>-<heure>")} [${e.headers.Authorization}]${rep ? ` — en réponse à ${rep}` : ""}`);
    if (!detail) continue;
    console.log(`     html  : ${c.formatted_body.replace(/\n/g, "⏎")}`);
    console.log(`     texte : ${c.body.replace(/\n/g, " | ")}`);
  }
};
const majDe = (id, dossier) => ligne(id, "agent@education.gouv.fr", `Mise à jour ${id} : ==Blocage==`, { Dossier: dossier, Initial_Suivi2: `🔄 Dossier ${dossier}`, Initial_Suivi: `🔄 Dossier ESR ${dossier}` });
const montrerTable = (titre, t) => console.log(`${titre} :`, JSON.stringify(t.map((r) => `${r.champ}|${r.salon}|${r.dossier} → ${r.event_id}`)));

(async () => {
  const w = JSON.parse(brut);
  console.log("WORKFLOW :", w.nodes.map((n) => `${n.name} (${n.type.replace("n8n-nodes-base.", "")}${n.credentials ? ` → ${Object.values(n.credentials)[0].name}` : ""}${n.parameters.dataTableId ? ` → table ${n.parameters.dataTableId.cachedResultName}, ${n.parameters.operation}` : ""})`).join(" ; "));
  console.log("WORKFLOW (liens) :", JSON.stringify(Object.fromEntries(Object.entries(w.connections).map(([k, v]) => [k, v.main.map((s) => s.map((c) => c.node))]))));
  for (const nom of Object.values(DEPART)) { const x = w.nodes.find((y) => y.name === nom); console.log("WEBHOOK :", nom, JSON.stringify({ methode: x.parameters.httpMethod, chemin: x.parameters.path, authentification: x.parameters.authentication, identifiant: x.credentials.httpHeaderAuth.name })); }
  console.log("salons à régler :", /'!identifiant-du-salon-scolaire:/.test(brut) && /'!identifiant-du-salon-esr:/.test(brut), "| table à choisir :", w.nodes.filter((n) => n.parameters.dataTableId).every((n) => n.parameters.dataTableId.value === ""), "| jeton ou clé dans le fichier ?", /Bearer [A-Za-z0-9_-]{12,}|accessToken/.test(brut));
  montrer("LOT DE 5 LIGNES (réglages par défaut)", await publier({}, LOT));
  montrer("MÊME LOT REÇU PAR LE WEBHOOK ESR (autre salon, autre titre)", await publier({}, LOT, { champ: "ESR" }));
  montrer("SAISIES RÉINTÉGRÉES ÉCARTÉES AUSSI", await publier({ AUTEURS_EXCLUS: "['Import : base des fermetures', 'Mode secours : ']" }, LOT));
  montrer("RENDU « les deux », SANS TITRE", await publier({ RENDU_AJOUTS: "'les deux'", CHAMPS: champsEssai("") }, [LOT[0]]));
  montrer("UNE SEULE LIGNE (objet, pas tableau)", await publier({}, LOT[4]));
  montrer("LOT VIDE", await publier({}, []));
  montrer("WEBHOOK ABSENT DES RÉGLAGES", await publier({ CHAMPS: `{ 'Grist ESR (webhook)': { champ: 'ESR', salon: '${SALONS.ESR}', titre: '' } }` }, [LOT[0]]));

  // mises à jour en réponse au premier message du dossier
  const tables = { prisme_fils_tchap: [] };
  montrer("RÉPONSES 1 : dossier 51 et sa mise à jour 52 dans le même lot", await publier({}, [ligne(51, "agent@education.gouv.fr", "Nouveau"), majDe(52, 51)], { tables }), false);
  montrer("RÉPONSES 2 : appel suivant, mise à jour 53 du dossier 51", await publier({}, [majDe(53, 51)], { tables }), false);
  montrer("RÉPONSES 3 : mise à jour 61 d'un dossier 60 jamais publié (devient son message de référence)", await publier({}, [majDe(61, 60)], { tables }), false);
  montrer("RÉPONSES 4 : mise à jour 62 du dossier 60", await publier({}, [majDe(62, 60)], { tables }), false);
  montrer("RÉPONSES 5 : dossier 70 refusé par Tchap, dossier 71 publié", await publier({}, [ligne(70, "a", "Nouveau"), ligne(71, "a", "Nouveau")], { tables, refuser: [70] }), false);
  montrer("RÉPONSES 6 : mises à jour 72 (dossier 71) et 73 (dossier 70)", await publier({}, [majDe(72, 71), majDe(73, 70)], { tables }), false);
  montrer("RÉPONSES 7 : mise à jour 54 du dossier 51 avec REPONSES = false", await publier({ REPONSES: "false" }, [majDe(54, 51)], { tables }), false);
  montrer("RÉPONSES 8 : document ESR, dossier 51 (même numéro) puis sa mise à jour 56", await publier({}, [ligne(51, "a", "Nouveau ESR")], { tables, champ: "ESR" }), false);
  montrer("RÉPONSES 8 (suite)", await publier({}, [majDe(56, 51)], { tables, champ: "ESR" }), false);
  montrer("RÉPONSES 9 : nouveau salon pour le champ scolaire, mise à jour 57 du dossier 51", await publier({ CHAMPS: champsEssai().replace(SALONS.scolaire, "!nouveau-salon:tchap.test") }, [majDe(57, 51)], { tables }), false);
  montrerTable("TABLE DES FILS", tables.prisme_fils_tchap);
  tables.prisme_fils_tchap[0].updatedAt = new Date(Date.now() - 200 * 86400000).toISOString();
  tables.prisme_fils_tchap[1].updatedAt = new Date(Date.now() - 170 * 86400000).toISOString();
  await executer(w, { depart: "Chaque lundi", elements: [{ json: {} }], tables });
  montrerTable("TABLE APRÈS LE MÉNAGE (fil de 200 jours retiré, fil de 170 jours gardé)", tables.prisme_fils_tchap);
  montrer("RÉPONSES 10 : mise à jour 58 du dossier 51 après le ménage", await publier({}, [majDe(58, 51)], { tables }), false);
})().catch((e) => { console.error("ÉCHEC :", e); process.exit(1); });
