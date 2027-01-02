// 衣柜, tavern side (core/wardrobe.js): a photo of clothes recognized by a model that sees, an outfit put together, a
// 试穿图 drawn (paid only when the phone asked), what was put on told to the next story reply once, and the story's
// hidden <outfit> lines followed (who wears what now), with no request of their own.
import {recognizeRequest, parseRecognition, recognizeBatchRequest, parseRecognitionBatch, WARDROBE_RECOGNITION_MAX, WARDROBE_PHOTO_MAX, wardrobePhotos, wornClothingTags, suggestRequest, cleanOutfit, splitRequest, parseSplit, wearText, outfitRule, parseOutfits, ownerKey, ownerName, sameWardrobeDrawing, WARDROBE_DRAW_MAX, WARDROBE_LIMITS, detailedOutfitRule, detailedOutfits, applyDetailedOutfit, clothing, pickRequest, parsePick, closetRule} from './core/wardrobe.js?v=4.9.73';
import {genderOf, pictureInputs, photoPicture, descriptionTagsRequest, englishTagsAnswer, hasEnglishTags, tagTextAnswer} from './core/draw.js';
import {findRoute} from './core/routes.js';
import {plainStory} from './core/chat.js';
import {activeText} from './core/llm.js';
import {requestAssistantText, hasCompletionService, loadCompletionModule} from './host-assistant.js';
import {pictureUrl} from './host-chat.js';
import {naiFeatures} from './core/novelai.js';
import {garageDriveText} from './core/garage.js?v=4.9.73';

// onChange (0.9.35, 衣柜 × 聊天): told whose clothes a story reply changed ([{name, text}], roles only), after they are kept.
export function createWardrobeHost({context, settings, backend, notice = () => {}, ask = requestAssistantText, loadCompletion = loadCompletionModule, picture = pictureUrl, onChange = () => {}, cutout = async blob => (await import('./ui/cutout-editor.js')).automaticCutout(blob)}) {
  const userName = () => context()?.name1 || '我';
  /** Whether the text model sees pictures (a tavern connection when the tavern says so; a custom one is tried). */
  async function sees(ctx = context()) {
    if (activeText(settings().text).source === 'custom') return true;
    if (!hasCompletionService(ctx)) return false;
    try { return !!(await loadCompletion()).isImageInliningSupported?.(); } catch { return false; }
  }
  const itemError = message => Object.assign(Error(message), {code: 'ITEM'});
  /** Describe a staged or saved photo without writing to the wardrobe. */
  async function categories() { return (await backend.wardrobe()).categories; }
  async function inspect({photoId, photoIds, blob, blobs} = {}) {
    const ctx = context();
    if (!await sees(ctx)) throw Error('现在的文字模型看不了图片：换一个能看图的模型，或者自己写描述');
    const list = [];
    if (Array.isArray(blobs)) {
      for (const b of blobs) if (b) list.push(b);
    } else if (blob) {
      list.push(blob);
    }
    const ids = Array.isArray(photoIds) ? photoIds : photoId ? [photoId] : [];
    for (const id of ids) {
      if (!id || list.length >= WARDROBE_PHOTO_MAX) break;
      const got = (await backend.library.getPhoto(id))?.blob;
      if (got) list.push(got);
    }
    const chosen = list.slice(0, WARDROBE_PHOTO_MAX);
    if (!chosen.length) throw itemError('这张照片已经不在相册里了');
    const current = settings();
    const choices = await categories();
    const urls = await Promise.all(chosen.map(item => picture(item)));
    const got = parseRecognition(await ask(ctx, backend, current, recognizeRequest(urls.length === 1 ? urls[0] : urls, current.promptRules, choices), {label: '衣柜 · 识别', use: 'wardrobe'}), choices);
    if (!got.description) throw itemError('模型没说出这件衣服是什么样的：再试一次，或者自己写描述');
    return got;
  }
  async function recognize(itemId, {onlyEmpty = false} = {}) {
    const item = (await backend.wardrobe()).items.find(x => x.id === itemId);
    const photos = wardrobePhotos(item);
    if (!photos.length) throw itemError('这件衣服没有照片');
    if (onlyEmpty && item.description) return item;
    const got = await inspect({photoIds: photos});
    return saveRecognition(item, got);
  }
  async function saveRecognition(item, got) {
    const latest = (await backend.wardrobe()).items.find(x => x.id === item.id);
    if (!latest || latest.updatedAt !== item.updatedAt || JSON.stringify(wardrobePhotos(latest)) !== JSON.stringify(wardrobePhotos(item))) throw itemError('识别时衣物已编辑或移除，结果没有写入');
    return backend.saveWardrobeItem({...latest, name: got.name || latest.name, category: got.category || latest.category, description: got.description, ...(latest.shared && !latest.cut && got.cut ? {cut:got.cut} : {}), recognized: true});
  }
  async function recognizeBatch(ids) {
    const ctx = context(), current = settings();
    if (!await sees(ctx)) throw Error('现在的文字模型看不了图片，可以自己填写描述');
    const all = (await backend.wardrobe()).items;
    const items = [...new Set(ids)].slice(0, WARDROBE_RECOGNITION_MAX).map(id => all.find(item => item.id === id)).filter(item => item?.photoId && !item.description);
    const inputs = [];
    for (const item of items) {
      const row = await backend.library.getPhoto(item.photoId);
      if (row?.blob) inputs.push({item, image:await picture(row.blob)});
    }
    if (!inputs.length) return [];
    const choices = await categories();
    const result = parseRecognitionBatch(await ask(ctx, backend, current, recognizeBatchRequest(inputs.map(x => x.image), current.promptRules, choices), {label:'衣柜 · 批量识别', use:'wardrobe'}), inputs.length, choices);
    const done = [];
    for (const [index, got] of result) {
      try { done.push((await saveRecognition(inputs[index].item, got)).id); }
      catch (error) { if (error.code !== 'ITEM') throw error; }
    }
    return done;
  }
  /** 某个人衣柜里的衣服编号（members 成员表；老数据没表时退回旧规则：自己名下 + 通用）。 */
  const memberSet = (wardrobe, owner) => {
    const doc = (wardrobe?.members || []).find(m => m.owner === owner);
    return doc ? new Set(doc.refs || []) : null;
  };
  const ownedBy = (wardrobe, item, owner) => {
    const ids = memberSet(wardrobe, owner);
    return ids ? ids.has(item.id) : (item.owner === owner || item.shared);
  };
  /** 角色设定（身份、外貌、性格、背景）：给 AI 配衣读，尽量拼成一段。 */
  function roleProfile(name, ctx, s) {
    const bits = [], route = findRoute(s.routes || [], name);
    if (route?.appearance) bits.push('外貌/绘图标签：' + String(route.appearance).replace(/\s+/g, ' ').slice(0, 600));
    const cards = Array.isArray(ctx?.characters) ? ctx.characters : [];
    const card = cards.find(c => c?.name === name) || (cards[ctx?.characterId]?.name === name ? cards[ctx.characterId] : null);
    if (card) {
      const clean = (v, max) => String(v || '').replace(/\{\{char\}\}/gi, name).replace(/\{\{user\}\}/gi, userName()).replace(/\s+/g, ' ').trim().slice(0, max);
      if (card.description) bits.push('简介：' + clean(card.description, 700));
      if (card.personality) bits.push('性格：' + clean(card.personality, 300));
      if (card.scenario) bits.push('背景：' + clean(card.scenario, 300));
    }
    if (!bits.length && name === userName()) {
      const persona = ctx?.power_user?.persona_description || ctx?.persona || '';
      if (persona) bits.push('人设：' + String(persona).replace(/\s+/g, ' ').slice(0, 800));
    }
    return bits.join('\n');
  }
  /** AI 配衣：读角色设定，从衣柜库里按风格各挑 5–10 件（catalog 由手机端按风格分好组传进来）。 */
  async function pick({ owner, wearer, catalog = [] } = {}) {
    try {
      const ctx = context(), s = settings(), groups = [], byIndex = new Map();
      let index = 0;
      for (const g of Array.isArray(catalog) ? catalog : []) {
        const style = String(g?.style || '').trim().slice(0, 20), rows = [];
        for (const it of Array.isArray(g?.items) ? g.items : []) {
          const id = String(it?.id || '');
          if (!id.startsWith('wardrobe:item:') || id.length > 120) continue;
          if (rows.length >= 24) break;
          const n = ++index;
          byIndex.set(n, id);
          rows.push({index: n, name: String(it?.name || '衣物').slice(0, 24), part: String(it?.part || '').slice(0, 10), desc: String(it?.desc || '').replace(/\s+/g, ' ').slice(0, 20)});
        }
        if (style && rows.length) groups.push({style, items: rows});
      }
      if (!groups.length) throw Error('衣柜库里还没有能按风格分类的衣服，先去衣柜库添加几件');
      const name = String(wearer || ownerName(owner, userName()));
      const prompt = pickRequest({prompts: s.promptRules, wearer: name, profile: roleProfile(name, ctx, s), catalog: groups});
      const label = '衣柜 · AI 配衣';
      // 和「识图」走同一个已验证通道（requestAssistantText → 酒馆 ChatCompletionService 结构化消息），
      // 不走 generateRaw 字符串拼接（后者会展开提示词里的 {{宏}}，角色卡/描述含 {{}} 时容易在酒馆内部报英文错）。
      const runOnce = async msgs => {
        const res = await ask(ctx, backend, s, msgs, {label, use: 'wardrobe'});
        return typeof res === 'string' ? res : String(res?.text || '');
      };
      let raw = await runOnce(prompt);
      let got = parsePick(raw, groups);
      if (![...got.values()].some(a => a.length)) {
        backend.reportDiagnostic?.('衣柜 · AI 配衣', {message: '第一次返回未解析出编号，自动重试一次', answer: String(raw || '').slice(0, 3000)}, 'warn');
        const retryPrompt = [prompt[0], {role: 'user', content: '只输出一个 JSON 对象：键是上面列出的风格名，值是挑中的编号数组（每种风格 5 到 10 个数字）。不要解释、不要代码块。'}];
        raw = await runOnce(retryPrompt);
        got = parsePick(raw, groups);
      }
      const picks = [...got].map(([style, nums]) => ({style, ids: nums.map(n => byIndex.get(n)).filter(Boolean)})).filter(x => x.ids.length);
      if (!picks.length) {
        backend.reportDiagnostic?.('衣柜 · AI 配衣', {message: 'AI 配衣两次都没解析到衣服编号', answer: String(raw || '').slice(0, 3000)}, 'error');
        throw Error('模型这次没按格式挑出衣服（原话已记在日志 App），请再点一次');
      }
      return {picks, total: picks.reduce((n, x) => n + x.ids.length, 0)};
    } catch (error) {
      try { backend.reportDiagnostic?.('衣柜 · AI 配衣', error, 'error'); } catch { /* ignore */ }
      const msg = String(error?.message || error || '未知错误').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
      // 带中文前缀抛出：避免手机把英文错误吞成「小手机这里出了点问题」，直接让你看到真实原因
      throw Error(/^AI 配衣/.test(msg) ? msg : `AI 配衣失败：${msg || '请再试一次'}`);
    }
  }
  /** What the story is at now, briefly (the last two replies), so an outfit fits the scene. */
  const scene = ctx => (ctx?.chat || []).filter(m => !m.is_user && !m.is_system && typeof m.mes === 'string').slice(-2).map(m => plainStory(m.mes, [], settings().narration)).join(' ').slice(-600);
  /** An outfit put together for someone: from the 衣柜 (the pieces picked, else all with words) or designed from a wish. */
  async function suggest({owner, mode = 'closet', wish = '', itemIds = [], includeItems = false} = {}) {
    const ctx = context(), wardrobe = await backend.wardrobe(), {items, wears} = wardrobe;
    const pool = items.filter(x => ownedBy(wardrobe, x, owner) && x.description && (!itemIds.length || itemIds.includes(x.id)));
    if (mode === 'closet' && !pool.length) throw Error('衣柜里还没有写了描述的衣服：先放几件进来，或者换成「自由设计」');
    if (mode !== 'closet' && !String(wish).trim()) throw Error('先写下想要什么样的');
    const identify = includeItems && mode === 'closet';
    const prompt = suggestRequest({prompts: settings().promptRules, wearer: ownerName(owner, userName()), mode, wish, pool,
      last: wears.find(w => w.owner === owner)?.text || '', scene: scene(ctx), identify});
    const raw = await backend.generateText(ctx, {use:'wardrobe', prompt, plainText:true, trimNames:false, responseLength:identify ? 1700 : 1400});
    let text = cleanOutfit(raw), usedItems = [];
    if (identify) {
      const answer = String(raw ?? '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
      if (answer.includes('{')) {
        try {
          const outfit = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
          text = cleanOutfit(typeof outfit?.text === 'string' ? outfit.text : '');
          usedItems = [...new Set(Array.isArray(outfit?.items) ? outfit.items : [])].flatMap(index =>
            Number.isInteger(index) && index >= 1 && index <= WARDROBE_LIMITS.pool && pool[index - 1] ? [pool[index - 1].id] : []);
        } catch { /* Some custom presets reply in plain prose. */ }
      }
    }
    if (!text) throw Error('模型没搭出来，再试一次');
    return includeItems ? {text, items:usedItems} : text;
  }
  /**
   * 存成一套 (0.9.33): kept with the pieces it is made of. Designed freely, it is split into pieces first (one request), and
   * they go into the 衣柜 as words (one already there, the same name and words, is used again); from the 衣柜, the pieces
   * picked. The same words kept again are not kept twice: {again: true}. Answers {set, added}.
   */
  async function saveOutfit({owner, text, mode = 'closet', itemIds = [], photoId = '', pieces: recorded, tags, recordedAt} = {}) {
    const words = cleanOutfit(text);
    if (!words) throw Error('先搭一套');
    const {items, sets, members} = await backend.wardrobe(), wardrobe = {items, sets, members}, same = sets.find(s => s.owner === owner && (recordedAt ? s.recordedAt === recordedAt : s.description === words.slice(0, WARDROBE_LIMITS.wear)));
    if (same) {
      const changes = {...(photoId && same.photoId !== photoId ? {photoId} : {}), ...(tags && !same.tags ? {tags} : {})};
      return {set: Object.keys(changes).length ? await backend.saveWardrobeSet({id:same.id, ...changes}) : same, added:0, again:true};
    }
    let ids = itemIds.filter(id => items.some(x => x.id === id && ownedBy(wardrobe, x, owner))), added = 0;
    if (mode === 'free' || Array.isArray(recorded)) {
      let pieces;
      if (Array.isArray(recorded)) pieces = clothing(recorded);
      else {
        const choices = await categories();
        pieces = parseSplit(await backend.generateText(context(), {use:'wardrobe', prompt:splitRequest(words, settings().promptRules, choices),
          plainText:true, trimNames:false, responseLength:4500}), choices);
      }
      if (!pieces.length && mode === 'free') throw Error('模型没把这套拆成单件衣服，再试一次');
      ids = [];
      for (const piece of pieces) {
        const kept = piece.itemId ? items.find(x => x.id === piece.itemId && ownedBy(wardrobe, x, owner))
          : items.find(x => (ownedBy(wardrobe, x, owner) || !Array.isArray(recorded) && x.shared) && x.name === piece.name && x.description === piece.description);
        if (kept) { ids.push(kept.id); continue; }
        const {name, category, description, tags} = piece;
        ids.push((await backend.saveWardrobeItem({owner, name, category, description, naiTags:tags})).id);
        added++;
      }
    }
    const set = await backend.saveWardrobeSet({owner, name: `搭配 ${sets.length + 1}`, description: words, photoId, items: [...new Set(ids)], tags, recordedAt});
    return {set, added, again: false};
  }
  /**
   * 试穿图: someone drawn wearing it, with their saved look (角色 App). A picture that costs money is only drawn when
   * allowPaid (the phone asks first): before that not even the words for its tags are spent. The picture goes to the album.
   */
  let lastTryOnTags;
  async function tryOn({owner, text, tags: savedTags, allowPaid = false} = {}) {
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '还没有设置绘图引擎');
    const name = ownerName(owner, userName()), outfit = String(text || '').trim();
    if (!outfit) throw Error('先搭一套');
    const paid = () => Object.assign(Error(backend.paidPrompt().note), {code: 'PAID', prompt: backend.paidPrompt()});
    if (!allowPaid && backend.drawQuote?.()?.free === false) throw paid();
    const current = backend.seen || settings(), role = findRoute(current.routes, name);
    const fixed = !!(role?.appearance?.trim() || role?.ref);
    const words = fixed ? outfit : `${name}，${outfit}`;
    const instructions = fixed
      ? '本次只转换当前衣着的可见细节。角色外貌会另外注入，请勿生成角色名、原作名、发型、肤色、体貌、姿势或人数标签。'
      : '画面里是一位人物穿着这套衣服，保留衣着描述的细节。已有作品中的人物可用英文角色识别标签。';
    const tagKey = JSON.stringify([owner, words, instructions]);
    let tags = englishTagsAnswer(savedTags) || (lastTryOnTags?.key === tagKey ? lastTryOnTags.tags : '');
    if (!tags) {
      const prompt = descriptionTagsRequest(current, words, {instructions});
      tags = englishTagsAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:Math.min(6000, 1500 + words.length * 3)}));
      if (!tags) throw Error('文字模型没有返回试穿图的英文绘图标签，再试一次');
      lastTryOnTags = {key:tagKey, tags};
    }
    const picture = fixed
      ? {spec:{tags:[genderOf(role.appearance) ? '1' + genderOf(role.appearance) : '', 'solo', 'full body'].filter(Boolean).join(', '), cast:[{name:role.name, tags}]}}
      : photoPicture(current, {text:words, tags, owner:name, names:[...current.routes.map(r => r.name), userName()]});
    const input = pictureInputs(current, picture, '');
    try { return (await backend.generateImage({...input, allowPaid, name: `衣柜试穿-${name}`, key: `wardrobe:${owner}:${Date.now()}`, label: `衣柜 · ${name}`})).photoId; }
    catch (error) { if (error?.code === 'PAID') throw paid(); throw error; }
  }

  /**
   * Who is in the story just now (0.9.33, for the row of faces when there are many): the user and the roles named or
   * speaking in the last few messages, as 衣柜 owners.
   */
  function present() {
    const ctx = context(), text = (ctx?.chat || []).filter(m => !m.is_system && typeof m.mes === 'string').slice(-6).map(m => `${m.name || ''}\n${m.mes}`).join('\n');
    if (!text) return [];
    const user = userName(), names = [...new Set(settings().routes.map(r => r.name).filter(n => n && n !== user))];
    return [...(text.includes(user) ? ['me'] : []), ...names.filter(n => text.includes(n)).map(ownerKey)];
  }
  const storyKey = () => {
    const ctx = context(), chat = ctx?.getCurrentChatId?.() ?? ctx?.chatId;
    return chat ? JSON.stringify([ctx?.groupId ?? ctx?.characters?.[ctx?.characterId]?.avatar ?? ctx?.name2 ?? '', chat]) : '';
  };
  let story = {key:'', enabled:false};
  async function storySettings(enabled) {
    const key = storyKey();
    if (!key || !backend.wardrobeStory) return {available:false, enabled:false};
    const on = await backend.wardrobeStory(key, enabled);
    if (key === storyKey()) story = {key, enabled:on};
    return {available:key === storyKey(), enabled:on};
  }
  // What inject() needs at once (it cannot wait): the outfits put on and not yet told, and who has a 衣柜 here.
  let cache = {pending: [], garagePending: [], owners: [], wardrobe: {items: [], sets: [], wears: []}, loaded: false};
  let loading = null, refreshSeq = 0;
  function refresh() {
    const seq = ++refreshSeq;
    const task = Promise.resolve().then(() => Promise.all([backend.wardrobe(), backend.garage?.().catch(() => null)])).then(([w, g]) => {
      if (seq !== refreshSeq) return cache;
      const known = new Set(['me', ...settings().routes.map(r => ownerKey(r.name))]);
      const owners = [...new Set([...w.items, ...w.sets, ...w.wears].map(d => d.owner))].filter(o => known.has(o));
      cache = {pending: w.wears.filter(x => x.pending), garagePending: (g?.drives || []).filter(x => x.pending), owners, wardrobe: w, loaded: true};
      return cache;
    }).catch(() => cache).finally(() => { if (loading === task) loading = null; });
    loading = task;
    return task;
  }
  refresh();
  backend.subscribe?.(event => { if (event?.type === 'wardrobe' || event?.type === 'garage' || event?.type === 'partition') refresh(); });
  /** Explicit English drawing tags for everyone currently wearing tagged clothes/sets, keyed by role name. */
  function clothingTags() {
    if (!cache.loaded && !loading) refresh();
    const user = userName(), out = Object.create(null);
    for (const wear of cache.wardrobe?.wears || []) {
      const tags = wornClothingTags(cache.wardrobe, wear.owner);
      const name = ownerName(wear.owner, user);
      if (tags && name) out[name] = tags;
    }
    return out;
  }
  /** Waits for the wardrobe cache to settle (initial load or space switch) before reading clothing tags for drawing. */
  async function ready(force = false) {
    if (force || !cache.loaded) await refresh();
    else if (loading) await loading;
    return clothingTags();
  }
  /**
   * For a story request: what was put on (told once — a real reply uses it up; a dry run or a quiet one does not) and,
   * while the 衣柜 is in use, the rule that has the story say when someone's clothes change.
   */
  function knownRoleNames() {
    const names = new Set(settings().routes.map(r => r.name).filter(n => n && n !== '旁白'));
    try { for (const c of (backend.contacts?.() || [])) if (c.source === 'role' && c.name) names.add(c.name); } catch { /* ignore */ }
    for (const o of cache.owners || []) if (String(o).startsWith('role:')) names.add(o.slice(5));
    return [...names];
  }
  function storyPlan(type, dryRun) {
    if (!cache.loaded) refresh();
    const user = userName(), out = [];
    if (cache.pending.length) {
      out.push({key: 'sttts.entry.wardrobe', text: wearText(cache.pending, user, settings().promptRules), position: 1, depth: 1, role: 0});
      if (type && !['quiet', 'impersonate'].includes(type) && !dryRun) {
        const used = cache.pending;
        cache = {...cache, pending: []};
        backend.takeWardrobeWear().then(() => notice(`${used.map(w => ownerName(w.owner, user)).join('、')}的衣着带进这次正文了`)).catch(() => {});
      }
    }
    if (cache.garagePending?.length) {
      const carText = garageDriveText(cache.garagePending, user, o => ownerName(o, user));
      if (carText) out.push({key: 'sttts.entry.garage', text: carText, position: 1, depth: 1, role: 0});
      if (type && !['quiet', 'impersonate'].includes(type) && !dryRun) {
        cache = {...cache, garagePending: []};
        backend.takeGarageDrive?.().catch(() => {});
      }
    }
    const detail = story.enabled && story.key === storyKey() && !['quiet', 'impersonate'].includes(type);
    const names = [...new Set([user, ...knownRoleNames()])];
    const rule = (detail ? detailedOutfitRule : outfitRule)(names, settings().promptRules);
    if (rule) out.push({key: 'sttts.entry.outfit', text: rule, position: 1, depth: 1, role: 0});
    // 在场的人各自衣柜里现有的衣服：正文写到谁穿什么，优先从 TA 的衣柜里挑
    const closetOwners = [...new Set([...(cache.pending || []).map(p => p.owner), ...present()])].filter(o => /^(?:me|role:.{1,40})$/.test(o));
    const closet = closetRule(cache.wardrobe, closetOwners, user, settings().promptRules);
    if (closet) out.push({key: 'sttts.entry.closet', text: closet, position: 1, depth: 1, role: 0});
    return out;
  }
  /** A story reply's <outfit> lines: who wears what now (the user by their name, roles by theirs; anyone else is left out). */
  async function storyReplied(id) {
    const ctx = context(), index = Number.isInteger(Number(id)) ? Number(id) : (ctx?.chat?.length || 0) - 1, m = ctx?.chat?.[index];
    if (!m || m.is_user || m.is_system || typeof m.mes !== 'string') return 0;
    const key = storyKey();
    if (key !== story.key) await storySettings();
    const detail = story.enabled && story.key === key;
    const detailed = detail ? detailedOutfits(m.mes) : [];
    const found = [...parseOutfits(m.mes).filter(w => !detailed.some(x => x.name === w.name)), ...detailed];
    if (!found.length) return 0;
    const user = userName(), news = [], nameToOwner = new Map();
    const bind = (n, key) => { const s = String(n || '').trim(); if (s) { if (!nameToOwner.has(s)) nameToOwner.set(s, key); nameToOwner.set(s.toLowerCase(), key); } };
    if (ctx?.name1) bind(ctx.name1, 'me');
    bind(user, 'me');
    for (const n of knownRoleNames()) if (String(n).trim() !== user) bind(n, ownerKey(String(n).trim()));
    let changed = 0;
    for (const record of found) {
      const {name} = record;
      const cleanName = String(name || '').trim();
      const owner = nameToOwner.get(cleanName) || nameToOwner.get(cleanName.toLowerCase()) || '';
      if (!owner) continue;
      try {
        const before = (await backend.wardrobe(owner)).wears[0];
        const current = context()?.chat?.[index];
        if (current?.mes !== m.mes || current?.swipe_id !== m.swipe_id || key !== storyKey()) break;
        const sameText = before && String(before.text || '').trim() === String(record.text || '').trim();
        // 正文文字换装后清掉旧单品关联，避免旧衣服仍显示「已穿」；文字没变才保留单品关联
        const next = record.pieces ? applyDetailedOutfit(before, record) : sameText ? {
          text: before.text, items: before.items || [], pieces: before.pieces || [], layering: before.layering || '',
          ...(before.setId ? {setId: before.setId} : {}), ...(before.tags ? {tags: before.tags} : {}),
        } : {text: record.text, items: [], pieces: [], layering: ''};
        if (!next) continue;
        await backend.setWardrobeWear({...next, owner, from: 'story'}); changed++;
        if (owner !== 'me' && (before?.text || '').trim() !== next.text.trim()) news.push({name, text:next.text});
      } catch { /* not worth interrupting the story */ }
    }
    if (news.length) { try { onChange(news); } catch { /* the phone's own business */ } }
    return changed;
  }
  const drawingItems = new Set();
  async function drawItem({id, allowPaid = false} = {}) {
    if (drawingItems.has(id)) throw Error('这件衣服正在画');
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '还没有设置绘图引擎');
    drawingItems.add(id);
    try {
      const item = (await backend.wardrobe()).items.find(x => x.id === id);
      if (!item) throw Error('这件衣服已不在衣柜里');
      if (!allowPaid && backend.drawQuote?.()?.free === false) throw Object.assign(Error('画衣服需要确认费用'), {code: 'PAID'});
      const s = settings(), tagEngine = s.draw.engine === 'nai' || s.draw.engine === 'comfy';
      let tags = tagEngine && hasEnglishTags(item.naiTags) ? item.naiTags : '';
      if (!tags) {
        const words = `衣服单品，无人物，不要模特、身体或人台。平铺或挂拍，纯色背景。名字：${item.name}；分类：${item.category}；描述：${item.description}`;
        const prompt = descriptionTagsRequest(s, words, {instructions: '只画这一件衣物。保留接缝、包边、扣件和可见内里，不加其他衣物或人体。'});
        tags = englishTagsAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:2000})).slice(0, 3000);
        if (!tags) throw Error('文字模型没有返回衣物的英文绘图标签，再试一次');
        if (tagEngine && !await backend.updateWardrobeDrawing(item, {naiTags:tags})) throw Error('单品已修改或移除，请刷新后再试');
      }
      const saved = await paintItem(item, tags, s, allowPaid);
      if (!saved) throw Error('单品已修改或移除，生成的图片留在相册');
      return saved;
    } finally { drawingItems.delete(id); }
  }
  async function paintItem(item, tags, s, allowPaid) {
    if (settings().draw.engine !== s.draw.engine) throw Error('绘图引擎已切换，请重新出图');
    const params = {...s.draw.params, transparent: s.draw.engine === 'nai' && naiFeatures(s.draw.params.model).transparent};
    const made = await backend.generateImage({prompt: `${tags}, isolated clothing item, flat lay, no humans, no mannequin, ${params.transparent ? 'transparent background' : 'solid background'}`, negative: 'person, human, mannequin, body', characters: [], params, allowPaid, name: `衣柜-${item.name}`, key: `wardrobe-item:${item.id}`, label: `衣柜 · ${item.name}`}, async raw => {
      try {
        const png = await cutout(raw);
        if (png?.type !== 'image/png') throw Error('无法保存透明图片');
        return png;
      } catch { notice('抠图失败，已保留原图'); return raw; }
    });
    return backend.updateWardrobeDrawing(item, {photoId: made.photoId});
  }
  async function drawItems({ids = [], allowPaid = false} = {}) {
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '还没有设置绘图引擎');
    const s = settings();
    if (s.draw.engine !== 'nai') throw Error('批量画单品目前使用 NovelAI');
    const keys = [...new Set(ids)];
    if (!keys.length || keys.length > WARDROBE_DRAW_MAX) throw Error(`一次可画 1 到 ${WARDROBE_DRAW_MAX} 件单品`);
    if (keys.some(id => drawingItems.has(id))) throw Error('选中的单品正在画');
    for (const id of keys) drawingItems.add(id);
    try {
      if (!allowPaid && backend.drawQuote?.()?.free === false) throw Object.assign(Error('画衣服需要确认费用'), {code:'PAID'});
      const {items} = await backend.wardrobe();
      const batch = keys.map(id => items.find(item => item.id === id));
      if (batch.some(item => !item?.description || item.photoId)) throw Error('请选择有描述且还没有图片的单品');
      const missing = batch.filter(item => !hasEnglishTags(item.naiTags));
      let error = '';
      if (missing.length) {
        let tags;
        try { tags = await translateDrawingBatch(missing, s); }
        catch (cause) { error = cause.message; }
        for (const [index, item] of missing.entries()) {
          const words = tags?.get(index + 1);
          if (!words) { error ||= '部分单品缺少有效 tags，可重新选择出图。'; continue; }
          if (!await backend.updateWardrobeDrawing(item, {naiTags:words})) error ||= '已跳过出图期间修改过的单品。';
        }
      }
      let count = 0;
      for (const item of batch) {
        const current = (await backend.wardrobe()).items.find(row => row.id === item.id);
        if (!current || current.photoId || !sameWardrobeDrawing(item, current)) {
          error ||= '已跳过出图期间修改过的单品。';
          continue;
        }
        if (!hasEnglishTags(current.naiTags)) continue;
        try {
          if (await paintItem(current, current.naiTags, s, allowPaid)) count++;
          else error ||= '已跳过出图期间修改过的单品，生成的图片留在相册。';
        } catch (cause) { error = cause.message; break; }
      }
      return {count, error};
    } finally { for (const id of keys) drawingItems.delete(id); }
  }
  async function translateDrawingBatch(missing, s) {
    const descriptions = missing.map(({name, category, description}, i) => ({item:i + 1, name, category, description}));
    const prompt = descriptionTagsRequest(s, JSON.stringify(descriptions), {
      batch: true, instructions: '每组标签只描述对应的单件衣物。保留接缝、包边、扣件和可见内里，不合并单品、不添加人物。'
    });
    const raw = tagTextAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:4500}));
    let rows = [];
    try { rows = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)); }
    catch { /* Cached items can still be drawn. */ }
    const tags = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Number.isInteger(row?.item) || row.item < 1 || row.item > missing.length) continue;
      tags.set(row.item, tags.has(row.item) || typeof row.tags !== 'string' ? '' : englishTagsAnswer(row.tags).slice(0, 3000));
    }
    return tags;
  }
  return {inspect, recognize, recognizeBatch, suggest, saveOutfit, tryOn, drawItem, drawItems, pick, storySettings, storyPlan, storyReplied, clothingTags, ready, refresh, sees, present};
}
