// 车库 App（v4.9.69）：参考衣柜/服装店合并模式，顶部切「车型库 / 我的车库」。
// 车型库内置 159 款精选车型（经济热销 / 豪华 / 超跑超豪华 / 18 款颜值两轮 / 13 款概念车），含指导价、落地价估算、
// 买车条件、主要参数；纯本地零联网。看中哪辆收进我的车库、给角色开、并把车写进下一条正文。
import {createView, esc} from './common.js';
import {icon} from './icons.js';
import {ownerKey} from '../core/wardrobe.js';
import {
  GARAGE_POWER, GARAGE_BODY, GARAGE_PRICE, GARAGE_CATALOG, GARAGE_LIMITS,
  garageIsNewEnergy, garagePowerName, garageFindCatalog, garageMatches,
  garageConditionOf, garageCarArt, priceRange,
} from '../core/garage.js?v=4.9.70';

const PAGE_SIZE = 48;

export function garageApp(ctx) {
  const v = createView(ctx, 'garage');
  v.root.classList.add('gd-shell');
  const api = ctx.api || {};
  const win = ctx.win || window;
  let disposed = false;

  let tab = 'catalog';           // 'catalog' 车型库 | 'mine' 我的车库
  let selPower = 'all', selBody = 'all', selBucket = 'all', query = '', limit = PAGE_SIZE;
  let openCarId = '', owner = 'me';
  let myCars = [], drives = [], loaded = false, loadErr = '';
  let fabDlg = null;

  // ---------- 数据 ----------
  const allCars = () => {
    const byId = new Map();
    for (const c of GARAGE_CATALOG) byId.set(c.id, c);
    for (const c of myCars) if (c?.custom) byId.set(c.id, c);
    return [...byId.values()];
  };
  const findCar = id => allCars().find(c => c.id === id) || null;
  const isOwned = id => myCars.some(c => c.id === id);
  const currentDrive = () => drives.find(d => d.owner === owner) || null;

  async function load() {
    try {
      const res = typeof api.garage === 'function' ? await api.garage() : null;
      myCars = (res?.cars || []).filter(c => c && c.name).slice(0, GARAGE_LIMITS.cars);
      drives = res?.drives || [];
      loaded = true; loadErr = '';
    } catch (e) {
      loadErr = e?.message || '车库读取失败';
      loaded = true;
    }
    if (!disposed) render();
  }

  function owners() {
    const list = [{key: 'me', name: (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })(), pic: 'me'}];
    const add = name => {
      name = String(name || '').trim();
      if (!name || name === list[0].name) return;
      const key = ownerKey(name);
      if (!list.some(o => o.key === key)) list.push({key, name, pic: name});
    };
    let contacts = null;
    try { contacts = typeof api.chatContacts === 'function' ? (api.chatContacts() || []) : null; } catch { contacts = null; }
    if (contacts) {
      for (const c of contacts) if (c.source === 'role' || c.role) add(c.name);
    } else {
      try { for (const r of (api.rolesHere?.() || [])) if (r?.name) add(r.name); } catch { /* ignore */ }
    }
    return list;
  }
  const whoName = key => key === 'me' ? (owners()[0]?.name || '我') : String(key || '').replace(/^role:/, '');

  function filtered() {
    const list = allCars();
    const apply = (c, o) => garageMatches(c, o);
    const base = tab === 'mine'
      ? list.filter(c => myCars.some(m => m.id === c.id))
      : list;
    return base.filter(c => apply(c, {power: selPower, body: selBody, bucket: selBucket, query}));
  }
  const tierCount = (kind, val) => {
    const list = allCars().filter(c => tab === 'mine' ? isOwned(c.id) : true);
    return list.filter(c => garageMatches(c, {
      power: kind === 'power' ? val : selPower,
      body: kind === 'body' ? val : selBody,
      bucket: kind === 'bucket' ? val : selBucket,
      query,
    })).length;
  };

  // ---------- HTML 片段 ----------
  function tabsHtml() {
    return `<div class="gd-tabs" role="tablist" aria-label="切换车库页面">
      <button type="button" role="tab" class="gd-tab" data-act="tab" data-tab="catalog" aria-selected="${tab === 'catalog'}">车型库</button>
      <button type="button" role="tab" class="gd-tab" data-act="tab" data-tab="mine" aria-selected="${tab === 'mine'}">我的车库${myCars.length ? `<span class="gd-tab-num">${myCars.length}</span>` : ''}</button>
    </div>`;
  }

  function tierRow(kind, label, options, active) {
    const chips = options.map(o => `<button type="button" class="gd-chip" data-act="tier" data-kind="${kind}" data-val="${esc(o.id)}" aria-pressed="${active === o.id}">
      ${esc(o.name)}<span class="gd-chip-num">${tierCount(kind, o.id)}</span></button>`).join('');
    return `<div class="gd-tier-row"><span class="gd-tier-label">${label}</span><div class="gd-tier-scroll" data-tier-scroll="${kind}">${chips}</div></div>`;
  }

  function peopleHtml() {
    const list = owners();
    if (!list.some(o => o.key === owner)) owner = list.find(o => o.key !== 'me')?.key || 'me';
    return `<div class="gd-people" data-keep-scroll="gd-people" role="group" aria-label="给谁选车">
      ${list.map(o => {
        const d = drives.find(x => x.owner === o.key);
        return `<button type="button" class="gd-person" data-act="owner" data-owner="${esc(o.key)}" aria-pressed="${o.key === owner}">
          <span class="gd-person-dot"${d ? ' data-on="1"' : ''}>${esc(o.name.slice(0, 1))}</span>
          <span class="gd-person-name">${esc(o.name)}${d ? ' · 开车中' : ''}</span>
        </button>`;
      }).join('')}
    </div>`;
  }

  function cardHtml(c) {
    const owned = isOwned(c.id);
    return `<div class="gd-card">
      <button type="button" class="gd-card-main" data-act="open-car" data-id="${esc(c.id)}" aria-label="查看 ${esc(c.name)}">
        <span class="gd-art">${garageCarArt(c)}</span>
        <span class="gd-card-name">${esc(c.name)}</span>
        <span class="gd-card-price">${esc(c.price || priceRange(c.priceMin, c.priceMax))}</span>
        <span class="gd-card-sub">${esc(c.brand || garagePowerName(c.power))} · ${esc(garagePowerName(c.power))}${owned ? ' · 已入车库' : ''}</span>
      </button>
      ${owned ? '' : `<button type="button" class="gd-card-quick" data-act="quick-own" data-id="${esc(c.id)}" aria-label="收进我的车库">${icon('add')}</button>`}
    </div>`;
  }

  function listHtml() {
    if (!loaded) return '<div class="gd-empty"><p>正在打开车库…</p></div>';
    if (loadErr) return `<div class="gd-empty"><p>${esc(loadErr)}</p><button type="button" class="gd-btn-primary" data-act="reload">重新加载</button></div>`;
    const list = filtered(), slice = list.slice(0, limit), rest = list.length - slice.length;
    if (!list.length) {
      return `<div class="gd-empty"><p>${query ? `没找到「${esc(query)}」相关的车` : tab === 'mine' ? '我的车库还是空的，去车型库挑一辆吧' : '这一格暂时没有车型'}</p>
        ${tab === 'catalog' ? '<button type="button" class="gd-btn-primary" data-act="reset-filter">重置筛选</button>' : '<button type="button" class="gd-btn-primary" data-act="tab" data-tab="catalog">去车型库挑车</button>'}</div>`;
    }
    return `<div class="gd-grid">${slice.map(cardHtml).join('')}</div>`
      + (rest > 0 ? `<button type="button" class="gd-more-btn" data-act="load-more">再显示 ${Math.min(PAGE_SIZE, rest)} 款（还有 ${rest} 款）</button>` : '');
  }

  function detailHtml(c) {
    const cond = garageConditionOf(c), owned = isOwned(c.id);
    const kv = (k, val) => val ? `<div class="gd-kv"><span>${esc(k)}</span><strong>${esc(val)}</strong></div>` : '';
    const specs = (c.specs || []).map(s => `<li>${esc(s)}</li>`).join('');
    return `<div class="gd-detail">
      <div class="gd-detail-top">
        <button type="button" class="gd-back-btn" data-act="back">‹ 车库</button>
        <strong class="gd-detail-ttl">车型详情</strong>
        <span class="gd-detail-tag">${esc(garagePowerName(c.power))}</span>
      </div>
      <div class="gd-detail-scroll" data-keep-scroll="gd-detail-scroll">
        <div class="gd-detail-hero">${garageCarArt(c, {large: true})}</div>
        <div class="gd-detail-head">
          <h2>${esc(c.name)}</h2>
          <p>${esc([c.brand, c.body, garagePowerName(c.power)].filter(Boolean).join(' · '))}</p>
          <div class="gd-detail-price"><span>参考指导价</span><strong>${esc(c.price || priceRange(c.priceMin, c.priceMax))}</strong></div>
          ${c.summary ? `<p class="gd-detail-summary">${esc(c.summary)}</p>` : ''}
        </div>
        <section class="gd-sec">
          <h3>价格与落地价</h3>
          ${kv('指导价', c.price || priceRange(c.priceMin, c.priceMax))}
          ${kv('落地价估算', cond.landing)}
          ${kv('首付参考', cond.down)}
          ${kv('分期月供', cond.monthly)}
          ${kv('购置税', cond.tax)}
          <p class="gd-sec-note">以上为参考估算，实际成交价、保险和金融方案以当地门店为准。</p>
        </section>
        <section class="gd-sec">
          <h3>买车条件</h3>
          ${kv('购车补贴', cond.subsidy)}
          ${kv('上牌', cond.plate)}
          ${kv('驾照要求', cond.license)}
          ${kv('限行提示', cond.limit)}
          ${kv('特别提醒', cond.extra)}
        </section>
        <section class="gd-sec">
          <h3>车辆参数</h3>
          ${specs ? `<ul class="gd-specs">${specs}</ul>` : '<p class="gd-sec-note">这款车暂无预设参数，可在自定义补充里填写。</p>'}
        </section>
        <p class="gd-sec-note">${garageIsNewEnergy(c) ? '新能源政策依据：2026~2027 年购置税减半征收，每辆乘用车减税上限 1.5 万元。' : '政策以上牌地交管与税务部门最新规定为准。'}</p>
      </div>
      <div class="gd-cta">
        <button type="button" class="gd-cta-sub" data-act="drive-car" data-id="${esc(c.id)}">${icon('car')}给角色开</button>
        <button type="button" class="gd-cta-main" data-act="${owned ? 'unown-car' : 'own-car'}" data-id="${esc(c.id)}">${owned ? '从我的车库移除' : icon('add') + '收进我的车库'}</button>
      </div>
    </div>`;
  }

  function homeHtml() {
    const list = filtered();
    return `<div class="gd-store-shell">
      <div class="gd-top">
        <div class="gd-nav">
          <h1 class="gd-title">车库</h1>
          <div class="gd-nav-actions">
            <button type="button" class="gd-circle-btn" data-act="menu" aria-label="车库菜单">${icon('more')}</button>
            <button type="button" class="gd-add-btn" data-act="add-car">${icon('add')}<span>添车</span></button>
          </div>
        </div>
        ${tabsHtml()}
      </div>
      <div class="gd-body">
        <section class="gd-main">
          ${tab === 'mine' ? peopleHtml() : ''}
          <div class="gd-toolbar">
            <form class="gd-search-form" data-gd-search-form="1">
              ${icon('search')}<input type="search" data-field="garageSearch" data-gd-input="1" value="${esc(query)}" placeholder="搜车名、品牌、参数：小米、SUV、电动自行车…" aria-label="搜索车型" autocomplete="off">
              ${query ? `<button type="button" data-act="clear-search" aria-label="清空搜索">${icon('close')}</button>` : ''}
            </form>
          </div>
          <div class="gd-tier-panel" data-tier-panel="1">
            ${tierRow('power', '能源', GARAGE_POWER, selPower)}
            ${tierRow('body', '车体', GARAGE_BODY, selBody)}
            ${tierRow('bucket', '价位', GARAGE_PRICE, selBucket)}
          </div>
          <div class="gd-list-meta"><span>${list.length} 款</span><span>${tab === 'catalog' ? '价格为参考，以门店为准' : '给角色挑一辆开出去'}</span></div>
          <div class="gd-grid-scroll" data-keep-scroll="garage-grid"><div data-grid-slot>${listHtml()}</div></div>
        </section>
      </div>
      <button type="button" class="wd-fab gd-fab" data-act="open-drive" data-on="${currentDrive() ? 1 : 0}" aria-label="${esc(whoName(owner) + (currentDrive() ? '正在开车，点击查看' : '还没选车，点击查看'))}">
        <span class="wd-fab-ic">${icon('car')}</span>
        <span class="wd-fab-badge"${currentDrive() ? '' : ' hidden'}>1</span>
      </button>
    </div>`;
  }

  function render() {
    if (disposed) return;
    if (openCarId) {
      const c = findCar(openCarId);
      if (c) { v.draw(detailHtml(c)); return; }
      openCarId = '';
    }
    v.draw(homeHtml(), root => {
      const sc = root.querySelector('[data-tier-scroll="power"]');
      if (sc) sc.scrollLeft = 0;
    });
  }

  // ---------- 交互弹层 ----------
  function openDriveSheet() {
    fabDlg?.close();
    const d = ctx.dialog(`正在开 · ${whoName(owner)}`, driveSheetHtml(), {over: true});
    fabDlg = d;
    d.onClose(() => { if (fabDlg === d) fabDlg = null; });
    d.body.addEventListener('click', async e => {
      const btn = e.target.closest('button[data-gd]');
      if (!btn) return;
      const act = btn.dataset.gd;
      if (act === 'close') { d.close(); return; }
      if (act === 'clear') {
        try { await api.clearGarageDrive?.(owner); await load(); d.close(); ctx.notify('已下车'); } catch (err) { ctx.notify(err?.message || '操作失败', {error: true}); }
        return;
      }
      if (act === 'apply') {
        const ta = d.body.querySelector('[data-drive-text]');
        const text = ta?.value.trim();
        const dr = currentDrive();
        if (!text) { ctx.notify('先写一下开的是什么车'); return; }
        try { await api.setGarageDrive?.({owner, text, cars: dr?.cars || [], from: 'phone'}); await load(); d.close(); ctx.notify(`已代入：下一次生成正文时，${whoName(owner)}会开这辆车出现`); }
        catch (err) { ctx.notify(err?.message || '操作失败', {error: true}); }
        return;
      }
      if (act === 'pick') {
        const d2 = ctx.dialog('选一辆车开', `<div class="gd-pick-list">
          ${(myCars.length ? myCars : allCars().slice(0, 30)).map(c => `<button type="button" class="gd-pick-row" data-pick-id="${esc(c.id)}"><span>${esc(c.name)}</span><small>${esc(c.price || priceRange(c.priceMin, c.priceMax))}</small></button>`).join('')}
        </div>`, {over: true});
        d2.body.addEventListener('click', async ev => {
          const row = ev.target.closest('[data-pick-id]');
          if (!row) return;
          const c = findCar(row.dataset.pickId);
          if (!c) return;
          d2.close();
          if (!isOwned(c.id)) { try { await api.saveGarageCar?.({...c, owner}); } catch { /* ignore */ } }
          await driveCar(c, {silent: true});
          d.close();
          openDriveSheet();
        });
      }
    });
  }

  function driveSheetHtml() {
    const dr = currentDrive();
    return `<div class="gd-sheet">
      <div class="gd-sheet-head"><strong>${esc(whoName(owner))}的座驾</strong><button type="button" class="gd-link-btn" data-gd="close">关闭</button></div>
      ${dr ? `<p class="gd-sheet-hint">${dr.pending ? '待代入正文' : dr.from === 'story' ? '正文同步' : '已告诉正文'}</p>
        <textarea class="gd-drive-text" data-drive-text rows="3" maxlength="${GARAGE_LIMITS.text}" placeholder="例如：开着小米 SU7 去见她">${esc(dr.text)}</textarea>
        <div class="gd-sheet-acts">
          <button type="button" class="gd-btn-primary" data-gd="apply">${icon('check')}代入正文</button>
          <button type="button" class="gd-btn-sub" data-gd="pick">换一辆</button>
          <button type="button" class="gd-btn-ghost" data-gd="clear">下车</button>
        </div>` : `<p class="gd-sheet-empty">还没选车。点「挑一辆车」从车库里选，或直接写一句座驾描述。</p>
        <div class="gd-sheet-acts">
          <button type="button" class="gd-btn-primary" data-gd="pick">挑一辆车</button>
          <button type="button" class="gd-btn-sub" data-gd="apply">手写座驾并代入正文</button>
        </div>`}
    </div>`;
  }

  async function driveCar(c, {silent = false} = {}) {
    if (!c) return;
    const text = `${c.name}${c.brand && !c.name.includes(c.brand) ? '（' + c.brand + '）' : ''}${c.price ? '，' + c.price : ''}`;
    try {
      await api.setGarageDrive?.({owner, text, cars: [c.id], from: 'phone'});
      await load();
      if (!silent) ctx.notify(`已让${whoName(owner)}开「${c.name}」，下一次正文自动代入`);
    } catch (err) { ctx.notify(err?.message || '操作失败', {error: true}); }
  }

  function openAddSheet() {
    const opts = GARAGE_POWER.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    const bodies = GARAGE_BODY.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    const d = ctx.dialog('补录一辆车', `<div class="gd-sheet gd-add-sheet">
      <p class="gd-sheet-hint">内置目录里没有的款式，可以自己添进来，价格与条件都能写。</p>
      <label class="gd-field">车名 *<input data-f="name" maxlength="${GARAGE_LIMITS.name}" placeholder="例如：比亚迪 汉 EV 荣耀版"></label>
      <label class="gd-field">品牌<input data-f="brand" maxlength="30" placeholder="例如：比亚迪"></label>
      <div class="gd-field-row">
        <label class="gd-field">能源<select data-f="power">${opts}</select></label>
        <label class="gd-field">车体<select data-f="body">${bodies}</select></label>
      </div>
      <div class="gd-field-row">
        <label class="gd-field">指导价下限（万）<input data-f="priceMin" type="number" min="0" step="0.01" placeholder="例如：16.98"></label>
        <label class="gd-field">指导价上限（万）<input data-f="priceMax" type="number" min="0" step="0.01" placeholder="例如：22.58"></label>
      </div>
      <label class="gd-field">一句话亮点<input data-f="summary" maxlength="160" placeholder="例如：续航长、配置高"></label>
      <label class="gd-field">主要参数（每行一条）<textarea data-f="specs" rows="3" placeholder="纯电续航约 600km&#10;5座 · 4995×1910×1495mm"></textarea></label>
      <div class="gd-sheet-acts"><button type="button" class="gd-btn-primary" data-gd="save">${icon('check')}收进我的车库</button><button type="button" class="gd-btn-sub" data-gd="cancel">取消</button></div>
    </div>`, {over: true});
    d.body.addEventListener('click', async e => {
      const btn = e.target.closest('button[data-gd]');
      if (!btn) return;
      if (btn.dataset.gd === 'cancel') { d.close(); return; }
      const val = f => d.body.querySelector(`[data-f="${f}"]`)?.value?.trim() || '';
      const name = val('name');
      if (!name) { ctx.notify('先填车名'); return; }
      const specs = val('specs').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 6);
      const power = val('power') || 'fuel', body = val('body') || '轿车';
      try {
        await api.saveGarageCar?.({name, brand: val('brand'), power, body, priceMin: Number(val('priceMin')) || 0, priceMax: Number(val('priceMax')) || 0, summary: val('summary'), specs, owner});
        d.close(); await load(); ctx.notify(`已把「${name}」收进我的车库`);
      } catch (err) { ctx.notify(err?.message || '保存失败', {error: true}); }
    });
  }

  function openMenu() {
    const d = ctx.dialog('车库说明', `<div class="gd-sheet">
      <p class="gd-sheet-hint">车型库内置 159 款精选车型：经济热销款、豪华主力、当代超跑与超豪华、18 款高颜值两轮电动车、13 款概念车，价格和买车条件都是参考估算，实际以当地门店和交管部门为准。</p>
      <p class="gd-sheet-hint">看中的车点「收进我的车库」，再点「给角色开」，下一次聊天正文就会带上这辆车。目录里没有的款式点右上角「添车」自己补录。</p>
      <p class="gd-sheet-hint">全部数据只存在本机，不联网抓网站，不会把酒馆服务器拖卡。</p>
      <div class="gd-sheet-acts"><button type="button" class="gd-btn-primary" data-gd="close">知道了</button></div>
    </div>`, {over: true});
    d.body.addEventListener('click', e => { if (e.target.closest('[data-gd="close"]')) d.close(); });
  }

  // ---------- 事件 ----------
  v.root.addEventListener('submit', e => {
    if (e.target.matches('[data-gd-search-form]')) e.preventDefault();
  });
  v.on('input', '[data-gd-input]', el => {
    query = el.value || ''; limit = PAGE_SIZE;
    const slot = v.root.querySelector('[data-grid-slot]');
    if (slot) slot.innerHTML = listHtml();
    const meta = v.root.querySelector('.gd-list-meta span');
    if (meta) meta.textContent = `${filtered().length} 款`;
    const panel = v.root.querySelector('[data-tier-panel]');
    if (panel) {
      const sl = {};
      for (const s of panel.querySelectorAll('[data-tier-scroll]')) sl[s.dataset.tierScroll] = s.scrollLeft;
      panel.innerHTML = ['power', 'body', 'bucket'].map((k, i) => tierRow(k, ['能源', '车体', '价位'][i], [GARAGE_POWER, GARAGE_BODY, GARAGE_PRICE][i], [selPower, selBody, selBucket][i])).join('');
      for (const s of panel.querySelectorAll('[data-tier-scroll]')) s.scrollLeft = sl[s.dataset.tierScroll] || 0;
    }
    const clear = v.root.querySelector('[data-act="clear-search"]');
    if (clear) clear.hidden = !query;
  });

  v.root.addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || !v.root.contains(btn)) return;
    const act = btn.dataset.act, id = btn.dataset.id;
    if (act === 'tab') { tab = btn.dataset.tab === 'mine' ? 'mine' : 'catalog'; openCarId = ''; limit = PAGE_SIZE; render(); return; }
    if (act === 'owner') { owner = btn.dataset.owner; render(); openDriveSheet(); return; }
    if (act === 'tier') {
      const kind = btn.dataset.kind, val = btn.dataset.val || 'all';
      if (kind === 'power') selPower = val; else if (kind === 'body') selBody = val; else if (kind === 'bucket') selBucket = val;
      limit = PAGE_SIZE; render();
      const sc = v.root.querySelector(`[data-tier-scroll="${kind}"]`);
      if (sc) sc.scrollLeft = btn.offsetLeft - 12;
      return;
    }
    if (act === 'open-car') { openCarId = id; render(); return; }
    if (act === 'back') { openCarId = ''; render(); return; }
    if (act === 'load-more') { limit += PAGE_SIZE; const slot = v.root.querySelector('[data-grid-slot]'); if (slot) slot.innerHTML = listHtml(); return; }
    if (act === 'reset-filter') { selPower = selBody = selBucket = 'all'; query = ''; limit = PAGE_SIZE; render(); return; }
    if (act === 'clear-search') { query = ''; limit = PAGE_SIZE; render(); return; }
    if (act === 'reload') { load(); return; }
    if (act === 'menu') { openMenu(); return; }
    if (act === 'add-car') { openAddSheet(); return; }
    if (act === 'open-drive') { openDriveSheet(); return; }
    if (act === 'own-car' || act === 'quick-own') {
      const c = findCar(id); if (!c) return;
      try { await api.saveGarageCar?.({...c, owner}); await load(); ctx.notify(`已把「${c.name}」收进我的车库`); } catch (err) { ctx.notify(err?.message || '保存失败', {error: true}); }
      return;
    }
    if (act === 'unown-car') {
      try { await api.deleteGarageCar?.([id]); await load(); ctx.notify('已从我的车库移除'); } catch (err) { ctx.notify(err?.message || '操作失败', {error: true}); }
      return;
    }
    if (act === 'drive-car') { const c = findCar(id); if (c) await driveCar(c); return; }
  });

  v.root.addEventListener('keydown', e => { if (e.key === 'Escape' && openCarId) { openCarId = ''; render(); } });

  // 详情路径挂在列表路径下面，返回时 common.js 自动恢复列表滚动位置（v4.9.39 同款修法）
  const basePath = () => ['garage', tab];
  v.pagePath = () => openCarId ? [...basePath(), 'detail', openCarId] : basePath();
  v.back = () => {
    if (openCarId) { openCarId = ''; render(); return true; }
    if (tab === 'mine') { tab = 'catalog'; render(); return true; }
    return false;
  };
  v.refresh = () => load();
  v.onGarage = () => load();
  const baseDispose = v.dispose;
  v.dispose = () => { disposed = true; fabDlg?.close(); baseDispose(); };

  render();
  load();
  return v;
}
