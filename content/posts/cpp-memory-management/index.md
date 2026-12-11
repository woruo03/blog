---
title: "C++ 内存管理专题"
date: 2026-11-28
lastmod: 2026-12-10
description: "持续整理的 C++ 内存管理笔记，涵盖虚拟内存与分页、进程内存分区、动态库装载、堆与栈、函数调用压栈、malloc 与 new/delete 底层机制以及内存对齐规则。"
summary: "C++ 内存管理专题笔记，按从系统层到对象层的顺序整理虚拟内存与分页、进程分区与动态库装载、堆栈与压栈、malloc/brk/mmap、new/delete 原理以及内存对齐速查表。"
tags: ["cpp", "内存管理", "虚拟内存", "分页", "malloc", "内存对齐"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 3
slug: "cpp-memory-management"
draft: false
showTableOfContents: true
showZenMode: true
---

本篇按从系统层到对象层的顺序整理 C++ 内存管理核心机制：虚拟内存与多级页表、进程内存分区与动态库装载、函数调用栈帧、`ptmalloc` 的 `brk`/`mmap` 策略、`new`/`delete` 底层实现以及结构体内存对齐（涉及 {{< badge >}}x86-64 Linux{{< /badge >}} {{< badge >}}C++11/20{{< /badge >}}）。

---

## 一、 虚拟内存与分页管理

### 1. 核心概念速查表

| 概念 / 机制                   | 作用与含义                                                        | 关键细节                                                                                                                                         |
| :---------------------------- | :---------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| **虚拟地址空间**              | 操作系统为每个进程提供的独立、连续地址视图                        | 程序里的指针保存的是虚拟地址；不同进程中相同的虚拟地址通常映射到不同的物理内存                                                                   |
| **分页内存管理**（Paging）    | 按固定大小把虚拟地址和物理内存分别切分为页（Page）与页框（Frame） | x86-64 常见默认页大小为 4 KB（也支持 2 MB / 1 GB 大页）；定长分配消除了物理内存的**外部碎片**，仅在每段区域的最后一页可能存在**内部碎片**        |
| **多级页表与 MMU**            | 记录虚拟页到物理页框的映射及读写、执行、用户态 / 内核态权限       | CPU 中的 MMU 负责地址翻译；64 位系统普遍采用多级页表按需建立映射，避免整张页表占满内存                                                           |
| **TLB**（快表）               | CPU 内置的页表缓存，保存近期常用的虚拟页映射                      | 命中时无需访存查页表；进程切换时旧映射可能失效，现代 CPU 可借助 ASID / PCID 减少刷空开销                                                         |
| **缺页异常**（Page Fault）    | 访问的虚拟页未建立物理映射或权限不符时触发的中断                  | 分**次缺页**（无磁盘 I/O，如按需分配新页或页已在内存）、**主缺页**（需从磁盘或 Swap 读入）和**非法缺页**（越界或写只读页，触发段错误 `SIGSEGV`） |
| **按需分页与写时复制**（COW） | 延迟分配物理页或延迟复制共享物理页                                | `malloc` / `new` 申请大块内存或 `fork` 子进程时先建虚拟映射；真正写入触发缺页时，才分配物理页或复制独立副本                                      |

### 2. 分页映射与地址转换三步法

分页把整个虚拟内存和物理内存空间切分成固定尺寸的连续内存块，每一块称为**页**（Page），在 Linux x86-64 下默认每页大小为 `4 KB`（ARM64 等架构下可配置为 4 KB / 16 KB / 64 KB）。

虚拟地址与物理地址之间通过存放在内存中的**页表**建立映射，由硬件**内存管理单元**（MMU）负责把虚拟地址转换成物理地址。当进程访问的虚拟地址在页表中查不到有效映射时，系统会产生**缺页异常**，进入内核空间分配物理内存并更新进程页表，随后返回用户空间恢复进程运行：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 398" role="img" aria-label="虚拟内存、页表与物理内存分页映射及缺页异常示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .pm1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .pm1 .t-head { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .pm1 .t-sub  { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .pm1 .t-lbl  { font-size: 13.5px; font-weight: 500; fill: rgb(var(--color-neutral-800)); }
    .pm1 .t-idx  { font-size: 13px; font-weight: 700; fill: rgb(var(--color-neutral-700)); }
    .pm1 .t-dim  { font-size: 13px; fill: rgb(var(--color-neutral-500)); }
    .pm1 .t-edge { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .pm1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .pm1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .pm1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .pm1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .pm1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .pm1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .pm1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.75); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .pm1 .line-neutral { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .pm1 .line-blue    { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .pm1 .line-green   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .pm1 .line-violet  { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .pm1 .line-red     { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 6 4; fill: none; }
    html.dark .pm1 .t-head { fill: rgb(var(--color-neutral-100)); }
    html.dark .pm1 .t-sub  { fill: rgb(var(--color-neutral-400)); }
    html.dark .pm1 .t-lbl  { fill: rgb(var(--color-neutral-100)); }
    html.dark .pm1 .t-idx  { fill: rgb(var(--color-neutral-200)); }
    html.dark .pm1 .t-dim  { fill: rgb(var(--color-neutral-400)); }
    html.dark .pm1 .t-edge { fill: #f87171; }
    html.dark .pm1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .pm1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .pm1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .pm1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .pm1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .pm1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .pm1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .pm1 .line-neutral { stroke: rgb(var(--color-neutral-400)); }
    html.dark .pm1 .line-blue    { stroke: #60a5fa; }
    html.dark .pm1 .line-green   { stroke: #34d399; }
    html.dark .pm1 .line-violet  { stroke: #a78bfa; }
    html.dark .pm1 .line-red     { stroke: #f87171; }
  </style>
  <defs>
    <marker id="pm1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="pm1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="pm1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="pm1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="pm1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
  </defs>
  <g class="pm1">
    <text x="85" y="24" text-anchor="middle" class="t-head">虚拟内存</text>
    <text x="85" y="42" text-anchor="middle" class="t-sub">进程视图（连续 4 KB 页）</text>
    <rect x="20" y="58" width="130" height="44" rx="4" class="c-blue"/>
    <text x="85" y="85" text-anchor="middle" class="t-lbl">虚拟页 0</text>
    <rect x="20" y="102" width="130" height="44" rx="4" class="c-green"/>
    <text x="85" y="129" text-anchor="middle" class="t-lbl">虚拟页 1</text>
    <rect x="20" y="146" width="130" height="44" rx="4" class="c-violet"/>
    <text x="85" y="173" text-anchor="middle" class="t-lbl">虚拟页 2</text>
    <rect x="20" y="190" width="130" height="44" rx="4" class="c-red"/>
    <text x="85" y="217" text-anchor="middle" class="t-lbl">虚拟页 3</text>
    <text x="322" y="24" text-anchor="middle" class="t-head">页表</text>
    <text x="322" y="42" text-anchor="middle" class="t-sub">位于内存（页号作下标索引）</text>
    <rect x="228" y="58" width="36" height="44" rx="3" class="c-idx"/><text x="246" y="85" text-anchor="middle" class="t-idx">0</text>
    <rect x="228" y="102" width="36" height="44" rx="3" class="c-idx"/><text x="246" y="129" text-anchor="middle" class="t-idx">1</text>
    <rect x="228" y="146" width="36" height="44" rx="3" class="c-idx"/><text x="246" y="173" text-anchor="middle" class="t-idx">2</text>
    <rect x="228" y="190" width="36" height="44" rx="3" class="c-idx"/><text x="246" y="217" text-anchor="middle" class="t-idx">3</text>
    <rect x="266" y="58" width="148" height="44" rx="4" class="c-blue"/><text x="340" y="85" text-anchor="middle" class="t-lbl">物理页框 4</text>
    <rect x="266" y="102" width="148" height="44" rx="4" class="c-green"/><text x="340" y="129" text-anchor="middle" class="t-lbl">物理页框 1</text>
    <rect x="266" y="146" width="148" height="44" rx="4" class="c-violet"/><text x="340" y="173" text-anchor="middle" class="t-lbl">物理页框 5</text>
    <rect x="266" y="190" width="148" height="44" rx="4" class="c-red"/><text x="340" y="217" text-anchor="middle" class="t-lbl">未映射 (P = 0)</text>
    <line x1="330" y1="234" x2="330" y2="294" class="line-neutral" stroke-dasharray="5 4"/>
    <rect x="228" y="296" width="186" height="58" rx="10" class="c-amber"/>
    <text x="321" y="321" text-anchor="middle" class="t-head">MMU（内存管理单元）</text>
    <text x="321" y="341" text-anchor="middle" class="t-sub">硬件负责查表与地址翻译</text>
    <text x="676" y="24" text-anchor="middle" class="t-head">物理内存</text>
    <text x="676" y="42" text-anchor="middle" class="t-sub">分散的 4 KB 物理页框</text>
    <rect x="556" y="54" width="240" height="38" rx="4" class="c-violet"/><text x="676" y="78" text-anchor="middle" class="t-lbl">物理页框 5 · 存虚拟页 2</text>
    <rect x="556" y="94" width="240" height="38" rx="4" class="c-blue"/><text x="676" y="118" text-anchor="middle" class="t-lbl">物理页框 4 · 存虚拟页 0</text>
    <rect x="556" y="134" width="240" height="38" rx="4" class="c-idle"/><text x="676" y="158" text-anchor="middle" class="t-dim">物理页框 3 · 空闲 / 其他进程</text>
    <rect x="556" y="174" width="240" height="38" rx="4" class="c-idle"/><text x="676" y="198" text-anchor="middle" class="t-dim">物理页框 2 · 空闲 / 其他进程</text>
    <rect x="556" y="214" width="240" height="38" rx="4" class="c-green"/><text x="676" y="238" text-anchor="middle" class="t-lbl">物理页框 1 · 存虚拟页 1</text>
    <rect x="556" y="254" width="240" height="38" rx="4" class="c-idle"/><text x="676" y="278" text-anchor="middle" class="t-dim">物理页框 0 · 空闲 / 其他进程</text>
    <rect x="470" y="316" width="326" height="66" rx="8" class="c-red"/>
    <text x="633" y="342" text-anchor="middle" class="t-head">触发缺页异常（Page Fault）</text>
    <text x="633" y="366" text-anchor="middle" class="t-sub">切入内核分配物理页并更新页表 → 返回用户态恢复运行</text>
    <line x1="150" y1="80" x2="224" y2="80" class="line-blue" marker-end="url(#pm1-arr-b)"/>
    <line x1="150" y1="124" x2="224" y2="124" class="line-green" marker-end="url(#pm1-arr-g)"/>
    <line x1="150" y1="168" x2="224" y2="168" class="line-violet" marker-end="url(#pm1-arr-v)"/>
    <line x1="150" y1="212" x2="224" y2="212" class="line-red" marker-end="url(#pm1-arr-r)"/>
    <path d="M414,80 C478,80 490,113 552,113" class="line-blue" marker-end="url(#pm1-arr-b)"/>
    <path d="M414,124 C478,124 490,233 552,233" class="line-green" marker-end="url(#pm1-arr-g)"/>
    <path d="M414,168 C472,168 494,73 552,73" class="line-violet" marker-end="url(#pm1-arr-v)"/>
    <path d="M414,212 L442,212 L442,349 L466,349" class="line-red" marker-end="url(#pm1-arr-r)"/>
    <text x="454" y="294" class="t-edge">查不到映射</text>
  </g>
</svg>
</figure>

在分页机制下，虚拟地址分为两部分：**页号**和**页内偏移量**。页号作为页表的下标索引（并不需要存进页表项内部），页表中保存对应物理页框号（PFN，左移 12 位即物理页基地址），将物理页基地址与页内偏移量相加（等价于位拼接 `(PFN << 12) | offset`），就能精准定位到该物理页内的目标字节：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 392" role="img" aria-label="CPU 虚拟地址拆分为页号与页内偏移量，经页表定位物理页框内字节示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .pm2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .pm2 .t-head  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .pm2 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .pm2 .t-lbl   { font-size: 13.5px; font-weight: 500; fill: rgb(var(--color-neutral-800)); }
    .pm2 .t-dim   { font-size: 13px; fill: rgb(var(--color-neutral-500)); }
    .pm2 .t-step-b { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .pm2 .t-step-g { font-size: 12px; font-weight: 600; fill: #059669; }
    .pm2 .c-cpu   { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .pm2 .c-va    { fill: rgba(var(--color-primary-500), 0.12); stroke: rgb(var(--color-primary-500)); stroke-width: 1.5; }
    .pm2 .c-blue  { fill: rgba(59, 130, 246, 0.15); stroke: #2563eb; stroke-width: 1.6; }
    .pm2 .c-green { fill: rgba(16, 185, 129, 0.15); stroke: #059669; stroke-width: 1.6; }
    .pm2 .c-rose  { fill: rgba(244, 63, 94, 0.14);  stroke: #e11d48; stroke-width: 1.6; }
    .pm2 .c-muted { fill: rgba(var(--color-neutral-200), 0.45); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .pm2 .c-idx   { fill: rgba(59, 130, 246, 0.22); stroke: #2563eb; stroke-width: 1.5; }
    .pm2 .line-n  { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.5; fill: none; }
    .pm2 .line-b  { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .pm2 .line-g  { stroke: #059669; stroke-width: 1.8; fill: none; }
    html.dark .pm2 .t-head  { fill: rgb(var(--color-neutral-100)); }
    html.dark .pm2 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .pm2 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .pm2 .t-dim   { fill: rgb(var(--color-neutral-400)); }
    html.dark .pm2 .t-step-b { fill: #60a5fa; }
    html.dark .pm2 .t-step-g { fill: #34d399; }
    html.dark .pm2 .c-cpu   { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .pm2 .c-va    { fill: rgba(var(--color-primary-500), 0.2); stroke: rgb(var(--color-primary-400)); }
    html.dark .pm2 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .pm2 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .pm2 .c-rose  { fill: rgba(244, 63, 94, 0.22);  stroke: #fb7185; }
    html.dark .pm2 .c-muted { fill: rgba(var(--color-neutral-700), 0.45); stroke: rgb(var(--color-neutral-500)); }
    html.dark .pm2 .c-idx   { fill: rgba(59, 130, 246, 0.30); stroke: #60a5fa; }
    html.dark .pm2 .line-n  { stroke: rgb(var(--color-neutral-400)); }
    html.dark .pm2 .line-b  { stroke: #60a5fa; }
    html.dark .pm2 .line-g  { stroke: #34d399; }
  </style>
  <defs>
    <marker id="pm2-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="pm2-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="pm2-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="pm2">
    <rect x="74" y="14" width="120" height="42" rx="8" class="c-cpu"/>
    <text x="134" y="40" text-anchor="middle" class="t-head">CPU</text>
    <line x1="134" y1="56" x2="134" y2="88" class="line-n" marker-end="url(#pm2-arr-n)"/>
    <rect x="24" y="92" width="220" height="42" rx="5" class="c-va"/>
    <text x="134" y="118" text-anchor="middle" class="t-head">虚拟地址</text>
    <line x1="24" y1="134" x2="24" y2="170" class="line-n" stroke-dasharray="4 3"/>
    <line x1="244" y1="134" x2="244" y2="170" class="line-n" stroke-dasharray="4 3"/>
    <rect x="24" y="170" width="98" height="48" rx="4" class="c-blue"/>
    <text x="73" y="192" text-anchor="middle" class="t-lbl">页号</text>
    <text x="73" y="209" text-anchor="middle" class="t-sub">下标索引</text>
    <rect x="122" y="170" width="122" height="48" rx="4" class="c-green"/>
    <text x="183" y="192" text-anchor="middle" class="t-lbl">页内偏移量</text>
    <text x="183" y="209" text-anchor="middle" class="t-sub">页内字节位置</text>
    <rect x="300" y="194" width="52" height="44" rx="3" class="c-muted"/><text x="326" y="221" text-anchor="middle" class="t-dim">…</text>
    <rect x="352" y="194" width="144" height="44" rx="3" class="c-muted"/><text x="424" y="221" text-anchor="middle" class="t-dim">其他页表项</text>
    <rect x="300" y="238" width="52" height="48" rx="3" class="c-idx"/><text x="326" y="267" text-anchor="middle" class="t-lbl">页号</text>
    <rect x="352" y="238" width="144" height="48" rx="3" class="c-rose"/><text x="424" y="267" text-anchor="middle" class="t-lbl">物理页框 f 基址</text>
    <rect x="300" y="286" width="52" height="44" rx="3" class="c-muted"/><text x="326" y="313" text-anchor="middle" class="t-dim">…</text>
    <rect x="352" y="286" width="144" height="44" rx="3" class="c-muted"/><text x="424" y="313" text-anchor="middle" class="t-dim">其他页表项</text>
    <text x="398" y="354" text-anchor="middle" class="t-head">页表（MMU 按下标查询）</text>
    <text x="398" y="373" text-anchor="middle" class="t-sub">虚拟页号仅作数组下标，不存入表项</text>
    <rect x="594" y="24" width="172" height="48" rx="3" class="c-muted"/><text x="680" y="53" text-anchor="middle" class="t-dim">物理页框 g</text>
    <rect x="594" y="72" width="172" height="84" rx="4" class="c-rose"/>
    <text x="680" y="96" text-anchor="middle" class="t-head">物理页框 f</text>
    <line x1="596" y1="112" x2="764" y2="112" class="line-g" stroke-dasharray="5 3"/>
    <text x="680" y="132" text-anchor="middle" class="t-step-g">目标字节物理地址</text>
    <text x="680" y="149" text-anchor="middle" class="t-sub">基址 + 偏移量</text>
    <rect x="594" y="156" width="172" height="44" rx="3" class="c-muted"/><text x="680" y="183" text-anchor="middle" class="t-dim">物理页框 e</text>
    <rect x="594" y="200" width="172" height="44" rx="3" class="c-muted"/><text x="680" y="227" text-anchor="middle" class="t-dim">物理页框 d</text>
    <rect x="594" y="244" width="172" height="44" rx="3" class="c-muted"/><text x="680" y="271" text-anchor="middle" class="t-dim">物理页框 c</text>
    <rect x="594" y="288" width="172" height="44" rx="3" class="c-muted"/><text x="680" y="315" text-anchor="middle" class="t-dim">物理页框 a / b …</text>
    <text x="774" y="46" class="t-sub">高地址</text>
    <text x="774" y="324" class="t-sub">低地址</text>
    <text x="680" y="356" text-anchor="middle" class="t-head">物理内存</text>
    <path d="M73,218 L73,262 L294,262" class="line-b" marker-end="url(#pm2-arr-b)"/>
    <text x="184" y="254" text-anchor="middle" class="t-step-b">1. 按页号下标索引</text>
    <path d="M496,262 L545,262 L545,156 L588,156" class="line-b" marker-end="url(#pm2-arr-b)"/>
    <text x="545" y="282" text-anchor="middle" class="t-step-b">2. 取出基址</text>
    <path d="M244,194 L272,194 L272,112 L588,112" class="line-g" marker-end="url(#pm2-arr-g)"/>
    <text x="430" y="103" text-anchor="middle" class="t-step-g">3. 在基址上直接加上页内偏移量</text>
    <path d="M582,114 C574,114 574,132 568,134 C574,136 574,154 582,154" class="line-g"/>
    <rect x="506" y="122" width="56" height="24" rx="4" class="c-green"/>
    <text x="534" y="139" text-anchor="middle" class="t-step-g">偏移量</text>
  </g>
</svg>
</figure>

一次完整的地址转换可以概括为三个步骤：

{{< steps >}}
{{< step number="1" title="切分虚拟地址" >}}
把虚拟内存地址切分成**页号**和**页内偏移量**两部分。
{{< /step >}}
{{< step number="2" title="按页号查页表" >}}
以页号为索引，从内存中的页表查出对应的**物理页框号**（PFN），左移页偏移位数得到物理页基地址。
{{< /step >}}
{{< step number="3" title="拼接得到物理地址" >}}
用物理页基地址加上页内偏移量（即 `(PFN << 12) | offset`），得到最终的**物理内存地址**。
{{< /step >}}
{{< /steps >}}

### 3. 多级页表与页表项

以常见的 Linux x86-64 4 级页表（48 位有效虚拟地址、4 KB 页）为例，虚拟地址被拆分为四段 9 位页表索引与低 12 位页内偏移（2<sup>12</sup> = 4 KB）：每张子页表包含 2<sup>9</sup> = 512 项、每项占 8 字节，刚好占满 1 个 4 KB 物理页。Linux 内核源码习惯用 `PGD`、`PUD`、`PMD`、`PTE` 家族宏统称四级页表与表项（5 级页表额外增加 `P4D`），对应 x86-64 硬件手册中的 `PML4`、`PDPT`、`PD`、`PT`（叶级页表本身称 `PT`，其中的表项称 `PTE`）。

CPU 通过 `CR3` 寄存器保存当前进程顶级页表的物理基址，进程切换时更新 `CR3` 即可切换整套虚拟地址空间：

{{< mermaid >}}
flowchart TB
CR3(["CR3 寄存器 (顶级页表物理基址)"]) --> PGD["1 级 · PGD / PML4 (高 9 位索引)"]
PGD --> PUD["2 级 · PUD / PDPT (次 9 位索引)"]
PUD --> PMD["3 级 · PMD / PD (次 9 位索引)"]
PMD --> PTE["4 级 · PTE / PT (次 9 位索引)"]
PTE -->|取出物理页框基址| PA["物理内存地址 = 物理页框基址 + 低 12 位偏移"]
OFF["低 12 位页内偏移 (原样保留)"] -->|直接加上| PA

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef off stroke:#10b981,stroke-width:2px
    class CR3 hw
    class PGD,PUD,PMD,PTE idx
    class OFF,PA off
{{< /mermaid >}}

单级页表与多级页表的空间开销对比：

| 体系模型（以 4 KB 页为例）                        | 单级页表所需空间                                       | 多级页表方案与优势                                                                          |
| :------------------------------------------------ | :----------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| **32 位系统**（4 GB 空间、4 B 表项）              | 2<sup>20</sup> 项 × 4 B = **4 MB**（每进程须连续占用） | 2 级页表（10 + 10 位）：顶级页目录仅占 **4 KB**，未映射区间的二级页表不分配                 |
| **64 位系统**（48 位地址空间 = 256 TB、8 B 表项） | 2<sup>36</sup> 项 × 8 B = **512 GB**（完全不可行）     | 4 级页表（9 × 4 位）：每张子页表恰占 1 页（4 KB），仅按需为实际使用的虚拟地址段分配下级页表 |

叶级页表项（PTE）中除了目标物理页框号外，还保存用于权限保护与页面置换的关键标志位：

| 字段 / 标志位             | 作用与含义                                                              |
| :------------------------ | :---------------------------------------------------------------------- |
| **物理页框号**（PFN）     | 指向该虚拟页对应的物理页框起始地址                                      |
| **有效位**（Present，P）  | 标记该页当前是否在物理内存中；为 `0` 时访问触发缺页异常                 |
| **读写位**（R/W）         | 控制该页为只读还是可读写（写只读页触发异常或写时复制）                  |
| **权限位**（U/S）         | 区分用户态是否允许访问，防止用户程序读写内核页                          |
| **不可执行位**（NX / XD） | 禁止从该页取指执行（栈区与堆区通常置位，防止注入代码执行）              |
| **访问位**（Accessed，A） | 硬件在页面被读写时自动置 `1`，供页面置换算法判断近期活跃度              |
| **脏位**（Dirty，D）      | 硬件在页面被写入修改时自动置 `1`，页面换出时据此决定是否写回磁盘或 Swap |

> [!TIP]
> **大页（Huge Page）的取舍**：使用 2 MB 或 1 GB 大页可减少页表遍历级数与页表项总数，让有限的 TLB 条目覆盖更大的内存范围、降低 TLB Miss；代价是单页内部碎片可能变大，按需分配与换出粒度变粗，通常用于数据库或大内存计算等连续大块内存场景。

### 4. TLB 加速流程与易混细节

常见硬件分页架构下的地址翻译流程如下：

{{< mermaid >}}
flowchart TB
CPU(["CPU 发出虚拟地址 (多级页号 + 页内偏移)"]) --> TLB{"MMU 查 TLB"}
TLB -->|命中| PA["拼出物理地址，直接访存"]
TLB -->|未命中| PT{"逐级查多级页表"}
PT -->|有效且权限匹配| Fill["回填 TLB"] --> PA
PT -->|无效或越权| PF["触发缺页异常，交由操作系统处理"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class CPU,TLB hw
    class PA ok
    class PF fault
{{< /mermaid >}}

容易记混的三个细节：

1. **虚拟地址空间大小不等于物理内存容量**：单个进程可见的虚拟空间取决于寻址位数与系统划分（如 Linux x86-64 4 级页表下用户态通常为 128 TB），可以远大于物理内存；实际占用的物理内存（RSS）会在页面真正被访问或写入后逐步分配。
2. **虚拟地址连续不代表物理内存连续**：程序里申请的数组或 `std::vector` 缓冲区在虚拟地址上连续，但在物理内存中可能分散在多个不相邻的页框里，由页表负责衔接。
3. **缺页异常不一定是程序错误**：按需分配物理页、加载共享库、触发写时复制都会产生正常缺页，内核补齐映射后程序继续执行；只有访问未映射地址或违反页权限（如写入只读段、解引用空指针）才会导致段错误。

> [!NOTE]
> 虚拟内存与分页管理主要解决三件事：进程间隔离（防止互相改写内存）、提供统一连续的地址视图（简化编译链接与内存分配）、支持按需加载与多进程共享只读物理页（如代码段和共享库）。

### 5. 分页与分段对比

| 比较维度       | **分页**（Paging）                               | **分段**（Segmentation）                   | **段页式**                             |
| :------------- | :----------------------------------------------- | :----------------------------------------- | :------------------------------------- |
| **切分单位**   | 固定大小的页（如 4 KB）                          | 按逻辑语义划分的变长段（如代码段、数据段） | 先按逻辑分段，每段内部再按固定大小分页 |
| **地址组成**   | 页号 + 页内偏移（一维线性地址）                  | 段号 + 段内偏移（二维逻辑地址）            | 段号 + 段内页号 + 页内偏移             |
| **碎片类型**   | 无外部碎片，仅分配末尾页可能存在少量**内部碎片** | 变长分配易产生**外部碎片**，无内部碎片     | 消除物理外部碎片，仅留少量页内内部碎片 |
| **程序可见性** | 对程序员透明，由硬件与操作系统统一管理           | 偏向程序逻辑模块划分                       | 逻辑段可见，底层分页透明               |
| **保护与共享** | 以页为粒度设置权限与共享物理页                   | 以逻辑段为粒度设置权限与共享               | 兼具逻辑段边界与页级物理共享能力       |

> [!NOTE]
> 现代 64 位系统（如 Linux x86-64）普遍采用平坦地址空间模型，硬件分段机制已被大幅弱化，进程隔离、权限保护与共享物理页主要通过分页完成。

### 6. 页面置换算法速查表

当物理页框耗尽、发生主缺页需要腾出物理页时，操作系统会按页面置换算法选择淘汰页；若该页的 PTE 脏位（Dirty）为 `1`，需先写回磁盘或 Swap，否则可直接丢弃覆盖。

| 算法名称                     | 核心策略                                                                                     | 特点与局限                                                                                                            |
| :--------------------------- | :------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **OPT**（最佳置换）          | 淘汰未来最长时间内不会被访问的页面                                                           | 缺页率理论最低，但需要预知未来访问序列，无法实际实现，仅作评估基准                                                    |
| **FIFO**（先进先出）         | 淘汰最早进入物理内存的页面                                                                   | 实现最简单，但未考虑访问热度，可能把常用页换出，且存在 **Belady 异常**（增加物理页框反而导致缺页次数上升）            |
| **LRU**（最近最久未使用）    | 淘汰最长时间未被访问的页面                                                                   | 贴合程序时间局部性、无 Belady 异常；但每次访存都需精确更新时间戳或链表顺序，纯硬件实现成本高                          |
| **Clock**（时钟 / 二次机会） | 将页面排成环形队列，借助 PTE 访问位（Accessed）扫描：遇 `1` 清 `0` 给第二次机会，遇 `0` 淘汰 | 以较低开销近似 LRU，避免每次访存维护链表；实际操作系统常采用其改进思路（如 Linux 的活跃 / 非活跃双链表近似 LRU 机制） |

---

## 二、 进程内存分区与动态库装载

### 1. 五大内存分区速查表

| 分区              | 常见段名         | 主要存放内容                              | 分配与生命周期                                     | 权限与特点                                                                                                            |
| :---------------- | :--------------- | :---------------------------------------- | :------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **栈区**（Stack） | —                | 局部变量、函数参数、返回地址与调用栈帧    | 编译器自动管理，随作用域和函数调用进出栈           | 可读写；空间较小（如 Linux 常见默认 8 MB），分配快，x86-64 等常见架构向低地址增长；递归过深或局部数组过大易触发栈溢出 |
| **堆区**（Heap）  | —                | `new` / `malloc` 等动态分配的对象和内存块 | 由程序手动或通过智能指针管理，进程退出时由系统回收 | 可读写；空间大，分配开销高于栈，常见实现向高地址增长（大块分配可能改走 `mmap`）；频繁分配释放可能产生碎片             |
| **全局 / 静态区** | `.data` / `.bss` | 全局变量、静态局部变量、类的静态成员变量  | 程序加载时分配，持续到进程结束                     | 可读写；已显式初始化为非零值的数据在 `.data`，未初始化或零初始化的数据在 `.bss`                                       |
| **常量区**        | `.rodata`        | 字符串字面量、部分静态存储期的只读常量    | 程序加载时映射，持续到进程结束                     | **只读**；强行修改属于未定义行为，在带内存保护的系统上通常会触发段错误                                                |
| **代码区**        | `.text`          | 编译生成的机器指令                        | 程序加载时映射，持续到进程结束                     | **只读、可执行**；多个进程运行同一程序时可共享物理页                                                                  |

### 2. 虚拟地址分布与易混细节

以常见的 Linux x86-64 进程虚拟地址空间（**用户态低半区**；高半区保留给操作系统内核态）为例，从高地址到低地址大致排布如下：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 392" role="img" aria-label="Linux x86-64 进程虚拟地址空间从高地址到低地址分布示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .vm3 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .vm3 .t-head { font-size: 14px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .vm3 .t-sub  { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .vm3 .t-note { font-size: 12.5px; fill: rgb(var(--color-neutral-700)); }
    .vm3 .t-b    { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .vm3 .t-g    { font-size: 12px; font-weight: 600; fill: #059669; }
    .vm3 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .vm3 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .vm3 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .vm3 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .vm3 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .vm3 .c-idle   { fill: rgba(var(--color-neutral-300), 0.3); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .vm3 .line-n   { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.4; fill: none; }
    .vm3 .line-d   { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.3; stroke-dasharray: 4 3; fill: none; }
    html.dark .vm3 .t-head { fill: rgb(var(--color-neutral-100)); }
    html.dark .vm3 .t-sub  { fill: rgb(var(--color-neutral-400)); }
    html.dark .vm3 .t-note { fill: rgb(var(--color-neutral-300)); }
    html.dark .vm3 .t-b    { fill: #60a5fa; }
    html.dark .vm3 .t-g    { fill: #34d399; }
    html.dark .vm3 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .vm3 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .vm3 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .vm3 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .vm3 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .vm3 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .vm3 .line-n   { stroke: rgb(var(--color-neutral-500)); }
    html.dark .vm3 .line-d   { stroke: rgb(var(--color-neutral-500)); }
  </style>
  <defs>
    <marker id="vm3-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
  </defs>
  <g class="vm3">
    <text x="64" y="42" text-anchor="middle" class="t-head">高地址</text>
    <text x="64" y="59" text-anchor="middle" class="t-sub">用户态顶部</text>
    <line x1="106" y1="364" x2="106" y2="34" class="line-n" marker-end="url(#vm3-arr-n)"/>
    <text x="64" y="352" text-anchor="middle" class="t-head">低地址</text>
    <text x="64" y="369" text-anchor="middle" class="t-sub">程序加载基址</text>
    <rect x="124" y="24" width="308" height="50" rx="4" class="c-blue"/>
    <text x="278" y="46" text-anchor="middle" class="t-head">栈区（Stack）</text>
    <text x="278" y="64" text-anchor="middle" class="t-sub">局部变量、函数参数、返回地址、调用栈帧</text>
    <rect x="124" y="74" width="308" height="40" rx="2" class="c-idle"/>
    <text x="278" y="99" text-anchor="middle" class="t-b">↓ 栈向低地址增长</text>
    <rect x="124" y="114" width="308" height="48" rx="4" class="c-violet"/>
    <text x="278" y="135" text-anchor="middle" class="t-head">共享库 / mmap 映射区</text>
    <text x="278" y="153" text-anchor="middle" class="t-sub">.so 动态库映射、文件映射、大块 malloc</text>
    <rect x="124" y="162" width="308" height="40" rx="2" class="c-idle"/>
    <text x="278" y="187" text-anchor="middle" class="t-g">↑ 堆向高地址增长（brk 扩展）</text>
    <rect x="124" y="202" width="308" height="48" rx="4" class="c-green"/>
    <text x="278" y="223" text-anchor="middle" class="t-head">堆区（Heap）</text>
    <text x="278" y="241" text-anchor="middle" class="t-sub">new / malloc 等动态分配内存</text>
    <rect x="124" y="250" width="308" height="42" rx="4" class="c-amber"/>
    <text x="278" y="276" text-anchor="middle" class="t-head">全局 / 静态区（.bss / .data）</text>
    <rect x="124" y="292" width="308" height="40" rx="4" class="c-red"/>
    <text x="278" y="317" text-anchor="middle" class="t-head">常量区（.rodata）</text>
    <rect x="124" y="332" width="308" height="40" rx="4" class="c-red"/>
    <text x="278" y="357" text-anchor="middle" class="t-head">代码区（.text）</text>
    <line x1="432" y1="49" x2="466" y2="49" class="line-d"/>
    <text x="474" y="53" class="t-note">可读写 · 自动管理 · 线程私有（常见默认 8 MB）</text>
    <line x1="432" y1="138" x2="466" y2="138" class="line-d"/>
    <text x="474" y="142" class="t-note">按需分页 · 代码段共享物理页 · 数据段 COW</text>
    <line x1="432" y1="226" x2="466" y2="226" class="line-d"/>
    <text x="474" y="230" class="t-note">可读写 · 手动 / 智能指针管理 · 进程内线程共享</text>
    <line x1="432" y1="271" x2="466" y2="271" class="line-d"/>
    <text x="474" y="275" class="t-note">可读写 · 进程生命周期（零值 .bss / 非零 .data）</text>
    <line x1="432" y1="312" x2="466" y2="312" class="line-d"/>
    <text x="474" y="316" class="t-note">只读 · 字符串字面量与静态只读常量</text>
    <line x1="432" y1="352" x2="466" y2="352" class="line-d"/>
    <text x="474" y="356" class="t-note">只读、可执行 · 机器指令（多进程可共享）</text>
  </g>
</svg>
</figure>

平时容易记混的三个细节：

1. **局部 `const` 变量不等于放在常量区**：`const` 是编译期只读约束，不会改变对象的存储期。函数内的普通 `const` 局部变量默认仍在栈上（或被编译器直接替换为常量值），字符串字面量与静态存储期的只读常量通常才位于 `.rodata`。
2. **`.data` 与 `.bss` 的差别**：两者都属于全局 / 静态区，生命周期相同。`.data` 存放显式初始化为非零值的全局或静态变量，占用可执行文件磁盘体积；`.bss` 存放未初始化或初始化为 `0` 的全局或静态变量，可执行文件中只记录大小，加载时由系统清零。
3. **“堆”与“自由存储区”的关系**：C++ 标准语境中 `new` / `delete` 对应自由存储区（Free Store），`malloc` / `free` 对应堆（Heap）。主流实现的默认 `operator new` 底层通常调用 `malloc`，日常多合称为堆区，但重载 `operator new` 后两者并不强制等价。

> [!NOTE]
> C++ 标准本身只规定对象的存储期（自动、动态、静态、线程局部），并未强制规定上述分段名称与地址增长方向；上表对应的是主流操作系统和 ELF 可执行格式下的常见实现模型。

### 3. 动态链接库的装载过程

以 Linux ELF 动态链接库（`.so`）为例，程序启动时装载依赖库大致分为四个阶段：

{{< steps >}}
{{< step number="1" title="加载程序与动态链接器" >}}
内核将可执行文件与动态链接器（`ld-linux`）一并载入进程虚拟地址空间。
{{< /step >}}
{{< step number="2" title="递归解析依赖库" >}}
动态链接器按依赖关系递归查找所需的 `.so` 文件。
{{< /step >}}
{{< step number="3" title="通过 `mmap` 映射各段" >}}
将各 `.so` 的代码段、只读段和数据段分别映射到进程共享库区。
{{< /step >}}
{{< step number="4" title="符号重定位并移交控制权" >}}
完成必要的符号重定位后，将控制权交给程序入口开始执行。
{{< /step >}}
{{< /steps >}}

装载过程中涉及的关键机制对照：

| 机制 / 结构                                   | 作用                                                                | 关键细节                                                                                       |
| :-------------------------------------------- | :------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------- |
| **代码段与只读段映射**（`.text` / `.rodata`） | 通过 `mmap` 以只读共享方式映射到进程共享库区                        | 多个进程加载同一个 `.so` 时**共享同一份物理页**，节省物理内存                                  |
| **数据段映射**（`.data` / `.bss`）            | 通过 `mmap` 以私有写时复制（COW）方式映射                           | 各进程初始共享只读物理页，某进程写入全局变量时再触发缺页复制独立副本，互不干扰                 |
| **PIC**（地址无关代码）                       | 使同一份代码段映射到不同进程的任意虚拟地址时，无需改写机器指令本身  | 访问外部符号时借助相对寻址（如 x86-64 的 RIP 相对寻址）间接查表                                |
| **GOT**（全局偏移表）                         | 位于进程私有数据段，存放外部变量和外部函数的真实运行期地址          | 每个进程维护各自的 GOT，避免为重定位去修改共享代码段                                           |
| **PLT**（过程链接表）与延迟绑定               | 位于代码段的跳板代码，配合 GOT 按需解析外部函数地址（Lazy Binding） | 首次调用某库函数时经 PLT 进入动态链接器解析真实地址并回填 GOT，后续调用直接经 GOT 跳转目标函数 |

> [!NOTE]
> 除了启动时由动态链接器自动装载，程序也可以在运行期调用 `dlopen`、`dlsym`、`dlclose` 手动按需加载和卸载 `.so`；底层同样通过 `mmap` 映射并完成符号解析。

---

## 三、 栈、堆对比与函数调用压栈

### 1. 堆与栈的核心区别速查表

| 比较维度         | 栈（Stack）                                      | 堆（Heap）                                                         |
| :--------------- | :----------------------------------------------- | :----------------------------------------------------------------- |
| **管理方式**     | 编译器自动分配与释放，随作用域和函数调用进出栈   | 由程序通过 `new` / `delete`、`malloc` / `free` 或智能指针手动管理  |
| **空间大小**     | 较小（如 Linux 常见默认 8 MB，可配置）           | 较大，主要受进程虚拟地址空间与系统可用内存限制                     |
| **分配效率**     | 极快，通常只需移动栈顶指针 `rsp`                 | 较慢，需查找空闲链表、维护块元数据，不足时还要触发系统调用         |
| **增长方向**     | x86-64 等常见架构向**低地址**增长                | 常见 `brk` 实现向**高地址**增长（大块分配走 `mmap` 映射区）        |
| **内存碎片**     | 严格后进先出，不产生外部碎片                     | 频繁分配释放不同大小内存块易产生外部碎片                           |
| **线程归属**     | **每个线程私有**独立调用栈，天然无竞争           | **同一进程内所有线程共享**，并发分配由分配器加锁或分区域协调       |
| **分配失败表现** | 触发栈溢出（Stack Overflow），通常引发段错误终止 | `malloc` 返回空指针（C 中 `NULL` / C++ 中等价 `nullptr`），普通 `new` 抛出 `std::bad_alloc` |

### 2. 函数调用时的压栈与栈帧布局

以常见 x86-64 向下增长的调用栈为例，发起函数调用并建立栈帧时，栈内存从高地址到低地址依次压入如下内容：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 326" role="img" aria-label="x86-64 函数调用压栈顺序与栈帧 rbp、rsp 指针位置示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sf4 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sf4 .t-head { font-size: 14px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sf4 .t-sub  { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sf4 .t-b    { font-size: 12.5px; font-weight: 600; fill: #2563eb; }
    .sf4 .t-g    { font-size: 12.5px; font-weight: 600; fill: #059669; }
    .sf4 .t-a    { font-size: 12.5px; font-weight: 600; fill: #d97706; }
    .sf4 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.6; }
    .sf4 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.6; }
    .sf4 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sf4 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .sf4 .c-idle   { fill: rgba(var(--color-neutral-300), 0.3); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .sf4 .line-n   { stroke: rgb(var(--color-neutral-400)); stroke-width: 1.5; fill: none; }
    .sf4 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .sf4 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .sf4 .line-a   { stroke: #d97706; stroke-width: 1.5; stroke-dasharray: 5 3; fill: none; }
    html.dark .sf4 .t-head { fill: rgb(var(--color-neutral-100)); }
    html.dark .sf4 .t-sub  { fill: rgb(var(--color-neutral-400)); }
    html.dark .sf4 .t-b    { fill: #60a5fa; }
    html.dark .sf4 .t-g    { fill: #34d399; }
    html.dark .sf4 .t-a    { fill: #fbbf24; }
    html.dark .sf4 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sf4 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sf4 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sf4 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sf4 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .sf4 .line-n   { stroke: rgb(var(--color-neutral-500)); }
    html.dark .sf4 .line-b   { stroke: #60a5fa; }
    html.dark .sf4 .line-g   { stroke: #34d399; }
    html.dark .sf4 .line-a   { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="sf4-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="sf4-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="sf4-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
  </defs>
  <g class="sf4">
    <text x="64" y="42" text-anchor="middle" class="t-head">高地址</text>
    <text x="64" y="59" text-anchor="middle" class="t-sub">先压入</text>
    <line x1="106" y1="34" x2="106" y2="296" class="line-n" marker-end="url(#sf4-arr-n)"/>
    <text x="64" y="284" text-anchor="middle" class="t-head">低地址</text>
    <text x="64" y="301" text-anchor="middle" class="t-sub">压栈方向 ↓</text>
    <rect x="124" y="24" width="340" height="50" rx="4" class="c-violet"/>
    <text x="294" y="46" text-anchor="middle" class="t-head">超出寄存器的溢出参数（从右向左）</text>
    <text x="294" y="64" text-anchor="middle" class="t-sub">64 位优先用寄存器传参，超出部分才压栈</text>
    <rect x="124" y="74" width="340" height="50" rx="4" class="c-amber"/>
    <text x="294" y="96" text-anchor="middle" class="t-head">返回地址（Return Address）</text>
    <text x="294" y="114" text-anchor="middle" class="t-sub">执行 call 指令时由 CPU 自动压栈</text>
    <rect x="124" y="124" width="340" height="50" rx="4" class="c-blue"/>
    <text x="294" y="146" text-anchor="middle" class="t-head">调用者旧栈底 rbp</text>
    <text x="294" y="164" text-anchor="middle" class="t-sub">被调函数序言压栈保存，返回前弹出恢复</text>
    <rect x="124" y="174" width="340" height="70" rx="4" class="c-green"/>
    <text x="294" y="204" text-anchor="middle" class="t-head">局部变量与需保存的寄存器</text>
    <text x="294" y="224" text-anchor="middle" class="t-sub">调小 rsp 预留当前函数的局部栈空间</text>
    <rect x="124" y="244" width="340" height="56" rx="4" class="c-idle"/>
    <text x="294" y="277" text-anchor="middle" class="t-sub">未使用的空闲栈空间（后续调用继续向下增长 ↓）</text>
    <path d="M472,26 C482,26 482,70 490,74 C482,78 482,122 472,122" class="line-a"/>
    <rect x="506" y="48" width="290" height="52" rx="8" class="c-amber"/>
    <text x="651" y="71" text-anchor="middle" class="t-a">调用者压入区域</text>
    <text x="651" y="89" text-anchor="middle" class="t-sub">传参 + call 自动保存返回地址</text>
    <line x1="538" y1="149" x2="470" y2="149" class="line-b" marker-end="url(#sf4-arr-b)"/>
    <rect x="538" y="124" width="258" height="50" rx="8" class="c-blue"/>
    <text x="667" y="146" text-anchor="middle" class="t-b">rbp（当前栈帧底指针）</text>
    <text x="667" y="164" text-anchor="middle" class="t-sub">指向旧 rbp 所在位置，便于寻址</text>
    <line x1="538" y1="242" x2="470" y2="242" class="line-g" marker-end="url(#sf4-arr-g)"/>
    <rect x="538" y="216" width="258" height="50" rx="8" class="c-green"/>
    <text x="667" y="238" text-anchor="middle" class="t-g">rsp（当前栈顶指针）</text>
    <text x="667" y="256" text-anchor="middle" class="t-sub">指向当前栈帧最低地址边界</text>
  </g>
</svg>
</figure>

一次完整调用与返回的栈帧变化步骤：

{{< steps >}}
{{< step number="1" title="调用前准备" >}}
调用者按约定传递参数（64 位优先装入寄存器，超出部分压栈），执行 `call` 指令将下一条指令地址（返回地址）压栈并跳转到被调函数。
{{< /step >}}
{{< step number="2" title="进入函数（建立栈帧）" >}}
被调函数将调用者的旧 `rbp` 压栈保存，把当前 `rsp` 赋给 `rbp` 作为新栈底，随后调小 `rsp` 为局部变量和需要保存的寄存器预留空间。
{{< /step >}}
{{< step number="3" title="函数返回（销毁栈帧）" >}}
将返回值放入约定寄存器（如 `rax`），恢复 `rsp` 释放局部空间，弹出恢复调用者旧 `rbp`，执行 `ret` 弹出返回地址跳回调用点。
{{< /step >}}
{{< /steps >}}

> [!NOTE]
> **传参方式与调用约定有关**：32 位 x86（`cdecl`）下所有参数按从右向左顺序压栈；64 位 Linux（x86-64 System V ABI）优先通过寄存器传递前 6 个整型或指针参数（`rdi`、`rsi`、`rdx`、`rcx`、`r8`、`r9`）和前 8 个浮点参数，超出部分才压栈（Windows x64 为前 4 个寄存器）。开启编译器优化后，部分函数还会省略帧指针 `rbp` 或直接内联，不一定存在完整的标准栈帧。

---

## 四、 `malloc` 底层原理与 `brk` / `mmap` 机制

### 1. 两层架构与 `brk` / `mmap` 对比

`malloc` 不是操作系统内核的系统调用，而是 C 标准库的用户态内存分配器（Linux 下常见实现为 glibc 的 `ptmalloc2`）。它采用两层架构：先在用户态维护自己的内存池供高频复用，池内空闲内存不足时，再通过 `brk` 或 `mmap` 向内核批量申请虚拟内存。

| 比较维度               | `brk`（`sbrk`）                                                                     | `mmap`（匿名映射）                                                       |
| :--------------------- | :---------------------------------------------------------------------------------- | :----------------------------------------------------------------------- |
| **分配位置**           | 移动堆顶指针，在堆区向高地址线性扩展                                                | 在堆与栈之间的文件映射区（`mmap` 区）单独映射一段匿名虚拟内存            |
| **默认适用规模**       | 小块内存（glibc 初始默认 **< 128 KB**）                                             | 大块内存（glibc 初始默认 **≥ 128 KB**）                                  |
| **物理页分配**         | 仅扩展虚拟地址边界；首次读映射到共享只读零页，首次写入触发 COW 分配可写物理页 | 仅建立虚拟映射；首次读映射到共享只读零页，首次写入触发 COW 分配可写物理页 |
| **释放（`free`）行为** | 先归还用户态内存池复用；仅当堆顶存在大片连续空闲达到收缩阈值时，才调 `brk` 缩回系统 | 直接调用 `munmap` 将虚拟内存与物理页归还操作系统                         |
| **碎片与开销**         | 系统调用次数少、复用快，但高地址块未释放时会挡住堆顶收缩，易产生碎片                | 释放彻底、不易造成堆碎片，但每次分配和释放都涉及系统调用和缺页，开销较高 |

> [!NOTE]
> `128 KB` 是 glibc `ptmalloc2` 的初始默认阈值（`M_MMAP_THRESHOLD`）。实际运行中，glibc 会根据释放的大块内存尺寸动态调高该阈值（64 位 Linux 下默认上限通常为 32 MB），以减少频繁 `mmap` / `munmap` 带来的系统调用和缺页开销。

### 2. `ptmalloc` 分配查找路径（1 KB vs 1 MB）

glibc `ptmalloc2` 把管理的每块内存封装为 **Chunk**，在返回给用户的可用空间之前附带头部元数据（记录块大小与前块在用标志位），因此单次申请的实际内存占用略大于请求字节数。调用 `malloc(size)` 时的逐级查找与回退路径如下：

{{< mermaid >}}
flowchart TB
    Req(["调用 malloc(size)"]) --> Big{"size >= mmap 阈值？<br>（初始默认 128 KB）"}
    Big -->|是（如 malloc 1 MB）| Mmap["直接调 mmap 申请独立匿名页<br>free 时 munmap 立即归还 OS"]
    Big -->|否（如 malloc 1 KB）| Tcache["1. 查线程私有 tcache（无锁，glibc 2.26+）"]
    Tcache -->|未命中| Fast["2. 查 fastbins / small bins / unsorted bin / large bins"]
    Fast -->|未命中| Top{"top chunk（堆顶剩余）<br>空间是否足够？"}
    Top -->|足够| Split["从 top chunk 切分返回"]
    Top -->|不足| Brk["调 brk 扩展堆顶后再切分<br>free 后先回空闲链表复用"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Req,Big,Top hw
    class Tcache,Fast,Split idx
    class Mmap,Brk ok
{{< /mermaid >}}

### 3. `ptmalloc` 空闲链表分级速查

释放回内存池的空闲 Chunk 按大小与用途挂入分级链表：

| 层级 / 结构                     | 作用与特点                                                                                       |
| :------------------------------ | :----------------------------------------------------------------------------------------------- |
| **`tcache`**（glibc 2.26 起）   | 每个线程私有的小块本地缓存，访问无需加锁，分配与释放优先级最高                                   |
| **`fastbins`**                  | 存放极小空闲块，单链表组织，释放时不急于合并以换取更快的再次分配                                 |
| **`unsorted bin`**              | 刚释放的较大块或拆分剩余块先暂存于此，供下次分配尝试复用，未命中再归类进对应 bin                 |
| **`small bins` / `large bins`** | 分别按固定大小或大小区间维护空闲块，释放时支持与物理相邻的空闲块合并（Coalescing）以减少外部碎片 |
| **`top chunk`**（堆顶剩余块）   | 所有空闲链表均未命中时从堆顶切分；堆顶空间仍不足时再调用 `brk` 向内核扩展                        |

如果希望在实机上亲眼观测进程到底触发了 `brk` 还是 `mmap` 系统调用，可以直接配合 `strace -e trace=brk,mmap,munmap ./app` 验证：

{{< article link="/posts/linux-cmd-strace/" showSummary=true >}}

---

## 五、 `new` / `delete` 与 `malloc` / `free`

### 1. `new` 的分配位置与失败判断

在 C++ 标准语境下，`new` 从 **自由存储区（Free Store）** 分配内存。主流实现的默认全局 `operator new` 底层通常直接调用 `malloc`（落在堆区）；但如果重载了 `operator new` 或使用定位 `new`（placement new），对象也可以构造在栈区、静态缓冲区或自定义内存池上。

不同分配方式在失败时的行为与判断方式：

| 分配方式                 | 分配失败时的行为                                                                                                                               | 如何判断是否申请成功                                                      |
| :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ |
| **普通 `new`**           | 先循环调用已通过 `std::set_new_handler` 注册的处理函数；若未注册或仍无法腾出足够内存，最终抛出 `std::bad_alloc` 异常（**不会返回 `nullptr`**） | 用 `try-catch` 捕获 `std::bad_alloc`；对普通 `new` 的返回指针判空没有效果 |
| **`new (std::nothrow)`** | 不抛异常，失败时返回 `nullptr`                                                                                                                 | 直接判断返回指针是否为 `nullptr`                                          |
| **`malloc`**             | 不抛异常，失败时返回空指针（C 中 `NULL` / C++ 中等价 `nullptr`）                                                                               | 直接判断返回指针是否为空指针                                              |

### 2. `new` / `delete` 与 `malloc` / `free` 核心区别速查表

| 比较维度       | `new` / `delete`                                                      | `malloc` / `free`                                               |
| :------------- | :-------------------------------------------------------------------- | :-------------------------------------------------------------- |
| **语言属性**   | C++ 内置运算符（底层调用可重载的 `operator new` / `operator delete`） | C 标准库函数（位于 `<cstdlib>`）                                |
| **构造与析构** | `new` 分配后**自动调用构造函数**；`delete` 释放前**自动调用析构函数** | 只管原始字节分配与释放，**不调用**构造或析构函数                |
| **返回值类型** | 直接返回具体类型的指针，类型安全，无需强转                            | 返回 `void*`，在 C++ 中必须显式转换为目标指针类型               |
| **大小计算**   | 编译器按类型自动计算所需字节数                                        | 需手动计算并传入字节数（如 `sizeof(T) * n`）                    |
| **失败表现**   | 默认抛出 `std::bad_alloc`（`nothrow` 版本返回 `nullptr`）             | 返回空指针（`NULL` / C++ 等价 `nullptr`）                       |
| **是否可重载** | 可以重载 `operator new` / `operator delete` 自定义分配策略            | 标准库函数，不能按 C++ 运算符方式重载                           |
| **扩容能力**   | 不支持直接扩容（需重新分配再迁移，或改用 `std::vector`）              | 可用 `realloc` 尝试原地扩展或搬迁内存（仅适用于平凡可拷贝数据） |
| **释放空指针** | `delete nullptr` 与 `delete[] nullptr` 均为安全无操作                 | `free(nullptr)` 为安全无操作                                    |
| **配对要求**   | `new` 配 `delete`，`new[]` 配 `delete[]`，不可与 `free` 混用          | `malloc` / `calloc` / `realloc` 配 `free`，不可与 `delete` 混用 |

### 3. `delete` 实现原理与 `delete` / `delete[]` 的区别

**`delete` 的两步执行原理**：指针非空时，第一步调用目标对象的**析构函数**清理对象持有的资源，第二步调用 `operator delete`（默认实现底层调用 `free`）归还原始内存。

| 操作             | 适用配对        | 执行过程                                                                                           |
| :--------------- | :-------------- | :------------------------------------------------------------------------------------------------- |
| **`delete p`**   | 配对 `new T`    | 调用 1 次 `p` 指向对象的析构函数，再把 `p` 交给 `operator delete` 释放内存                         |
| **`delete[] p`** | 配对 `new T[N]` | 读取数组元素个数 `N`，按**逆序**逐个调用 `N` 次析构函数，再把整块内存交回 `operator delete[]` 释放 |

> [!WARNING]
> **为什么不能混用 `new[]` 与 `delete`**：对于带有非平凡析构函数（如自定义析构或含 `std::string` 成员）的类数组，主流编译器执行 `new T[N]` 时，通常会在返回给用户的首地址**之前**额外多分配一小段头部空间（常见 8 字节，称为 array cookie）保存元素个数 `N`。`delete[]` 会向前读取 `N`、逆序析构全部 `N` 个对象，再把指针回退到真实起始地址交给底层释放；若误用 `delete`，不仅会漏掉后面 `N - 1` 个对象的析构导致资源泄漏，还会把**偏移后的错误地址**传给底层 `free`，直接触发堆损坏或崩溃。即便对 `int` 等内置类型因未存头部而未立刻崩溃，C++ 标准也将任何不配对的混用一律规定为**未定义行为（UB）**。

---

## 六、 内存对齐

### 1. 结构体与类成员对齐规则速查表

| 规则项               | 核心规则                                                           | 说明与影响                                                                                                                     |
| :------------------- | :----------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| **基本类型自然对齐** | 常见平台下基本类型的默认对齐值（`alignof(T)`）通常等于 `sizeof(T)` | 如常见 64 位 LP64 平台下：`char` 1 字节、`short` 2 字节、`int` 4 字节、`double` 与指针 8 字节，具体以编译器 `alignof` 结果为准 |
| **有效对齐值**       | 成员实际对齐值 = `min(成员自身对齐值, 指定对齐系数)`               | 未显式指定系数时按成员自身对齐值处理；`#pragma pack(n)` 可调小该上限                                                           |
| **成员偏移规则**     | 成员相对结构体首地址的偏移量必须是其有效对齐值的整数倍             | 不满足时，编译器在前一个成员后插入填充字节（Padding）                                                                          |
| **嵌套结构体成员**   | 嵌套成员的对齐值等于其内部所有成员的最大对齐值（递归展开）         | **不是**直接按该嵌套结构体的 `sizeof` 对齐                                                                                     |
| **整体大小规则**     | 结构体总大小（`sizeof`）必须是整体对齐值的整数倍                   | 整体对齐值 = `min(所有成员最大对齐值, 指定对齐系数)`；不满足时在末尾补齐填充字节，保证对象数组中每个元素都满足对齐要求         |

### 2. 相关关键字与特殊情形对照

| 语法 / 情形                          | 作用与规则                                                     | 注意点                                                                                                                                             |
| :----------------------------------- | :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alignof(T)`（C++11）                | 编译期查询类型 `T` 的对齐要求                                  | 返回 `std::size_t`，必为 2 的非负整数次幂                                                                                                          |
| `alignas(N)` / `alignas(T)`（C++11） | 为类型或变量指定对齐值（如按 64 字节缓存行对齐）               | `N` 须为 2 的非负整数次幂（或 0）；**只能放宽（增大），不能缩小**，指定小于默认对齐的非零值会编译报错                                               |
| `#pragma pack(n)`                    | 设置结构体成员对齐上限（常见于协议报文、硬件寄存器等紧凑布局） | 非标准扩展但主流编译器普遍支持；**只能收紧（减小），不能增大**；缩小对齐会牺牲部分访存性能                                                         |
| **空类 / 空结构体**                  | 独立对象的 `sizeof` 通常为 **1 字节**（对齐值 1）              | 用于保证不同独立对象拥有唯一地址；作为基类时可触发空基类优化（EBO）不占空间，C++20 的 `[[no_unique_address]]` 在支持的编译器下也可让空成员省去占位 |
| **静态成员与普通成员函数**           | **不计入**对象 `sizeof`                                        | 静态成员位于全局 / 静态区，普通成员函数位于代码区；但含虚函数的类会至少多出一个虚表指针（多继承场景可能存在多个，64 位下单个通常占 8 字节）        |

### 3. 成员重排减少 Padding 图解与编译期验证

同样的三个成员（两个 `char` + 一个 `int`），仅调整声明顺序就会在常见 64 位平台上产生 12 字节与 8 字节的明显差别[^1]：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 326" role="img" aria-label="结构体成员声明顺序对内存对齐与 Padding 影响的字节偏移对比图：Bad 占 12 字节含 6 字节填充，重排后 Good 仅占 8 字节" xmlns="http://www.w3.org/2000/svg">
  <style>
    .vm5 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .vm5 .t-title { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .vm5 .t-code  { font-size: 12.5px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: rgb(var(--color-neutral-800)); }
    .vm5 .t-lbl   { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .vm5 .t-sub   { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .vm5 .t-r     { font-size: 12.5px; font-weight: 700; fill: #dc2626; }
    .vm5 .t-g     { font-size: 12.5px; font-weight: 700; fill: #059669; }
    .vm5 .c-blue  { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .vm5 .c-green { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .vm5 .c-idle  { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .vm5 .c-red   { fill: rgba(239, 68, 68, 0.13); stroke: #dc2626; stroke-width: 1.4; }
    html.dark .vm5 .t-title { fill: rgb(var(--color-neutral-100)); }
    html.dark .vm5 .t-code  { fill: rgb(var(--color-neutral-100)); }
    html.dark .vm5 .t-lbl   { fill: rgb(var(--color-neutral-100)); }
    html.dark .vm5 .t-sub   { fill: rgb(var(--color-neutral-400)); }
    html.dark .vm5 .t-r     { fill: #f87171; }
    html.dark .vm5 .t-g     { fill: #34d399; }
    html.dark .vm5 .c-blue  { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .vm5 .c-green { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .vm5 .c-idle  { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .vm5 .c-red   { fill: rgba(239, 68, 68, 0.22); stroke: #f87171; }
  </style>
  <g class="vm5">
    <text x="410" y="26" text-anchor="middle" class="t-title">结构体成员声明顺序与 Padding 字节布局对比（alignof = 4）</text>
    <text x="24" y="60" class="t-code">struct Bad { char a; int b; char c; };</text>
    <text x="792" y="60" text-anchor="end" class="t-r">sizeof = 12 B（含 6 B Padding）</text>
    <text x="56" y="84" text-anchor="middle" class="t-sub">+0</text>
    <text x="184" y="84" text-anchor="middle" class="t-sub">+1 .. +3</text>
    <text x="408" y="84" text-anchor="middle" class="t-sub">+4 .. +7</text>
    <text x="568" y="84" text-anchor="middle" class="t-sub">+8</text>
    <text x="696" y="84" text-anchor="middle" class="t-sub">+9 .. +11</text>
    <rect x="24" y="94" width="64" height="62" rx="4" class="c-blue"/>
    <text x="56" y="121" text-anchor="middle" class="t-lbl">a</text>
    <text x="56" y="141" text-anchor="middle" class="t-sub">char</text>
    <rect x="88" y="94" width="192" height="62" rx="4" class="c-idle"/>
    <text x="184" y="121" text-anchor="middle" class="t-lbl">Padding（3 B）</text>
    <text x="184" y="141" text-anchor="middle" class="t-sub">将 int b 推至偏移 4</text>
    <rect x="280" y="94" width="256" height="62" rx="4" class="c-green"/>
    <text x="408" y="121" text-anchor="middle" class="t-lbl">int b（4 B）</text>
    <text x="408" y="141" text-anchor="middle" class="t-sub">偏移 4，满足 4 字节对齐</text>
    <rect x="536" y="94" width="64" height="62" rx="4" class="c-blue"/>
    <text x="568" y="121" text-anchor="middle" class="t-lbl">c</text>
    <text x="568" y="141" text-anchor="middle" class="t-sub">char</text>
    <rect x="600" y="94" width="192" height="62" rx="4" class="c-idle"/>
    <text x="696" y="121" text-anchor="middle" class="t-lbl">尾部 Padding（3 B）</text>
    <text x="696" y="141" text-anchor="middle" class="t-sub">总长凑足 4 的倍数</text>
    <text x="24" y="204" class="t-code">struct Good { int b; char a; char c; };</text>
    <text x="536" y="204" text-anchor="end" class="t-g">sizeof = 8 B（仅 2 B Padding）</text>
    <text x="152" y="228" text-anchor="middle" class="t-sub">+0 .. +3</text>
    <text x="312" y="228" text-anchor="middle" class="t-sub">+4</text>
    <text x="376" y="228" text-anchor="middle" class="t-sub">+5</text>
    <text x="472" y="228" text-anchor="middle" class="t-sub">+6 .. +7</text>
    <rect x="24" y="238" width="256" height="62" rx="4" class="c-green"/>
    <text x="152" y="265" text-anchor="middle" class="t-lbl">int b（4 B）</text>
    <text x="152" y="285" text-anchor="middle" class="t-sub">偏移 0，零前置填充</text>
    <rect x="280" y="238" width="64" height="62" rx="4" class="c-blue"/>
    <text x="312" y="265" text-anchor="middle" class="t-lbl">a</text>
    <text x="312" y="285" text-anchor="middle" class="t-sub">char</text>
    <rect x="344" y="238" width="64" height="62" rx="4" class="c-blue"/>
    <text x="376" y="265" text-anchor="middle" class="t-lbl">c</text>
    <text x="376" y="285" text-anchor="middle" class="t-sub">char</text>
    <rect x="408" y="238" width="128" height="62" rx="4" class="c-idle"/>
    <text x="472" y="265" text-anchor="middle" class="t-lbl">尾部 Padding</text>
    <text x="472" y="285" text-anchor="middle" class="t-sub">2 B 凑足 8 B</text>
    <rect x="560" y="238" width="232" height="62" rx="8" class="c-green"/>
    <text x="676" y="265" text-anchor="middle" class="t-g">单对象省 4 B（缩小 33%）</text>
    <text x="676" y="286" text-anchor="middle" class="t-sub">密集数组更省内存与缓存行</text>
  </g>
</svg>
</figure>

{{< tabs >}}
{{< tab label="默认对齐 vs 成员重排" >}}
```cpp
#include <cstddef>

struct Bad  { char a; int b; char c; };
struct Good { int b; char a; char c; };

static_assert(sizeof(Bad) == 12 && offsetof(Bad, b) == 4 && offsetof(Bad, c) == 8);
static_assert(sizeof(Good) == 8 && offsetof(Good, a) == 4 && offsetof(Good, c) == 5);
```
{{< /tab >}}
{{< tab label="#pragma pack(1) 与 alignas(64)" >}}
```cpp
#include <cstddef>

#pragma pack(push, 1)
struct PackedHeader { char a; int b; char c; }; // 紧凑布局用于协议报文
#pragma pack(pop)

struct alignas(64) CacheLineCounter {           // 按 64 B 缓存行对齐，避免伪共享
    long long count = 0;
};

static_assert(sizeof(PackedHeader) == 6 && alignof(PackedHeader) == 1);
static_assert(sizeof(CacheLineCounter) == 64 && alignof(CacheLineCounter) == 64);
```
{{< /tab >}}
{{< /tabs >}}

> [!TIP]
> **为什么要做内存对齐**：CPU 通常按字长或总线宽度对齐读取内存，未对齐访问可能被拆成多次访存并拼接，部分硬件架构甚至直接触发异常；原子操作与 SIMD 指令也常依赖严格对齐。按“大成员在前、小成员集中”的顺序声明字段，既能维持自然对齐性能，又能显著减少 Padding 浪费。

[^1]: 结构体成员对齐的精确字节数取决于目标平台 ABI（如 x86-64 LP64 与 Windows LLP64 下 `long` 宽度不同），实际工程中若协议结构依赖固定字节偏移，应使用 `static_assert(sizeof(...))` 与 `offsetof(...)` 在编译期锁定。
