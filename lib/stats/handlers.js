// lib/stats/handlers.js
// 文章统计接口 GET / POST 业务处理编排

import {
    VALID_ACTIONS,
    checkRateLimit,
    getClientHash,
    getIpHash,
    getViewCookieHeader,
    getViewCookieName,
    hasViewCookieInHeader,
    isAllowedOrigin,
    isBotRequest,
    isLikeIpCapped,
    isValidId,
    jsonResponse,
    normalizeVid,
    readBoundedJson,
} from "./security.js";
import {
    executeWithSchemaFallback,
    incrementViewAndReadLiked,
    queryBatchStats,
    readPostStats,
    toggleLikeInDb,
} from "./db.js";

const DB_UNBOUND_WARNING = "Cloudflare D1 database (DB) is not bound yet.";
const MAX_IDS_PARAM_LENGTH = 8192;
const MAX_IDS_SPLIT_LIMIT = 200;

function unboundDbResponse(payload, corsHeaders) {
    return jsonResponse(
        { warning: DB_UNBOUND_WARNING, ...payload },
        corsHeaders,
        200,
    );
}

function logError(event, err, meta = {}) {
    console.error(
        JSON.stringify({
            level: "error",
            event,
            ...meta,
            error: err instanceof Error ? err.message : String(err),
        }),
    );
}

function validatePostOrigin(request, env, corsHeaders) {
    const origin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");

    if (origin) {
        if (!isAllowedOrigin(origin, request, env)) {
            return jsonResponse(
                { error: "Disallowed request origin" },
                corsHeaders,
                403,
            );
        }
        return null;
    }

    if (fetchSite === "cross-site") {
        return jsonResponse(
            { error: "Cross-site requests not allowed" },
            corsHeaders,
            403,
        );
    }

    if (fetchSite === "same-origin") {
        return null;
    }

    const referer = request.headers.get("referer");
    if (referer) {
        try {
            const refOrigin = new URL(referer).origin;
            if (isAllowedOrigin(refOrigin, request, env)) {
                return null;
            }
        } catch (_) {}
        return jsonResponse(
            { error: "Disallowed request origin" },
            corsHeaders,
            403,
        );
    }

    return jsonResponse({ error: "Missing request origin" }, corsHeaders, 403);
}

export async function handleGetStats(context, corsHeaders) {
    const { request, env } = context;
    const url = new URL(request.url);
    const hasIdParam = url.searchParams.has("id");
    const id = hasIdParam ? url.searchParams.get("id").trim() : null;
    const ids = url.searchParams.get("ids");
    const vid = normalizeVid(url.searchParams.get("vid"));

    // 爬虫与自动化工具直接返回零数据（禁止进入公共 CDN 缓存污染真实用户）
    if (isBotRequest(request)) {
        const payload =
            ids !== null
                ? { data: {} }
                : {
                      id: id || "",
                      views: 0,
                      likes: 0,
                      userLiked: false,
                      botIgnored: true,
                  };
        return jsonResponse(payload, corsHeaders, 200, {
            "Cache-Control": "private, no-store",
        });
    }

    // 1. 批量查询（列表页/首页卡片）
    if (ids !== null) {
        if (ids.length > MAX_IDS_PARAM_LENGTH) {
            return jsonResponse(
                { error: "ids parameter too long" },
                corsHeaders,
                400,
            );
        }

        const idList = [
            ...new Set(
                ids
                    .split(",", MAX_IDS_SPLIT_LIMIT)
                    .map((s) => s.trim())
                    .filter(isValidId),
            ),
        ].slice(0, 50);

        if (idList.length === 0) {
            return jsonResponse({ data: {} }, corsHeaders, 200, {
                "Cache-Control": "public, max-age=60",
            });
        }

        if (!env.DB) {
            return unboundDbResponse({ data: {} }, corsHeaders);
        }

        try {
            const data = await executeWithSchemaFallback(env.DB, () =>
                queryBatchStats(env.DB, idList),
            );
            return jsonResponse({ data }, corsHeaders, 200, {
                "Cache-Control":
                    "public, max-age=30, s-maxage=60, stale-while-revalidate=120",
            });
        } catch (err) {
            logError("stats_get_batch_failed", err, { count: idList.length });
            return jsonResponse(
                { error: "Failed to query stats" },
                corsHeaders,
                500,
            );
        }
    }

    // 2. 单篇查询
    if (hasIdParam) {
        if (!isValidId(id)) {
            return jsonResponse({ error: "Invalid post id" }, corsHeaders, 400);
        }

        if (!env.DB) {
            return unboundDbResponse(
                { id, views: 0, likes: 0, userLiked: false },
                corsHeaders,
            );
        }

        try {
            const clientHash = vid ? await getClientHash(vid, env) : null;
            const stats = await executeWithSchemaFallback(env.DB, () =>
                readPostStats(env.DB, id, clientHash),
            );
            return jsonResponse({ id, ...stats }, corsHeaders, 200, {
                "Cache-Control": vid
                    ? "private, no-cache"
                    : "public, max-age=15, stale-while-revalidate=30",
            });
        } catch (err) {
            logError("stats_get_single_failed", err, { id });
            return jsonResponse(
                { error: "Failed to query post stats" },
                corsHeaders,
                500,
            );
        }
    }

    return jsonResponse(
        { error: "Missing required parameter: id or ids" },
        corsHeaders,
        400,
    );
}

export async function handlePostStats(context, corsHeaders) {
    const { request, env } = context;
    const requestUrl = new URL(request.url);

    // 1. Origin 与 Fetch Metadata 跨站防护（先校验 ALLOWED_ORIGINS / 同源，兼容合法跨站配置）
    const originError = validatePostOrigin(request, env, corsHeaders);
    if (originError) return originError;

    // 2. 爬虫与自动化工具提前静默旁路（免 Body 读取与数据库读写）
    if (isBotRequest(request)) {
        return jsonResponse(
            { views: 0, likes: 0, userLiked: false, botIgnored: true },
            corsHeaders,
            200,
            { "Cache-Control": "private, no-store" },
        );
    }

    // 3. 边缘内存限流（在读取/解析 JSON 之前执行，防止大包与畸形包 DoS）
    const ipHash = await getIpHash(request, env);
    const rate = checkRateLimit(ipHash);
    if (rate.limited) {
        return jsonResponse(
            { error: "Too many requests. Please slow down." },
            corsHeaders,
            429,
            { "Retry-After": String(rate.retryAfter) },
        );
    }

    // 4. Content-Type 与受限字节 JSON 解析
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
        return jsonResponse(
            { error: "Unsupported Media Type. Expected application/json" },
            corsHeaders,
            415,
        );
    }

    const parsed = await readBoundedJson(request);
    if (parsed.error === "too_large") {
        return jsonResponse({ error: "Payload too large" }, corsHeaders, 413);
    }
    if (parsed.error) {
        return jsonResponse(
            { error: "Malformed JSON in request body" },
            corsHeaders,
            400,
        );
    }
    const body = parsed.data;

    // 5. 严格参数校验（仅 undefined 缺省为 "view"，拒绝空串/null/false/0 静默强转）
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    const action = body?.action === undefined ? "view" : body.action;
    const vid = normalizeVid(body?.vid);

    if (!isValidId(id)) {
        return jsonResponse(
            { error: "Invalid or missing post id" },
            corsHeaders,
            400,
        );
    }
    if (typeof action !== "string" || !VALID_ACTIONS.has(action)) {
        return jsonResponse({ error: "Invalid action" }, corsHeaders, 400);
    }

    // 6. 未绑定 D1 时的行为：view 优雅降级，like/unlike 返回 503 触发前端显式回滚提示
    if (!env.DB) {
        if (action === "view") {
            return unboundDbResponse(
                { id, views: 0, likes: 0, userLiked: false },
                corsHeaders,
            );
        }
        return jsonResponse(
            {
                error: "Stats database is not configured",
                warning: DB_UNBOUND_WARNING,
            },
            corsHeaders,
            503,
        );
    }

    const clientHash = vid ? await getClientHash(vid, env) : null;

    if (action === "like") {
        const likeClientHash = clientHash || ipHash;
        if (isLikeIpCapped(id, ipHash, likeClientHash)) {
            return jsonResponse(
                { error: "Too many like requests for this post." },
                corsHeaders,
                429,
                { "Retry-After": "3600" },
            );
        }
    }

    try {
        return await executeWithSchemaFallback(env.DB, async () => {
            if (action === "view") {
                return handleViewAction(context, {
                    id,
                    vid,
                    clientHash,
                    ipHash,
                    requestUrl,
                    corsHeaders,
                });
            }
            const payload = await toggleLikeInDb(env.DB, {
                id,
                isLike: action === "like",
                clientHash: clientHash || ipHash,
            });
            return jsonResponse(payload, corsHeaders, 200);
        });
    } catch (err) {
        logError("stats_post_failed", err, { id, action });
        return jsonResponse(
            { error: "Internal server error" },
            corsHeaders,
            500,
        );
    }
}

async function handleViewAction(
    context,
    { id, vid, clientHash, ipHash, requestUrl, corsHeaders },
) {
    const { request, env } = context;
    const cookieHeader = request.headers.get("cookie") || "";
    const viewCookieName = await getViewCookieName(id);
    const hasViewCookie = hasViewCookieInHeader(cookieHeader, viewCookieName);

    let isCachedView = hasViewCookie;
    let primaryCacheKey = null;
    let ipCacheKey = null;
    const hasEdgeCache =
        typeof caches !== "undefined" && Boolean(caches?.default);

    if (!isCachedView && hasEdgeCache) {
        const host = requestUrl.host;
        const encodedId = encodeURIComponent(id);
        const viewKeyHash = vid ? clientHash : ipHash;
        primaryCacheKey = new Request(
            `https://${host}/__stats_cache/view/${encodedId}/${viewKeyHash}`,
            { method: "GET" },
        );
        // 辅以 (id, ipHash) 1 小时边缘去重，防止单 IP 通过轮换 vid 绕过阅读去重
        if (vid && clientHash !== ipHash) {
            ipCacheKey = new Request(
                `https://${host}/__stats_cache/view-ip/${encodedId}/${ipHash}`,
                { method: "GET" },
            );
        }
        try {
            const hits = await Promise.all([
                caches.default.match(primaryCacheKey),
                ipCacheKey ? caches.default.match(ipCacheKey) : null,
            ]);
            if (hits[0] || hits[1]) {
                isCachedView = true;
            }
        } catch (err) {
            logError("stats_cache_match_failed", err, { id });
        }
    }

    if (isCachedView) {
        const stats = await readPostStats(env.DB, id, clientHash);
        const extraHeaders = {};
        if (!hasViewCookie) {
            extraHeaders["Set-Cookie"] = getViewCookieHeader(viewCookieName);
        }
        return jsonResponse(
            { id, ...stats, cached: true },
            corsHeaders,
            200,
            extraHeaders,
        );
    }

    const stats = await incrementViewAndReadLiked(env.DB, id, clientHash);

    if (primaryCacheKey && hasEdgeCache) {
        const puts = [
            caches.default.put(
                primaryCacheKey,
                new Response("1", {
                    headers: { "Cache-Control": "public, max-age=86400" },
                }),
            ),
        ];
        if (ipCacheKey) {
            puts.push(
                caches.default.put(
                    ipCacheKey,
                    new Response("1", {
                        headers: { "Cache-Control": "public, max-age=3600" },
                    }),
                ),
            );
        }
        const cachePutPromise = Promise.all(puts).catch((err) => {
            logError("stats_cache_put_failed", err, { id });
        });
        if (context.waitUntil) {
            context.waitUntil(cachePutPromise);
        } else {
            await cachePutPromise;
        }
    }

    return jsonResponse({ id, ...stats }, corsHeaders, 200, {
        "Set-Cookie": getViewCookieHeader(viewCookieName),
    });
}
