// Relais de publication des signalements dans Tchap (v2/tchap/relais-tchap-n8n.json), rejoué par executeur-n8n.js sans
// navigateur : lot de lignes envoyé comme le webhook de Grist (un tableau de lignes, formules comprises), un message par
// ligne, lignes d'import écartées (auteur, ou commentaire à défaut), mise en forme (gras, ajouts marqués, texte de repli),
// saisies réintégrées du mode secours écartées sur réglage, aucune clé dans le fichier.
const fs = require("fs"), path = require("path");
const { executer } = require("./executeur-n8n");

const SALON = "!salon:tchap.test";
const brut = fs.readFileSync(path.join(__dirname, "../v2/tchap/relais-tchap-n8n.json"), "utf8");
const ligne = (id, auteur, desc, extra = {}) => ({ id, Auteur: auteur, Commentaire: "", Initial_Suivi2: `🆕 Collège n° ${id}`, Description_Word_: desc, ...extra });
const LOT = [
  ligne(11, "agent@education.gouv.fr", "**Blocage** du collège, RAS → ==Blocage==\nAccès ==fermé== par les manifestants <tous>"),
  ligne(12, "Import : base des fermetures", "Fermé selon la base des fermetures du 20/11/2026."),
  ligne(13, "", "Fermé selon la base des fermetures du 20/11/2026.", { Commentaire: "Import : base des fermetures — fermetures.csv" }),
  ligne(14, "Mode secours : Agent B", "Saisie hors ligne : ==Perturbation=="),
  ligne(15, "lien d'établissement", "Mise à jour ==de plusieurs\nlignes== ajoutées", { Initial_Suivi2: null }),
];

async function publier(remplacer, lot) {
  const w = JSON.parse(brut), n = w.nodes.find((x) => x.name === "Messages");
  for (const [k, v] of Object.entries({ SALON: `'${SALON}'`, ...remplacer })) {
    const re = new RegExp(`const ${k} = [^;\\n]*;`);
    if (!re.test(n.parameters.jsCode)) throw new Error(`réglage ${k} introuvable`);
    n.parameters.jsCode = n.parameters.jsCode.replace(re, `const ${k} = ${v};`);
  }
  const envois = [];
  const requete = async (o) => { envois.push(o); return { statusCode: 200, statusMessage: "OK", headers: {}, body: { event_id: "$x" } }; };
  const tchap = w.nodes.find((x) => x.name === "Tchap").credentials.matrixApi.name;
  await executer(w, { depart: "Grist (webhook)", elements: [{ json: { headers: {}, params: {}, query: {}, body: lot } }], identifiants: { [tchap]: { homeserverUrl: "https://matrix.tchap.test", accessToken: "jeton" } }, requete });
  return envois;
}
const montrer = (titre, envois) => {
  console.log(`${titre} : ${envois.length} message(s)`);
  for (const e of envois) {
    const c = JSON.parse(e.body);
    console.log(`   ${e.method} ${e.url.replace(/m\.room\.message\/.*/, "m.room.message/…")} [${e.headers.Authorization}]`);
    console.log(`     html  : ${c.formatted_body.replace(/\n/g, "⏎")}`);
    console.log(`     texte : ${c.body.replace(/\n/g, " | ")}`);
  }
};

(async () => {
  const w = JSON.parse(brut);
  console.log("WORKFLOW :", w.nodes.map((n) => `${n.name} (${n.type.replace("n8n-nodes-base.", "")}${n.credentials ? ` → ${Object.values(n.credentials)[0].name}` : ""})`).join(" ; "));
  console.log("WEBHOOK :", JSON.stringify({ methode: w.nodes[0].parameters.httpMethod, chemin: w.nodes[0].parameters.path, authentification: w.nodes[0].parameters.authentication }), "| salon à régler :", /const SALON = '!identifiant-du-salon:/.test(brut), "| jeton ou clé dans le fichier ?", /Bearer [A-Za-z0-9_-]{12,}|accessToken/.test(brut));
  montrer("LOT DE 5 LIGNES (réglages par défaut)", await publier({}, LOT));
  montrer("SAISIES RÉINTÉGRÉES ÉCARTÉES AUSSI", await publier({ AUTEURS_EXCLUS: "['Import : base des fermetures', 'Mode secours : ']" }, LOT));
  montrer("RENDU « les deux », SANS TITRE", await publier({ RENDU_AJOUTS: "'les deux'", COL_TITRE: "''" }, [LOT[0]]));
  montrer("UNE SEULE LIGNE (objet, pas tableau)", await publier({}, LOT[4]));
  montrer("LOT VIDE", await publier({}, []));
})().catch((e) => { console.error("ÉCHEC :", e); process.exit(1); });
