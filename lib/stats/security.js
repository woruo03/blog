// lib/stats/security.js
// 边缘统计接口安全校验、CORS/响应构造、匿名哈希、受限 Body 读取与边缘内存限流

const BOT_UA_REGEX =
    /\b(?:(?:google|bing|yandex|baidu|duckduck|sogou|exa|ahrefs|semrush|mj12|dot|petal|gpt|oai-search|claude|apple|amazon|facebook|twitter|linkedin|discord|telegram|slack|whatsapp|pinterest|reddit|roger|blex|seznam|meta-external|ads|feed|uptime|ping|status|monitor|check|preview|search|crawl|scrape|site|web|news|link|data|mail|chat|ai)[-_]?)?bot\b|\b(?:bytespider|spider|crawler|slurp|curl|wget|python(?:-[\w.-]+|\/)?|java\/|httpclient|axios|scrapy|postman|insomnia|go-http(?:-client)?|headlesschrome|headless|phantomjs|puppeteer|playwright)\b/i;

const DEFAULT_ALLOWED_HOSTS = new Set(["blog.woruo03.com"]);
const DEFAULT_SALT = "woruo03-salt";

export const VALID_ACTIONS = new Set(["view", "like", "unlike"]);
export const MAX_POST_BODY_BYTES = 2048;

const FORBIDDEN_IDS = new Set([
    ".",
    "..",
    "__proto__",
    "constructor",
    "prototype",
]);

let hasWarnedMissingSecret = false;

async function sha256Prefix(raw, length = 32) {
    const buf = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(raw),
    );
    return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, length);
}

export async function getViewCookieName(id) {
    return "__Secure-v_" + (await sha256Prefix(`view-cookie:${id}`, 16));
}

export function hasViewCookieInHeader(cookieHeader, cookieName) {
    if (!cookieHeader || !cookieName) return false;
    const prefix = cookieName + "=";
    return cookieHeader.split(";").some((c) => c.trim().startsWith(prefix));
}

export function getViewCookieHeader(cookieName) {
    return `${cookieName}=1; Max-Age=86400; Path=/api/; SameSite=Lax; Secure; HttpOnly`;
}

export function isAllowedOrigin(origin, request, env = {}) {
    if (!origin) return false;
    try {
        const u = new URL(origin);
        if (u.protocol !== "http:" && u.protocol !== "https:") return false;

        // 1. 始终允许精确同源（覆盖生产主域、任意 *.pages.dev 预览域及本地开发同源）
        if (request?.url) {
            const reqUrl = new URL(request.url);
            if (u.origin === reqUrl.origin) {
                return true;
            }
        }

        // 2. 内置生产主域（仅 HTTPS 默认端口）
        if (
            u.protocol === "https:" &&
            !u.port &&
            DEFAULT_ALLOWED_HOSTS.has(u.hostname.toLowerCase())
        ) {
            return true;
        }

        // 3. 环境变量 ALLOWED_ORIGINS（规范化去空格、末尾斜杠与大小写）
        if (typeof env?.ALLOWED_ORIGINS === "string" && env.ALLOWED_ORIGINS.trim()) {
            const originLower = u.origin.toLowerCase();
            const hostLower = u.hostname.toLowerCase();
            const allowed = env.ALLOWED_ORIGINS.split(",")
                .map((s) => s.trim().replace(/\/+$/, "").toLowerCase())
                .filter(Boolean);
            if (
                allowed.includes(originLower) ||
                (u.protocol === "https:" && allowed.includes(hostLower))
            ) {
                return true;
            }
        }
    } catch (_) {}
    return false;
}

export function getCorsHeaders(
    request,
    env = {},
    { includeFetchSiteVary = false } = {},
) {
    const origin = request.headers.get("origin") || "";
    const headers = {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "X-Content-Type-Options": "nosniff",
        Vary: includeFetchSiteVary ? "Origin, Sec-Fetch-Site" : "Origin",
    };
    if (origin && isAllowedOrigin(origin, request, env)) {
        headers["Access-Control-Allow-Origin"] = origin;
    }
    return headers;
}

export function jsonResponse(data, corsHeaders, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...extraHeaders,
        },
    });
}

export function isValidId(id) {
    if (typeof id !== "string") return false;
    const trimmed = id.trim();
    if (!trimmed || trimmed.length > 200) return false;
    if (FORBIDDEN_IDS.has(trimmed)) return false;
    // 杜绝路径穿越、批量分隔符、空白、控制字符及 URL/HTML 定界符（保留 Unicode/CJK slug 与单点扩展名）
    return !/[\/\\,?#\s<>"'`;]|\.\.|[\x00-\x1F\x7F]/.test(trimmed);
}

export function normalizeVid(raw) {
    if (typeof raw !== "string" || raw.length > 256) return "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 128) return "";
    return trimmed;
}

export function isBotRequest(request) {
    if (request.cf?.verifiedBot) return true;
    const ua = request.headers.get("user-agent") || "";
    if (!ua) return false;
    return BOT_UA_REGEX.test(ua);
}

export async function readBoundedJson(
    request,
    maxBytes = MAX_POST_BODY_BYTES,
) {
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
        const parsedLen = Number(contentLength);
        if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
            return { error: "too_large" };
        }
    }

    if (!request.body) {
        return { error: "malformed" };
    }

    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => {});
                return { error: "too_large" };
            }
            chunks.push(value);
        }
    } catch (_) {
        return { error: "malformed" };
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }

    try {
        const text = new TextDecoder().decode(merged);
        return { data: JSON.parse(text) };
    } catch (_) {
        return { error: "malformed" };
    }
}

function getSalt(env) {
    const secret = env?.STATS_SECRET;
    if (typeof secret === "string" && secret.trim()) {
        return secret.trim();
    }
    if (!hasWarnedMissingSecret) {
        hasWarnedMissingSecret = true;
        console.warn(
            JSON.stringify({
                level: "warn",
                event: "stats_secret_missing",
                message:
                    "STATS_SECRET is not configured. Falling back to default salt.",
            }),
        );
    }
    return DEFAULT_SALT;
}

export function normalizeIp(rawIp) {
    if (typeof rawIp !== "string") return "127.0.0.1";
    const ip = rawIp.trim().split("%")[0].toLowerCase();
    if (!ip) return "127.0.0.1";
    if (!ip.includes(":")) return ip;

    // IPv4 映射地址（::ffff:a.b.c.d）与嵌入式 IPv4 尾段
    const lastColon = ip.lastIndexOf(":");
    const tail = ip.slice(lastColon + 1);
    if (tail.includes(".")) {
        if (ip.startsWith("::ffff:")) return tail;
        const octets = tail.split(".").map(Number);
        if (
            octets.length === 4 &&
            octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
        ) {
            const hi = ((octets[0] << 8) | octets[1]).toString(16);
            const lo = ((octets[2] << 8) | octets[3]).toString(16);
            return normalizeIp(`${ip.slice(0, lastColon)}:${hi}:${lo}`);
        }
    }

    const halves = ip.split("::");
    if (halves.length > 2) return ip;
    const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
    const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    if (missing < 0 || left.length + right.length + missing !== 8) return ip;

    const full = [...left, ...Array(missing).fill("0"), ...right].map((h) =>
        h.padStart(4, "0"),
    );
    // 归一化到 IPv6 /64 前缀，防止单宿主隐私地址轮换绕过限流
    return `${full.slice(0, 4).join(":")}::/64`;
}

export function getClientHash(vid, env) {
    // 以设备端持久化匿名指纹 vid 为核心身份，切换网络或 IPv6 地址轮换时不丢点赞状态
    const cleanVid = normalizeVid(vid);
    if (!cleanVid) return Promise.resolve(null);
    return sha256Prefix(`client:${cleanVid}:${getSalt(env)}`);
}

export function getIpHash(request, env) {
    const ip = normalizeIp(request.headers.get("cf-connecting-ip"));
    return sha256Prefix(`ip:${ip}:${getSalt(env)}`);
}

// 边缘内存加权滑动窗口限流：0 磁盘写入，0 数据库往返，带过期清理与非封禁优先 FIFO 淘汰
const ipRateLimits = new Map();
const RATE_LIMIT_MAX = 30; // 60 秒滑动窗口内最多 30 次写操作
const RATE_LIMIT_WINDOW = 60 * 1000;
const RATE_LIMIT_MAX_ENTRIES = 2000;

function evictRateLimits(now) {
    for (const [k, v] of ipRateLimits.entries()) {
        if (now - v.windowStart >= RATE_LIMIT_WINDOW * 2) {
            ipRateLimits.delete(k);
        }
    }
    if (ipRateLimits.size <= RATE_LIMIT_MAX_ENTRIES) return;

    // 优先淘汰最旧的非高危（未达限流）条目，绝不整表 clear() 解封正在受限的攻击者
    for (const [k, v] of ipRateLimits.entries()) {
        if (ipRateLimits.size <= RATE_LIMIT_MAX_ENTRIES) return;
        if (v.currCount < RATE_LIMIT_MAX && v.prevCount < RATE_LIMIT_MAX) {
            ipRateLimits.delete(k);
        }
    }
    while (ipRateLimits.size > RATE_LIMIT_MAX_ENTRIES) {
        ipRateLimits.delete(ipRateLimits.keys().next().value);
    }
}

export function checkRateLimit(ipHash) {
    const now = Date.now();
    let entry = ipRateLimits.get(ipHash);

    if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW * 2) {
        entry = { prevCount: 0, currCount: 1, windowStart: now };
        ipRateLimits.delete(ipHash);
        ipRateLimits.set(ipHash, entry);
        if (ipRateLimits.size > RATE_LIMIT_MAX_ENTRIES) {
            evictRateLimits(now);
        }
        return { limited: false, retryAfter: 0 };
    }

    if (now - entry.windowStart >= RATE_LIMIT_WINDOW) {
        entry.prevCount = entry.currCount;
        entry.currCount = 0;
        entry.windowStart += RATE_LIMIT_WINDOW;
        ipRateLimits.delete(ipHash);
        ipRateLimits.set(ipHash, entry);
    }

    const elapsed = now - entry.windowStart;
    const prevWeight = Math.max(0, 1 - elapsed / RATE_LIMIT_WINDOW);
    const effectiveCount = entry.prevCount * prevWeight + entry.currCount;

    if (effectiveCount >= RATE_LIMIT_MAX) {
        let retryMs;
        if (entry.currCount >= RATE_LIMIT_MAX || entry.prevCount === 0) {
            retryMs = RATE_LIMIT_WINDOW - elapsed;
        } else {
            const neededWeight =
                (RATE_LIMIT_MAX - 1 - entry.currCount) / entry.prevCount;
            const targetElapsed =
                (1 - Math.max(0, neededWeight)) * RATE_LIMIT_WINDOW;
            retryMs = Math.max(1000, targetElapsed - elapsed);
        }
        return {
            limited: true,
            retryAfter: Math.max(1, Math.min(60, Math.ceil(retryMs / 1000))),
        };
    }

    entry.currCount++;
    return { limited: false, retryAfter: 0 };
}

export function isRateLimited(ipHash) {
    return checkRateLimit(ipHash).limited;
}

// 单篇 × 单 IP 每小时独立 vid 点赞上限，遏制轮换 vid 刷赞（允许同一 NAT 下多位正常访客与同 vid 重复切换）
const likeIpBuckets = new Map();
const LIKE_IP_WINDOW = 60 * 60 * 1000;
const LIKE_IP_MAX_DISTINCT_VIDS = 3;
const LIKE_IP_MAX_ENTRIES = 2000;

export function isLikeIpCapped(id, ipHash, clientHash) {
    const now = Date.now();
    const bucketKey = `${id}\0${ipHash}`;
    let entry = likeIpBuckets.get(bucketKey);

    if (!entry || now - entry.start >= LIKE_IP_WINDOW) {
        entry = { start: now, hashes: new Set([clientHash]) };
        likeIpBuckets.delete(bucketKey);
        likeIpBuckets.set(bucketKey, entry);
        if (likeIpBuckets.size > LIKE_IP_MAX_ENTRIES) {
            for (const [k, v] of likeIpBuckets.entries()) {
                if (now - v.start >= LIKE_IP_WINDOW) {
                    likeIpBuckets.delete(k);
                } else {
                    break;
                }
            }
            while (likeIpBuckets.size > LIKE_IP_MAX_ENTRIES) {
                likeIpBuckets.delete(likeIpBuckets.keys().next().value);
            }
        }
        return false;
    }

    if (entry.hashes.has(clientHash)) {
        return false;
    }
    if (entry.hashes.size >= LIKE_IP_MAX_DISTINCT_VIDS) {
        return true;
    }
    entry.hashes.add(clientHash);
    return false;
}
