---
title: "小鹤双拼键位与规则备忘"
date: 2026-12-11
lastmod: 2026-12-11
description: "小鹤双拼个人学习笔记与速查备忘：包含标准 QWERTY 亮暗自适应键位图、26 键完整对照、零声母三档规则、键盘分区规律以及高频易混键位整理。"
summary: "小鹤双拼键位与规则备忘：提供一图速查键盘图与折叠式 26 键对照表，梳理零声母规则、前后鼻音分区规律、一码双韵互补分布及高频易混点。"
tags: ["双拼", "小鹤双拼", "输入法", "效率工具"]
categories: ["学习笔记"]
slug: "xiaohe-shuangpin"
draft: false
showTableOfContents: true
showZenMode: true
showComments: true
---

这篇笔记整理小鹤双拼的完整键位与编码规则，作为日常查表与巩固记忆的备忘录。

{{< badge >}}小鹤双拼{{< /badge >}} {{< badge >}}固定两击{{< /badge >}}

双拼的规则很直接：每个汉字的拼音都压缩为固定两键，第一键打声母，第二键打韵母。小鹤双拼把 20 个单字母声母留在原键位，只把 `sh`、`ch`、`zh` 三个双字母声母分别放到 `U`、`I`、`V` 上；`A`、`E`、`O` 三个元音键不承担声母，只负责韵母。

---

## 一、 核心键位图（一图速查）

下图按标准 QWERTY 键盘三排排布，上半格标按键字母与特殊声母，下半格标对应韵母，底部附零声母速查栏：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 430" role="img" aria-label="小鹤双拼标准 QWERTY 26 键位与零声母规则速查图，高亮 U 对应 sh、I 对应 ch、V 对应 zh 三个特殊声母以及 A、E、O 三个无声母纯韵母键" xmlns="http://www.w3.org/2000/svg">
  <style>
    .xh1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .xh1 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .xh1 .t-leg   { font-size: 12px; font-weight: 500; fill: rgb(var(--color-neutral-600)); }
    .xh1 .t-key   { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .xh1 .t-sh    { font-size: 13px; font-weight: 700; fill: #b45309; }
    .xh1 .t-none  { font-size: 12px; font-weight: 700; fill: #2563eb; }
    .xh1 .t-fin   { font-size: 13.5px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: #0f766e; }
    .xh1 .t-fin2  { font-size: 12.5px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: #0f766e; }
    .xh1 .t-note  { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-700)); }
    .xh1 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .xh1 .t-sec   { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .xh1 .t-b     { font-size: 12px; font-weight: 700; fill: #2563eb; }
    .xh1 .t-g     { font-size: 12px; font-weight: 700; fill: #059669; }
    .xh1 .t-v     { font-size: 12px; font-weight: 700; fill: #7c3aed; }
    .xh1 .t-code  { font-size: 13px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans SC", sans-serif; fill: rgb(var(--color-neutral-800)); }
    .xh1 .c-plate { fill: rgba(var(--color-neutral-200), 0.30); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .xh1 .k-norm  { fill: rgba(var(--color-neutral-100), 0.90); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.3; }
    .xh1 .k-init  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .xh1 .k-zero  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .xh1 .c-idle  { fill: rgba(var(--color-neutral-300), 0.25); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .xh1 .c-blue  { fill: rgba(59, 130, 246, 0.12); stroke: #2563eb; stroke-width: 1.3; }
    .xh1 .c-green { fill: rgba(16, 185, 129, 0.12); stroke: #059669; stroke-width: 1.3; }
    .xh1 .c-violet{ fill: rgba(139, 92, 246, 0.12); stroke: #7c3aed; stroke-width: 1.3; }
    html.dark .xh1 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .xh1 .t-leg   { fill: rgb(var(--color-neutral-300)); }
    html.dark .xh1 .t-key   { fill: rgb(var(--color-neutral-100)); }
    html.dark .xh1 .t-sh    { fill: #fbbf24; }
    html.dark .xh1 .t-none  { fill: #60a5fa; }
    html.dark .xh1 .t-fin   { fill: #5eead4; }
    html.dark .xh1 .t-fin2  { fill: #5eead4; }
    html.dark .xh1 .t-note  { fill: rgb(var(--color-neutral-200)); }
    html.dark .xh1 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .xh1 .t-sec   { fill: rgb(var(--color-neutral-100)); }
    html.dark .xh1 .t-b     { fill: #60a5fa; }
    html.dark .xh1 .t-g     { fill: #34d399; }
    html.dark .xh1 .t-v     { fill: #a78bfa; }
    html.dark .xh1 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .xh1 .c-plate { fill: rgba(var(--color-neutral-800), 0.42); stroke: rgb(var(--color-neutral-700)); }
    html.dark .xh1 .k-norm  { fill: rgba(var(--color-neutral-700), 0.55); stroke: rgb(var(--color-neutral-600)); }
    html.dark .xh1 .k-init  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .xh1 .k-zero  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .xh1 .c-idle  { fill: rgba(var(--color-neutral-700), 0.30); stroke: rgb(var(--color-neutral-600)); }
    html.dark .xh1 .c-blue  { fill: rgba(59, 130, 246, 0.20); stroke: #60a5fa; }
    html.dark .xh1 .c-green { fill: rgba(16, 185, 129, 0.20); stroke: #34d399; }
    html.dark .xh1 .c-violet{ fill: rgba(139, 92, 246, 0.22); stroke: #a78bfa; }
  </style>
  <g class="xh1">
    <text x="410" y="24" text-anchor="middle" class="t-title">小鹤双拼 26 键位与零声母速查图</text>
    <rect x="74" y="36" width="14" height="14" rx="3" class="k-init"/>
    <text x="94" y="47" class="t-leg">特殊声母键（U=sh / I=ch / V=zh）</text>
    <rect x="324" y="36" width="14" height="14" rx="3" class="k-zero"/>
    <text x="344" y="47" class="t-leg">纯韵母键（A / E / O 无声母）</text>
    <rect x="538" y="36" width="14" height="14" rx="3" class="k-norm"/>
    <text x="558" y="47" class="t-leg">常规键（声母同按键 · 青色为韵母）</text>
    <rect x="16" y="62" width="788" height="244" rx="12" class="c-plate"/>
    <!-- Row 1: Q W E R T Y U I O P -->
    <rect x="34" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="43" y="96" class="t-key">Q</text>
    <text x="68" y="124" text-anchor="middle" class="t-fin">iu</text>
    <rect x="110" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="119" y="96" class="t-key">W</text>
    <text x="144" y="124" text-anchor="middle" class="t-fin">ei</text>
    <rect x="186" y="76" width="68" height="66" rx="8" class="k-zero"/>
    <text x="195" y="96" class="t-key">E</text>
    <text x="245" y="95" text-anchor="end" class="t-none">—</text>
    <text x="220" y="124" text-anchor="middle" class="t-fin">e</text>
    <rect x="262" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="271" y="96" class="t-key">R</text>
    <text x="296" y="124" text-anchor="middle" class="t-fin">uan</text>
    <rect x="338" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="347" y="96" class="t-key">T</text>
    <text x="372" y="116" text-anchor="middle" class="t-fin2">ue</text>
    <text x="372" y="133" text-anchor="middle" class="t-fin2">ve</text>
    <rect x="414" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="423" y="96" class="t-key">Y</text>
    <text x="448" y="124" text-anchor="middle" class="t-fin">un</text>
    <rect x="490" y="76" width="68" height="66" rx="8" class="k-init"/>
    <text x="499" y="96" class="t-key">U</text>
    <text x="549" y="96" text-anchor="end" class="t-sh">sh</text>
    <text x="524" y="124" text-anchor="middle" class="t-fin">u</text>
    <rect x="566" y="76" width="68" height="66" rx="8" class="k-init"/>
    <text x="575" y="96" class="t-key">I</text>
    <text x="625" y="96" text-anchor="end" class="t-sh">ch</text>
    <text x="600" y="124" text-anchor="middle" class="t-fin">i</text>
    <rect x="642" y="76" width="68" height="66" rx="8" class="k-zero"/>
    <text x="651" y="96" class="t-key">O</text>
    <text x="701" y="95" text-anchor="end" class="t-none">—</text>
    <text x="676" y="116" text-anchor="middle" class="t-fin2">o</text>
    <text x="676" y="133" text-anchor="middle" class="t-fin2">uo</text>
    <rect x="718" y="76" width="68" height="66" rx="8" class="k-norm"/>
    <text x="727" y="96" class="t-key">P</text>
    <text x="752" y="124" text-anchor="middle" class="t-fin">ie</text>
    <!-- Row 2: A S D F G H J K L -->
    <rect x="56" y="150" width="68" height="66" rx="8" class="k-zero"/>
    <text x="65" y="170" class="t-key">A</text>
    <text x="115" y="169" text-anchor="end" class="t-none">—</text>
    <text x="90" y="198" text-anchor="middle" class="t-fin">a</text>
    <rect x="132" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="141" y="170" class="t-key">S</text>
    <text x="166" y="190" text-anchor="middle" class="t-fin2">ong</text>
    <text x="166" y="207" text-anchor="middle" class="t-fin2">iong</text>
    <rect x="208" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="217" y="170" class="t-key">D</text>
    <text x="242" y="198" text-anchor="middle" class="t-fin">ai</text>
    <rect x="284" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="293" y="170" class="t-key">F</text>
    <text x="318" y="198" text-anchor="middle" class="t-fin">en</text>
    <rect x="360" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="369" y="170" class="t-key">G</text>
    <text x="394" y="198" text-anchor="middle" class="t-fin">eng</text>
    <rect x="436" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="445" y="170" class="t-key">H</text>
    <text x="470" y="198" text-anchor="middle" class="t-fin">ang</text>
    <rect x="512" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="521" y="170" class="t-key">J</text>
    <text x="546" y="198" text-anchor="middle" class="t-fin">an</text>
    <rect x="588" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="597" y="170" class="t-key">K</text>
    <text x="622" y="190" text-anchor="middle" class="t-fin2">ing</text>
    <text x="622" y="207" text-anchor="middle" class="t-fin2">uai</text>
    <rect x="664" y="150" width="68" height="66" rx="8" class="k-norm"/>
    <text x="673" y="170" class="t-key">L</text>
    <text x="698" y="190" text-anchor="middle" class="t-fin2">iang</text>
    <text x="698" y="207" text-anchor="middle" class="t-fin2">uang</text>
    <!-- Row 3: Z X C V B N M + Rule Callout -->
    <rect x="94" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="103" y="244" class="t-key">Z</text>
    <text x="128" y="272" text-anchor="middle" class="t-fin">ou</text>
    <rect x="170" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="179" y="244" class="t-key">X</text>
    <text x="204" y="264" text-anchor="middle" class="t-fin2">ia</text>
    <text x="204" y="281" text-anchor="middle" class="t-fin2">ua</text>
    <rect x="246" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="255" y="244" class="t-key">C</text>
    <text x="280" y="272" text-anchor="middle" class="t-fin">ao</text>
    <rect x="322" y="224" width="68" height="66" rx="8" class="k-init"/>
    <text x="331" y="244" class="t-key">V</text>
    <text x="381" y="244" text-anchor="end" class="t-sh">zh</text>
    <text x="356" y="264" text-anchor="middle" class="t-fin2">ui</text>
    <text x="356" y="281" text-anchor="middle" class="t-fin2">v (ü)</text>
    <rect x="398" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="407" y="244" class="t-key">B</text>
    <text x="432" y="272" text-anchor="middle" class="t-fin">in</text>
    <rect x="474" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="483" y="244" class="t-key">N</text>
    <text x="508" y="272" text-anchor="middle" class="t-fin">iao</text>
    <rect x="550" y="224" width="68" height="66" rx="8" class="k-norm"/>
    <text x="559" y="244" class="t-key">M</text>
    <text x="584" y="272" text-anchor="middle" class="t-fin">ian</text>
    <rect x="630" y="224" width="156" height="66" rx="8" class="c-idle"/>
    <text x="708" y="252" text-anchor="middle" class="t-note">每字固定两击</text>
    <text x="708" y="273" text-anchor="middle" class="t-sub">首键声母 · 次键韵母</text>
    <!-- Zero-Initial Strip -->
    <rect x="16" y="320" width="788" height="98" rx="12" class="c-plate"/>
    <text x="30" y="342" class="t-sec">零声母速查（无声母字，仅 a / e / o 开头的 12 个音节）</text>
    <rect x="28" y="352" width="212" height="54" rx="8" class="c-blue"/>
    <text x="134" y="372" text-anchor="middle" class="t-b">单字母 · 双写（3 个）</text>
    <text x="134" y="394" text-anchor="middle" class="t-code">a→aa · e→ee · o→oo</text>
    <rect x="250" y="352" width="326" height="54" rx="8" class="c-green"/>
    <text x="413" y="372" text-anchor="middle" class="t-g">双字母 · 直接照打（7 个）</text>
    <text x="413" y="394" text-anchor="middle" class="t-code">ai · an · ao · ei · en · er · ou</text>
    <rect x="586" y="352" width="206" height="54" rx="8" class="c-violet"/>
    <text x="689" y="372" text-anchor="middle" class="t-v">三字母 · 首母+韵键（2 个）</text>
    <text x="689" y="394" text-anchor="middle" class="t-code">ang→ah · eng→eg</text>
  </g>
</svg>
</figure>

> [!NOTE]- 展开查看 26 键完整对照表（按上、中、下三排排列）
>
> **加粗**为需要特别记的 3 个声母：
>
> | 按键 | 声母 | 韵母 |
> | :--: | :--: | :--- |
> | **Q** | q | iu |
> | **W** | w | ei |
> | **E** | — | e |
> | **R** | r | uan |
> | **T** | t | ue / ve |
> | **Y** | y | un |
> | **U** | **sh** | u |
> | **I** | **ch** | i |
> | **O** | — | o / uo |
> | **P** | p | ie |
> | **A** | — | a |
> | **S** | s | ong / iong |
> | **D** | d | ai |
> | **F** | f | en |
> | **G** | g | eng |
> | **H** | h | ang |
> | **J** | j | an |
> | **K** | k | ing / uai |
> | **L** | l | iang / uang |
> | **Z** | z | ou |
> | **X** | x | ia / ua |
> | **C** | c | ao |
> | **V** | **zh** | ui / v（ü） |
> | **B** | b | in |
> | **N** | n | iao |
> | **M** | m | ian |

---

## 二、 零声母规则详解

汉语拼音里，只有以 `a`、`e`、`o` 开头的 12 个音节属于真正的零声母字。小鹤双拼没有单独指定固定的零声母引导键，而是按**音节字母数**分成三档处理：

| 字母数 | 规则 | 完整清单与示例 |
| :--: | :--- | :--- |
| **1 个** | 双写该字母 | `a → aa`（啊）、`e → ee`（额）、`o → oo`（哦） |
| **2 个** | 直接照打全拼 | `ai`（爱）、`an`（安）、`ao`（奥）、`ei`（欸）、`en`（恩）、`er`（二）、`ou`（欧） |
| **3 个** | 首字母 + 对应韵母键 | `ang → ah`（昂）、`eng → eg`（鞥） |

有两点需要单独区分：

1. **`er` 不在 26 键韵母表里**：`er` 只作为零声母音节出现，不与任何声母拼合，按双字母规则直接打 `er` 即可。
2. **`y` / `w` 开头的字不是零声母**：在拼音拼写里，`y` 和 `w` 直接充当第一键，把首字母去掉后剩下的拼写就是第二键对应的韵母：
   - `y` 开头：`音 → yb`（`in`）、`影 → yk`（`ing`）、`用 → ys`（`ong`）、`远 → yr`（`uan`）、`月 → yt`（`ue`）、`云 → yy`（`un`）、`阳 → yh`（`ang`）、`眼 → yj`（`an`）、`要 → yc`（`ao`）、`有 → yz`（`ou`）
   - `w` 开头：`为 → ww`（`ei`）、`问 → wf`（`en`）、`翁 → wg`（`eng`）、`王 → wh`（`ang`）、`万 → wj`（`an`）、`外 → wd`（`ai`）、`我 → wo`（`o`）

---

## 三、 键位分布规律与记忆锚点

按键盘位置和韵母结构拆成四组，比逐键硬背更容易建立位置感：

### 1. 三个特殊声母与六个原位韵母

- **特殊声母**：`U = sh`、`I = ch`、`V = zh`。这三个键本身不对应普通辅音声母，刚好容纳三个翘舌声母（如 `书 → uu`、`吃 → ii`、`追 → vv`、`双 → ul`、`创 → il`、`中 → vs`）。
- **单韵母全在原位**：`A(a)`、`E(e)`、`I(i)`、`O(o/uo)`、`U(u)`、`V(ü)` 全部留在对应字母键上，不用额外换位。

### 2. 前后鼻音集中区

小鹤把大部分鼻音韵母集中在中排右侧和底排右侧，成对分布比较明显：

| 区域 | 键位组合 | 分布特征 |
| :--- | :--- | :--- |
| **中排核心带** | `F(en)` `G(eng)` · `H(ang)` `J(an)` · `K(ing)` `L(iang/uang)` | 六个高频鼻音横向连成一排，其中 `en/eng`、`ang/an`、`ing/iang` 两两紧邻 |
| **底排右下** | `B(in)` · `M(ian)` | 与中排的 `K(ing)`、`J(an)` 纵向呼应 |
| **其余三个** | `S(ong/iong)`、`R(uan)`、`Y(un)` | 分散在左中与上排中间 |

### 3. 复韵母与介母韵母定位

- **常见复韵母**：`D(ai)`、`W(ei)`、`C(ao)`、`Z(ou)`、`P(ie)`、`Q(iu)`、`T(ue/ve)`。
- **带 `i` 介母韵母**：集中在右下角，包括 `X(ia)`、`N(iao)`、`M(ian)`、`L(iang)`，再加上 `S(iong)`。
- **带 `u` 介母韵母**：`O(uo)`、`X(ua)`、`K(uai)`、`L(uang)`、`R(uan)`、`Y(un)`、`V(ui)`。

### 4. 一码双韵的互补分布

键盘上共有 7 个键同时放了两个韵母。它们在普通话声韵搭配上互不重叠，所以同键不会产生歧义：

| 按键 | 共用韵母 | 搭配分工 | 示例 |
| :--: | :---: | :--- | :--- |
| **O** | `o` / `uo` | `b/p/m/f` 等配 `o`，其余辅音声母配 `uo` | 波 `bo` / 国 `go`、说 `uo` |
| **S** | `ong` / `iong` | `j/q/x` 只配 `iong`，其余配 `ong` | 中 `vs`、松 `ss` / 穷 `qs`、兄 `xs` |
| **T** | `ue` / `ve` | 实为同一韵母 `üe`：`j/q/x/y` 写 `ue`，`n/l` 写 `ve` | 觉 `jt`、月 `yt` / 略 `lt`、虐 `nt` |
| **K** | `ing` / `uai` | `g/k/h/zh/ch/sh` 配 `uai`，其余配 `ing` | 听 `tk`、影 `yk` / 快 `kk`、帅 `uk` |
| **L** | `iang` / `uang` | `n/l/j/q/x` 配 `iang`，`g/k/h/zh/ch/sh` 配 `uang` | 亮 `ll`、想 `xl` / 双 `ul`、黄 `hl` |
| **X** | `ia` / `ua` | `d/l/j/q/x` 配 `ia`，`g/k/h/zh/ch/sh` 配 `ua` | 家 `jx`、下 `xx` / 花 `hx`、抓 `vx` |
| **V** | `ui` / `v（ü）` | 只有 `n/l` 后需打 `v`，而 `n/l` 不配 `ui` | 水 `uv`、追 `vv` / 女 `nv`、绿 `lv` |

---

## 四、 高频易混点备忘

| 易混类别 | 常见错法 | 正确打法与规律 |
| :--- | :--- | :--- |
| **`j/q/x/y` 后的 `ü`** | 把 `居/去/需/鱼` 打成 `jv/qv/xv/yv` | 沿用全拼省点规则，直接打 `ju / qu / xu / yu`；只有 `女(nv)`、`绿(lv)` 用 `V` |
| **双字母零声母误查韵键** | 把 `爱` 打成 `ad`、`安` 打成 `aj`、`欧` 打成 `oz` | 双字母零声母全部照打原拼：`ai`、`an`、`ao`、`ei`、`en`、`er`、`ou` |
| **`y/w` 开头套用 `i/u` 介母键** | 把 `阳` 打成 `yl`、`眼` 打成 `ym`、`外` 打成 `wk` | 按全拼字面切掉 `y/w` 后查韵键：`阳 → yh(ang)`、`眼 → yj(an)`、`外 → wd(ai)`、`要 → yc(ao)`、`有 → yz(ou)` |
| **`F/G` 与 `H/J` 前后鼻音方向相反** | 按 `F→G` 的习惯把 `H` 当 `an`、`J` 当 `ang` | `F(en) → G(eng)` 是前左后右，但 `H(ang) → J(an)` 是**后左前右**，方向刚好相反 |
| **镜面对称韵母互串** | `iu / ui`、`ie / ei` 混按 | `iu → Q`、`ui → V`；`ie → P`、`ei → W`（注意 `W` 在左上、`P` 在右上） |
| **同键连击字打顿** | 连按两下同一键时下意识停顿或怀疑按错 | 合法的双击组合很常见：如 `书(uu)`、`吃(ii)`、`追(vv)`、`为(ww)`、`云(yy)`、`松(ss)`、`代(dd)`、`分(ff)`、`更(gg)`、`行(hh)`、`快(kk)`、`亮(ll)`、`走(zz)`、`下(xx)`、`草(cc)`、`面(mm)`、`秋(qq)` |
