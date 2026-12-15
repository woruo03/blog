// assets/js/stats/index.js
// 文章统计引擎入口（由 Hugo js.Build 打包为单一指纹文件 js/stats.bundle.js）

import { getVisitorId, resolveAdminBypass } from "./utils.js";
import { initSingleArticle } from "./single-article.js";
import { initMultiStats } from "./multi-stats.js";

function start() {
    const isAdminBypass = resolveAdminBypass();
    const hasSingleStats = Boolean(
        document
            .getElementById("single_header")
            ?.querySelector("#button_likes, span[id^='views_']"),
    );

    const singleId = hasSingleStats
        ? initSingleArticle({ visitorId: getVisitorId(), isAdminBypass })
        : null;
    initMultiStats(singleId);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
    start();
}
