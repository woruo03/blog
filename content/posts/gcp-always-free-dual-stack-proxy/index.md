---
title: "基于 GCP 永久免费层的双栈代理与面板隐身配置指南"
date: 2026-11-17
lastmod: 2026-12-10
description: "详解如何基于 GCP Always Free（e2-micro）与 Standard 网络层级构建双栈 VLESS-Reality 代理，结合 Cloudflare CDN 隐蔽 3x-ui 面板，并配合 Linux 桌面端 Mihomo TUN 模式实现双栈分流与低成本（纯 IPv6 零账单）运维。"
summary: "涵盖 GCP 计费规则与双栈 VPC 搭建、高延迟内核与 Zram 调优、Reality 协议与面板安全回源、Mihomo 双栈分流配置，以及 3 个典型网络黑洞与端口排障复盘。"
tags: ["GCP", "Xray", "Reality", "IPv6", "Mihomo", "Linux", "网络优化"]
categories: ["技术实战"]
slug: "gcp-always-free-dual-stack-reality"
showTableOfContents: true
featureimage: "https://img.woruo03.com/posts/gcp-always-free-dual-stack-proxy/hakurei-reimu.jpg"
imagePosition: "68% 25%"
---

Google Cloud Platform（GCP）的 {{< badge >}}Always Free{{< /badge >}} 提供指定美国区域的 `e2-micro` 实例，而 {{< badge >}}Standard Tier{{< /badge >}} 网络服务层级则单独提供每区域每月 200 GiB 的免费互联网出站流量（区别于 Compute Engine 默认 Premium 层级仅含 1 GB 且排除中国大陆/澳大利亚的出站配额）。

本文记录在 {{< badge >}}Debian 12{{< /badge >}} 上搭建 {{< badge >}}VLESS-Reality{{< /badge >}} IPv4/IPv6 双栈代理的完整过程：服务端通过 Xray 监听 `443` 端口直连，`3x-ui` 面板经 Cloudflare CDN 反代并配 GCP 防火墙白名单隐藏源站，本地 Linux 桌面端用 Mihomo 开启 TUN 模式与双栈故障转移。

---

## 一、 整体架构与零账单设计

### 1. 核心资源选型与配额边界

GCP 的出站网络分为 Premium（高级层级）和 Standard（标准层级）。Compute Engine Always Free 默认的 Premium 层级每月仅有 1 GB 免费出站且排除中国大陆与澳大利亚方向；显式切换到 **Network Service Tiers Standard 层级**后，流量在就近的 Google POP 进入公网，并享有每区域每月 200 GiB 免费出站额度（建议在 Billing 页面配置预算告警，方便核对首月实际 SKU）。

| 体系组件   | 选型与规格                                         | 核心作用与计费考量                                                                                                           |
| :--------- | :------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| 云主机     | GCP `e2-micro`（`us-west1-b` 俄勒冈）              | 2 vCPU（共享核心）、1 GB 物理内存、30 GB 标准持久磁盘（`pd-standard`），处于 Always Free 范围内。                            |
| 网络层级   | Standard（标准层级）+ 自定义双栈 VPC               | 享有每月 200 GB 免费全球出站流量（覆盖中国大陆方向）。提供公网静态 IPv4（按小时计费，约 $0.005/hr）与免费的外部 `/96` IPv6。 |
| 代理协议   | `3x-ui` + Xray（`VLESS + TCP + Reality + Vision`） | 监听 `443` 端口直连，省去额外的 TLS 握手与证书维护，并支持抗量子密钥交换（`X25519MLKEM768`）。                               |
| 面板安全   | `8443` 端口 + Cloudflare CDN + 源站证书            | 隐藏真实源站 IP，GCP 防火墙限制仅允许 Cloudflare 官方回源 IP 访问，防止公网扫描暴露。                                        |
| 本地客户端 | Linux + Mihomo（Clash Verge Rev）                  | 开启 TUN 模式全局接管流量，配合 Fake-IP 分流与双栈节点自动健康检查故障转移。                                                 |

> [!WARNING]
> **外部 IPv4 地址是按小时计费的**
> 使用 GCP 免费层时需注意外部 IPv4 的计费规则：
>
> - **运行中按小时收费**：无论静态（Static）还是临时（Ephemeral）IP，分配给运行中虚拟机的外部 IPv4 均按 **$0.005 / 小时** 计费，按每月 720 ~ 744 小时计算，约产生 **$3.60 ~ $3.72** 的固定账单。
> - **未挂载闲置费率**：如果创建了静态 IPv4 但将虚拟机停止（Stop），未绑定到运行中实例的静态 IP 会触发更高的闲置费率——**$0.010 / 小时**（约 $7.20 / 月）。如果停止实例且不再使用，务必及时释放（Release）该 IP。
> - **IPv6 不收费**：GCP 为子网分配的 `/96` 外部 IPv6 地址完全免费，不产生地址占用费。
>
> 因此在规划方案时需要明确：若需要 IPv4 + IPv6 双栈直连，每月需计入约 $3.6 的 IPv4 地址保留成本；如果追求零账单，可以仅保留外部 IPv6（纯 IPv6 实例），通过双栈 CDN 或 IPv6 原生网络连接。

### 2. 网络拓扑与流量路径

方案将代理业务流量与面板管理流量分开走不同路径：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 344" role="img" aria-label="客户端 Mihomo、Cloudflare CDN 与 GCP 双栈 VLESS-Reality 代理流量拓扑图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .gcp1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .gcp1 .t-head  { font-size: 14.5px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .gcp1 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .gcp1 .t-sub   { font-size: 11.5px; fill: rgb(var(--color-neutral-500)); }
    .gcp1 .t-g     { font-size: 12px; font-weight: 600; fill: #059669; }
    .gcp1 .t-a     { font-size: 12px; font-weight: 600; fill: #d97706; }
    .gcp1 .c-panel { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.4; stroke-dasharray: 5 4; }
    .gcp1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .gcp1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .gcp1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .gcp1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .gcp1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .gcp1 .c-muted  { fill: rgba(var(--color-neutral-200), 0.55); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.3; }
    .gcp1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .gcp1 .line-g   { stroke: #059669; stroke-width: 2; fill: none; }
    .gcp1 .line-a   { stroke: #d97706; stroke-width: 1.8; stroke-dasharray: 6 4; fill: none; }
    .gcp1 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    html.dark .gcp1 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .gcp1 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .gcp1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .gcp1 .t-g     { fill: #34d399; }
    html.dark .gcp1 .t-a     { fill: #fbbf24; }
    html.dark .gcp1 .c-panel { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .gcp1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .gcp1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .gcp1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .gcp1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .gcp1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .gcp1 .c-muted  { fill: rgba(var(--color-neutral-700), 0.5); stroke: rgb(var(--color-neutral-500)); }
    html.dark .gcp1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .gcp1 .line-g   { stroke: #34d399; }
    html.dark .gcp1 .line-a   { stroke: #fbbf24; }
    html.dark .gcp1 .line-v   { stroke: #a78bfa; }
  </style>
  <defs>
    <marker id="gcp1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="gcp1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="gcp1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
    <marker id="gcp1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
  </defs>
  <g class="gcp1">
    <rect x="14" y="16" width="184" height="312" rx="10" class="c-panel"/>
    <text x="106" y="40" text-anchor="middle" class="t-head">客户端环境</text>
    <text x="106" y="57" text-anchor="middle" class="t-sub">Linux Desktop</text>
    <rect x="28" y="82" width="156" height="54" rx="6" class="c-muted"/>
    <text x="106" y="106" text-anchor="middle" class="t-lbl">应用程序 / 浏览器</text>
    <text x="106" y="124" text-anchor="middle" class="t-sub">常规网络请求</text>
    <line x1="106" y1="136" x2="106" y2="188" class="line-n" marker-end="url(#gcp1-arr-n)"/>
    <text x="114" y="167" class="t-sub">全局接管</text>
    <rect x="28" y="192" width="156" height="60" rx="6" class="c-blue"/>
    <text x="106" y="218" text-anchor="middle" class="t-lbl">Mihomo 内核</text>
    <text x="106" y="238" text-anchor="middle" class="t-sub">TUN 模式 + 双栈分流</text>
    <rect x="234" y="216" width="166" height="90" rx="8" class="c-amber"/>
    <text x="317" y="242" text-anchor="middle" class="t-head">Cloudflare CDN</text>
    <text x="317" y="264" text-anchor="middle" class="t-sub">公共网络边界</text>
    <text x="317" y="284" text-anchor="middle" class="t-sub">WAF + 反向代理隐藏源站</text>
    <rect x="506" y="16" width="300" height="312" rx="10" class="c-panel"/>
    <text x="656" y="40" text-anchor="middle" class="t-head">GCP 基础设施</text>
    <text x="656" y="57" text-anchor="middle" class="t-sub">us-west1-b / Standard Tier (e2-micro)</text>
    <rect x="520" y="76" width="68" height="232" rx="6" class="c-red"/>
    <text x="554" y="170" text-anchor="middle" class="t-lbl">GCP</text>
    <text x="554" y="190" text-anchor="middle" class="t-lbl">虚拟</text>
    <text x="554" y="210" text-anchor="middle" class="t-lbl">防火墙</text>
    <text x="554" y="234" text-anchor="middle" class="t-sub">最小权限</text>
    <rect x="622" y="84" width="170" height="72" rx="6" class="c-green"/>
    <text x="707" y="110" text-anchor="middle" class="t-lbl">Xray 核心</text>
    <text x="707" y="130" text-anchor="middle" class="t-sub">TCP:443 Reality 直连</text>
    <text x="707" y="146" text-anchor="middle" class="t-sub">VLESS + Vision 流控</text>
    <rect x="622" y="224" width="170" height="72" rx="6" class="c-violet"/>
    <text x="707" y="250" text-anchor="middle" class="t-lbl">3x-ui 面板</text>
    <text x="707" y="270" text-anchor="middle" class="t-sub">TCP:8443 + 源站证书</text>
    <text x="707" y="286" text-anchor="middle" class="t-sub">Debian + Zram</text>
    <path d="M184,208 L216,208 L216,120 L516,120" class="line-g" marker-end="url(#gcp1-arr-g)"/>
    <text x="364" y="109" text-anchor="middle" class="t-g">业务流量：直连 TCP:443 / Vision 流控</text>
    <line x1="588" y1="120" x2="618" y2="120" class="line-g" marker-end="url(#gcp1-arr-g)"/>
    <text x="603" y="109" text-anchor="middle" class="t-sub">443</text>
    <path d="M184,236 L216,236 L216,260 L230,260" class="line-a" marker-end="url(#gcp1-arr-a)"/>
    <text x="317" y="205" text-anchor="middle" class="t-a">管理流量：panel.example.com</text>
    <line x1="400" y1="260" x2="516" y2="260" class="line-a" marker-end="url(#gcp1-arr-a)"/>
    <text x="458" y="249" text-anchor="middle" class="t-a">安全回源</text>
    <text x="458" y="278" text-anchor="middle" class="t-sub">仅放行 CF 网段</text>
    <line x1="588" y1="260" x2="618" y2="260" class="line-v" marker-end="url(#gcp1-arr-v)"/>
    <text x="603" y="249" text-anchor="middle" class="t-sub">8443</text>
  </g>
</svg>
</figure>

> 图示体现的是逻辑链路分离；若本地处于会拦截 `8443` 端口的受控网络（如校园网），客户端规则会把 `panel.example.com` 导向 `PROXY` 隧道出口，再经 Cloudflare CDN 回源（详见第六节）。

---

## 二、 GCP 双栈 VPC 与最小权限防火墙配置

GCP 默认创建的 `default` VPC 仅支持单栈 IPv4。若要启用外部 IPv6，必须新建自定义模式的双栈 VPC，并在防火墙层面显式放行必要的 ICMPv6 报文。

### 1. 创建双栈 VPC 与子网

在 Google Cloud Shell 或本地已认证的 `gcloud` 终端中执行以下指令：

```bash
# 1. 创建自定义模式的 VPC
gcloud compute networks create vpc-ipv6 --subnet-mode=custom

# 2. 在 us-west1（俄勒冈）区域创建双栈子网，开启外部 IPv6 访问
gcloud compute networks subnets create subnet-ipv6-west1 \
  --network=vpc-ipv6 \
  --region=us-west1 \
  --range=10.10.0.0/24 \
  --stack-type=IPV4_IPV6 \
  --ipv6-access-type=EXTERNAL
```

GCP 网页控制台通常不直接提供把**外部 IPv6** 设为 Standard 层级的选项，最稳妥的方式是用 `gcloud` 命令行一步创建双栈 Standard 实例：

```bash
gcloud compute instances create gcp-proxy-west1 \
  --zone=us-west1-b \
  --machine-type=e2-micro \
  --image-family=debian-12 \
  --image-project=debian-cloud \
  --boot-disk-type=pd-standard \
  --boot-disk-size=30GB \
  --subnet=subnet-ipv6-west1 \
  --stack-type=IPV4_IPV6 \
  --network-tier=STANDARD \
  --ipv6-network-tier=STANDARD
```

> [!IMPORTANT]
> 核对以上关键参数，避免偏离 Always Free 免费范围：
>
> - **区域 / 可用区**：`us-west1`、`us-central1` 或 `us-east1` 之一；
> - **机器与磁盘**：`e2-micro` + 30 GB `pd-standard`（不要选 `pd-balanced` 或 `pd-ssd`）；
> - **双栈 Standard 层级**：同时指定 `--network-tier=STANDARD` 与 `--ipv6-network-tier=STANDARD`；若只需纯 IPv6 零账单，可加 `--no-address` 省略外部 IPv4；
> - **外部 IPv4 释放**：日后停止（Stop）实例且不再使用时，务必释放静态 IPv4 以免产生 `$0.010 / 小时` 的闲置费。

### 2. 配置双栈防火墙规则

GCP 的防火墙规则严格区分 IPv4 与 IPv6 来源地址。在添加规则时，务必通过 `--network=vpc-ipv6` 指定关联的网络，否则规则会默认附着到 `default` 网络从而失效。

```bash
# 1. 放行 SSH 管理端口 (TCP 22)
# 如仅通过 GCP 网页 SSH (IAP) 登录，可收窄为 --source-ranges=35.235.240.0/20；后续改用 Tailscale 内网 SSH 后也可直接删除公网 22 规则
gcloud compute firewall-rules create vpc-ipv6-allow-ssh-v4 \
  --network=vpc-ipv6 --allow=tcp:22 --source-ranges=0.0.0.0/0 --direction=INGRESS
gcloud compute firewall-rules create vpc-ipv6-allow-ssh-v6 \
  --network=vpc-ipv6 --allow=tcp:22 --source-ranges=::/0 --direction=INGRESS

# 2. 放行 Reality 代理直连端口 (TCP 443)
gcloud compute firewall-rules create vpc-ipv6-allow-reality-v4 \
  --network=vpc-ipv6 --allow=tcp:443 --source-ranges=0.0.0.0/0 --direction=INGRESS
gcloud compute firewall-rules create vpc-ipv6-allow-reality-v6 \
  --network=vpc-ipv6 --allow=tcp:443 --source-ranges=::/0 --direction=INGRESS

# 3. 放行 ICMP 与 IPv6-ICMP (协议号 58)，保证路径 MTU 探测 (PMTUD) 正常
gcloud compute firewall-rules create vpc-ipv6-allow-icmp-v4 \
  --network=vpc-ipv6 --allow=icmp --source-ranges=0.0.0.0/0 --direction=INGRESS
gcloud compute firewall-rules create vpc-ipv6-allow-icmp-v6 \
  --network=vpc-ipv6 --allow=58 --source-ranges=::/0 --direction=INGRESS

# 4. 面板端口 (TCP 8443) 仅允许 Cloudflare 官方 IPv4 回源节点（实时清单：https://www.cloudflare.com/ips-v4）
gcloud compute firewall-rules create vpc-ipv6-allow-cf-panel-v4 \
  --network=vpc-ipv6 --allow=tcp:8443 --direction=INGRESS \
  --source-ranges="173.245.48.0/20,103.21.244.0/22,103.22.200.0/22,103.31.4.0/22,141.101.64.0/18,108.162.192.0/18,190.93.240.0/20,188.114.96.0/20,197.234.240.0/22,198.41.128.0/17,162.158.0.0/15,104.16.0.0/13,104.24.0.0/14,172.64.0.0/13,131.0.72.0/22"

# 5. 面板端口 (TCP 8443) 仅允许 Cloudflare 官方 IPv6 回源节点（实时清单：https://www.cloudflare.com/ips-v6）
gcloud compute firewall-rules create vpc-ipv6-allow-cf-panel-v6 \
  --network=vpc-ipv6 --allow=tcp:8443 --direction=INGRESS \
  --source-ranges="2400:cb00::/32,2606:4700::/32,2803:f800::/32,2405:b500::/32,2405:8100::/32,2a06:98c0::/29,2c0f:f248::/32"
```

---

## 三、 Debian 服务端内核与内存调优

美西（俄勒冈）到国内的物理延迟通常在 150ms ~ 180ms。此外 `e2-micro` 只有 1 GB 物理内存，搭配的 `pd-standard` 云磁盘随机 I/O 较慢，需要调整内核网络缓冲，并避免内存不足时因磁盘换页导致卡顿。

### 1. 启用 BBR 与高延迟网络 TCP 调优

在高延迟网络中，如果 TCP 发送与接收缓冲区设置过小，滑动窗口无法跑满可用带宽。以下配置将接收与发送缓冲区上限提高至 16 MB，并启用 BBR 拥塞控制：

```bash
cat << 'EOF' | sudo tee /etc/sysctl.d/98-tcp-tune.conf
# 队列调度算法与 BBR 拥塞控制
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr

# 单连接读写缓冲区上限设 16 MB（适配个人轻量并发与跨洋网络 BDP）
# 不要手写偏大的 net.ipv4.tcp_mem（单位是 4 KiB 页），交由内核按 1 GB 物理内存自动计算背压上限以防 OOM
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
net.ipv4.tcp_rmem = 4096 87380 16777216
net.ipv4.tcp_wmem = 4096 65536 16777216

# 连接握手优化、关闭空闲慢启动与开启路径 MTU 探测
net.ipv4.tcp_fastopen = 3
net.ipv4.tcp_slow_start_after_idle = 0
net.ipv4.tcp_notsent_lowat = 16384
net.ipv4.tcp_mtu_probing = 1
net.ipv4.tcp_tw_reuse = 1

# 提升连接队列上限
net.core.somaxconn = 4096
net.core.netdev_max_backlog = 4096
EOF

sudo sysctl --system
```

### 2. 启用 Zram 内存压缩

当 1 GB 内存因网络并发不足时，如果系统将匿名内存写入底层 `pd-standard` 磁盘的 Swap 分区，会触发较高的 I/O 等待甚至假死。使用 Zram 可以在内存中划分出一块压缩块设备作为交换空间，以少量的 CPU 压缩开销避免磁盘 Swap 带来的 I/O 卡顿：

```bash
# 安装 zram-tools 工具包
sudo apt-get update && sudo apt-get install -y zram-tools

# 显式指定压缩算法与容量比例（避免不同 Debian 版本默认值差异）
cat << 'EOF' | sudo tee /etc/default/zramswap
ALGO=zstd
PERCENT=50
EOF

# 重启服务使配置生效
sudo systemctl restart zramswap

# 验证压缩交换分区状态
swapon --show
```

---

## 四、 部署 3x-ui、Reality 与 Cloudflare 面板防护

### 1. 安装 3x-ui 并完成初始化

通过官方脚本进行安装：

```bash
bash <(curl -Ls https://raw.githubusercontent.com/mhsanaei/3x-ui/master/install.sh)
```

安装提示中，设置面板监听端口为 `8443`，并配置一段随机的安全访问根路径（例如 `/<RANDOM_ROOT_PATH>/`）。

### 2. 配置 Cloudflare 源站证书与 CDN 反代

为了避免暴露 VPS 真实 IP，面板访问全程经由 Cloudflare CDN 反代：

{{< steps >}}
{{< step number="1" title="配置双栈 DNS 记录" >}}
在 Cloudflare 控制台中，为面板专用子域名（如 `panel.example.com`）分别添加指向 VPS 外部 IPv4 的 `A` 记录和指向外部 IPv6 的 `AAAA` 记录，并确保两条记录都开启代理状态（橙色云朵）。
{{< /step >}}
{{< step number="2" title="签发并部署源站证书" >}}
进入 Cloudflare 控制台的 **SSL/TLS → 源服务器（Origin Server）** 创建 15 年有效期的 Origin Certificate，将证书公钥写入 `/etc/x-ui/cert.pem`、私钥写入 `/etc/x-ui/privkey.pem`；再到 `3x-ui` 后台 **面板设置** 填入两处绝对路径并保存重启。
{{< /step >}}
{{< step number="3" title="开启严格 TLS 与长连接传输" >}}
在 Cloudflare 将加密模式设为 **完全（严格）/ Full (Strict)**，并在 **网络（Network）** 中确认开启 **WebSockets** 与 **HTTP/2 到源服务器**，保证面板实时监控图表正常刷新。
{{< /step >}}
{{< /steps >}}

> [!TIP]
> 完成上述配置后，由于 GCP VPC 防火墙已限制 `8443` 端口仅允许 Cloudflare 官方网段接入，任何直接探测 `https://<VPS_IP>:8443/` 的请求都会被 GCP VPC 防火墙静默丢弃（Drop），公网扫描无法直接触达面板端口。

### 3. 配置 VLESS + Reality 入站与防超额配额

在 3x-ui 的 **入站列表** 中点击添加规则：

- **协议与监听**：协议选择 `vless`，监听端口填入 `443`；
- **传输配置**：选择 `tcp`；
- **流控（Flow）**：填写 `xtls-rprx-vision`；
- **安全**：选择 `reality`；
- **目标网站（Dest）与 SNI**：选择与 GCP 俄勒冈机房物理距离近且稳定支持 TLSv1.3 的站点，例如 `dl.google.com:443` 或 `www.apple.com:443`；
- **密钥生成**：点击生成按钮生成私钥（PrivateKey）、公钥（PublicKey）以及随机生成的 ShortIds；
- **Sockopt 与日志调优**：
    - 在高级设置中勾选 `TCP Fast Open` 与 `TCP No Delay`；
    - 在 **Xray 设置** 中，将 Access 访问日志设为 `none`，避免低速磁盘因持续写入连接日志消耗 I/O。
- **流量熔断配额**：
    - 将该入站节点的总流量上限设为 `180 GB`，并在每月账单日自动重置。
    - 为 Always Free 政策中的 200 GB 上限保留 20 GB 缓冲余量，防止意外超额产生扣费账单。

---

## 五、 客户端 Mihomo (Clash Verge Rev) 双栈配置

在 Linux 桌面环境（尤其是 Wayland 下）中，许多应用不遵从系统环境变量的代理设置。开启 Mihomo 的 TUN 模式可以实现网络层全局接管，并搭配 Fake-IP 与双栈节点自动测速实现故障转移。

### 1. 完整配置样例

以下配置直接使用 Mihomo 内置的 `GEOSITE` / `GEOIP` 规则集（无需额外配置 `rule-providers`），替换尖括号内的节点参数即可直接导入生效：

> [!TIP]- 点击展开完整 Mihomo 双栈配置样例（YAML）
>
> ```yaml
> mixed-port: 7897
> allow-lan: false
> ipv6: true
> mode: rule
> log-level: info
> unified-delay: true
> tcp-concurrent: true
> find-process-mode: off
>
> dns:
>     enable: true
>     ipv6: true
>     enhanced-mode: fake-ip
>     fake-ip-range: 198.18.0.1/16
>     respect-rules: true
>     default-nameserver:
>         - 223.5.5.5
>         - 119.29.29.29
>     proxy-server-nameserver:
>         - https://dns.alidns.com/dns-query
>         - https://doh.pub/dns-query
>     direct-nameserver:
>         - https://doh.pub/dns-query
>         - https://dns.alidns.com/dns-query
>     nameserver:
>         - https://dns.cloudflare.com/dns-query#PROXY
>         - https://dns.google/dns-query#PROXY
>     nameserver-policy:
>         "geosite:category-ads-all": rcode://success
>         "geosite:cn":
>             - https://doh.pub/dns-query
>             - https://dns.alidns.com/dns-query
>
> tun:
>     enable: true
>     stack: mixed
>     auto-route: true
>     auto-detect-interface: true
>     strict-route: true
>     dns-hijack:
>         - any:53
>         - tcp://any:53
>
> proxies:
>     - name: "GCP-Reality-IPv6"
>       type: vless
>       server: "<VPS_IPv6>"
>       port: 443
>       uuid: "<UUID>"
>       network: tcp
>       tls: true
>       udp: true
>       flow: xtls-rprx-vision
>       servername: www.apple.com
>       client-fingerprint: chrome
>       # server 填字面 IP 时无解析差异；若后续改填双栈域名，ip-version 会强制走 IPv6/IPv4
>       ip-version: ipv6
>       reality-opts:
>           public-key: "<PUBLIC_KEY>"
>           short-id: "<SHORT_ID>"
>           support-x25519mlkem768: true
>
>     - name: "GCP-Reality-IPv4"
>       type: vless
>       server: "<VPS_IPv4>"
>       port: 443
>       uuid: "<UUID>"
>       network: tcp
>       tls: true
>       udp: true
>       flow: xtls-rprx-vision
>       servername: www.apple.com
>       client-fingerprint: chrome
>       ip-version: ipv4
>       reality-opts:
>           public-key: "<PUBLIC_KEY>"
>           short-id: "<SHORT_ID>"
>           support-x25519mlkem768: true
>
> proxy-groups:
>     - name: "PROXY"
>       type: select
>       proxies:
>           - "AUTO-URLTEST"
>           - "GCP-Reality-IPv6"
>           - "GCP-Reality-IPv4"
>
>     - name: "AUTO-URLTEST"
>       type: url-test
>       url: "https://www.gstatic.com/generate_204"
>       interval: 180
>       tolerance: 50
>       timeout: 3000
>       lazy: true
>       proxies:
>           - "GCP-Reality-IPv6"
>           - "GCP-Reality-IPv4"
>
> rules:
>     - GEOSITE,private,DIRECT
>     - GEOIP,private,DIRECT,no-resolve
>     - DOMAIN,panel.example.com,PROXY
>     - DOMAIN-SUFFIX,example.com,DIRECT
>     - GEOSITE,category-ads-all,REJECT
>     - GEOSITE,google,PROXY
>     - GEOSITE,cn,DIRECT
>     - GEOIP,cn,DIRECT,no-resolve
>     - MATCH,PROXY
> ```

### 2. 关键配置解析

- `tun.stack: mixed`：混合堆栈在 Linux 环境下吞吐性能较好，`strict-route: true` 配合 `dns-hijack` 可将所有 53 端口的 DNS 查询与常规 TCP/UDP 数据导入 TUN 虚拟网卡。
- `AUTO-URLTEST` 策略组：每 180 秒探测一次 IPv4 与 IPv6 节点连通性。当 IPv6 链路出现丢包或劣化时，内核会自动切换到 IPv4 节点。
- `DOMAIN,panel.example.com,PROXY` 规则顺序：若主域名 `example.com` 配有直连规则，必须将面板子域名的 `PROXY` 规则放在它前面，确保访问面板时走代理隧道。

---

## 六、 实战部署中的 3 个典型深坑总结

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="1. 校园网拦截 8443 端口与规则顺序配置不当" open="true" >}}
- **故障现象**：在高校校园网或企业内网环境下，浏览器打开 `https://panel.example.com:8443/<路径>/` 时能显示前端框架，但 API 请求与 WebSocket 连接持续报 `NetworkError`。
- **原因分析**：部分出口网关拦截非标准 HTTPS 端口（如 `8443`）。若主域名被分流规则匹配成 `DIRECT`，浏览器会尝试直连 Cloudflare 边缘节点的 `8443` 端口，握手直接失败。
- **解决方案**：在规则链中把面板域名单独指定为 `PROXY`，且必须写在主域名 `DIRECT` 规则之前：

```yaml
rules:
    - DOMAIN,panel.example.com,PROXY
    - DOMAIN-SUFFIX,example.com,DIRECT
```

这样访问面板的流量会先经放行的 `443` 代理隧道到达 VPS，再由出口访问 Cloudflare CDN 回源。
{{< /accordionItem >}}
{{< accordionItem title="2. VPC 防火墙遗漏 --network 与缺少 ICMPv6（Path MTU 黑洞）" >}}
- **故障现象**：IPv4 节点正常，IPv6 节点能完成 TLS 握手和极小请求，但并发访问或下载大文件时卡死超时。
- **原因分析**：
  1. 创建防火墙规则漏加 `--network=vpc-ipv6` 时，规则默认挂到 `default` 网络，自定义 VPC 下并不生效。
  2. IPv6 不支持中间路由器分片，完全依赖路径 MTU 发现（PMTUD）与 ICMPv6 Packet Too Big（协议号 `58`）。若只放行了 IPv4 ICMP 而漏掉协议号 `58`，大包会被静默丢弃形成黑洞。
- **排查命令**：核对目标 VPC 下是否存在协议号 `58` 的放行规则：

```bash
gcloud compute firewall-rules list --filter="network:vpc-ipv6"
```
{{< /accordionItem >}}
{{< accordionItem title="3. curl -I 探测 3x-ui 面板返回 404 状态码" >}}
- **故障现象**：执行 `curl -I https://panel.example.com:8443/<随机路径>/` 返回 `HTTP/2 404`，容易误判为 CDN 回源失败或面板挂掉。
- **原因分析**：`3x-ui` 基于 Go Gin 框架构建，路由仅注册了 `GET` 与 `POST`，未注册 `HEAD`（`curl -I` 发出的请求方法），因此直接返回 `404`。
- **正确探测指令**：改用 `GET` 探测状态码：

```bash
curl -s -o /dev/null -w "%{http_code}\n" "https://panel.example.com:8443/<随机路径>/"
# 正常状态应输出 200
```
{{< /accordionItem >}}
{{< /accordion >}}

需要进一步拆解 `curl` 的 `HEAD` / `GET` 差异、TLS 握手与 `-w` 阶段耗时排查技巧时，可以参考：

{{< article link="/posts/linux-cmd-curl/" showSummary=true >}}

---

## 结语

搭配 GCP Always Free 的 `e2-micro` 与 Standard 网络层级，可以在每月仅支付外部 IPv4 保留费（约 `$3.60 ~ $3.72`，或采用纯 IPv6 零费用）的前提下稳定运行双栈节点。上线后记得在 GCP Billing 中设置月度预算告警，并在首周核对实际出站流量是否准确落入 Standard Tier 免费额度。

---

## 参考与致谢

本方案关于 GCP Compute Engine 在 Standard 网络服务层级下启用外部 IPv6 双栈的核心设计，参考自以下社区讨论：

- [How to use ipv6 in compute engine with standard network? - Reddit](https://www.reddit.com/r/googlecloud/comments/1x6zjj7/how_to_use_ipv6_in_compute_engine_with_standard/pht061u/)
