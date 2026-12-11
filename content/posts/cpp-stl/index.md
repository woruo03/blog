---
title: "C++ STL 专题"
date: 2026-11-28
lastmod: 2026-12-10
description: "C++ STL 常用容器速查与底层机制笔记，涵盖容器选型与复杂度、迭代器与指针/引用失效规则、deque 与 unordered_map 底层内存结构、遍历中安全删除元素以及 vector 扩容调优。"
summary: "C++ STL 专题笔记：梳理常用容器底层结构与选型路径、区分迭代器与指针/引用的失效边界、对比遍历安全删除（含 C++20 std::erase_if）以及 vector 扩容与内存回收细节。"
tags: ["cpp", "STL", "容器", "迭代器失效"]
categories: ["学习笔记"]
series: ["cpp-notes"]
series_order: 1
slug: "cpp-stl"
draft: false
showTableOfContents: true
showZenMode: true
---

本篇整理日常最常用的 C++ STL 序列容器与关联容器：从容器选型、底层结构、迭代器与指针/引用失效边界，到遍历中安全删除和 `std::vector` 扩容细节，覆盖 {{< badge >}}C++11{{< /badge >}} 至 {{< badge >}}C++20{{< /badge >}} 常用接口。

---

## 一、 常用容器的迭代器与指针失效规则

不同容器在插入或删除元素时，“迭代器”和“指针 / 引用”的失效边界并不一致，混在一起最容易记错。下表按容器与底层结构分开对照[^1]：

### 1. 失效规则总表

| 容器                                             | 底层结构           | 操作                                      | 迭代器是否失效                        | 指针 / 引用是否失效                    |
| :----------------------------------------------- | :----------------- | :---------------------------------------- | :------------------------------------ | :------------------------------------- |
| `vector`                                         | 整块连续内存       | 插入（触发扩容）                          | **全部失效**                          | **全部失效**                           |
| `vector`                                         | 整块连续内存       | 插入（未扩容）                            | 插入点及之后失效（含 `end()`）        | 插入点及之后失效                       |
| `vector`                                         | 整块连续内存       | 删除（`erase` / `pop_back`）              | 删除点及之后失效（含 `end()`）        | 删除点及之后失效                       |
| `string`                                         | 连续字符缓冲（含 SSO） | 任意非 `const` 修改（`push_back`/`insert`/`erase` 等） | **标准规定均可能全部失效**            | **标准规定均可能全部失效**             |
| `deque`                                          | 分段小块 + 目录表  | 首尾插入                                  | **全部失效**                          | **不失效**（老块没搬家）               |
| `deque`                                          | 分段小块 + 目录表  | 头部删除（`pop_front`，非空）             | 仅被删元素失效（`end()` 仍有效）      | 仅被删元素失效，其余有效               |
| `deque`                                          | 分段小块 + 目录表  | 尾部删除（`pop_back`）                    | 仅被删元素和 `end()` 失效，其余有效   | 仅被删元素失效，其余有效               |
| `deque`                                          | 分段小块 + 目录表  | 中间插入或删除                            | **全部失效**                          | **全部失效**                           |
| `list`                                           | 双向链表（独立节点） | 插入 / `splice`                         | 全部有效                              | 全部有效                               |
| `forward_list`                                   | 单向链表（独立节点） | `insert_after` / `splice_after`         | 全部有效                              | 全部有效                               |
| `list` / `forward_list`                          | 链表（独立节点）   | 删除                                      | 仅被删元素失效                        | 仅被删元素失效                         |
| `set` / `map`（含 `multi`）                      | 红黑树（独立节点） | 插入                                      | 全部有效                              | 全部有效                               |
| `set` / `map`（含 `multi`）                      | 红黑树（独立节点） | 删除 / `extract`（C++17）                 | 仅被删 / 提取元素失效                 | 删除失效；`extract` 节点指针/引用仍有效 |
| `unordered_set` / `unordered_map`（含 `multi`）  | 哈希表（拉链法）   | 插入（未 rehash）                         | 全部有效                              | 全部有效                               |
| `unordered_set` / `unordered_map`（含 `multi`）  | 哈希表（拉链法）   | 插入（触发 rehash）                       | **全部失效**                          | **不失效**（节点没搬家，只是换了桶）   |
| `unordered_set` / `unordered_map`（含 `multi`）  | 哈希表（拉链法）   | 删除 / `extract`（C++17）                 | 仅被删 / 提取元素失效（`erase` 不 rehash） | 删除失效；`extract` 节点指针/引用仍有效 |

> [!NOTE]
> `std::array` 大小在编译期固定、不支持增删（也没有 `clear()`），不存在上述失效问题；上述动态容器调用 `clear()` 后，指向元素的迭代器、指针和引用全部失效。

### 2. 按底层结构理解为什么“迭代器失效但指针仍有效”

记失效规则时不必死背，只要看底层有没有“外层目录表”就能直接推出来：

<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 356" role="img" aria-label="deque 分段定长块与中控表扩容，以及 unordered_map 桶数组 rehash 时节点原地不动但迭代器全部失效的对比示意图" xmlns="http://www.w3.org/2000/svg">
  <style>
    .stl1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .stl1 .t-title  { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .stl1 .t-head-b { font-size: 13.5px; font-weight: 700; fill: #2563eb; }
    .stl1 .t-head-v { font-size: 13.5px; font-weight: 700; fill: #7c3aed; }
    .stl1 .t-lbl    { font-size: 12.5px; font-weight: 600; fill: rgb(var(--color-neutral-800)); }
    .stl1 .t-sub    { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .stl1 .c-panel  { fill: rgba(var(--color-neutral-200), 0.25); stroke: rgb(var(--color-neutral-300)); stroke-width: 1.2; }
    .stl1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .stl1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .stl1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.5; }
    .stl1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .stl1 .line-a   { stroke: #d97706; stroke-width: 1.6; fill: none; }
    html.dark .stl1 .t-title  { fill: rgb(var(--color-neutral-100)); }
    html.dark .stl1 .t-head-b { fill: #60a5fa; }
    html.dark .stl1 .t-head-v { fill: #a78bfa; }
    html.dark .stl1 .t-lbl    { fill: rgb(var(--color-neutral-100)); }
    html.dark .stl1 .t-sub    { fill: rgb(var(--color-neutral-400)); }
    html.dark .stl1 .c-panel  { fill: rgba(var(--color-neutral-800), 0.35); stroke: rgb(var(--color-neutral-700)); }
    html.dark .stl1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .stl1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .stl1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .stl1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .stl1 .line-a   { stroke: #fbbf24; }
  </style>
  <defs>
    <marker id="stl1-arr-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#f59e0b"/></marker>
  </defs>
  <g class="stl1">
    <text x="410" y="26" text-anchor="middle" class="t-title">为什么 deque 首尾插入与 unordered_map rehash 会让迭代器失效而指针仍有效</text>
    <rect x="16" y="44" width="384" height="298" rx="10" class="c-panel"/>
    <text x="208" y="68" text-anchor="middle" class="t-head-b">deque：分段定长块 + 中控目录表</text>
    <rect x="32" y="84" width="352" height="62" rx="6" class="c-amber"/>
    <text x="208" y="108" text-anchor="middle" class="t-lbl">中控数组（指针数组，扩容时整表搬迁）</text>
    <text x="208" y="129" text-anchor="middle" class="t-sub">[ 块0* ]  [ 块1* ]  [ 块2* ]  →  迁至新中控表</text>
    <line x1="85" y1="146" x2="85" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <line x1="208" y1="146" x2="208" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <line x1="331" y1="146" x2="331" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <rect x="32" y="182" width="106" height="58" rx="6" class="c-blue"/>
    <text x="85" y="206" text-anchor="middle" class="t-lbl">块 0（原址）</text>
    <text x="85" y="226" text-anchor="middle" class="t-sub">元素原地不动</text>
    <rect x="155" y="182" width="106" height="58" rx="6" class="c-blue"/>
    <text x="208" y="206" text-anchor="middle" class="t-lbl">块 1（原址）</text>
    <text x="208" y="226" text-anchor="middle" class="t-sub">元素原地不动</text>
    <rect x="278" y="182" width="106" height="58" rx="6" class="c-green"/>
    <text x="331" y="206" text-anchor="middle" class="t-lbl">新块 2（尾插）</text>
    <text x="331" y="226" text-anchor="middle" class="t-sub">仅新增一块</text>
    <rect x="32" y="256" width="352" height="70" rx="6" class="c-green"/>
    <text x="208" y="282" text-anchor="middle" class="t-lbl">迭代器存了中控表指针 → 全部失效</text>
    <text x="208" y="305" text-anchor="middle" class="t-sub">旧块地址未变 → 元素指针 / 引用依然有效</text>
    <rect x="420" y="44" width="384" height="298" rx="10" class="c-panel"/>
    <text x="612" y="68" text-anchor="middle" class="t-head-v">unordered_map：桶数组 + 独立堆节点</text>
    <rect x="436" y="84" width="352" height="62" rx="6" class="c-amber"/>
    <text x="612" y="108" text-anchor="middle" class="t-lbl">桶数组（触发 rehash 时按新容量重建）</text>
    <text x="612" y="129" text-anchor="middle" class="t-sub">原桶 0..3  →  新桶 0..7（按新模重挂链表）</text>
    <line x1="489" y1="146" x2="489" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <line x1="612" y1="146" x2="612" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <line x1="735" y1="146" x2="735" y2="178" class="line-a" marker-end="url(#stl1-arr-a)"/>
    <rect x="436" y="182" width="106" height="58" rx="6" class="c-violet"/>
    <text x="489" y="206" text-anchor="middle" class="t-lbl">Node A</text>
    <text x="489" y="226" text-anchor="middle" class="t-sub">堆址 0x1020</text>
    <rect x="559" y="182" width="106" height="58" rx="6" class="c-violet"/>
    <text x="612" y="206" text-anchor="middle" class="t-lbl">Node B</text>
    <text x="612" y="226" text-anchor="middle" class="t-sub">堆址 0x1080</text>
    <rect x="682" y="182" width="106" height="58" rx="6" class="c-violet"/>
    <text x="735" y="206" text-anchor="middle" class="t-lbl">Node C</text>
    <text x="735" y="226" text-anchor="middle" class="t-sub">堆址 0x10e0</text>
    <rect x="436" y="256" width="352" height="70" rx="6" class="c-green"/>
    <text x="612" y="282" text-anchor="middle" class="t-lbl">桶归属与链序变化 → 遍历迭代器全部失效</text>
    <text x="612" y="305" text-anchor="middle" class="t-sub">堆节点原地不动只改链 → 指针 / 引用依然有效</text>
  </g>
</svg>
</figure>

1. **整块连续内存（`vector`）**：扩容会整块搬迁，所有迭代器、指针和引用一起失效；未扩容时，从变动位置起及其之后的元素失效。
2. **纯独立节点（`list`、`forward_list`、`set`、`map`）**：节点各自独立分配，插入不影响已有节点，删除只让被删那一个节点失效。
3. **带外层目录表（`deque` 首尾插入、`unordered_*` 触发 rehash）**：外层目录重建会让迭代器全部失效，但元素本身没有搬家，指向元素的指针和引用仍然有效。

> [!TIP]
> 容易记反的一点：`deque` 头部删除（`pop_front`，且删后不为空）连 `end()` 都不会失效，尾部删除才让 `end()` 失效；只有首尾插入才会导致全部迭代器失效。

---

## 二、 容器选型决策与时间复杂度

多数场景下优先用 `std::vector`（连续内存、缓存局部性最好，小规模下遍历甚至快过哈希表与红黑树），确有特定访问模式再切换到其他容器：

{{< mermaid >}}
flowchart TB
    Start(["需要存放一组元素"]) --> KeyVal{"需要按 Key 快速查找？"}
    KeyVal -->|是| Ordered{"需要按 Key 有序遍历<br>或范围查询 lower_bound？"}
    Ordered -->|是| Tree["std::map / std::set<br>红黑树，查询与增删 O(log n)"]
    Ordered -->|否| Hash["std::unordered_map / unordered_set<br>哈希表，均摊 O(1)（注意 reserve 防 rehash）"]
    KeyVal -->|否，序列存储| Fixed{"元素个数在编译期固定？"}
    Fixed -->|是| Arr["std::array<br>栈上定长，零堆分配"]
    Fixed -->|否| Ends{"高频在头部插入 / 删除？"}
    Ends -->|是| Deque["std::deque<br>首尾增删均摊 O(1)，支持随机访问"]
    Ends -->|否| Mid{"高频在已知迭代器处中间增删<br>且要求指针 / 迭代器绝对稳定？"}
    Mid -->|是| List["std::list / std::forward_list<br>节点增删 O(1)，但不支持随机访问"]
    Mid -->|否| Vec["默认首选 std::vector<br>连续内存，缓存友好，尾插均摊 O(1)"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    class Start,KeyVal,Ordered,Fixed,Ends,Mid hw
    class Tree,Hash,Arr,Deque,List idx
    class Vec ok
{{< /mermaid >}}

---

## 三、 遍历中安全删除元素

边遍历边删元素是 STL 中最容易踩到迭代器失效（未定义行为）的写法。按项目使用的 C++ 标准选择对应范式：

{{< tabs >}}
{{< tab label="C++20 推荐：std::erase_if" >}}
C++20 为所有标准序列和关联容器提供了统一的非成员函数 `std::erase` / `std::erase_if`，免去了手写循环和 erase-remove 惯用法：

```cpp
#include <iostream>
#include <map>
#include <vector>

int main() {
    std::vector<int> nums{1, 2, 3, 4, 5, 6};
    std::erase_if(nums, [](int x) { return x % 2 == 0; }); // 结果：1 3 5

    std::map<int, const char*> m{{1, "ok"}, {2, "drop"}, {3, "ok"}};
    std::erase_if(m, [](const auto& kv) { return kv.first % 2 == 0; });

    std::cout << nums.size() << ", " << m.size() << '\n'; // 输出：3, 2
}
```
{{< /tab >}}
{{< tab label="C++11/17：接收 erase 返回值 / erase-remove" >}}
从 C++11 起，所有容器的 `erase(it)` 均返回指向**下一个有效元素**的迭代器；但对 `vector` 频繁在中间调用 `erase` 会导致 `O(n²)` 搬移，应优先用 `erase-remove` 一次搬移完成：

```cpp
#include <algorithm>
#include <map>
#include <vector>

int main() {
    // 1. vector / deque / string：erase-remove 惯用法，O(n) 完成删除
    std::vector<int> nums{1, 2, 3, 4, 5, 6};
    nums.erase(
        std::remove_if(nums.begin(), nums.end(), [](int x) { return x % 2 == 0; }),
        nums.end()
    );

    // 2. map / set / unordered_* / list：用 it = c.erase(it) 推进迭代器
    std::map<int, const char*> m{{1, "ok"}, {2, "drop"}, {3, "ok"}};
    for (auto it = m.begin(); it != m.end(); ) {
        if (it->first % 2 == 0) {
            it = m.erase(it); // 必须接住返回值，不能在 for 头部 ++it
        } else {
            ++it;
        }
    }
    return (nums.size() == 3 && m.size() == 2) ? 0 : 1;
}
```
{{< /tab >}}
{{< tab label="反例：删后直接 ++it（未定义行为）" >}}
```cpp
// ❌ 错误写法：erase(it) 执行后 it 已失效，紧接着 ++it 属于未定义行为（UB）
for (auto it = m.begin(); it != m.end(); ++it) {
    if (it->first % 2 == 0) {
        m.erase(it);
    }
}
```
{{< /tab >}}
{{< /tabs >}}

---

## 四、 `vector` 扩容与常见问答

{{< accordion mode="collapse" separated="true" >}}
{{< accordionItem title="clear() 会释放 vector 占用的堆内存吗？如何真正缩容？" open="true" >}}
不会。`v.clear()` 只会析构全部元素并把 `size()` 归零，但 `capacity()` 保持不变（底层缓冲区留待下次复用）。如果确定需要释放多余容量：

- C++11 起调用 `v.shrink_to_fit()`（非强制请求，主流标准库 `libstdc++`/`libc++` 通常会重新分配并释放多余容量）；
- 彻底清零容量的经典写法是 `std::vector<T>().swap(v)`。
{{< /accordionItem >}}
{{< accordionItem title="为什么自定义类型放进 vector 扩容时，一定要给移动构造加 noexcept？" >}}
`std::vector` 扩容搬迁元素需要提供强异常安全保证（中途抛异常时原容器保持完整）。如果移动构造函数没有标注 `noexcept`，`std::move_if_noexcept` 会保守退回**拷贝构造**（详见下方现代 C++ 专题），导致扩容退化成整块深拷贝。
{{< /accordionItem >}}
{{< accordionItem title="已知大概元素数量时，reserve() 和 resize() 有什么区别？" >}}
- `reserve(n)` 只预留底层容量（`capacity >= n`），不构造元素，`size()` 不变；配合 `push_back` / `emplace_back` 避免多次扩容。
- `resize(n)` 会真正默认构造（或销毁）元素使 `size() == n`，之后可直接用下标 `v[i]` 访问；如果接着再 `push_back`，会追加到第 `n + 1` 个位置。
{{< /accordionItem >}}
{{< /accordion >}}

关于 `std::vector` 扩容触发移动构造的 `noexcept` 机制以及底层堆分配原理，可延伸阅读同专栏的另外两篇笔记：

{{< article link="/posts/cpp-modern-features/" showSummary=true >}}

{{< article link="/posts/cpp-memory-management/" showSummary=true >}}

[^1]: C++ 标准 `[string.require]/4` 规定，对 `std::basic_string` 调用除 `operator[]`、`at`、`data`、`front`、`back` 及迭代器获取函数外的任何非 `const` 成员函数，均可能使指向该字符串的全部迭代器、指针与引用失效（即便未触发堆扩容，SSO 内部切换或实现细节也允许地址变动，因此不能直接套用 `std::vector` 未扩容的局部有效规则）。
