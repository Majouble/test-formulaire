// Exécuteur de workflows n8n pour les essais : rejoue un relais (v2/secours/relais-n8n.json, v2/veille/relais-vigilance-n8n.json)
// comme n8n 1.x, sans installer n8n. Ordre d'exécution « v1 » : une branche entière après l'autre, sortie 0 d'abord.
// Nœuds pris en charge, avec les seuls réglages que les relais utilisent :
// - déclencheurs (webhook, formTrigger, scheduleTrigger, manualTrigger) : point de départ, éléments fournis par l'essai ;
// - code : une exécution pour tous les éléments ($input, $('Nœud').all(sortie), Buffer, $getWorkflowStaticData) ;
// - httpRequest : identifiant « Header Auth » (en-tête ajouté), en-têtes, corps JSON, réponse complète, neverError,
//   onError « continueRegularOutput » (élément { error } au lieu d'un arrêt) ;
// - if (version 1, conditions booléennes) ; compression (gzip) ; respondToWebhook (texte ou fichier) ;
// - dataTable (lignes : get, upsert, deleteRows ; conditions eq, neq, lt, lte, gt, gte, isEmpty, isNotEmpty ; toutes ou
//   l'une des conditions) : tables fournies par l'essai (tables), par identifiant ou à défaut par nom, chacune une liste
//   de lignes { id, createdAt, updatedAt, …colonnes }, modifiée sur place comme la table de n8n ;
// - réglage « Always Output Data » (un élément vide quand le nœud ne renvoie rien) ; $('Nœud').isExecuted.
// Branches parallèles (plusieurs nœuds reliés à un même nœud) : comme n8n en ordre v1, celle du nœud le plus haut sur le
// canevas d'abord, puis de gauche à droite.
// Données statiques du workflow ($getWorkflowStaticData('global')) : objet fourni par l'essai (donnees), gardé d'un appel
// à l'autre comme le fait n8n pour un workflow actif.
// Les identifiants sont fournis par l'essai, par nom : « Header Auth » { name: "<en-tête>", value: "<valeur>" }.
// Comportement comparé à un vrai n8n 1.123 : même réponse du relais du mode secours, mêmes appels du relais de veille.
const zlib = require("zlib");

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// requête par défaut : fetch, corps lu en JSON si possible
async function requeteFetch(o) {
  const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body, signal: AbortSignal.timeout(o.timeout || 300000) });
  const texte = await r.text();
  let body = texte;
  try { body = JSON.parse(texte); } catch (_) {}
  return { statusCode: r.status, statusMessage: r.statusText, headers: Object.fromEntries(r.headers), body };
}

function executer(workflow, { depart, elements, identifiants = {}, requete = requeteFetch, journal, donnees = {}, tables = {} }) {
  const noeuds = Object.fromEntries(workflow.nodes.map(n => [n.name, n]));
  const sorties = {};
  let reponse = null;
  const acces = nom => {
    if (!noeuds[nom]) throw new Error(`nœud inconnu : ${nom}`);
    const pas = () => { throw new Error(`nœud « ${nom} » pas encore exécuté`); };
    const l = (k = 0) => (sorties[nom] ? sorties[nom][k] || [] : pas());   // comme n8n : sortie 0 par défaut
    return { isExecuted: !!sorties[nom], all: k => l(k), first: k => l(k)[0], last: k => l(k)[l(k).length - 1] };
  };
  // expression n8n « ={{ … }} » : valeur seule, ou texte avec des morceaux calculés
  const evaluer = (v, json) => {
    if (typeof v !== "string" || !v.startsWith("=")) return v;
    const t = v.slice(1), calcul = e => new Function("$json", "$", `return (${e});`)(json, acces);
    const seul = t.match(/^\{\{([\s\S]*)\}\}$/);
    if (seul && !seul[1].includes("}}")) return calcul(seul[1]);
    return t.replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => String(calcul(e)));
  };
  const identifiant = n => {
    const c = n.credentials && n.credentials.httpHeaderAuth;
    if (!c) return null;
    const v = identifiants[c.name];
    if (!v) throw new Error(`nœud « ${n.name} » : identifiant « ${c.name} » non fourni`);
    return v;
  };

  async function code(n, entree) {
    const $input = { all: () => entree, first: () => entree[0], last: () => entree[entree.length - 1] };
    const statiques = type => (donnees[type] = donnees[type] || {});
    const f = new AsyncFunction("$input", "$", "Buffer", "$getWorkflowStaticData", n.parameters.jsCode);
    const r = await f.call({}, $input, acces, Buffer, statiques);
    if (!Array.isArray(r)) throw new Error(`nœud « ${n.name} » : le code doit renvoyer une liste d'éléments`);
    return [r.map(x => (x && x.json ? x : { json: x }))];
  }
  async function http(n, entree) {
    const p = n.parameters, o = p.options || {}, rep = (o.response && o.response.response) || {};
    const cred = p.authentication === "genericCredentialType" && p.genericAuthType === "httpHeaderAuth" ? identifiant(n) : null;
    const continuer = n.onError === "continueRegularOutput" || n.onError === "continueErrorOutput" || n.continueOnFail;
    const sortie = [];
    for (let i = 0; i < entree.length; i++) {
      const json = entree[i].json;
      const headers = {};
      if (p.sendHeaders) for (const h of (p.headerParameters && p.headerParameters.parameters) || []) headers[evaluer(h.name, json)] = evaluer(h.value, json);
      if (cred) headers[cred.name] = cred.value;
      let body;
      if (p.sendBody && p.specifyBody === "json") {
        const b = evaluer(p.jsonBody, json);
        body = typeof b === "string" ? b : JSON.stringify(b);
        headers["content-type"] = "application/json";
      }
      const demande = { url: evaluer(p.url, json), method: evaluer(p.method || "GET", json), headers, body, timeout: o.timeout, noeud: n.name };
      if (journal) journal.push(demande);
      let r;
      try {
        r = await requete(demande);
      } catch (e) {
        if (!continuer) throw new Error(`nœud « ${n.name} » : ${e.message}`);
        sortie.push({ json: { error: { message: e.message } }, pairedItem: { item: i } });
        continue;
      }
      if (!rep.neverError && (r.statusCode < 200 || r.statusCode >= 300)) {
        const message = `${r.statusCode} - ${typeof r.body === "string" ? r.body : JSON.stringify(r.body)}`;
        if (!continuer) throw new Error(`nœud « ${n.name} » : ${message}`);
        sortie.push({ json: { error: { message, httpCode: String(r.statusCode) } }, pairedItem: { item: i } });
        continue;
      }
      const j = rep.fullResponse ? { body: r.body, headers: r.headers, statusCode: r.statusCode, statusMessage: r.statusMessage } : r.body && typeof r.body === "object" ? r.body : { data: r.body };
      sortie.push({ json: j, pairedItem: { item: i } });
    }
    return [sortie];
  }
  function si(n, entree) {
    const vrai = [], faux = [];
    for (const x of entree) {
      const ok = ((n.parameters.conditions || {}).boolean || []).every(c => evaluer(c.value1, x.json) === evaluer(c.value2, x.json));
      (ok ? vrai : faux).push(x);
    }
    return [vrai, faux];
  }
  // table n8n (Data table) : conditions évaluées pour chaque élément, comme n8n (une opération par élément)
  function tableDonnees(n, entree) {
    const p = n.parameters, ref = p.dataTableId || {};
    const lignes = tables[ref.value] || tables[ref.cachedResultName];
    if (!lignes) throw new Error(`nœud « ${n.name} » : table « ${ref.value || ref.cachedResultName} » non fournie`);
    const valeur = v => (v instanceof Date ? v.getTime() : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : v);
    const TESTS = { eq: (a, b) => a === b, neq: (a, b) => a !== b, lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
      isEmpty: a => a == null, isNotEmpty: a => a != null };
    const filtre = json => {
      const conds = ((p.filters || {}).conditions || []).map(c => ({ col: c.keyName, test: TESTS[c.condition || "eq"], v: valeur(evaluer(c.keyValue, json)) }));
      if (!conds.length && p.operation !== "get") throw new Error(`nœud « ${n.name} » : au moins une condition est requise`);
      const mode = p.matchType === "allConditions" ? "every" : "some";
      return r => !conds.length || conds[mode](c => c.test(valeur(r[c.col]), c.v));
    };
    const maintenant = () => new Date().toISOString();
    const sortie = [];
    for (const x of entree) {
      const garde = filtre(x.json);
      if (p.operation === "get") {
        const t = lignes.filter(garde);
        sortie.push(...(p.returnAll ? t : t.slice(0, p.limit || 50)).map(r => ({ json: { ...r } })));
      } else if (p.operation === "upsert") {
        const donnees = (p.columns || {}).mappingMode === "autoMapInputData" ? { ...x.json }
          : Object.fromEntries(Object.entries((p.columns || {}).value || {}).map(([k, v]) => [k, evaluer(v, x.json)]));
        for (const c of ["id", "createdAt", "updatedAt"]) delete donnees[c];
        const t = lignes.filter(garde);
        if (t.length) for (const r of t) { Object.assign(r, donnees, { updatedAt: maintenant() }); sortie.push({ json: { ...r } }); }
        else { const r = { id: lignes.reduce((m, r) => Math.max(m, r.id), 0) + 1, ...donnees, createdAt: maintenant(), updatedAt: maintenant() }; lignes.push(r); sortie.push({ json: { ...r } }); }
      } else if (p.operation === "deleteRows") {
        for (let i = lignes.length - 1; i >= 0; i--) if (garde(lignes[i])) sortie.unshift({ json: { ...lignes.splice(i, 1)[0] } });
      } else throw new Error(`nœud « ${n.name} » : opération ${p.operation} non prise en charge par l'essai`);
    }
    return [sortie];
  }
  function compression(n, entree) {
    const p = n.parameters;
    return [entree.map(x => {
      const b = x.binary[p.binaryPropertyName];
      const z = zlib.gzipSync(Buffer.from(b.data, "base64"));
      return { json: x.json, binary: { [p.binaryPropertyOutput || p.binaryPropertyName]: { data: z.toString("base64"), mimeType: "application/gzip", fileName: `${b.fileName}.gz` } } };
    })];
  }
  function repondre(n, entree) {
    if (reponse) return [entree];   // n8n ne répond qu'une fois
    const p = n.parameters, o = p.options || {}, json = entree[0].json;
    const headers = {};
    for (const h of (o.responseHeaders && o.responseHeaders.entries) || []) headers[h.name] = evaluer(h.value, json);
    if (p.respondWith === "binary") reponse = { statut: 200, headers, corps: Buffer.from(entree[0].binary.data.data, "base64") };
    else reponse = { statut: Number(evaluer(o.responseCode, json)) || 200, headers, corps: Buffer.from(String(evaluer(p.responseBody, json))) };
    return [entree];
  }

  async function lancer(nom, entree) {
    const n = noeuds[nom];
    if (!n) throw new Error(`nœud inconnu : ${nom}`);
    if (n.disabled) return;
    let s;
    switch (n.type) {
      case "n8n-nodes-base.webhook": case "n8n-nodes-base.formTrigger": case "n8n-nodes-base.scheduleTrigger": case "n8n-nodes-base.manualTrigger": s = [entree]; break;
      case "n8n-nodes-base.code": s = await code(n, entree); break;
      case "n8n-nodes-base.httpRequest": s = await http(n, entree); break;
      case "n8n-nodes-base.if": s = si(n, entree); break;
      case "n8n-nodes-base.compression": s = compression(n, entree); break;
      case "n8n-nodes-base.respondToWebhook": s = repondre(n, entree); break;
      case "n8n-nodes-base.dataTable": s = tableDonnees(n, entree); break;
      default: throw new Error(`type de nœud non pris en charge par l'essai : ${n.type}`);
    }
    if (n.alwaysOutputData && !(s[0] && s[0].length)) s[0] = [{ json: {} }];
    sorties[nom] = s;
    const liens = ((workflow.connections[nom] || {}).main) || [], suite = [];
    for (let k = 0; k < liens.length; k++) for (const c of liens[k] || []) if (s[k] && s[k].length) suite.push({ nom: c.node, elements: s[k], pos: (noeuds[c.node] || {}).position || [0, 0] });
    suite.sort((a, b) => a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0]);   // ordre v1 : du haut vers le bas, puis de gauche à droite
    for (const x of suite) await lancer(x.nom, x.elements);
  }

  return (async () => {
    await lancer(depart, elements);
    return { reponse, sorties: Object.fromEntries(Object.entries(sorties).map(([k, v]) => [k, v.map(l => l.map(x => x.json))])) };
  })();
}

module.exports = { executer, requeteFetch };
