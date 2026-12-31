// 衣柜 + 购物（原服装店）合并后的统一入口（v4.9.48）：
// 桌面只有「衣柜」一个图标，进去后在顶部用「衣柜 / 购物」切换两个页面。
// 两个页面还是各自独立渲染的老模块（wardrobe.js / inspiration.js），这里只负责摆放和切换，互不干扰。
import {createView} from './common.js';
import {wardrobeApp as wardrobePane} from './wardrobe.js?v=4.9.49';
import {inspirationApp as storePane} from './inspiration.js?v=4.9.49';

function mergedApp(ctx, startTab = 'wardrobe') {
  const view = createView(ctx, 'wardrobe');
  view.root.classList.add('wd-shell');
  const panes = {};
  let current = '';
  const hooks = {switchTo: name => show(name)};

  // 购物页里原本用 ctx.open('wardrobe') 回衣柜：合并后直接切到衣柜页，不再另开一个 App。
  const storeCtx = {
    ...ctx,
    open: (target, ...rest) => {
      if (target === 'wardrobe' || target === 'inspiration' || target === 'store') {
        show(target === 'wardrobe' ? 'wardrobe' : 'store');
        return;
      }
      ctx.open?.(target, ...rest);
    },
  };

  function ensure(name) {
    if (panes[name]) return panes[name];
    const pane = name === 'store' ? storePane(storeCtx, hooks) : wardrobePane(ctx, hooks);
    pane.root.hidden = true;
    view.root.append(pane.root);
    panes[name] = pane;
    return pane;
  }

  function show(name, {refresh = true} = {}) {
    if (name !== 'store' && name !== 'wardrobe') name = 'wardrobe';
    const existed = !!panes[name];
    const pane = ensure(name);
    const changed = current !== name;
    current = name;
    for (const [key, p] of Object.entries(panes)) p.root.hidden = key !== name;
    // 切回已经建好的那一页时刷新一次：衣柜能看到刚买进的衣服，购物能看到最新货架
    if (refresh && existed && changed) { try { pane.refresh?.(); } catch { /* ignore */ } }
    return pane;
  }

  view.back = () => {
    const pane = panes[current];
    if (pane?.back?.()) return true;
    if (current === 'store') { show('wardrobe'); return true; }
    return false;
  };
  view.refresh = () => panes[current]?.refresh?.();
  view.leave = () => panes[current]?.leave?.();
  view.suspend = () => panes[current]?.suspend?.();
  view.resume = () => panes[current]?.resume?.();
  view.onWardrobe = event => panes.wardrobe?.onWardrobe?.(event);
  const baseDispose = view.dispose;
  view.dispose = () => {
    for (const p of Object.values(panes)) { try { p.dispose?.(); } catch { /* ignore */ } }
    baseDispose();
  };

  // 进 App 时只建当前这一页（默认衣柜）；购物页第一次点过去才加载，启动不额外拉货架。
  show(startTab, {refresh: false});
  return view;
}

/** 桌面「衣柜」图标入口：默认停在衣柜页，顶部可切到购物。 */
export function wardrobeApp(ctx) {
  return mergedApp(ctx, 'wardrobe');
}

/** 从别处（使用指南等）直接打开商品页时用：同一个合并 App，默认停在购物页。 */
export function shopApp(ctx) {
  return mergedApp(ctx, 'store');
}
