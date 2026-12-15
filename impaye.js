/* ==========================================================================
   impaye.js — encart « Suivi impayé » de l'onglet Planning.
   Deux tableaux identiques côte à côte : « Suivi impayé » (clé po:impaye) et
   « Suivi mises en demeure » (clé po:med). Une ligne supprimée ou un tableau vidé
   gardent leurs statistiques (archive po:impaye-archive / po:med-archive).
   Chargé EN DERNIER (voir index.html) : s'il manquait ou plantait, le reste
   du site continuerait de fonctionner.
   Données : une seule liste partagée (clé Firebase 'po:impaye'), sous la forme
   { rows: [ { id, date:'AAAA-MM-JJ', count:Nombre|'', done:true|false } ] }.
   Chaque modification (ajout, changement d'un champ, statut, suppression) est une
   TRANSACTION Firebase portant sur UNE ligne : deux personnes peuvent saisir en
   même temps sans s'écraser.
   ========================================================================== */
(function(){
  const baseCard = document.getElementById('impayeCard');
  if(!baseCard) return;

  /* --- style (reprend les couleurs du site) ------------------------------ */
  const st = document.createElement('style');
  st.textContent = `
    .impaye-card{ margin-top:22px; max-width:580px; }
    .impaye-head{ display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:8px; }
    .impaye-head h2{ font-family:'Fraunces', Georgia, serif; font-weight:600; font-size:19px; margin:0; }
    .impaye-actions{ display:flex; gap:6px; align-items:center; }
    .impaye-table{ width:100%; border-collapse:collapse; background:var(--panel); border:2px solid var(--ink); }
    .impaye-table td{ border:1px solid var(--ink); padding:0; height:34px; text-align:center; }
    .impaye-table input{ width:100%; height:32px; border:none; background:transparent; text-align:center; font:inherit; color:inherit; padding:0 4px; }
    .impaye-table input:focus{ outline:2px solid var(--violet); outline-offset:-2px; background:#fff; }
    .impaye-table select{ width:100%; height:32px; border:none; background:transparent; text-align:center; text-align-last:center; font:inherit; font-weight:600; color:inherit; cursor:pointer; padding:0 2px; }
    .impaye-table select.empty{ font-weight:400; font-size:12px; color:var(--ink-soft); }
    .impaye-table select:focus{ outline:2px solid var(--violet); outline-offset:-2px; background:#fff; }
    .impaye-prog input{ color:#8a5a12; font-weight:600; }
    .impaye-prog input::placeholder{ font-weight:400; font-size:12px; color:var(--ink-soft); }
    .impaye-prog.is-done input{ color:var(--ink-soft); background:transparent; }
    .impaye-first td{ background:var(--ochre-bg); }
    .impaye-status{ width:100%; height:32px; border:none; background:transparent; font:inherit; font-weight:600; letter-spacing:.3px; cursor:pointer; color:var(--ink); }
    .impaye-status:hover{ background:var(--teal-bg); }
    .impaye-status:empty::after{ content:'·'; color:var(--line-strong); }
    td.impaye-x{ width:26px; border:none !important; background:transparent !important; }
    .impaye-x button{ border:none; background:none; color:var(--ink-soft); cursor:pointer; opacity:0; font-size:13px; }
    .impaye-table tr:hover .impaye-x button{ opacity:.8; }
    .impaye-x button:hover{ color:var(--danger); opacity:1; }
    .impaye-total td{ background:var(--teal-bg); font-weight:600; }
    .impaye-total td:first-child{ letter-spacing:.2px; }
    .impaye-empty td{ color:var(--ink-soft); font-size:13px; padding:10px; }
    @media (max-width:520px){ .impaye-x button{ opacity:.6; } }
    .suivi-row{ display:flex; gap:22px; flex-wrap:wrap; align-items:flex-start; margin-top:22px; }
    .suivi-row > .impaye-card{ flex:1 1 340px; max-width:none; margin-top:0; min-width:0; }
    .impaye-table td{ height:30px; }
    .impaye-table input, .impaye-table select, .impaye-status{ height:28px; }
    .impaye-table{ table-layout:fixed; min-width:0; }
    .impaye-table input[type=date]{ min-width:0; font-size:13px; padding:0 2px; }
  `;
  document.head.appendChild(st);


  /* --- les deux tableaux côte à côte --------------------------------------- */
  let medCard = document.getElementById('medCard');
  if(!medCard){
    const row = document.createElement('div'); row.className = 'suivi-row';
    baseCard.parentNode.insertBefore(row, baseCard);
    row.appendChild(baseCard);
    medCard = document.createElement('div'); medCard.className = 'impaye-card'; medCard.id = 'medCard';
    row.appendChild(medCard);
  }

  function tracker(cfg){

    const IMPAYE_KEY = cfg.key;
    const ARCHIVE_KEY = cfg.archiveKey; // totaux conservés quand on vide / supprime (statistiques)
    let impaye = { rows: [] };
    let loaded = false;
    let dirty = false; // une mise à jour est arrivée pendant une saisie : on l'affichera après
    let names = [];    // prénoms des gestionnaires (liste déroulante « Fait par »)

    const card = document.getElementById(cfg.cardId);
    if(!card) return;

    /* --- utilitaires -------------------------------------------------------- */
    function norm(v){
      const rows = (v && Array.isArray(v.rows)) ? v.rows : [];
      return { rows: rows.filter(r => r && r.id).map(r => ({
        id: r.id,
        date: r.date || '',
        count: (r.count === '' || r.count == null) ? '' : (Number(r.count) || 0),
        progress: (r.progress === '' || r.progress == null) ? '' : (Number(r.progress) || 0),
        done: !!r.done,
        doneBy: typeof r.doneBy === 'string' ? r.doneBy : ''
      })) };
    }
    function todayLocalIso(){
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    }
    function frDate(iso){ const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}` : '(sans date)'; }
    function total(){ return impaye.rows.reduce((s, r) => s + (Number(r.count) || 0), 0); }
    function totalProgress(){ return impaye.rows.reduce((s, r) => s + (r.done ? (Number(r.count) || 0) : (Number(r.progress) || 0)), 0); }   // « faite » = tout traité ; sinon, où on en est
    function inputFocusedInside(){
      const a = document.activeElement;
      return !!(a && card.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'SELECT'));
    }

    /* --- affichage ---------------------------------------------------------- */
    function nameSelect(r){
      const list = names.slice();
      if(r.doneBy && !list.some(n => n.toLowerCase() === r.doneBy.toLowerCase())) list.push(r.doneBy); // un nom déjà enregistré reste affiché même s'il n'est plus dans la liste
      const opts = ['<option value="">Fait par…</option>'].concat(list.map(n => `<option value="${escapeHtml(n)}"${n.toLowerCase() === (r.doneBy||'').toLowerCase() ? ' selected' : ''}>${escapeHtml(n)}</option>`));
      return `<select data-f="doneBy" class="${r.doneBy ? '' : 'empty'}" aria-label="Fait par">${opts.join('')}</select>`;
    }
    function render(focusRowId){
      dirty = false;
      let body = '';
      if(!impaye.rows.length){
        body = `<tr class="impaye-empty"><td colspan="5">Aucune ligne. Clique sur « + Ajouter une ligne ».</td><td class="impaye-x"></td></tr>`;
      } else {
        body = impaye.rows.map((r, i) => `
          <tr data-id="${escapeHtml(r.id)}" class="${i === 0 ? 'impaye-first' : ''}">
            <td><input type="date" data-f="date" value="${escapeHtml(r.date)}" aria-label="Date"></td>
            <td><input type="number" min="0" step="1" data-f="count" value="${r.count === '' ? '' : r.count}" aria-label="Nombre"></td>
            <td class="impaye-prog${r.done ? ' is-done' : ''}"><input type="number" min="0" step="1" data-f="progress" value="${r.done ? (r.count === '' ? '' : r.count) : (r.progress === '' ? '' : r.progress)}" placeholder="fait…" ${r.done ? 'disabled' : ''} title="Où j'en suis : nombre déjà traité (pour un fichier fait en plusieurs fois)" aria-label="Déjà traité"></td>
            <td><button class="impaye-status" data-act="toggle" title="Cliquer pour marquer FAIT / retirer">${r.done ? 'FAIT' : ''}</button></td>
            <td>${nameSelect(r)}</td>
            <td class="impaye-x"><button data-act="del" title="Supprimer cette ligne" aria-label="Supprimer">✕</button></td>
          </tr>`).join('');
      }
      card.innerHTML = `
        <div class="impaye-head">
          <h2>${cfg.title}</h2>
          <div class="impaye-actions">
            <button class="btn" data-act="add">+ Ajouter une ligne</button>
            <button class="btn-ghost" data-act="clear" title="Réservé au superviseur">Vider</button>
          </div>
        </div>
        <table class="impaye-table"><colgroup><col style="width:25%"><col style="width:16%"><col style="width:16%"><col style="width:14%"><col style="width:29%"><col style="width:26px"></colgroup><tbody>
          ${body}
          <tr class="impaye-total"><td>${cfg.totalLabel}</td><td data-total>${total()}</td><td data-total-prog title="Total déjà traité">${totalProgress()}</td><td></td><td></td><td class="impaye-x"></td></tr>
        </tbody></table>`;
      if(focusRowId){
        const inp = card.querySelector(`tr[data-id="${CSS.escape(focusRowId)}"] input[data-f="count"]`);
        if(inp) inp.focus();
      }
    }
    function updateTotalOnly(){
      const t = card.querySelector('[data-total]');
      if(t) t.textContent = total();
      const tp = card.querySelector('[data-total-prog]');
      if(tp) tp.textContent = totalProgress();
    }
    function refreshIfIdle(focusRowId){
      if(inputFocusedInside() && !focusRowId){ dirty = true; updateTotalOnly(); return; }
      render(focusRowId);
    }
    card.addEventListener('focusout', () => {
      setTimeout(() => { if(dirty && !inputFocusedInside()) render(); }, 0);
    });

    /* --- écritures (transactions, une ligne à la fois) ---------------------- */
    let statusTimer = null;
    async function mutate(mutator, opts){
      opts = opts || {};
      setStatus('Enregistrement…', 'saving');
      try{
        const res = await storageTransaction(IMPAYE_KEY, cur => { const d = norm(cur); mutator(d); return d; });
        impaye = norm(res.value);
        loaded = true;
        refreshIfIdle(opts.focusRowId);
        setStatus('Enregistré', '');
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { const s = document.getElementById('status'); if(s && s.textContent === 'Enregistré') s.textContent = ''; }, 1200);
        return true;
      } catch(e){
        setStatus("Échec de l'enregistrement — réessaie", 'error');
        return false;
      }
    }
    function findLocal(id){ return impaye.rows.find(r => r.id === id); }

    async function addRow(){
      ensureMyName();
      const row = { id: cryptoId(), date: todayLocalIso(), count: '', progress: '', done: false, doneBy: '' };
      const ok = await mutate(d => { d.rows.push(row); }, { focusRowId: row.id });
      if(ok) logChange('a ajouté une ligne au ${cfg.log}');
    }
    async function setField(id, field, value){
      const before = findLocal(id);
      if(!before) return;
      if(before[field] === value) return;
      const patch = { [field]: value };
      if(field === 'doneBy' && value) patch.done = true; // choisir un nom = la ligne est faite
      const oldVals = {}; Object.keys(patch).forEach(k => { oldVals[k] = before[k]; });
      Object.assign(before, patch); // affichage immédiat
      updateTotalOnly();
      const ok = await mutate(d => { const r = d.rows.find(x => x.id === id); if(r) Object.assign(r, patch); });
      if(!ok){ const cur = findLocal(id); if(cur) Object.assign(cur, oldVals); refreshIfIdle(); return; } // échec : on revient à la valeur d'avant plutôt que d'afficher une valeur non enregistrée
      if(field === 'count') logChange(`${cfg.log} : ligne du ${frDate(before.date)} → ${value === '' ? '(vide)' : value}`);
      if(field === 'progress') logChange(`${cfg.log} : ligne du ${frDate(before.date)} → ${value === '' ? '(avancement effacé)' : value + ' déjà traité(s) sur ' + (before.count === '' ? '?' : before.count)}`);
      if(field === 'date') logChange(`${cfg.log} : date modifiée → ${frDate(value)}`);
      if(field === 'doneBy') logChange(value ? `${cfg.log} : ligne du ${frDate(before.date)} (${before.count === '' ? '—' : before.count}) faite par ${value}` : `${cfg.log} : nom retiré sur la ligne du ${frDate(before.date)}`);
    }
    async function toggleDone(id){
      const r = findLocal(id);
      if(!r) return;
      const next = !r.done;
      const ok = await mutate(d => { const x = d.rows.find(y => y.id === id); if(x){ x.done = next; if(!next) x.doneBy = ''; } });
      if(ok) logChange(`${cfg.log} : ligne du ${frDate(r.date)} (${r.count === '' ? '—' : r.count}) ${next ? 'marquée FAIT' : 'remise à faire'}`);
    }
    async function deleteRow(id){
      const idx = impaye.rows.findIndex(r => r.id === id);
      if(idx < 0) return;
      const removed = {...impaye.rows[idx]};
      // La statistique reste : le total de la ligne (si elle est « faite ») est mis de côté AVANT de la supprimer.
      const delta = archiveDelta([removed]);
      if(!(await archiveAdd(delta, 1))){ alert("Impossible de sauvegarder la statistique (connexion ?). La ligne n'a PAS été supprimée."); return; }
      const ok = await mutate(d => { d.rows = d.rows.filter(r => r.id !== id); });
      if(!ok){ await archiveAdd(delta, -1); return; }
      logChange(`a supprimé une ligne du ${cfg.log} (${frDate(removed.date)}, ${removed.count === '' ? '—' : removed.count}) — statistique conservée`);
      showUndoToast('Ligne supprimée (statistique conservée)', async () => {
        await mutate(d => { if(!d.rows.some(r => r.id === removed.id)) d.rows.splice(Math.min(idx, d.rows.length), 0, removed); });
        await archiveAdd(delta, -1);
      });
    }
    async function clearAll(){
      if(!isAdmin){ alert("Réservé au superviseur. Clique d'abord sur \"🔒 Mode superviseur\" et entre le mot de passe."); return; }
      if(!impaye.rows.length) return;
      if(!confirm('Vider tout le tableau « ${cfg.title} » ? (Tu pourras annuler pendant quelques secondes.)')) return;
      const backup = impaye.rows.map(r => ({...r}));
      // Les statistiques sont conservées : on met les totaux (lignes « faites ») de côté AVANT de vider.
      const delta = archiveDelta(backup);
      const archived = await archiveAdd(delta, 1);
      if(!archived){ alert("Impossible de sauvegarder les statistiques (connexion ?). Le tableau n'a PAS été vidé."); return; }
      const ok = await mutate(d => { d.rows = []; });
      if(!ok){ await archiveAdd(delta, -1); return; }
      logChange(`a vidé le ${cfg.log} (${backup.length} ligne(s)) — statistiques conservées`);
      showUndoToast('Tableau vidé (statistiques conservées)', async () => {
        await mutate(d => { backup.forEach(b => { if(!d.rows.some(r => r.id === b.id)) d.rows.push(b); }); });
        await archiveAdd(delta, -1);
      });
    }
    /* Archive des statistiques : { monthly: { 'AAAA-MM': { 'prénom en minuscules' | '~sans-nom': total } }, display: { clé: 'Prénom' } } */
    function archiveDelta(rows){
      const monthly = {}, display = {};
      rows.forEach(r => {
        const n = Number(r && r.count) || 0;
        const m = /^(\d{4})-(\d{2})-\d{2}$/.exec((r && r.date) || '');
        if(!n || !m || !r.done) return; // les lignes « à faire » ne sont pas des statistiques
        const mk = m[1] + '-' + m[2];
        let k;
        if(r.doneBy && String(r.doneBy).trim()){ k = String(r.doneBy).trim().toLowerCase(); display[k] = String(r.doneBy).trim(); }
        else k = '~sans-nom';
        monthly[mk] = monthly[mk] || {};
        monthly[mk][k] = (monthly[mk][k] || 0) + n;
      });
      return { monthly, display };
    }
    async function archiveAdd(delta, sign){
      if(!Object.keys(delta.monthly).length) return true;
      try{
        await storageTransaction(ARCHIVE_KEY, cur => {
          const a = (cur && typeof cur === 'object') ? cur : {};
          a.monthly = a.monthly || {}; a.display = a.display || {};
          Object.keys(delta.monthly).forEach(mk => {
            a.monthly[mk] = a.monthly[mk] || {};
            Object.keys(delta.monthly[mk]).forEach(k => {
              const v = (a.monthly[mk][k] || 0) + sign * delta.monthly[mk][k];
              if(v > 0) a.monthly[mk][k] = v; else delete a.monthly[mk][k];
            });
            if(!Object.keys(a.monthly[mk]).length) delete a.monthly[mk];
          });
          Object.assign(a.display, delta.display);
          return a;
        });
        return true;
      } catch(e){ return false; }
    }

    /* --- événements (délégation : le tableau est redessiné) ----------------- */
    card.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if(!b) return;
      const act = b.dataset.act;
      const tr = b.closest('tr[data-id]');
      if(act === 'add') addRow();
      else if(act === 'clear') clearAll();
      else if(act === 'toggle' && tr) toggleDone(tr.dataset.id);
      else if(act === 'del' && tr) deleteRow(tr.dataset.id);
    });
    card.addEventListener('change', e => {
      const inp = e.target.closest('input[data-f], select[data-f]');
      const tr = e.target.closest('tr[data-id]');
      if(!inp || !tr) return;
      if(inp.dataset.f === 'doneBy'){
        setField(tr.dataset.id, 'doneBy', inp.value);
      } else if(inp.dataset.f === 'progress'){
        const v = inp.value === '' ? '' : Math.max(0, Math.round(Number(inp.value)) || 0);
        setField(tr.dataset.id, 'progress', v);
      } else if(inp.dataset.f === 'count'){
        const v = inp.value === '' ? '' : Math.max(0, Math.round(Number(inp.value)) || 0);
        setField(tr.dataset.id, 'count', v);
      } else {
        setField(tr.dataset.id, 'date', inp.value);
      }
    });

    /* --- chargement + synchro temps réel ------------------------------------ */
    function parseNames(raw){
      try{ const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a.map(p => p && p.name).filter(Boolean) : []; } catch(e){ return []; }
    }
    async function load(){
      try{
        const ppl = await storageGet('po:people'); // lecture tolérante : si elle échoue, la liste déroulante sera juste vide
        names = Array.isArray(ppl) ? ppl.map(p => p && p.name).filter(Boolean) : [];
      } catch(e){ names = []; }
      try{
        const v = await storageGetStrict(IMPAYE_KEY); // erreur réseau => exception, jamais un tableau « vide » écrit par erreur
        impaye = norm(v);
        loaded = true;
        render();
      } catch(e){
        card.innerHTML = `<div class="empty-note">${cfg.title} : connexion impossible, rien n'a été modifié. <button class="btn" data-retry style="margin-left:8px;">Réessayer</button></div>`;
        const r = card.querySelector('[data-retry]');
        if(r) r.addEventListener('click', load);
        return;
      }
      fbDb.ref(dbPath(IMPAYE_KEY)).on('value', snap => {
        let fresh;
        try{ fresh = norm(snap.exists() && snap.val() ? JSON.parse(snap.val()) : null); } catch(e){ return; }
        if(JSON.stringify(fresh) === JSON.stringify(impaye)) return;
        impaye = fresh;
        refreshIfIdle();
      });
      fbDb.ref(dbPath('po:people')).on('value', snap => {
        const fresh = parseNames(snap.exists() ? snap.val() : null);
        if(JSON.stringify(fresh) === JSON.stringify(names)) return;
        names = fresh;
        refreshIfIdle();
      });
    }
    load();

  }

  tracker({ cardId: 'impayeCard', key: 'po:impaye', archiveKey: 'po:impaye-archive', title: 'Suivi impayé', totalLabel: 'TOTAL IMPAYÉ', log: 'suivi impayé' });
  tracker({ cardId: 'medCard', key: 'po:med', archiveKey: 'po:med-archive', title: 'Suivi mises en demeure', totalLabel: 'TOTAL MISES EN DEMEURE', log: 'suivi mises en demeure' });
})();
