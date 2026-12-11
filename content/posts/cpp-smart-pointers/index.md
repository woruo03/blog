---
title: "C++ 智能指针专题"
date: 2026-11-28
lastmod: 2026-12-10
description: "C++ 智能指针笔记，涵盖 unique_ptr/shared_ptr/weak_ptr 的所有权与拷贝移动语义、make_shared 联合内存布局与两阶段释放、enable_shared_from_this 底层原理与可编译工厂示例，以及线程安全与自定义删除器辨析。"
summary: "C++ 智能指针专题笔记：整理三种智能指针的所有权与拷贝移动规则、用双图对比 make_shared 联合内存布局与 shared_ptr(this) 双控制块陷阱，并附 enable_shared_from_this 两阶段初始化代码与线程安全 FAQ。"
tags: ["cpp", "cpp11", "智能指针", "RAII", "内存管理"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 2
slug: "cpp-smart-pointers"
draft: false
showTableOfContents: true
showZenMode: true
---

本篇整理 C++ 三种标准智能指针的所有权模型、拷贝与移动语义、`std::make_shared` 的单块联合内存布局，以及 `std::enable_shared_from_this` 的底层原理与工程防呆写法，涵盖 {{< badge >}}C++11{{< /badge >}} {{< badge >}}C++14{{< /badge >}} {{< badge >}}C++17{{< /badge >}} {{< badge >}}C++20{{< /badge >}} 演进细节。

---

## 一、 三种常用智能指针

按资源所有权划分，标准库提供三种智能指针：独占所有权的 `std::unique_ptr`、共享所有权的 `std::shared_ptr` 和非拥有观察者 `std::weak_ptr`。

### 1. 核心区别速查表

| 智能指针          | 所有权与引用关系                                                  | 生命周期与释放机制                                                   | 常见用途与数组支持                                                     |
| :---------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| `std::unique_ptr` | **独占所有权**，同一时间只能有一个指针指向同一对象或数组          | 超出作用域或被显式释放时，自动删除所管理的对象或数组                 | 默认首选；原生支持 `unique_ptr<T[]>`（`make_unique` 自 C++14 引入）    |
| `std::shared_ptr` | **共享所有权**，允许多个指针指向并共享访问同一对象                | 通过控制块强引用计数管理，仅当最后一个共享指针销毁或重置时析构对象   | 多处共享同一资源；`shared_ptr<T[]>` 自 C++17、`make_shared<T[]>(N)` 自 C++20 支持 |
| `std::weak_ptr`   | **弱引用**，观察由 `std::shared_ptr` 管理的对象，不增加强引用计数 | 不控制对象析构，访问对象前通过 `lock()` 原子提升为有效 `shared_ptr`  | 打破 `shared_ptr` 循环引用、缓存与回调防悬空                           |

### 2. 拷贝与移动操作支持情况

| 智能指针          | 拷贝构造函数          | 拷贝赋值运算符                             | 移动构造函数                             | 移动赋值运算符                                    |
| :---------------- | :-------------------- | :----------------------------------------- | :--------------------------------------- | :------------------------------------------------ |
| `std::unique_ptr` | **`delete`**          | **`delete`**                               | 支持（转移所有权，原指针置空）           | 支持（释放旧资源并接管所有权，原指针置空）        |
| `std::shared_ptr` | 支持（强引用计数 +1） | 支持（旧对象强计数 -1，新对象强计数 +1）   | 支持（转移所有权，计数不变，原指针置空） | 支持（旧对象强计数 -1，接管新所有权，原指针置空） |
| `std::weak_ptr`   | 支持（弱引用计数 +1） | 支持（旧弱引用计数 -1，新弱引用计数 +1）   | 支持（C++14 起，转移弱引用，原指针置空） | 支持（C++14 起，旧弱引用计数 -1，原指针置空）     |

> [!TIP]
> 三种智能指针中，只有 `std::unique_ptr` 将拷贝构造和拷贝赋值显式声明为 `= delete`；转移其所有权必须使用 `std::move`。`std::shared_ptr` 与 `std::weak_ptr` 的移动操作只转移已有的所有权或弱引用观察关系，不会额外递增目标控制块的引用计数（`std::weak_ptr` 的移动操作自 C++14 起加入标准，C++11 下会回退到拷贝）。

### 3. `std::make_shared` 与 `std::weak_ptr` 的内存释放联动

构造 `std::shared_ptr` 有两种常见方式：`std::shared_ptr<T>(new T(...))` 与 `std::make_shared<T>(...)`。两者的底层堆布局差异，直接决定了存在长寿命 `std::weak_ptr` 时的内存释放时机[^1]：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 358" role="img" aria-label="shared_ptr(new T) 分离双块堆分配与 make_shared 单块联合内存布局及强弱引用计数两阶段释放对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sp2 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sp2 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sp2 .t-head-b { font-size: 13.5px; font-weight: 700; fill: #2563eb; }
    .sp2 .t-head-g { font-size: 13.5px; font-weight: 700; fill: #059669; }
    .sp2 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sp2 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sp2 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sp2 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sp2 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sp2 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sp2 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .sp2 .c-red    { fill: rgba(239, 68, 68, 0.13); stroke: #dc2626; stroke-width: 1.5; }
    html.dark .sp2 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sp2 .t-head-b { fill: #60a5fa; }
    html.dark .sp2 .t-head-g { fill: #34d399; }
    html.dark .sp2 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .sp2 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .sp2 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sp2 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sp2 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sp2 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sp2 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sp2 .c-red    { fill: rgba(239, 68, 68, 0.22); stroke: #f87171; }
  </style>
  <g class="sp2">
    <text x="410" y="26" text-anchor="middle" class="t-title">shared_ptr(new T) 双块分配 vs make_shared 单块联合布局与释放时机</text>
    <rect x="16" y="46" width="380" height="296" rx="10" class="c-panel"/>
    <text x="206" y="70" text-anchor="middle" class="t-head-b">shared_ptr&lt;T&gt;(new T)：两次独立堆分配</text>
    <rect x="34" y="88" width="160" height="84" rx="8" class="c-blue"/>
    <text x="114" y="114" text-anchor="middle" class="t-lbl">堆块 1：对象 T</text>
    <text x="114" y="136" text-anchor="middle" class="t-sub">强计数归 0 时</text>
    <text x="114" y="156" text-anchor="middle" class="t-sub">立即析构并释放</text>
    <rect x="218" y="88" width="160" height="84" rx="8" class="c-violet"/>
    <text x="298" y="114" text-anchor="middle" class="t-lbl">堆块 2：控制块</text>
    <text x="298" y="136" text-anchor="middle" class="t-sub">强计数 + 弱计数</text>
    <text x="298" y="156" text-anchor="middle" class="t-sub">弱计数归 0 才释放</text>
    <rect x="34" y="190" width="344" height="60" rx="6" class="c-green"/>
    <text x="206" y="214" text-anchor="middle" class="t-lbl">强计数 → 0（仍有 weak_ptr 存活）</text>
    <text x="206" y="236" text-anchor="middle" class="t-sub">对象 T 内存立即归还分配器，仅留极小控制块</text>
    <rect x="34" y="264" width="344" height="60" rx="6" class="c-amber"/>
    <text x="206" y="288" text-anchor="middle" class="t-lbl">适用：需自定义删除器 / 大对象配长寿命 weak_ptr</text>
    <text x="206" y="310" text-anchor="middle" class="t-sub">代价：2 次分配，缓存局部性略逊于单块布局</text>
    <rect x="424" y="46" width="380" height="296" rx="10" class="c-panel"/>
    <text x="614" y="70" text-anchor="middle" class="t-head-g">std::make_shared&lt;T&gt;()：单块联合分配</text>
    <rect x="442" y="88" width="344" height="84" rx="8" class="c-green"/>
    <rect x="452" y="100" width="156" height="60" rx="5" class="c-violet"/>
    <text x="530" y="125" text-anchor="middle" class="t-lbl">控制块区域</text>
    <text x="530" y="146" text-anchor="middle" class="t-sub">强计数 + 弱计数</text>
    <rect x="616" y="100" width="160" height="60" rx="5" class="c-blue"/>
    <text x="696" y="125" text-anchor="middle" class="t-lbl">对象 T 原位存储</text>
    <text x="696" y="146" text-anchor="middle" class="t-sub">同属一块连续堆内存</text>
    <rect x="442" y="190" width="344" height="60" rx="6" class="c-amber"/>
    <text x="614" y="214" text-anchor="middle" class="t-lbl">强计数 → 0（仍有 weak_ptr 存活）</text>
    <text x="614" y="236" text-anchor="middle" class="t-sub">仅调用 ~T() 析构对象，整块内存暂无法释放</text>
    <rect x="442" y="264" width="344" height="60" rx="6" class="c-red"/>
    <text x="614" y="288" text-anchor="middle" class="t-lbl">最后一个 weak_ptr 销毁 → 整块归还分配器</text>
    <text x="614" y="310" text-anchor="middle" class="t-sub">注意：大对象配长寿命 weak_ptr 会延迟释放内存</text>
  </g>
</svg>
</figure>

> [!NOTE]
> 使用 `std::make_shared` 创建对象时，对象和控制块位于同一块连续堆内存中。强引用归零时对象会立刻调用析构函数，但整块内存必须等到最后一个 `std::weak_ptr` 也销毁后，才会真正释放并归还给用户态内存分配器（如 `ptmalloc`，不一定立刻缩回操作系统）。

---

## 二、 `std::enable_shared_from_this` 与 `shared_from_this()`

### 1. 直接用 `this` 构造 `shared_ptr` 的问题

对象由 `std::shared_ptr` 托管时，成员函数有时需要把指向自身的 `std::shared_ptr` 传出去（例如交给异步回调或定时器），让对象在回调执行前保持存活。

这种场景下不能直接构造 `std::shared_ptr<T>(this)`。新创建的智能指针不知道外部已经为对象建过控制块 A，会另行分配一份独立的控制块 B，并把 B 的强引用计数也设为 1。两份控制块各自计数、互不知晓，先后归零时会把同一个对象析构并释放两次，引发 Double Free（若外部用的是 `make_shared` 联合单块，控制块 B 执行 `delete this` 甚至会把联合块内的偏移指针传给 `free`，直接触发非法指针堆破坏）。

### 2. `shared_from_this()` 与 `weak_from_this()` 的底层实现

让类 `T` 公有继承 `std::enable_shared_from_this<T>` 后，成员函数就能通过 `shared_from_this()`（或 C++17 新增的 `weak_from_this()`，用于只弱引用自身且不抛异常）安全复用唯一控制块 A：

1. **内置隐藏弱引用**：对象内部会自动多出一个隐藏成员 `std::weak_ptr<T> weak_this_`。因为它是弱引用，既不增加强引用计数，也不会造成对象自我循环引用。
2. **首次托管时自动绑定**：外部第一次用 `std::make_shared<T>(...)` 或 `std::shared_ptr<T>(new T(...))` 创建对象时，`shared_ptr` 构造函数会通过模板检测识别出 `T` 公有继承了 `std::enable_shared_from_this<T>`，并把唯一的控制块 A 绑定到 `weak_this_` 上。
3. **调用时复用控制块 A**：之后在成员函数里调用 `shared_from_this()`，底层执行的是 `return std::shared_ptr<T>(weak_this_)`，直接复用原有的控制块 A，把同一份强引用计数安全地加 1（注意：这里不是返回空指针的 `weak_this_.lock()`，而是用 `weak_this_` 构造 `shared_ptr`，因此在未绑定时才会抛出 `std::bad_weak_ptr`）。

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 426" role="img" aria-label="直接用 shared_ptr(this) 产生双控制块导致 Double Free 与 enable_shared_from_this 复用唯一控制块 A 对比图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .sft1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .sft1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .sft1 .t-head-r { font-size: 13.5px; font-weight: 700; fill: #dc2626; }
    .sft1 .t-head-g { font-size: 13.5px; font-weight: 700; fill: #059669; }
    .sft1 .t-lbl    { font-size: 13px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .sft1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .sft1 .t-b      { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .sft1 .t-g      { font-size: 12px; font-weight: 600; fill: #059669; }
    .sft1 .t-v      { font-size: 12px; font-weight: 600; fill: #7c3aed; }
    .sft1 .t-r      { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .sft1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .sft1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .sft1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .sft1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .sft1 .c-red    { fill: rgba(239, 68, 68, 0.13); stroke: #dc2626; stroke-width: 1.5; }
    .sft1 .c-amber  { fill: rgba(245, 158, 11, 0.15); stroke: #d97706; stroke-width: 1.6; }
    .sft1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .sft1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .sft1 .line-v   { stroke: #7c3aed; stroke-width: 1.8; stroke-dasharray: 5 4; fill: none; }
    .sft1 .line-r   { stroke: #dc2626; stroke-width: 1.8; fill: none; }
    html.dark .sft1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .sft1 .t-head-r { fill: #f87171; }
    html.dark .sft1 .t-head-g { fill: #34d399; }
    html.dark .sft1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .sft1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .sft1 .t-b      { fill: #60a5fa; }
    html.dark .sft1 .t-g      { fill: #34d399; }
    html.dark .sft1 .t-v      { fill: #a78bfa; }
    html.dark .sft1 .t-r      { fill: #f87171; }
    html.dark .sft1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .sft1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .sft1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .sft1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .sft1 .c-red    { fill: rgba(239, 68, 68, 0.22); stroke: #f87171; }
    html.dark .sft1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .sft1 .line-b   { stroke: #60a5fa; }
    html.dark .sft1 .line-g   { stroke: #34d399; }
    html.dark .sft1 .line-v   { stroke: #a78bfa; }
    html.dark .sft1 .line-r   { stroke: #f87171; }
  </style>
  <defs>
    <marker id="sft1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="sft1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="sft1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="sft1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
  </defs>
  <g class="sft1">
    <text x="410" y="26" text-anchor="middle" class="t-title">直接 shared_ptr(this) 双控制块陷阱 vs enable_shared_from_this 复用控制块</text>
    <rect x="16" y="46" width="380" height="366" rx="10" class="c-panel"/>
    <text x="206" y="71" text-anchor="middle" class="t-head-r">直接 shared_ptr(this)：双控制块（错误）</text>
    <rect x="32" y="86" width="156" height="50" rx="6" class="c-blue"/>
    <text x="110" y="106" text-anchor="middle" class="t-lbl">外部 sp1</text>
    <text x="110" y="124" text-anchor="middle" class="t-sub">shared_ptr(new T)</text>
    <rect x="224" y="86" width="156" height="50" rx="6" class="c-red"/>
    <text x="302" y="106" text-anchor="middle" class="t-lbl">成员内 sp2</text>
    <text x="302" y="124" text-anchor="middle" class="t-sub">shared_ptr(this)</text>
    <line x1="110" y1="136" x2="110" y2="168" class="line-b" marker-end="url(#sft1-arr-b)"/>
    <line x1="302" y1="136" x2="302" y2="168" class="line-r" marker-end="url(#sft1-arr-r)"/>
    <rect x="32" y="172" width="156" height="62" rx="6" class="c-blue"/>
    <text x="110" y="191" text-anchor="middle" class="t-lbl">控制块 A</text>
    <text x="110" y="209" text-anchor="middle" class="t-b">强计数 = 1</text>
    <text x="110" y="225" text-anchor="middle" class="t-sub">归零时 delete #1</text>
    <rect x="224" y="172" width="156" height="62" rx="6" class="c-red"/>
    <text x="302" y="191" text-anchor="middle" class="t-lbl">控制块 B（重复）</text>
    <text x="302" y="209" text-anchor="middle" class="t-r">强计数 = 1</text>
    <text x="302" y="225" text-anchor="middle" class="t-sub">归零时 delete #2</text>
    <line x1="110" y1="234" x2="152" y2="276" class="line-b" marker-end="url(#sft1-arr-b)"/>
    <text x="116" y="262" text-anchor="end" class="t-b">托管对象</text>
    <line x1="302" y1="234" x2="260" y2="276" class="line-r" marker-end="url(#sft1-arr-r)"/>
    <text x="296" y="262" text-anchor="start" class="t-r">托管同一对象</text>
    <rect x="32" y="280" width="348" height="66" rx="8" class="c-amber"/>
    <text x="206" y="307" text-anchor="middle" class="t-lbl">堆对象 T</text>
    <text x="206" y="329" text-anchor="middle" class="t-sub">同一个对象被两份控制块分别管理</text>
    <rect x="32" y="362" width="348" height="36" rx="6" class="c-red"/>
    <text x="206" y="385" text-anchor="middle" class="t-lbl">两份计数各自归零 → 析构两次（Double Free）</text>
    <rect x="424" y="46" width="380" height="366" rx="10" class="c-panel"/>
    <text x="614" y="71" text-anchor="middle" class="t-head-g">enable_shared_from_this：复用控制块 A</text>
    <rect x="440" y="86" width="154" height="50" rx="6" class="c-blue"/>
    <text x="517" y="106" text-anchor="middle" class="t-lbl">外部 sp1</text>
    <text x="517" y="124" text-anchor="middle" class="t-sub">① shared_ptr(new T)</text>
    <rect x="620" y="86" width="168" height="50" rx="6" class="c-green"/>
    <text x="704" y="106" text-anchor="middle" class="t-lbl">成员内 sp2</text>
    <text x="704" y="124" text-anchor="middle" class="t-sub">③ shared_from_this()</text>
    <line x1="517" y1="136" x2="517" y2="168" class="line-b" marker-end="url(#sft1-arr-b)"/>
    <line x1="704" y1="136" x2="704" y2="168" class="line-g" marker-end="url(#sft1-arr-g)"/>
    <text x="694" y="158" text-anchor="end" class="t-g">shared_ptr(weak_this_)</text>
    <rect x="440" y="172" width="348" height="62" rx="6" class="c-green"/>
    <text x="614" y="191" text-anchor="middle" class="t-lbl">唯一控制块 A</text>
    <text x="614" y="209" text-anchor="middle" class="t-g">强计数：1 → 2（同块安全 +1）</text>
    <text x="614" y="225" text-anchor="middle" class="t-sub">弱计数记录对象内部 weak_this_ 引用</text>
    <line x1="496" y1="234" x2="496" y2="276" class="line-g" marker-end="url(#sft1-arr-g)"/>
    <text x="506" y="261" text-anchor="start" class="t-g">托管对象</text>
    <rect x="440" y="280" width="348" height="66" rx="8" class="c-amber"/>
    <text x="456" y="300" text-anchor="start" class="t-lbl">堆对象 T</text>
    <rect x="454" y="310" width="320" height="28" rx="5" class="c-violet"/>
    <text x="614" y="328" text-anchor="middle" class="t-v">隐藏成员 weak_this_（指向控制块 A）</text>
    <line x1="736" y1="310" x2="736" y2="238" class="line-v" marker-end="url(#sft1-arr-v)"/>
    <text x="726" y="261" text-anchor="end" class="t-v">② 构造时绑定控制块 A</text>
    <rect x="440" y="362" width="348" height="36" rx="6" class="c-green"/>
    <text x="614" y="385" text-anchor="middle" class="t-lbl">复用唯一控制块 A → 计数归零时仅析构一次</text>
  </g>
</svg>
</figure>

### 3. 常见误用与工程防呆代码

`shared_from_this()` 正常工作的前提，是对象内部的 `weak_this_` 已经由外部 `std::shared_ptr` 绑定到控制块。以下三种误用都会导致绑定没有发生，C++17 起标准保证调用时抛出 `std::bad_weak_ptr` 异常（C++11/14 下属未定义行为，主流标准库实现通常同样抛该异常）：

| 误用场景 | 底层原因 | 规避方式 |
| :-- | :-- | :-- |
| **在构造函数中调用** | 对象尚未构造完成，外部 `std::shared_ptr` 还没来得及把控制块绑给 `weak_this_`，此时 `weak_this_` 仍为空 | 把需要 `shared_from_this()` 的操作（如注册回调、挂定时器）移到构造完成后的初始化函数中 |
| **栈对象或裸 `new` 对象调用** | 对象从未交给外部 `std::shared_ptr` 托管，`weak_this_` 始终为空 | 确保该类对象始终由 `std::make_shared` 或返回 `std::shared_ptr` 的工厂函数创建 |
| **非 `public` 继承** | `private` 或 `protected` 继承会让类外无法将派生类指针转为 `std::enable_shared_from_this<T>*`，编译可通过，但绑定步骤被跳过 | 必须显式使用 `public` 继承 `std::enable_shared_from_this<T>` |

下面对比误用触发 `std::bad_weak_ptr` 的反例，以及工程上推荐的 **私有令牌构造 + 静态工厂 + 两阶段初始化** 正例（含 C++17 `weak_from_this()`）：

{{< tabs >}}
{{< tab label="正例：工厂函数 + 两阶段初始化 + weak_from_this" >}}
```cpp
#include <functional>
#include <iostream>
#include <memory>

class Session : public std::enable_shared_from_this<Session> {
    struct PrivateTag {}; // 防止外部直接栈构造或裸 new，同时允许 make_shared 调用

public:
    explicit Session(PrivateTag, int id) : id_(id) {}

    static std::shared_ptr<Session> create(int id) {
        auto sp = std::make_shared<Session>(PrivateTag{}, id);
        sp->init(); // 此时控制块已绑定到 weak_this_，可以安全调用 shared_from_this()
        return sp;
    }

    std::function<void()> make_weak_callback() {
        // C++17 weak_from_this()：回调中不延长对象寿命，执行前先 lock() 检查存活
        auto wp = weak_from_this();
        return [wp]() {
            if (auto self = wp.lock()) {
                std::cout << "Session " << self->id_ << " alive\n";
            } else {
                std::cout << "Session already destroyed\n";
            }
        };
    }

private:
    void init() {
        auto self = shared_from_this();
        std::cout << "Init Session " << self->id_
                  << ", use_count=" << self.use_count() << '\n';
    }

    int id_;
};

int main() {
    std::function<void()> cb;
    {
        auto s = Session::create(42);
        cb = s->make_weak_callback();
        cb(); // 输出：Session 42 alive
    }
    cb();     // 输出：Session already destroyed
}
```
{{< /tab >}}
{{< tab label="反例：栈对象或构造函数内调用触发 bad_weak_ptr" >}}
```cpp
#include <iostream>
#include <memory>

struct BadSession : public std::enable_shared_from_this<BadSession> {
    void register_self() {
        auto self = shared_from_this(); // 未被外部 shared_ptr 托管，C++17 起必抛 std::bad_weak_ptr
        (void)self;
    }
};

int main() {
    BadSession stack_obj; // ❌ 栈对象没有绑定控制块
    try {
        stack_obj.register_self();
    } catch (const std::bad_weak_ptr& e) {
        std::cout << "caught: " << e.what() << '\n';
    }
}
```
{{< /tab >}}
{{< /tabs >}}

---

## 三、 高频辨析问答

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="std::shared_ptr 是线程安全的吗？" open="true" >}}
**只保证控制块引用计数的增减是原子线程安全的，不保证同一份 `shared_ptr` 实例的并发读写安全，也不保证所指对象本身的线程安全。**

- **安全**：多个线程各自持有指向同一对象的**不同 `shared_ptr` 副本**，同时拷贝、析构或读对象（前提是对象本身只读或内部加锁）。
- **不安全（数据竞争）**：多个线程同时对**同一个 `shared_ptr` 对象**一读一写（例如一个线程 `sp.reset(...)`，另一个线程拷贝 `sp`），因为改写内部的原始指针与控制块指针两步并非原子操作，需外部加锁或使用 C++20 `std::atomic<std::shared_ptr<T>>`。
{{< /accordionItem >}}
{{< accordionItem title="为什么自定义删除器会影响 unique_ptr 的 sizeof，却不影响 shared_ptr？" >}}
- **`std::unique_ptr<T, Deleter>`** 把删除器类型直接写进模板参数里，作为成员存放在指针对象内部。若传入无状态函数对象（如空结构体或无捕获 Lambda），编译器可借空基类优化（EBO）把 `sizeof` 保持在 1 个指针大小（8 字节）；若传入函数指针（如 `decltype(&fclose)`），`sizeof` 会翻倍成 16 字节。
- **`std::shared_ptr<T>`** 把删除器做类型擦除（Type Erasure）后存进了堆上的**控制块**里，因此无论删除器是什么类型，`shared_ptr` 自身始终只占 2 个指针大小（对象指针 + 控制块指针，64 位下固定 16 字节），但代价是控制块必须动态分配。
{{< /accordionItem >}}
{{< /accordion >}}

关于 `ptmalloc` 用户态内存池与操作系统页表回收的区别，可进一步查看同专栏的底层内存管理笔记：

{{< article link="/posts/cpp-memory-management/" showSummary=true >}}

[^1]: 上述双块分配对比以 `std::shared_ptr<T>(new T)` 与 `std::make_shared<T>` 的典型实现为基准；`std::allocate_shared` 同样采用单块联合分配，并允许传入自定义分配器。
