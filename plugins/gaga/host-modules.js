// 二创适配：嘎嘎需要动态加载酒馆的核心模块（world-info / personas / secrets / openai）。
// 小手机是另一个 iframe 窗口，在它里面直接 import('/scripts/xxx.js') 会重新求值一份酒馆模块图：
// 那儿没有 jQuery、也没有酒馆初始化好的模块状态，轻则报 "jQuery is not defined"，重则报循环依赖初始化错，
// 读到的世界书选择也是空的。所以在酒馆主页面里 import（它本来就加载好了，拿到的就是正在用的那一份），
// 主页面暂时没准备好就隔半秒再试一次，实在不行才退回小手机自己 import。
const TOP = () => { try { return window.parent && window.parent !== window ? window.parent : null; } catch { return null; } };

function viaTop(top, path) {
  try {
    return Promise.resolve(top.eval(`import(${JSON.stringify(String(path))})`));
  } catch (error) {
    return Promise.reject(error);
  }
}

export function hostImport(path) {
  const top = TOP();
  if (top) {
    return viaTop(top, path)
      .catch(() => new Promise(resolve => setTimeout(resolve, 500)).then(() => viaTop(top, path)))
      .catch(() => import(path));
  }
  return import(path);
}
