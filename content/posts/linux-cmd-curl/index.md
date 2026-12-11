---
title: "curl 命令指南"
date: 2026-12-10
lastmod: 2026-12-10
description: "命令行传输与 HTTP 排查工具 curl 的常用场景与命令速查，涵盖 -v 协议链路跟踪、-w 多阶段耗时拆解、REST/JSON API 调试、请求体编码差异、断点续传、内置 --help 分类索引以及退出码与代理排坑。"
summary: "curl 命令指南：梳理 HTTP/HTTPS 请求生命周期与 -w 耗时锚点、常用选项与 --help 分类索引，结合实测演示 301 重定向排查、阶段耗时拆分、JSON 传参对比、断点续传与脚本退出码陷阱。"
tags: ["Linux", "命令行", "HTTP", "网络排查", "curl"]
categories: ["学习笔记"]
series: ["linux-commands"]
series_order: 12
slug: "linux-cmd-curl"
draft: false
showTableOfContents: true
showZenMode: true
---

`curl`（Client URL）基于 `libcurl` 实现，用来在命令行按 URL 发起请求并传输数据。日常用得最多的是 HTTP 与 HTTPS，但只要编译时开启了对应依赖，它也支持 HTTP/2、HTTP/3、FTP、SFTP、WebSocket 等几十种协议（执行 `curl -V` 可以确认当前构建支持的协议、TLS 后端与压缩算法）。排查接口报错、拆解建连与首字节耗时、核对反向代理和证书配置时，它不带浏览器缓存和扩展干扰，更容易复现干净的请求现场。

{{< badge >}}curl 8.x{{< /badge >}} {{< badge >}}HTTP/2 & HTTP/3{{< /badge >}}

---

## 一、 常用在什么地方

| 典型场景                 | 解决的问题                                                           | 常见配合工具                  |
| :----------------------- | :------------------------------------------------------------------- | :---------------------------- |
| **排查重定向与协议协商** | 查看 301/302 跳转链路、响应头、TLS 证书与 HTTP/2、HTTP/3 协商结果    | `ss`、`openssl s_client`      |
| **拆分请求各阶段耗时**   | 用 `-w` 精确测量 DNS、TCP 建连、TLS 握手、首字节（TTFB）与总耗时     | `dig`、`tcpdump`              |
| **调试 REST / JSON 接口** | 发送带自定义 Header、认证凭据、JSON 或文件表单的请求，核对原始响应   | `jq`、`strace`                |
| **文件下载与断点续传**   | 在脚本中拉取安装包或构建产物，支持跟随跳转、限速与中断后续传         | `sha256sum`、`tar`            |
| **绕过 DNS 与代理定界**  | 用 `--resolve` 指定 IP 直连源站，或用 `--noproxy` 排除环境代理干扰   | `dig`、`/etc/hosts`           |

用 `curl` 做链路诊断时，通常同时用到 `-v` 和 `-w`（`--write-out`）：`-v` 按前缀区分客户端事件、发出请求头与收到响应头，`-w` 则把一次请求拆成几个从 `t = 0` 起算的累计时间锚点：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 398" role="img" aria-label="curl 一次 HTTPS 请求的五个连续阶段、-w 累计耗时变量锚点，以及 -v 输出中星号、右尖括号、左尖括号三类前缀的对照示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .cu1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .cu1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .cu1 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .cu1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .cu1 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .cu1 .t-b     { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .cu1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .cu1 .t-v     { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .cu1 .t-r     { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .cu1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .cu1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .cu1 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .cu1 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .cu1 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .cu1 .c-red   { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .cu1 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .cu1 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .cu1 .line-d  { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 3 3; fill: none; }
    html.dark .cu1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .cu1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu1 .t-b     { fill: #60a5fa; }
    html.dark .cu1 .t-a     { fill: #fbbf24; }
    html.dark .cu1 .t-v     { fill: #a78bfa; }
    html.dark .cu1 .t-r     { fill: #f87171; }
    html.dark .cu1 .t-g     { fill: #34d399; }
    html.dark .cu1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .cu1 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .cu1 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .cu1 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .cu1 .c-red   { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .cu1 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .cu1 .line-n  { stroke: rgb(var(--color-neutral-400)); }
    html.dark .cu1 .line-d  { stroke: rgb(var(--color-neutral-500)); }
  </style>
  <defs>
    <marker id="cu1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="cu1">
    <text x="410" y="26" text-anchor="middle" class="t-title">curl 请求全生命周期：-w 累计耗时锚点与 -v 输出前缀对照</text>
    <rect x="18" y="44" width="784" height="208" rx="10" class="c-panel"/>
    <text x="34" y="66" class="t-sub">一次 HTTPS 请求的五个连续阶段（-w 内置变量均为自 t = 0 起算的累计秒数，单阶段耗时需两两相减）</text>
    <rect x="30" y="80" width="142" height="56" rx="8" class="c-blue"/>
    <text x="101" y="103" text-anchor="middle" class="t-lbl">1. DNS 解析</text>
    <text x="101" y="123" text-anchor="middle" class="t-sub">域名解析为 IP</text>
    <rect x="180" y="80" width="142" height="56" rx="8" class="c-amber"/>
    <text x="251" y="103" text-anchor="middle" class="t-lbl">2. TCP 建连</text>
    <text x="251" y="123" text-anchor="middle" class="t-sub">三次握手 SYN/ACK</text>
    <rect x="330" y="80" width="142" height="56" rx="8" class="c-violet"/>
    <text x="401" y="103" text-anchor="middle" class="t-lbl">3. TLS 握手</text>
    <text x="401" y="123" text-anchor="middle" class="t-sub">证书与 ALPN 协商</text>
    <rect x="480" y="80" width="142" height="56" rx="8" class="c-red"/>
    <text x="551" y="103" text-anchor="middle" class="t-lbl">4. 服务端处理</text>
    <text x="551" y="123" text-anchor="middle" class="t-sub">发请求至收首字节</text>
    <rect x="630" y="80" width="142" height="56" rx="8" class="c-green"/>
    <text x="701" y="103" text-anchor="middle" class="t-lbl">5. 响应体传输</text>
    <text x="701" y="123" text-anchor="middle" class="t-sub">读完完整 Body</text>
    <line x1="30" y1="162" x2="794" y2="162" class="line-n" marker-end="url(#cu1-arr-n)"/>
    <line x1="30" y1="154" x2="30" y2="170" class="line-n"/>
    <text x="30" y="188" text-anchor="start" class="t-sub">t = 0</text>
    <line x1="172" y1="136" x2="172" y2="170" class="line-d"/>
    <circle cx="172" cy="162" r="3.5" fill="#3b82f6"/>
    <text x="172" y="188" text-anchor="middle" class="t-b">time_namelookup</text>
    <text x="172" y="206" text-anchor="middle" class="t-sub">DNS 完毕</text>
    <line x1="322" y1="136" x2="322" y2="170" class="line-d"/>
    <circle cx="322" cy="162" r="3.5" fill="#f59e0b"/>
    <text x="322" y="188" text-anchor="middle" class="t-a">time_connect</text>
    <text x="322" y="206" text-anchor="middle" class="t-sub">TCP 就绪</text>
    <line x1="472" y1="136" x2="472" y2="170" class="line-d"/>
    <circle cx="472" cy="162" r="3.5" fill="#8b5cf6"/>
    <text x="472" y="188" text-anchor="middle" class="t-v">time_appconnect</text>
    <text x="472" y="206" text-anchor="middle" class="t-sub">TLS 就绪</text>
    <line x1="622" y1="136" x2="622" y2="170" class="line-d"/>
    <circle cx="622" cy="162" r="3.5" fill="#ef4444"/>
    <text x="622" y="188" text-anchor="middle" class="t-r">time_starttransfer</text>
    <text x="622" y="206" text-anchor="middle" class="t-sub">首字节 TTFB</text>
    <line x1="772" y1="136" x2="772" y2="170" class="line-d"/>
    <circle cx="772" cy="162" r="3.5" fill="#10b981"/>
    <text x="788" y="188" text-anchor="end" class="t-g">time_total</text>
    <text x="788" y="206" text-anchor="end" class="t-sub">请求总耗时</text>
    <text x="410" y="236" text-anchor="middle" class="t-sub">例：TLS 净耗时 = time_appconnect - time_connect；服务端等待 = time_starttransfer - time_appconnect</text>
    <rect x="18" y="266" width="784" height="116" rx="10" class="c-panel"/>
    <text x="34" y="288" class="t-sub">curl -v 详细输出的三类行前缀（排障时按前缀快速区分连接事件、请求报文与响应报文）</text>
    <rect x="32" y="300" width="242" height="68" rx="8" class="c-amber"/>
    <text x="153" y="325" text-anchor="middle" class="t-lbl">* 客户端状态与连接信息</text>
    <text x="153" y="348" text-anchor="middle" class="t-sub">DNS、目标 IP、代理、TLS、协议版本</text>
    <rect x="289" y="300" width="242" height="68" rx="8" class="c-blue"/>
    <text x="410" y="325" text-anchor="middle" class="t-lbl">&gt; 发出的 HTTP 请求头</text>
    <text x="410" y="348" text-anchor="middle" class="t-sub">方法、路径、Host、自定义 Header</text>
    <rect x="546" y="300" width="242" height="68" rx="8" class="c-green"/>
    <text x="667" y="325" text-anchor="middle" class="t-lbl">&lt; 收到的 HTTP 响应头</text>
    <text x="667" y="348" text-anchor="middle" class="t-sub">状态码、Location、Cookie、Server</text>
  </g>
</svg>
</figure>

---

## 二、 最常用的命令速查

`curl` 常用短选项可以直接连写（例如 `-fsSL` 等价于 `-f -s -S -L`）。先记住各个单选项各自管什么，再看组合写法会容易得多。

### 1. 常用单个选项

| 选项                                  | 作用说明                                                         | 单选项最简示例                                            |
| :------------------------------------ | :--------------------------------------------------------------- | :-------------------------------------------------------- |
| `-V` / `--version`                    | 打印 `curl`、`libcurl`、TLS 后端及支持的协议与特性列表           | `curl -V`                                                 |
| `-v` / `--verbose`                    | 输出 DNS、建连、TLS 握手、请求头与响应头全过程                   | `curl -v https://example.com`                             |
| `-I` / `--head`                       | 发送 `HEAD` 请求，只查看响应头不拉正文                           | `curl -I https://example.com`                             |
| `-i` / `--include`（8.10+ 别名 `--show-headers`）[^1] | 正常发送请求，并在正文上方附带响应头                 | `curl -i https://example.com`                             |
| `-L` / `--location`                   | 遇到 301/302 等重定向时自动跟随 `Location` 跳转                  | `curl -L http://example.com`                              |
| `-s` / `--silent`                     | 静默模式，隐藏进度条和报错信息                                   | `curl -s https://example.com`                             |
| `-S` / `--show-error`                 | 配合 `-s` 使用：保留错误信息输出，只藏掉进度条                   | `curl -sS https://example.com`                            |
| `-f` / `--fail`（与 `--fail-with-body`） | HTTP 状态码 ≥ 400 时返回退出码 `22`；后者额外保留错误响应体      | `curl -f https://example.com/missing`                     |
| `-o <文件>` / `-O`                    | 将响应写入指定本地文件（`-o`），或沿用 URL 远端文件名（`-O`）    | `curl -o page.html https://example.com`                   |
| `-D <文件>` / `--dump-header`         | 将响应头单独导出到文件（传 `-` 则直接打印到 stdout）             | `curl -D headers.txt https://example.com`                 |
| `-w <格式>` / `--write-out`           | 传输结束后按模板打印状态码、耗时等内置变量                       | `curl -w '%{http_code}\n' https://example.com`            |
| `-X <方法>` / `--request`             | 显式指定 HTTP 请求方法（如 `PUT`、`DELETE`）                     | `curl -X DELETE http://127.0.0.1:8080/items/1`            |
| `-H <头>` / `--header`                | 添加或覆盖自定义请求头（可重复传多个 `-H`）                      | `curl -H 'Authorization: Bearer <token>' <url>`           |
| `-d` / `--json` / `-F`                | 发送表单数据（`-d`）、JSON（`--json`）或文件上传表单（`-F`）     | `curl --json '{"name":"demo"}' http://127.0.0.1:8080/items` |
| `-C -` / `--continue-at`              | 自动按本地已有文件大小发 `Range` 请求断点续传                    | `curl -C - -O https://example.com/pkg.tar.gz`             |
| `--connect-timeout` / `-m`            | 分别限制建连超时（秒）与整次请求最大耗时（`-m` / `--max-time`）  | `curl -m 10 https://example.com`                          |
| `--resolve` / `-x` / `--noproxy` / `--unix-socket` | 指定单次 DNS 映射、走代理（`-x`）、绕过环境代理或直连本地 UDS   | `curl --noproxy '*' http://127.0.0.1:8080/health`         |

### 2. 高频组合速查

| 常用命令                                                                | 作用                                                | 典型场景                               |
| :---------------------------------------------------------------------- | :-------------------------------------------------- | :------------------------------------- |
| `curl -I -L https://example.com`                                        | 仅发 `HEAD` 查看响应头，`-L` 自动跟随 3xx 重定向    | 快速核对跳转链路与缓存/安全响应头      |
| `curl -sS -o /dev/null -w '%{http_code}\n' https://example.com`         | 静默丢弃响应体，仅打印最终 HTTP 状态码              | 健康检查、脚本探活与监控采集           |
| `curl -i --json '{"name":"demo"}' http://127.0.0.1:8080/items`          | 发送 JSON POST（自动设 `Content-Type` / `Accept`）并打印响应头 | 调试现代 REST JSON 接口（curl 7.82+） |
| `curl -X DELETE -H 'Authorization: Bearer <token>' <url>`               | 指定 HTTP 方法并附带认证或自定义请求头              | 调试需鉴权的读写删改接口               |
| `curl -fsS --connect-timeout 3 -m 10 <url>`                             | HTTP ≥ 400 返回非零退出码（`-f`），并限定建连与总超时 | 写进 Shell / CI 脚本防止静默失败       |
| `curl -fSL -o app.tar.gz <url>`（或 `-O` 用远端文件名）                 | 跟随重定向下载文件到指定路径，遇 4xx/5xx 中止       | 脚本拉取发布包，避免把错误页存成压缩包 |
| `curl -C - -O <url>`                                                    | 自动识别本地已有字节数，发起 `Range` 请求断点续传   | 大文件下载中断后继续传输               |
| `curl -F 'file=@report.pdf' -F 'env=prod' <url>`                        | 以 `multipart/form-data` 上传文件与表单字段         | 调试文件上传接口                       |
| `curl --resolve api.example.com:443:127.0.0.1 https://api.example.com/` | 覆盖单次请求的 DNS 解析，同时保留原始 Host 与 TLS SNI | 灰度节点验证、绕过 CDN 直连源站        |
| `curl -x socks5h://127.0.0.1:1080 <url>`（或 `--noproxy '*'`）          | 显式经代理发送（`socks5h` 由代理端解析 DNS）或绕过环境代理 | 排查代理链路或本地 `127.0.0.1` 被劫持  |
| `curl --unix-socket /var/run/docker.sock http://localhost/version`      | 直接通过本地 Unix Domain Socket 发送 HTTP 请求      | 调试 Docker、Containerd 或本机管理 API |

### 3. `curl` 内置 `--help category` 常用分类索引

直接运行 `curl -h` 只会列出最常用的 14 个选项，完整参数被拆进了 25 个分类（可执行 `curl --help category` 查看全部名称，或用 `curl --help <分类名>` 查阅对应子菜单）。

> [!TIP]- 展开查看常用 12 个 `--help <分类>` 速查表（略去低频邮件/文件传输协议分类）
> | `--help` 分类名 | 分类说明               | 代表选项                                                              |
> | :-------------- | :--------------------- | :-------------------------------------------------------------------- |
> | `http`          | HTTP / HTTPS 协议控制  | `-L`/`--location`、`-f`、`--fail-with-body`、`-b`/`-c`（Cookie）、`-G` |
> | `post`          | POST 数据与编码方式    | `-d`、`--data-raw`、`--data-binary`、`--data-urlencode`、`--json`、`-F` |
> | `output`        | 响应落地与输出控制     | `-o`、`-O`、`-J`、`-i`、`--create-dirs`、`--remove-on-error`、`-N`    |
> | `verbose`       | 调试日志、进度与指标   | `-v`、`-s`、`-w`、`--trace-ascii`、`--trace-time`、`--no-progress-meter` |
> | `connection`    | 连接管理与续传         | `-C`、`--connect-to`、`--unix-socket`、`--limit-rate`、`--max-redirs` |
> | `tls`           | TLS / 证书与双向认证   | `--cacert`、`-E`/`--cert`、`--key`、`-k`、`--tlsv1.3`、`--cert-status` |
> | `dns`           | 域名解析与地址族       | `--resolve`、`--connect-to`、`-4`、`-6`、`--doh-url`、`--dns-servers` |
> | `proxy`         | 代理通道与绕过规则     | `-x`/`--proxy`、`--noproxy`、`--proxy-user`、`--proxy-header`         |
> | `timeout`       | 超时、重试延迟与限速   | `--connect-timeout`、`-m`/`--max-time`、`--retry-delay`、`--retry-max-time` |
> | `auth`          | 认证机制与凭据         | `-u`、`--basic`、`--digest`、`--oauth2-bearer`、`-n`/`--netrc`        |
> | `upload`        | 文件与数据上传         | `-T`/`--upload-file`、`-F`、`--form-string`、`-d`、`--json`           |
> | `curl`          | 工具本身行为与并发重试 | `-S`、`-g`/`--globoff`、`--retry`、`-Z`/`--parallel`、`-K`、`--libcurl` |

---

## 三、 高频实战组合

### 1. 用 `-V`、`-v` 与 `-I -L` 摸清能力与 301 重定向链路

在排查 HTTP/2、HTTP/3 或压缩问题前，先用 `curl -V` 确认本机构建带了哪些协议和特性：

```bash
curl -V
```

实测输出：

```text
curl 8.21.0 (x86_64-redhat-linux-gnu) libcurl/8.21.0 OpenSSL/4.0.3 zlib/1.3.1.zlib-ng brotli/1.2.1 zstd/1.6.0 libidn2/2.3.8 libpsl/0.23.1 libssh/0.12.2/openssl/zlib nghttp2/1.69.0 ngtcp2/1.22.1 nghttp3/1.19.0 mit-krb5/1.22.3 OpenLDAP/2.6.16
Release-Date: 2026-06-24
Protocols: dict file ftp ftps gopher gophers http https imap imaps ipfs ipns ldap ldaps mqtt mqtts pop3 pop3s rtsp scp sftp smb smbs smtp smtps telnet tftp ws wss
Features: alt-svc AsynchDNS brotli GSS-API HSTS HTTP2 HTTP3 HTTPS-proxy IDN IPv6 Kerberos Largefile libz NTLM PSL SPNEGO SSL threadsafe TLS-SRP UnixSockets zstd
```

确认能力后，直接对明文 HTTP 地址跑 `curl -v`，可以一次看清解析、建连、请求头与响应头（以下输出已对 IP 与云端追踪头脱敏）：

```bash
curl -v blog.woruo03.com
```

```text
* Host blog.woruo03.com:80 was resolved.
* IPv6: (none)
* IPv4: 203.0.113.10
*   Trying 203.0.113.10:80...
* Established connection to blog.woruo03.com (203.0.113.10 port 80) from 192.0.2.10 port 35000
* using HTTP/1.x
> GET / HTTP/1.1
> Host: blog.woruo03.com
> User-Agent: curl/8.21.0
> Accept: */*
>
* Request completely sent off
< HTTP/1.1 301 Moved Permanently
< Date: Thu, 10 Dec 2026 12:29:14 GMT
< Content-Type: text/html; charset=UTF-8
< Transfer-Encoding: chunked
< Connection: keep-alive
< Location: https://blog.woruo03.com/
< Server: cloudflare
< alt-svc: h3=":443"; ma=86400
< ...
<html>
<head><title>301 Moved Permanently</title></head>
<body>
<center><h1>301 Moved Permanently</h1></center>
<hr><center>cloudflare</center>
</body>
</html>
* Connection #0 to host blog.woruo03.com:80 left intact
```

`curl` 默认不会自动跟随 `301` 跳转，而是停在第一跳并把跳转提示页打印出来。想顺着 `Location` 一直看到最终响应头和协商出的协议版本，加上 `-I -L`（`-sS` 隐藏进度条但保留错误输出）：

```bash
curl -sS -I -L blog.woruo03.com
```

实测输出（折叠了 `report-to`、`nel` 与 `cf-ray` 追踪字段）：

```text
HTTP/1.1 301 Moved Permanently
Date: Thu, 10 Dec 2026 12:43:05 GMT
Content-Type: text/html; charset=UTF-8
Connection: keep-alive
Location: https://blog.woruo03.com/
Server: cloudflare
alt-svc: h3=":443"; ma=86400

HTTP/2 200
date: Thu, 10 Dec 2026 12:43:07 GMT
content-type: text/html; charset=utf-8
cache-control: public, max-age=0, must-revalidate
x-frame-options: DENY
referrer-policy: strict-origin-when-cross-origin
x-content-type-options: nosniff
server: cloudflare
cf-cache-status: DYNAMIC
alt-svc: h3=":443"; ma=86400
```

从两段响应头可以看到：80 端口正确跳转到 HTTPS，最终协商为 `HTTP/2 200`，且站点通过 `alt-svc: h3=":443"` 宣告支持 HTTP/3（配 `--http3` 即可强制验证 QUIC 链路）。

### 2. 用 `-s -o /dev/null -w` 拆分状态码与各阶段耗时

健康检查脚本里最常见的写法是丢弃正文，只输出状态码：

```bash
curl -s -o /dev/null -w '%{http_code}\n' blog.woruo03.com
```

```text
301
```

如果接口变慢，光看总时长分不清慢在 DNS、TCP 建连、TLS 握手还是服务端处理。用 `-w` 一次打出五个累计时间锚点与协议版本：

```bash
curl -sS -o /dev/null -w 'http_version=%{http_version}\nhttp_code=%{http_code}\ntime_namelookup=%{time_namelookup}\ntime_connect=%{time_connect}\ntime_appconnect=%{time_appconnect}\ntime_starttransfer=%{time_starttransfer}\ntime_total=%{time_total}\n' https://blog.woruo03.com/
```

实测输出：

```text
http_version=2
http_code=200
time_namelookup=0.001341
time_connect=0.001470
time_appconnect=0.910152
time_starttransfer=1.166021
time_total=1.813915
```

对照第一部分的生命周期图做减法，就能拆出各阶段净耗时：
- **DNS 解析**：`0.001341 s`（约 1.3 ms）；
- **TCP 建连**：`0.001470 - 0.001341 = 0.000129 s`（约 0.13 ms；若本机开启了透明代理或 TUN 虚拟网卡，本地代理会立刻完成 TCP 握手，真正的广域网 RTT 会体现在下一步 TLS 握手中）；
- **TLS 握手**：`0.910152 - 0.001470 = 0.908682 s`（约 909 ms）；
- **服务端首字节等待**：`1.166021 - 0.910152 = 0.255869 s`（约 256 ms）；
- **响应体传输**：`1.813915 - 1.166021 = 0.647894 s`（约 648 ms）。

### 3. 调试 REST / JSON 接口与请求体编码对照

调试后端接口时，很多“服务端说没收到参数”的问题都出在请求头和编码方式上。下面在本机临时 HTTP 服务上直接对比 `--json` 与 `-d` 发送给服务端的实际请求头：

```bash
# 1. curl 7.82+ 新增的 --json：自动设置 POST、Content-Type 与 Accept
curl --noproxy '*' -sS -i --json '{"name":"demo","retries":3}' http://127.0.0.1:46437/items
```

```text
HTTP/1.1 201 Created
Server: BaseHTTP Python/3.15.2
Date: Thu, 10 Dec 2026 12:42:06 GMT
Content-Type: application/json
Content-Length: 123

{"content_type": "application/json", "accept": "application/json", "body_len": 27, "data": {"name": "demo", "retries": 3}}
```

```bash
# 2. 传统 -d：默认附带 application/x-www-form-urlencoded 与 Accept: */*
curl --noproxy '*' -sS -i -d 'name=demo&retries=3' http://127.0.0.1:46437/items
```

```text
HTTP/1.1 201 Created
Server: BaseHTTP Python/3.15.2
Date: Thu, 10 Dec 2026 12:42:06 GMT
Content-Type: application/json
Content-Length: 118

{"content_type": "application/x-www-form-urlencoded", "accept": "*/*", "body_len": 19, "data": "name=demo&retries=3"}
```

四种最常用传参选项的默认头与 `@` 字符规则对照如下：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 350" role="img" aria-label="curl 四种常见请求体选项 -d、--data-raw、--json、-F 在默认请求头、@ 字符处理与适用场景上的对照图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .cu2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .cu2 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .cu2 .t-head  { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .cu2 .t-lbl   { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .cu2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .cu2 .t-code  { font-size: 12px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .cu2 .c-hdr   { fill: rgba(var(--color-neutral-200), 0.72); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .cu2 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.4; }
    .cu2 .c-amber { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.4; }
    .cu2 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.4; }
    .cu2 .c-violet{ fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.4; }
    html.dark .cu2 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .cu2 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .cu2 .c-hdr   { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .cu2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .cu2 .c-amber { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .cu2 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .cu2 .c-violet{ fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
  </style>
  <g class="cu2">
    <text x="410" y="26" text-anchor="middle" class="t-title">curl 请求体选项对照：自动请求头、@ 解析与换行行为</text>
    <rect x="18" y="42" width="162" height="30" rx="6" class="c-hdr"/>
    <text x="99" y="61" text-anchor="middle" class="t-head">选项写法（默认 POST）</text>
    <rect x="190" y="42" width="272" height="30" rx="6" class="c-hdr"/>
    <text x="326" y="61" text-anchor="middle" class="t-head">自动附带的请求头</text>
    <rect x="472" y="42" width="172" height="30" rx="6" class="c-hdr"/>
    <text x="558" y="61" text-anchor="middle" class="t-head">@ 符号与换行处理</text>
    <rect x="654" y="42" width="148" height="30" rx="6" class="c-hdr"/>
    <text x="728" y="61" text-anchor="middle" class="t-head">典型场景</text>
    <rect x="18" y="82" width="162" height="58" rx="8" class="c-blue"/>
    <text x="99" y="106" text-anchor="middle" class="t-code">-d 'a=1&amp;b=2'</text>
    <text x="99" y="126" text-anchor="middle" class="t-sub">等价 --data-ascii</text>
    <rect x="190" y="82" width="272" height="58" rx="8" class="c-blue"/>
    <text x="326" y="106" text-anchor="middle" class="t-code">application/x-www-form-urlencoded</text>
    <text x="326" y="126" text-anchor="middle" class="t-sub">Accept 默认保持 */*</text>
    <rect x="472" y="82" width="172" height="58" rx="8" class="c-blue"/>
    <text x="558" y="106" text-anchor="middle" class="t-lbl">解析 @file 读文件</text>
    <text x="558" y="126" text-anchor="middle" class="t-sub">会去掉文件里的 \r / \n</text>
    <rect x="654" y="82" width="148" height="58" rx="8" class="c-blue"/>
    <text x="728" y="106" text-anchor="middle" class="t-lbl">传统表单提交</text>
    <text x="728" y="126" text-anchor="middle" class="t-sub">配 -G 可转查询串</text>
    <rect x="18" y="150" width="162" height="58" rx="8" class="c-amber"/>
    <text x="99" y="174" text-anchor="middle" class="t-code">--data-raw '@text'</text>
    <text x="99" y="194" text-anchor="middle" class="t-sub">不把 @ 当文件路径</text>
    <rect x="190" y="150" width="272" height="58" rx="8" class="c-amber"/>
    <text x="326" y="174" text-anchor="middle" class="t-code">application/x-www-form-urlencoded</text>
    <text x="326" y="194" text-anchor="middle" class="t-sub">传 JSON 需自配 -H 头</text>
    <rect x="472" y="150" width="172" height="58" rx="8" class="c-amber"/>
    <text x="558" y="174" text-anchor="middle" class="t-lbl">@ 按普通字符发送</text>
    <text x="558" y="194" text-anchor="middle" class="t-sub">保换行用 --data-binary</text>
    <rect x="654" y="150" width="148" height="58" rx="8" class="c-amber"/>
    <text x="728" y="174" text-anchor="middle" class="t-lbl">含 @ 字面量传参</text>
    <text x="728" y="194" text-anchor="middle" class="t-sub">密码、邮箱等原始串</text>
    <rect x="18" y="218" width="162" height="58" rx="8" class="c-green"/>
    <text x="99" y="242" text-anchor="middle" class="t-code">--json '{"k":1}'</text>
    <text x="99" y="262" text-anchor="middle" class="t-sub">curl 7.82+ 原生支持</text>
    <rect x="190" y="218" width="272" height="58" rx="8" class="c-green"/>
    <text x="326" y="242" text-anchor="middle" class="t-code">Content-Type: application/json</text>
    <text x="326" y="262" text-anchor="middle" class="t-code">Accept: application/json</text>
    <rect x="472" y="218" width="172" height="58" rx="8" class="c-green"/>
    <text x="558" y="242" text-anchor="middle" class="t-lbl">支持 @file 与 @-</text>
    <text x="558" y="262" text-anchor="middle" class="t-sub">按二进制原样保留换行</text>
    <rect x="654" y="218" width="148" height="58" rx="8" class="c-green"/>
    <text x="728" y="242" text-anchor="middle" class="t-lbl">现代 REST API</text>
    <text x="728" y="262" text-anchor="middle" class="t-sub">免手写两行 -H 头</text>
    <rect x="18" y="286" width="162" height="58" rx="8" class="c-violet"/>
    <text x="99" y="310" text-anchor="middle" class="t-code">-F 'file=@a.png'</text>
    <text x="99" y="330" text-anchor="middle" class="t-sub">等价 --form</text>
    <rect x="190" y="286" width="272" height="58" rx="8" class="c-violet"/>
    <text x="326" y="310" text-anchor="middle" class="t-code">multipart/form-data; boundary=...</text>
    <text x="326" y="330" text-anchor="middle" class="t-sub">自动生成多段边界符</text>
    <rect x="472" y="286" width="172" height="58" rx="8" class="c-violet"/>
    <text x="558" y="310" text-anchor="middle" class="t-lbl">@path 作为文件上传</text>
    <text x="558" y="330" text-anchor="middle" class="t-sub">字面量改 --form-string</text>
    <rect x="654" y="286" width="148" height="58" rx="8" class="c-violet"/>
    <text x="728" y="310" text-anchor="middle" class="t-lbl">文件与混合表单</text>
    <text x="728" y="330" text-anchor="middle" class="t-sub">可重复传多个 -F</text>
  </g>
</svg>
</figure>

把接口调用放进自动化脚本时，还要注意 HTTP 报错时的退出码差异。下面对返回 `404` 的接口分别测试默认写法、`-fsS` 与 `--fail-with-body -sS`：

```bash
# 1. 不加 -f：即使返回 404，退出码仍是 0
curl --noproxy '*' -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:46437/missing
echo "exit=$?"
# 404
# exit=0

# 2. 加 -fsS：退出码变为 22，但响应体会被直接丢弃
curl --noproxy '*' -fsS http://127.0.0.1:46437/missing
echo "exit=$?"
# curl: (22) The requested URL returned error: 404
# exit=22

# 3. 加 --fail-with-body（curl 7.76+）：退出码为 22，同时保留服务端报错 JSON 方便排障
curl --noproxy '*' --fail-with-body -sS http://127.0.0.1:46437/missing
echo "exit=$?"
# {"error":"not_found","message":"item 42 does not exist"}
# curl: (22) The requested URL returned error: 404
# exit=22
```

### 4. 文件断点续传（`-C -`）与 `--resolve` 定向解析

拉取大文件在半路断开后，不需要重头下载。只要目标文件已落在本地且服务端支持 `Accept-Ranges: bytes`，加上 `-C -` 就会自动根据当前文件大小发出 `Range` 头续传剩余字节。下面实测本地已下载前 256 KiB（`262144` 字节）后继续拉取 1 MiB 文件：

```bash
curl --noproxy '*' -C - -o artifact.bin -D - -sS http://127.0.0.1:46437/artifact.bin
```

```text
HTTP/1.1 206 Partial Content
Server: BaseHTTP Python/3.15.2
Date: Thu, 10 Dec 2026 12:42:06 GMT
Content-Type: application/octet-stream
Accept-Ranges: bytes
Content-Range: bytes 262144-1048575/1048576
Content-Length: 786432
```

服务端返回 `206 Partial Content` 和剩余 `786432` 字节，补齐后文件恰好回到完整大小 `1048576` 字节。

线上做灰度发布或怀疑 CDN / DNS 缓存污染时，不必急着改 `/etc/hosts`，直接用 `--resolve <域名>:<端口>:<IP>` 临时把域名指到指定节点。和单纯把 URL 改成 IP 再手工加 `-H 'Host: ...'` 不同，`--resolve` 在 HTTPS 下还能同时送出正确的 TLS SNI 并完成证书域名校验：

```bash
curl --noproxy '*' --resolve api.demo.internal:46437:127.0.0.1 -v -sS http://api.demo.internal:46437/health
```

```text
* Added api.demo.internal:46437:127.0.0.1 to DNS cache
* Hostname api.demo.internal was found in DNS cache
* Host api.demo.internal:46437 was resolved.
* IPv6: (none)
* IPv4: 127.0.0.1
*   Trying 127.0.0.1:46437...
* Established connection to api.demo.internal (127.0.0.1 port 46437) from 127.0.0.1 port 54416
* using HTTP/1.x
> GET /health HTTP/1.1
> Host: api.demo.internal:46437
> User-Agent: curl/8.21.0
> Accept: */*
>
< HTTP/1.1 200 OK
< Content-Type: application/json
< Content-Length: 16
<
{"status":"ok"}
```

如果目标端口也和线上不同（比如线上 443、灰度机监听 8443），改用 `--connect-to api.example.com:443:127.0.0.1:8443` 即可同时重定向主机和端口。

---

## 四、 易错点与排坑备忘

> [!WARNING]
> **HTTP 返回 `404` 或 `500` 时，`curl` 默认退出码仍是 `0`。**
> 只要 TCP 连接建立并完整收到了 HTTP 响应，`curl` 就认为“传输成功”。在部署脚本或 `set -e` 流水线里下载安装包或调用接口，漏加 `-f` 会导致把 `404 Not Found` HTML 页面存成目标压缩包并继续执行后续步骤。脚本场景应固定用 `curl -fsSL`（需要同时保留接口错误 JSON 排查原因时改用 `--fail-with-body -sSL`）。

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 不要在带 -d / --json / -F 时顺手加 -X POST（尤其是配 -L）" open="true" >}}
这些数据选项本身就会自动把请求方法切为 `POST`。显式写死 `-X POST` 会覆盖重定向协议规范，遇到 `301`/`302`/`303` 跳转时把后续本来应转成 `GET` 的请求也强行发成 `POST`，经常触发目标站点返回 `405 Method Not Allowed`。
{{< /accordionItem >}}
{{< accordionItem title="2. 用 -d 传含 @ 或换行的字符串容易踩坑" >}}
`-d '@passwd'` 会被 `curl` 当成“读取当前目录下名为 `passwd` 的文件”，而且 `-d` 读文件时还会顺手剥掉换行符。传字面量请用 `--data-raw`，保留原始换行和二进制字节用 `--data-binary`，发 JSON 直接用 `--json`（老版本则写 `-H 'Content-Type: application/json' --data-binary ...`）。
{{< /accordionItem >}}
{{< accordionItem title="3. -I 发的是 HEAD 请求，不等于“只看 GET 的响应头”" >}}
不少 REST 接口或带签名的对象存储链接并不允许 `HEAD`，直接跑 `curl -I` 会收到 `405` 或 `403`。想发真正的 `GET` 又不想被正文刷屏，改用 `curl -sS -D - -o /dev/null <url>`。
{{< /accordionItem >}}
{{< accordionItem title="4. 环境变量 http_proxy / https_proxy / all_proxy 会静默接管请求" >}}
开发机或容器里请求 `127.0.0.1` 突然收到代理服务器的 `400` / `502` 时，先跑一遍 `-v` 确认实际连接目标是不是代理端口；临时绕过直接加 `--noproxy '*'`。另外用 SOCKS5 代理时，注意 `socks5://` 会在本地解析 DNS，需要由代理端解析域名应写成 `socks5h://`。
{{< /accordionItem >}}
{{< accordionItem title="5. URL 中带 [ ] { } 会触发内置 Globbing 展开" >}}
接口查询串包含数组写法（如 `filter[id]=1`）或 JSON 片段时，除了用单引号防止 Shell 展开，还要给 `curl` 加上 `-g`（`--globoff`），否则会报 `bad range in URL` 或把一次请求拆成多次。
{{< /accordionItem >}}
{{< accordionItem title="6. 脚本排障常见退出码速查（6 / 7 / 22 / 28 / 35 / 60）" >}}
- **`6`**：无法解析主机名（DNS 失败）；
- **`7`**：无法连接到目标主机或端口（`ECONNREFUSED` / 路由不可达）；
- **`22`**：配合 `-f` / `--fail-with-body` 时收到 HTTP ≥ 400 响应；
- **`28`**：操作超时（触发 `--connect-timeout` 或 `-m`）；
- **`35`**：TLS/SSL 握手阶段出错（协议版本或密码套件不匹配、对端中途重置）；
- **`60`**：对端 TLS 证书校验失败（自签、过期或主机名不匹配）。
{{< /accordionItem >}}
{{< /accordion >}}

当 `curl -w` 暴露出建连慢、重传或连接超时，需要进一步核对本机 Socket 队列、链路层真实数据包或进程系统调用时，可配套查看：

{{< article link="/posts/linux-cmd-ss/" showSummary=true >}}

{{< article link="/posts/linux-cmd-tcpdump/" showSummary=true >}}

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

[^1]: 部分高频选项依赖较新版本的 `curl`：`--fail-with-body` 引入于 curl 7.76.0，`--json` 引入于 curl 7.82.0，`--show-headers` 作为 `-i`/`--include` 的别名引入于 curl 8.10.0；在旧版发行版或容器镜像里编写脚本时，请用 `-i` 并核对 `curl -V`。
