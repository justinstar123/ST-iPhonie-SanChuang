// 衣柜 in the backend (core/backend.js): clothes, outfits, categories, candidates, current wear, and universal
// wardrobe packs. Methods of TTSBackend kept in a module of their own (installWardrobe puts them on its prototype,
// matching backend-draw.js and backend-song.js).
import { inSpace } from './chat.js';
import { cleanItem, cleanSet, cleanWear, sameWardrobeDrawing, WARDROBE_LIMITS, CATEGORY_DOC, categoryName, wardrobeCategories, wardrobeRefs, candidateRefs, nextWardrobePhotos, wardrobePhotos, MEMBERS_DOC } from './wardrobe.js';
import { cleanGarageCar, cleanGarageDrive, GARAGE_LIMITS } from './garage.js';

let _wardrobePack = null;
const loadWardrobePack = () => (_wardrobePack ||= import('./wardrobe-pack.js'));

class WardrobeMethods {
    /** The 衣柜 here (this card's, with 分区): its clothes and outfits, newest first, and what each one wears; one owner's only. */
    async wardrobe(owner = '') {
        this.assertOpen();
        const here = this.here();
        if (!owner) await this.ensureWardrobeMembers();
        const rows = await this.apps.listFrom('wardrobe:');
        const visible = rows.filter(d => (!owner || d.owner === owner) && (d.kind !== 'wardrobe-wear' || inSpace(d, here)));
        const newest = (a, b) => b.at - a.at;
        return { items: visible.filter(d => d.kind === 'wardrobe-item').sort(newest), sets: visible.filter(d => d.kind === 'wardrobe-set').sort(newest),
            wears: visible.filter(d => d.kind === 'wardrobe-wear'), candidates: visible.filter(d => d.kind === 'wardrobe-candidates'),
            members: visible.filter(d => d.kind === 'wardrobe-members'),
            categories: wardrobeCategories(rows.filter(d => d.kind === 'wardrobe-item'), rows.find(d => d.id === CATEGORY_DOC)?.names) };
    }
    /** 老数据（还没有「每人衣柜」成员表）一次性换算：全部衣服进衣柜库；「我」的衣柜=全库；角色=原来归在 TA 名下的 + TA 正在穿的。 */
    async ensureWardrobeMembers() {
        const rows = await this.apps.listFrom('wardrobe:');
        if (rows.some(d => d.kind === 'wardrobe-members')) return false;
        const items = rows.filter(d => d.kind === 'wardrobe-item');
        if (!items.length) return false;
        const live = new Set(items.map(i => i.id)), now = Date.now(), docs = [];
        const byRole = new Map(), put = (key, id) => { if (!live.has(id)) return; if (!byRole.has(key)) byRole.set(key, []); byRole.get(key).push(id); };
        for (const item of items) if (String(item.owner || '').startsWith('role:')) put(item.owner, item.id);
        for (const wear of rows.filter(d => d.kind === 'wardrobe-wear')) {
            if (!String(wear.owner || '').startsWith('role:')) continue;
            for (const id of wear.items || []) put(wear.owner, id);
            for (const piece of wear.pieces || []) if (piece?.itemId) put(wear.owner, piece.itemId);
        }
        docs.push({id: MEMBERS_DOC('me'), kind: 'wardrobe-members', owner: 'me', refs: items.map(i => i.id), at: now, updatedAt: now});
        for (const [key, refs] of byRole) docs.push({id: MEMBERS_DOC(key), kind: 'wardrobe-members', owner: key, refs: [...new Set(refs)], at: now, updatedAt: now});
        await this.appsMutate('wardrobe', () => this.apps.put(docs));
        return true;
    }
    /** 某个人的衣柜里放哪些衣服（整份替换 refs；只保留确实还在衣柜库里的编号）。 */
    async setWardrobeMembers(owner, refs) {
        this.assertOpen();
        const key = String(owner || '');
        if (!/^(?:me|role:.{1,40})$/.test(key)) throw Error('先选一个角色');
        const rows = await this.apps.listFrom('wardrobe:');
        const live = new Set(rows.filter(d => d.kind === 'wardrobe-item').map(d => d.id));
        const ids = wardrobeRefs(refs).filter(id => live.has(id));
        if (ids.length > WARDROBE_LIMITS.items) throw Error(`一个人的衣柜最多放 ${WARDROBE_LIMITS.items} 件`);
        const docId = MEMBERS_DOC(key), prior = rows.find(d => d.id === docId), now = Date.now();
        const doc = {id: docId, kind: 'wardrobe-members', owner: key, refs: ids, at: prior?.at || now, updatedAt: now};
        await this.appsMutate('wardrobe', () => this.apps.put([doc]));
        return doc;
    }
    async exportWardrobePack(ids) {
        const picks = Array.isArray(ids) ? new Set(ids) : null;
        const [{items}, {writeWardrobePack}] = await Promise.all([this.wardrobe(), loadWardrobePack()]);
        return writeWardrobePack(items.filter(item => !picks || picks.has(item.id)), id => this.library.getPhoto(id));
    }
    async previewWardrobePack(file) {
        const [{items}, {readWardrobePack, compareWardrobePack}] = await Promise.all([this.wardrobe(), loadWardrobePack()]);
        const {summary, plans, revision} = await compareWardrobePack(await readWardrobePack(file), items, id => this.library.getPhoto(id));
        return {...summary, revision, names:plans.filter(row => row.action === 'conflicts').map(row => row.item.name)};
    }
    async importWardrobePack(file, {overwrite = false, expected} = {}) {
        const [{items}, {readWardrobePack, compareWardrobePack}] = await Promise.all([this.wardrobe(), loadWardrobePack()]);
        const {summary, plans, revision} = await compareWardrobePack(await readWardrobePack(file), items, id => this.library.getPhoto(id));
        if (expected && expected.revision !== revision) throw Error('衣柜内容已变化，请重新预览');
        const selected = plans.filter(plan => plan.action === 'added' || overwrite && plan.action === 'conflicts');
        if (!selected.length) return {added:0, replaced:0};
        const photos = [], docs = [], ids = new Set(items.map(item => item.id));
        try {
            for (const plan of selected) {
                const {item, photo, photos: packed, prior, action} = plan, now = Date.now();
                const blobs = Array.isArray(packed) && packed.length ? packed : photo ? [photo] : [];
                const createdIds = [];
                for (const [idx, blob] of blobs.entries()) {
                    const created = await this.library.addPhoto({name:'衣柜-' + item.name + (idx ? '-' + (idx + 1) : ''), blob});
                    photos.push(created.id);
                    createdIds.push(created.id);
                }
                const id = action === 'conflicts' || !ids.has(item.id) ? item.id : undefined;
                const old = action === 'conflicts' ? prior : null;
                docs.push(cleanItem({...item, id, owner:old?.owner || item.owner, space:old?.space, save:old?.save, at:old?.at || now, updatedAt:now, photoId:createdIds[0] || '', photoIds:createdIds}));
            }
            await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-item'], rows => {
                const live = new Map(rows.map(row => [row.id, row]));
                for (const plan of selected) {
                    const row = live.get(plan.item.id);
                    if (JSON.stringify(row) !== JSON.stringify(plan.prior)) throw Error('衣柜内容已变化，请重新预览');
                }
                if (rows.filter(row => row.owner === 'shared').length + docs.filter(row => row.owner === 'shared' && !live.has(row.id)).length > WARDROBE_LIMITS.items) throw Error('通用衣柜的存储数量已满');
                for (const doc of docs) {
                    if (live.has(doc.id) && !selected.some(row => row.action === 'conflicts' && row.item.id === doc.id)) throw Error('衣物编号发生冲突，请重试');
                    live.set(doc.id, doc);
                }
                return [...live.values()];
            }));
        } catch (error) {
            await Promise.allSettled(photos.map(id => this.library.deletePhoto(id)));
            throw error;
        }
        if (docs.length) {
            const imported = docs.map(d => d.id);
            await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-members'], rows => {
                const doc = rows.find(r => r.id === MEMBERS_DOC('me'));
                return doc ? rows.map(r => r.id === doc.id ? {...r, refs: [...new Set([...(r.refs || []), ...imported])], updatedAt: Date.now()} : r) : rows;
            }));
        }
        if (photos.length) {
            if (typeof createImageBitmap === 'function') for (const id of photos) setTimeout(() => this.photoThumb(id), 400);
            this.emit('library', {collection:'photos'});
        }
        return {added:selected.filter(row => row.action === 'added').length, replaced:overwrite ? summary.conflicts : 0};
    }
    async wardrobeStory(key, value) {
        const id = 'wardrobe:story:' + String(key || '').slice(0, 800);
        if (!key) return false;
        if (value === undefined) return (await this.apps.get(id))?.enabled === true;
        const now = Date.now(), enabled = value === true;
        await this.appsMutate('wardrobe', () => this.apps.put([{id, kind:'wardrobe-story', enabled, at:now, updatedAt:now}]));
        return enabled;
    }
    async editWardrobeCategory({old = '', name = '', remove = false, deleteItems = false, expectedCount, order} = {}) {
        const before = categoryName(old), after = categoryName(name);
        const sorting = Array.isArray(order);
        if (!sorting && (remove ? !before : !after)) throw Error('请填写有效的分类名称');
        let gone = [];
        await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-item','wardrobe-categories'], rows => {
            const items = rows.filter(row => row.kind === 'wardrobe-item'), saved = rows.find(row => row.id === CATEGORY_DOC);
            const names = wardrobeCategories(items, saved?.names);
            const now = Date.now();
            const categoryDoc = names => ({id:CATEGORY_DOC, kind:'wardrobe-categories', names, at:saved?.at || now, updatedAt:now});
            if (sorting) {
                const requested = new Set(order);
                if (order.length !== names.length || requested.size !== names.length || names.some(name => !requested.has(name))) {
                    throw Error('分类已变化，请重新打开管理分类');
                }
                return [categoryDoc(order), ...items];
            }
            if (before && !names.includes(before)) throw Error('这个分类已不存在');
            if (!remove && before !== after && names.includes(after)) throw Error('已有同名分类');
            if (remove && after && (!names.includes(after) || before === after)) throw Error('请选择其他分类');
            const affected = before ? items.filter(item => item.category === before) : [];
            if (deleteItems && (!remove || affected.length !== expectedCount)) throw Error('分类下的衣物已变化，请重新确认');
            gone = deleteItems ? affected : [];
            const next = remove ? names.filter(value => value !== before) : before ? names.map(value => value === before ? after : value) : [...names, after];
            return [categoryDoc(next),
                ...items.filter(row => !gone.includes(row)).map(row => before && row.category === before ? {...row, category:after, updatedAt:now} : row)];
        }));
        if (gone.length) this.noteGone('wardrobe', gone.map(row => row.id), Math.max(...gone.map(row => row.updatedAt || 0)));
        return (await this.wardrobe()).categories;
    }
    /** 整体改名 / 移除一个顶层大类（同时处理风格 collections 和纯分类 category），一次事务完成。 */
    async editWardrobeBucket({ old = '', name = '', remove = false } = {}) {
        this.assertOpen();
        const before = String(old || '').trim().slice(0, 40), after = categoryName(name);
        if (!before || (!remove && !after)) throw Error('请填写有效的分类名称');
        if (!remove && before !== after) {
            const rows = await this.apps.listFrom('wardrobe:');
            const taken = new Set();
            for (const row of rows) {
                if (row.kind === CATEGORY_DOC && Array.isArray(row.names)) for (const n of row.names) taken.add(categoryName(n));
                if (row.kind !== 'wardrobe-item') continue;
                const cols = Array.isArray(row.collections) ? row.collections.filter(Boolean) : [];
                for (const c of cols) taken.add(categoryName(c));
                if (!cols.length && row.category) taken.add(categoryName(row.category));
            }
            taken.delete('');
            if (taken.has(after)) throw Error('已经有同名分类了，请换一个名字');
        }
        const now = Date.now();
        await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-item'], rows => rows.map(row => {
            if (row.kind !== 'wardrobe-item') return row;
            const cols = Array.isArray(row.collections) ? row.collections.filter(Boolean) : [];
            if (cols.includes(before)) {
                const nextCols = remove ? cols.filter(c => c !== before) : cols.map(c => c === before ? after : c);
                // 风格类被移除且不再属于任何风格时，清掉细分类，避免「连衣裙」变成新的一级大类
                return { ...row, collections: nextCols, ...(remove && !nextCols.length ? { category: '' } : {}), updatedAt: now };
            }
            if (!cols.length && row.category === before) {
                return { ...row, category: remove ? '' : after, ...(remove ? { subCategory: '' } : {}), updatedAt: now };
            }
            return row;
        })));
        return true;
    }
    async setWardrobeCandidate(owner, id, on) {
        const key = String(owner || ''), [ref] = candidateRefs([id]);
        if (!/^(?:me|role:.{1,40})$/.test(key) || !ref) throw Error('请选择衣物和角色');
        await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-item', 'wardrobe-set', 'wardrobe-candidates'], rows => {
            const item = rows.find(row => row.id === ref);
            if (on && (!item || item.owner !== key && !(item.kind === 'wardrobe-item' && item.shared))) throw Error('这个角色无法使用该衣物');
            const docId = 'wardrobe:candidates:' + key, prior = rows.find(row => row.id === docId), now = Date.now();
            const refs = new Set(candidateRefs(prior?.refs));
            if (on) refs.add(ref); else refs.delete(ref);
            return [...rows.filter(row => row.id !== docId), {id:docId, kind:'wardrobe-candidates', owner:key, refs:[...refs], at:prior?.at || now, updatedAt:now}];
        }));
    }
    /** 同一张图（照片内容完全一样）是不是已经在衣柜库某件衣服上：是就返回那件（添加新衣服时防重复用）。 */
    async findWardrobeDupeByPhoto(photoId) {
        const id = String(photoId || '');
        if (!id) return null;
        const photo = await this.library.getPhoto(id), blob = photo?.blob;
        if (!blob || blob.size <= 0 || typeof blob.arrayBuffer !== 'function') return null;
        const size = blob.size, type = blob.type || photo.type || '';
        const meta = new Map((await this.library.listPhotos()).map(row => [row.id, row]));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const same = async pid => {
            if (!pid || pid === id) return false;
            const m = meta.get(pid);
            if (!m || Number(m.size) !== size || (type && m.type && m.type !== type)) return false;
            const ob = (await this.library.getPhoto(pid))?.blob;
            if (!ob || ob.size !== size || typeof ob.arrayBuffer !== 'function') return false;
            const other = new Uint8Array(await ob.arrayBuffer());
            if (other.length !== bytes.length) return false;
            for (let i = 0; i < bytes.length; i++) if (bytes[i] !== other[i]) return false;
            return true;
        };
        const {items} = await this.wardrobe();
        for (const item of items) for (const pid of wardrobePhotos(item)) if (await same(pid)) return item;
        return null;
    }
    /** A piece of clothing, new or changed (kept where it was made: its card, with 分区). */
    async saveWardrobeItem(item) {
        this.assertOpen();
        const old = item?.id ? await this.apps.get(item.id) : null;
        if (old) return this.appsMutate('wardrobe', () => this.apps.change(old.id, row => {
            if (row.kind !== 'wardrobe-item') throw Error('这件单品已经不在衣柜里');
            const photos = nextWardrobePhotos(row, item);
            const doc = cleanItem({...row, ...item, photoId: photos[0] || '', photoIds: photos, id:row.id, at:row.at, space:row.space, save:row.save, updatedAt:Date.now()});
            if (!sameWardrobeDrawing(doc, row) && !item.keepNaiTags) {
                if (!item.naiTags || item.naiTags === row.naiTags) delete doc.naiTags;
                delete row.naiTags;
            }
            if (!doc.naiTags) delete row.naiTags;
            if (!doc.photoId) delete row.photoId;
            if (!doc.photoIds) delete row.photoIds;
            if (!doc.shared) delete row.shared;
            Object.assign(row, doc);
        }));
        // 添加时防重复：同一张图已经在衣柜库里 → 不再新建一件，把已有的那件带 deduped 标回去
        if (item?.photoId) {
            const dupe = await this.findWardrobeDupeByPhoto(item.photoId);
            if (dupe) return {...dupe, deduped: true};
        }
        const doc = cleanItem({...this.spaceTag(), ...item, updatedAt:Date.now()});
        if ((await this.wardrobe()).items.length >= WARDROBE_LIMITS.items) throw Error(`衣柜库最多放 ${WARDROBE_LIMITS.items} 件`);
        return (await this.appsMutate('wardrobe', () => this.apps.put([doc])))[0];
    }
    /** Save only the drawing fields, against the clothing description that was sent to the model. */
    async updateWardrobeDrawing(item, {naiTags, photoId}) {
        this.assertOpen();
        try {
            return await this.appsMutate('wardrobe', () => this.apps.change(item.id, row => {
                if (row.kind !== 'wardrobe-item' || !sameWardrobeDrawing(item, row) || (photoId && row.photoId !== item.photoId)) {
                    throw Object.assign(Error('单品在出图期间已修改'), {code:'WARDROBE_CHANGED'});
                }
                if (naiTags) row.naiTags = naiTags.trim().slice(0, 3000);
                if (photoId) {
                    const photos = nextWardrobePhotos(row, {photoId});
                    row.photoId = photos[0];
                    if (photos.length > 1) row.photoIds = photos;
                    else delete row.photoIds;
                }
                row.updatedAt = Date.now();
            }));
        } catch (error) {
            if (error.code === 'MISSING' || error.code === 'WARDROBE_CHANGED') return null;
            throw error;
        }
    }
    /** An outfit kept (存成一套). */
    async saveWardrobeSet(set) {
        this.assertOpen();
        if (set?.id) return this.appsMutate('wardrobe', () => this.apps.change(set.id, row => {
            if (row.kind !== 'wardrobe-set') throw Error('这套搭配已经不在了');
            const photos = nextWardrobePhotos(row, set);
            const saved = cleanSet({...row, ...set, photoId: photos[0] || '', photoIds: photos, id:row.id, owner:row.owner, at:row.at, space:row.space, save:row.save, updatedAt:Date.now()});
            Object.assign(row, saved);
            if (!saved.photoId) delete row.photoId;
            if (!saved.photoIds) delete row.photoIds;
            if (!saved.tags) delete row.tags;
        }));
        const doc = cleanSet({...this.spaceTag(), ...set, updatedAt:Date.now()});
        if ((await this.wardrobe(doc.owner)).sets.length >= WARDROBE_LIMITS.sets) throw Error(`一个人最多存 ${WARDROBE_LIMITS.sets} 套`);
        return (await this.appsMutate('wardrobe', () => this.apps.put([doc])))[0];
    }
    /** Clothes or outfits taken out (their photos stay in the album). */
    async deleteWardrobe(ids) {
        this.assertOpen();
        const list = [...new Set((ids || []).map(String).filter(id => /^wardrobe:(?:item|set):/.test(id)))];
        if (!list.length) return false;
        await this.appsMutate('wardrobe', async () => {
            const rows = await Promise.all(list.map(id => this.apps.get(id)));
            await this.apps.removeMany(list);
            this.noteGone('wardrobe', list, Math.max(0, ...rows.map(row => row?.updatedAt || 0)));
        });
        return true;
    }
    /** What someone wears now: put on from the phone (told to the next story reply, once) or changed by the story. One a
     *  person here: what they wore before (here, also from another card while 分区 is off) is taken off. */
    async setWardrobeWear({ owner, text, items, setId, tags, pieces, layering, from = 'phone', remove }) {
        this.assertOpen();
        const here = this.here(), tag = this.spaceTag(), key = this.spaceKey();
        let saved, gone = [];
        await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-wear'], rows => {
            const previous = rows.filter(row => row.owner === owner && inSpace(row, here)).sort((a,b) => b.at-a.at);
            if (remove) {
                const current = previous[0];
                if (!current?.items?.includes(remove)) { saved = current; return rows; }
                items = current.items.filter(id => id !== remove);
                pieces = (current.pieces || []).filter(piece => piece.itemId !== remove);
                text = pieces.map(piece => piece.description).join('；');
                setId = undefined;
                tags = undefined;
                layering = '';
            }
            saved = cleanWear({owner, text, items, setId, tags, pieces, layering, from, pending:from !== 'story', ...tag, key});
            if (!saved && !remove && !/^(?:me|role:.{1,40})$/.test(owner)) throw Error('先选一个角色');
            if (!saved && !remove && from !== 'story') throw Error('先写一下穿什么');
            gone = previous.filter(row => row.id !== saved?.id);
            const oldIds = new Set(previous.map(row => row.id));
            return [...rows.filter(row => !oldIds.has(row.id)), ...(saved ? [saved] : [])];
        }));
        if (gone.length) this.noteGone('wardrobe', gone.map(row => row.id), Math.max(...gone.map(row => row.updatedAt || 0)));
        if (saved && saved.text && from === 'phone' && !remove) {
            if (owner === 'me') {
                this.recordLifeEvent?.({ kind: 'outfit', scope: 'public', text: `在衣柜换上了新穿搭：${saved.text.slice(0, 42)}`, dedupKey: 'outfit:me' });
            } else if (owner.startsWith('role:')) {
                const who = owner.slice(5).trim();
                if (who) this.recordLifeEvent?.({ kind: 'outfit', scope: 'direct', actors: [who], text: `在衣柜帮${who}搭配了新衣服：${saved.text.slice(0, 38)}`, dedupKey: `outfit:${who}` });
            }
        }
        return saved || null;
    }
    /** 脱下: no longer told anything about. */
    async clearWardrobeWear(owner) {
        this.assertOpen();
        const ids = (await this.wardrobe(String(owner || '') || '-')).wears.map(w => w.id);
        if (!ids.length) return false;
        await this.appsMutate('wardrobe', () => this.apps.removeMany(ids));
        this.noteGone('wardrobe', ids);
        return true;
    }
    /** The outfits put on and not yet told, for the story reply starting now: told, so no longer pending (still worn;
     *  the told copy is the newer one when two devices meet). */
    async takeWardrobeWear() {
        this.assertOpen();
        const here = this.here();
        let pending = [];
        await this.appsMutate('wardrobe', () => this.apps.transformKinds(['wardrobe-wear'], rows => {
            pending = rows.filter(row => row.pending && inSpace(row, here));
            return rows.map(row => pending.includes(row) ? {...row, pending:false, updatedAt:Date.now()} : row);
        }));
        return pending;
    }

    // ---------- 车库（车辆目录与「正在开」状态，与衣柜同级文档库） ----------
    /** 车库里收进来的车和每个人「正在开」的记录（只当前分区）。 */
    async garage() {
        this.assertOpen();
        const here = this.here();
        const rows = await this.apps.listFrom('garage:');
        const visible = rows.filter(d => d.kind === 'garage-car' || d.kind === 'garage-drive');
        const newest = (a, b) => (b.at || b.updatedAt || 0) - (a.at || a.updatedAt || 0);
        return {
            cars: visible.filter(d => d.kind === 'garage-car').sort(newest).slice(0, GARAGE_LIMITS.cars),
            drives: visible.filter(d => d.kind === 'garage-drive' && inSpace(d, here)),
        };
    }
    /** 收一辆车进车库（内置车型只带 id 也可，自定义车型可带完整参数）。 */
    async saveGarageCar(car) {
        this.assertOpen();
        const doc = cleanGarageCar({ ...car, ...this.spaceTag() });
        if (!doc) throw Error('先写一下车名');
        const out = await this.appsMutate('garage', () => this.apps.put([doc]));
        return (out && out[0]) || doc;
    }
    /** 从车库移走若干辆车。 */
    async deleteGarageCar(ids) {
        this.assertOpen();
        const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String).slice(0, GARAGE_LIMITS.cars);
        if (!list.length) return false;
        await this.appsMutate('garage', () => this.apps.removeMany(list));
        return true;
    }
    /** 给某人设「正在开」的车：写入后待下一条正文代入一次。 */
    async setGarageDrive({ owner, text, cars, from = 'phone' } = {}) {
        this.assertOpen();
        const here = this.here(), key = this.spaceKey();
        let saved = null;
        await this.appsMutate('garage', () => this.apps.transformKinds(['garage-drive'], rows => {
            const previous = rows.filter(row => row.owner === owner && inSpace(row, here)).sort((a, b) => b.at - a.at);
            saved = cleanGarageDrive({ owner, text, cars, from, pending: from !== 'story', ...this.spaceTag(), key });
            if (!saved && from !== 'story') throw Error('先写一下开的是什么车');
            const oldIds = new Set(previous.map(row => row.id));
            return [...rows.filter(row => !oldIds.has(row.id)), ...(saved ? [saved] : [])];
        }));
        return saved;
    }
    /** 清除某人的「正在开」。 */
    async clearGarageDrive(owner) {
        this.assertOpen();
        const here = this.here();
        const rows = await this.apps.listFrom('garage:');
        const ids = rows.filter(row => row.kind === 'garage-drive' && row.owner === owner && inSpace(row, here)).map(row => row.id);
        if (!ids.length) return false;
        await this.appsMutate('garage', () => this.apps.removeMany(ids));
        return true;
    }
    /** 正文开始生成时取走待代入的「正在开」，只说一次。 */
    async takeGarageDrive() {
        this.assertOpen();
        const here = this.here();
        let pending = [];
        await this.appsMutate('garage', () => this.apps.transformKinds(['garage-drive'], rows => {
            pending = rows.filter(row => row.pending && inSpace(row, here));
            return rows.map(row => pending.includes(row) ? { ...row, pending: false, updatedAt: Date.now() } : row);
        }));
        return pending;
    }
}

export function installWardrobe(Backend) {
    for (const key of Object.getOwnPropertyNames(WardrobeMethods.prototype)) {
        if (key === 'constructor') continue;
        Object.defineProperty(Backend.prototype, key, Object.getOwnPropertyDescriptor(WardrobeMethods.prototype, key));
    }
}
