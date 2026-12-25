// One-click character extraction & AI group-chat suggestion from the current character card, user persona, and world info books.
import {buildRoleExtractMaterial, buildRoleExtractRequest, parseRoleExtractReply, buildGroupIdeaRequest, parseGroupIdeaReply} from './core/role-extract.js';
import {sameExact} from './core/draw.js';
import {loreBooks} from './host-lore.js';
import {baibookSnapshot} from './host-baibook.js';

const BOOK_AFF_IN = {'-2': '强烈反感', '-1': '不喜欢', '0': '无明显好恶', '1': '有好感', '2': '感情深厚'};
const BOOK_AFF_OUT = {'-2': '明显敌对', '-1': '冷淡疏远', '0': '不明显亲近或排斥', '1': '友善亲近', '2': '明显亲近'};
const bookText = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function createRoleExtractHost({context, settings, backend, loadLore = () => import('/scripts/world-info.js')}) {
  const subst = (ctx, text) => {
    const raw = String(text ?? '');
    if (!raw) return '';
    try { return typeof ctx?.substituteParams === 'function' ? String(ctx.substituteParams(raw) ?? raw) : raw; }
    catch { return raw; }
  };

  function currentCards(ctx) {
    if (!ctx) return [];
    const list = [];
    if (ctx.groupId && Array.isArray(ctx.groups)) {
      const group = ctx.groups.find(g => g?.id === ctx.groupId);
      const members = Array.isArray(group?.members) ? group.members : [];
      for (const avatar of members) {
        const ch = (ctx.characters || []).find(c => c?.avatar === avatar || c?.name === avatar);
        if (ch) list.push(ch);
      }
    }
    if (!list.length && ctx.characters?.[ctx.characterId]) list.push(ctx.characters[ctx.characterId]);
    return list.map(ch => ({
      name: String(ch.name || '').trim(),
      description: subst(ctx, ch.description || ch.data?.description || ''),
      personality: subst(ctx, ch.personality || ch.data?.personality || ''),
      scenario: subst(ctx, ch.scenario || ch.data?.scenario || ''),
      creatorNotes: subst(ctx, ch.creator_notes || ch.data?.creator_notes || ''),
    })).filter(c => c.name || c.description || c.personality || c.scenario || c.creatorNotes);
  }

  function currentUser(ctx) {
    const name = String(ctx?.name1 || '').trim();
    const persona = subst(ctx, ctx?.powerUserSettings?.persona_description || '').trim();
    return {name, persona};
  }

  async function readBooks(ctx) {
    const extra = settings?.()?.chat?.presets?.find(p => p.id === settings()?.chat?.activePreset)?.loreExtraBooks || [];
    const books = await loreBooks(() => ctx, loadLore, {extra, full: true}).catch(() => []);
    return books.map(book => {
      const entries = (book.entries || []).map(e => ({
        book: book.name,
        title: e.title,
        content: subst(ctx, e.content || ''),
      })).filter(e => e.content.trim());
      const chars = entries.reduce((sum, e) => sum + e.content.length, 0);
      const from = Array.isArray(book.from) ? book.from : [];
      const globalOnly = from.length > 0 && from.every(w => w === '全局');
      return {name: book.name, from, entryCount: entries.length, chars, defaultChecked: !globalOnly, entries};
    }).filter(b => b.entryCount > 0);
  }

  async function existingGroupNames() {
    if (typeof backend.threads !== 'function') return [];
    const threads = await backend.threads().catch(() => []);
    return [...new Set((Array.isArray(threads) ? threads : []).filter(t => t?.type === 'group' && t.name).map(t => t.name))];
  }

  /** Lists available sources (character card, user persona, lorebooks) without calling any model. */
  async function sources() {
    const ctx = context();
    const cards = currentCards(ctx);
    const user = currentUser(ctx);
    const books = await readBooks(ctx);
    const cardChars = cards.reduce((sum, c) => sum + c.description.length + c.personality.length + c.scenario.length + c.creatorNotes.length, 0);
    return {
      cardName: cards.map(c => c.name).filter(Boolean).join('、') || String(ctx?.name2 || '').trim(),
      hasCharCard: cardChars > 0,
      cardChars,
      userName: user.name,
      hasUserPersona: user.persona.length > 0,
      userChars: user.persona.length,
      books: books.map(({entries, ...meta}) => meta),
    };
  }

  /** Reads selected sources, calls the text model once, and returns deduplicated candidate roles (and optional suggested groups). */
  async function extract({includeChar = true, includeUser = true, books: selectedBooks = [], includeAppearance = false, includeGroups = false, signal} = {}) {
    const ctx = context();
    const cards = includeChar ? currentCards(ctx) : [];
    const user = currentUser(ctx);
    const wanted = new Set(Array.isArray(selectedBooks) ? selectedBooks.map(String) : []);
    const loreEntries = wanted.size
      ? (await readBooks(ctx)).filter(b => wanted.has(b.name)).flatMap(b => b.entries)
      : [];

    const material = buildRoleExtractMaterial({
      charCards: cards,
      userName: user.name,
      userPersona: includeUser ? user.persona : '',
      loreEntries,
    });
    if (!material.text.trim()) throw Error('所选来源里没有可读取的人设或世界书内容');

    const existingRoles = backend.rolesHere?.() || backend.getState().routes || [];
    const existingGroups = includeGroups === true ? await existingGroupNames() : [];
    const prompt = buildRoleExtractRequest({
      material: material.text,
      existingNames: existingRoles.map(r => r.name),
      existingGroups,
      charNames: cards.map(c => c.name).filter(Boolean),
      includeAppearance: includeAppearance === true,
      includeGroups: includeGroups === true,
      userName: user.name,
    });
    const raw = await backend.generateText(ctx, {use: 'other', prompt, trimNames: false, responseLength: 4096, signal});
    const parsed = parseRoleExtractReply(raw, {
      existingRoles,
      existingGroups,
      includeAppearance: includeAppearance === true,
      includeGroups: includeGroups === true,
      userName: user.name,
    });
    return {
      roles: parsed.roles,
      groups: parsed.groups,
      stats: {
        truncated: material.truncated,
        totalChars: material.totalChars,
        loreCount: material.loreCount,
      },
    };
  }

  /** Matches existing contacts, character card, user persona, and world info to a user's natural-language group idea. */
  async function suggestGroups({wish = '', includeChar = true, includeUser = true, books: selectedBooks = [], signal} = {}) {
    const ctx = context();
    const cards = includeChar ? currentCards(ctx) : [];
    const user = currentUser(ctx);
    const wanted = new Set(Array.isArray(selectedBooks) ? selectedBooks.map(String) : []);
    const loreEntries = wanted.size
      ? (await readBooks(ctx)).filter(b => wanted.has(b.name)).flatMap(b => b.entries)
      : [];
    const material = buildRoleExtractMaterial({
      charCards: cards,
      userName: user.name,
      userPersona: includeUser ? user.persona : '',
      loreEntries,
    });
    const contacts = typeof backend.contacts === 'function' ? backend.contacts() : [];
    const existingRoles = backend.rolesHere?.() || backend.getState().routes || [];
    const existingGroups = await existingGroupNames();
    const cleanWish = String(wish || '').trim();
    if (!cleanWish && !material.text.trim() && !contacts.length) {
      throw Error('请写下想建的群聊想法，或勾选可读取的人设与世界书');
    }
    const prompt = buildGroupIdeaRequest({
      wish: cleanWish,
      material: material.text,
      contacts,
      existingGroups,
      charNames: cards.map(c => c.name).filter(Boolean),
      userName: user.name,
    });
    const raw = await backend.generateText(ctx, {use: 'other', prompt, trimNames: false, responseLength: 4096, signal});
    const parsed = parseGroupIdeaReply(raw, {
      existingRoles,
      existingContacts: contacts,
      existingGroups,
      userName: user.name,
    });
    return {
      groups: parsed.groups,
      newRoles: parsed.newRoles,
      stats: {
        truncated: material.truncated,
        totalChars: material.totalChars,
        loreCount: material.loreCount,
      },
    };
  }

  /**
   * 二创新增：直接从柏宝书记录的人物档案（快照里的 npcs + 生活小档案）生成候选角色，不调用文字模型，秒出结果。
   * 人物排序：重要人物（important）在前；已有的角色按名字/别名去重并标「已有」。
   */
  function baibook() {
    const ctx = context();
    const snap = baibookSnapshot();
    if (!snap) throw Error('还没读到百宝书的人物档案：请确认百宝书已启用，并在当前聊天里生成过存档后再试');
    const userName = currentUser(ctx).name;
    const npcs = (Array.isArray(snap.npcs) ? snap.npcs : []).filter(n => n && bookText(n.name, 40));
    npcs.sort((a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0));
    const life = Array.isArray(snap.lifeDetails) ? snap.lifeDetails : [];
    const items = [];
    for (const n of npcs) {
      const name = bookText(n.name, 40);
      if (userName && sameExact(name, userName)) continue;
      if (/^(?:我|你|主角|用户|主角本人|user|me)$/i.test(name)) continue;
      const facts = life
        .filter(d => d && d.subject && d.subject !== 'user' && d.text && sameExact(String(d.subject), name))
        .slice()
        .sort((a, b) => (a.tier === 'pinned' ? 0 : 1) - (b.tier === 'pinned' ? 0 : 1))
        .slice(0, 4)
        .map(d => bookText(d.text, 46));
      const aff = [];
      if (n.affinityInner !== null && n.affinityInner !== undefined) aff.push(`内心${BOOK_AFF_IN[String(n.affinityInner)] || n.affinityInner}`);
      if (n.affinityOuter !== null && n.affinityOuter !== undefined) aff.push(`外在${BOOK_AFF_OUT[String(n.affinityOuter)] || n.affinityOuter}`);
      if (n.affinityNote) aff.push(bookText(n.affinityNote, 40));
      const persona = [
        n.title && `身份：${bookText(n.title, 60)}`,
        n.age && `年龄：${bookText(n.age, 20)}${n.ageTime ? `（记于${bookText(n.ageTime, 20)}）` : ''}`,
        n.relation && `与主角的关系：${bookText(n.relation, 50)}`,
        n.personality && `性格：${bookText(n.personality, 90)}`,
        n.ties && `人际关系：${bookText(n.ties, 80)}`,
        n.desc && `外貌：${bookText(n.desc, 100)}`,
        n.outfit && `当前衣着：${bookText(n.outfit, 60)}`,
        n.condition && `近况：${bookText(n.condition, 60)}`,
        aff.length && `对主角的态度估计：${aff.join('，')}`,
        facts.length && `生活档案：${facts.join('；')}`,
      ].filter(Boolean).join('；');
      items.push({name, gender: n.gender || '', relation: n.relation || '', persona});
    }
    const existingRoles = backend.rolesHere?.() || backend.getState().routes || [];
    const parsed = parseRoleExtractReply(JSON.stringify(items), {existingRoles, includeAppearance: false});
    return {
      roles: parsed.roles,
      groups: [],
      stats: {baibook: true, npcCount: npcs.length, truncated: items.length > 40, totalChars: 0, loreCount: 0},
    };
  }

  return {sources, extract, suggestGroups, baibook};
}
