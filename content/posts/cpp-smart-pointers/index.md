---
title: "C++ 智能指针专题"
date: 2026-11-28
lastmod: 2026-12-07
description: "持续整理的 C++ 智能指针笔记，涵盖常用智能指针的所有权与拷贝移动语义、make_shared 内存释放联动，以及 enable_shared_from_this 的底层原理与常见误用。"
summary: "C++ 智能指针专题笔记，整理 unique_ptr、shared_ptr、weak_ptr 的核心区别、拷贝与移动支持情况、make_shared 与 weak_ptr 的内存释放联动，以及 enable_shared_from_this 与 shared_from_this() 的实现原理和避坑要点，后续按学习进度持续补充。"
tags: ["cpp", "cpp11", "智能指针", "RAII", "内存管理"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 2
slug: "cpp-smart-pointers"
draft: false
showTableOfContents: true
showZenMode: true
---

本文专门用来整理学习过程中记录的 C++ 智能指针笔记，后续会按主题陆续补充。

---

## 一、 三种常用智能指针

C++ 中常用的智能指针有三种：`std::unique_ptr`、`std::shared_ptr` 和 `std::weak_ptr`。

### 1. 核心区别速查表

| 智能指针          | 所有权与引用关系                                                  | 生命周期与释放机制                                                   | 常见用途                              |
| :---------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------- | :------------------------------------ |
| `std::unique_ptr` | **独占所有权**，同一时间只能有一个指针指向同一对象或数组          | 超出作用域或被显式释放时，自动删除所管理的对象或数组                 | 管理动态分配的单个对象或数组          |
| `std::shared_ptr` | **共享所有权**，允许多个指针指向并共享访问同一对象                | 通过引用计数管理，仅当最后一个指针超出作用域或被显式释放时删除资源   | 多个位置共享同一资源的所有权          |
| `std::weak_ptr`   | **弱引用**，可指向由 `std::shared_ptr` 管理的对象，不增加引用计数 | 不控制对象释放，访问对象时通过 `lock()` 获取有效的 `std::shared_ptr` | 解决 `std::shared_ptr` 的循环引用问题 |

### 2. 拷贝与移动操作支持情况

| 智能指针          | 拷贝构造函数          | 拷贝赋值运算符                           | 移动构造函数                             | 移动赋值运算符                                  |
| :---------------- | :-------------------- | :--------------------------------------- | :--------------------------------------- | :---------------------------------------------- |
| `std::unique_ptr` | **`delete`**          | **`delete`**                             | 支持（转移所有权，原指针置空）           | 支持（释放旧资源并接管所有权，原指针置空）      |
| `std::shared_ptr` | 支持（强引用计数 +1） | 支持（旧对象计数 -1，新对象计数 +1）     | 支持（转移所有权，计数不变，原指针置空） | 支持（旧对象计数 -1，接管新所有权，原指针置空） |
| `std::weak_ptr`   | 支持（弱引用计数 +1） | 支持（旧控制块计数 -1，新控制块计数 +1） | 支持（C++14 起，转移弱引用，原指针置空） | 支持（C++14 起，旧控制块计数 -1，原指针置空）   |

> [!TIP]
> 三种智能指针中，只有 `std::unique_ptr` 将拷贝构造函数和拷贝赋值运算符显式声明为 `= delete`，以保证独占所有权；转移 `std::unique_ptr` 的所有权必须使用移动语义（如 `std::move`）。`std::shared_ptr` 和 `std::weak_ptr` 的移动操作只转移已有所有权，不会增加目标对象的引用计数（`std::weak_ptr` 的移动构造与移动赋值从 C++14 起加入标准，C++11 下会回退到拷贝）。

### 3. `std::make_shared` 与 `std::weak_ptr` 的内存释放联动

> [!NOTE]
> 使用 `std::make_shared` 创建对象时，对象和控制块位于同一块内存中。强引用归零时对象会立刻析构，但整块内存要等到最后一个 `std::weak_ptr` 也释放后，才会真正归还给操作系统。

---

## 二、 `std::enable_shared_from_this` 与 `shared_from_this()`

### 1. 直接用 `this` 构造 `shared_ptr` 的问题

对象由 `std::shared_ptr` 托管时，成员函数有时需要把指向自身的 `std::shared_ptr` 传出去（例如交给异步回调或定时器），让对象在回调执行前保持存活。

这种场景下不能直接构造 `std::shared_ptr<T>(this)`。新创建的智能指针不知道外部已经为对象建过控制块 A，会另行分配一份独立的控制块 B，并把 B 的强引用计数也设为 1。两份控制块各自计数、互不知晓，先后归零时会把同一个对象析构并释放两次，引发 Double Free。

### 2. `shared_from_this()` 的底层实现

让类 `T` 公有继承 `std::enable_shared_from_this<T>` 后，成员函数就能通过 `shared_from_this()` 安全拿到共享同一控制块的 `std::shared_ptr<T>`：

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
    <text x="110" y="124" text-anchor="middle" class="t-sub">make_shared 创建</text>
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
    <text x="517" y="124" text-anchor="middle" class="t-sub">① make_shared 创建</text>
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

### 3. 常见误用与工程防呆

`shared_from_this()` 正常工作的前提，是对象内部的 `weak_this_` 已经由外部 `std::shared_ptr` 绑定到控制块。以下三种误用都会导致绑定没有发生，C++17 起标准保证调用时抛出 `std::bad_weak_ptr` 异常（C++11/14 下属未定义行为，主流标准库实现通常同样抛该异常）：

| 误用场景 | 底层原因 | 规避方式 |
| :-- | :-- | :-- |
| **在构造函数中调用** | 对象尚未构造完成，外部 `std::shared_ptr` 还没来得及把控制块绑给 `weak_this_`，此时 `weak_this_` 仍为空 | 把需要 `shared_from_this()` 的操作（如注册回调、挂定时器）移到构造完成后的初始化函数中 |
| **栈对象或裸 `new` 对象调用** | 对象从未交给外部 `std::shared_ptr` 托管，`weak_this_` 始终为空 | 确保该类对象始终由 `std::make_shared` 或返回 `std::shared_ptr` 的工厂函数创建 |
| **非 `public` 继承** | `private` 或 `protected` 继承会让类外无法将派生类指针转为 `std::enable_shared_from_this<T>*`，编译可通过，但绑定步骤被跳过 | 必须显式使用 `public` 继承 `std::enable_shared_from_this<T>` |

> [!TIP]
> **工程防呆：私有构造 + 工厂函数 + 两阶段初始化**
> 需要调用 `shared_from_this()` 的类，常把构造函数设为 `private`（或用私有令牌参数限制外部直接构造），对外只提供一个返回 `std::shared_ptr<T>` 的静态工厂函数。先在工厂函数里创建由 `shared_ptr` 托管的对象，等控制块绑定到 `weak_this_` 后，再调用单独的初始化函数注册回调或挂定时器。这样既能在编译期杜绝栈对象和裸 `new` 对象误用，也能防止在构造阶段过早调用 `shared_from_this()`。
