# 博客矢量图配色令牌、几何公式与模板参考

## 1. Blowfish 双模式配色令牌

中性色复用主题变量（`themes/blowfish/assets/css/schemes/*.css`），语义色采用半透明底 + 清晰边框，`<marker>` 箭头统一取 500 色阶兼顾浅/深色背景：

| 语义角色 | 亮色模式（默认） | 暗色模式（`html.dark`） | Marker 箭头色 | 适用元素 |
| :-- | :-- | :-- | :-- | :-- |
| 主标题 / 正文 | `rgb(var(--color-neutral-800))` | `rgb(var(--color-neutral-100))` | `rgb(var(--color-neutral-400))` | 栏标题、核心节点文字 |
| 副标题 / 次要说明 | `rgb(var(--color-neutral-500))` | `rgb(var(--color-neutral-400))` | — | 括号注释、高/低地址刻度 |
| 蓝（索引 / 主路径） | 底 `rgba(59, 130, 246, 0.14)` 框 `#2563eb` | 底 `rgba(59, 130, 246, 0.22)` 框 `#60a5fa` | `#3b82f6` | 页号、索引、常规指针 |
| 绿（命中 / 偏移 / 结果） | 底 `rgba(16, 185, 129, 0.14)` 框 `#059669` | 底 `rgba(16, 185, 129, 0.22)` 框 `#34d399` | `#10b981` | 页内偏移量、成功路径 |
| 紫（辅助分组） | 底 `rgba(139, 92, 246, 0.14)` 框 `#7c3aed` | 底 `rgba(139, 92, 246, 0.24)` 框 `#a78bfa` | `#8b5cf6` | 多组映射、控制块区分 |
| 红 / 玫红（目标 / 异常） | 底 `rgba(239, 68, 68, 0.13)` 框 `#dc2626` | 底 `rgba(239, 68, 68, 0.22)` 框 `#f87171` | `#ef4444` | 缺页异常、重点目标块 |
| 琥珀（硬件 / 控制器） | 底 `rgba(245, 158, 11, 0.16)` 框 `#d97706` | 底 `rgba(245, 158, 11, 0.22)` 框 `#fbbf24` | `#f59e0b` | CPU、MMU、寄存器 |
| 中性空闲 / 占位 | 底 `rgba(var(--color-neutral-300), 0.35)` 虚线框 | 底 `rgba(var(--color-neutral-700), 0.35)` 虚线框 | — | 空闲页框、padding、省略项 |

---

## 2. CJK SVG 几何尺寸速算公式（防压框 / 压线）

- **单字宽估算**：
  - `15px` 加粗标题：中文 ≈ `15px`/字，ASCII/数字 ≈ `8.5px`/字
  - `13.5px` 节点文字：中文 ≈ `13.5px`/字，ASCII/数字 ≈ `7.5px`/字
  - `12px` 边标签 / 副标题：中文 ≈ `12px`/字，ASCII/数字 ≈ `6.5px`/字
- **最小留白**：
  - 矩形框宽度 ≥ `估算文字宽 + 28px`（左右各留 ≥ `14px`）
  - 折线/箭头旁标签所在空域宽度 ≥ `估算标签宽 + 20px`；空域不足时改放到折线上方或下方的宽敞区域，不要硬塞在窄缝里
- **文本垂直居中基线**：
  - 单行：`y = rect_y + rect_h / 2 + font_size * 0.35`（例：`h = 44, font = 13.5` → `y = rect_y + 27`）
  - 双行：`y1 = rect_y + rect_h / 2 - 2`，`y2 = rect_y + rect_h / 2 + 15`（推荐 `rect_h >= 48`）

---

## 3. 内联 `<svg>` 零空行基础骨架

使用时把 `dg1` 替换为当前图唯一前缀，确保 `<figure>` 到 `</figure>` 之间**无任何空行**：

```html
<figure class="not-prose my-6">
<svg class="w-full h-auto" viewBox="0 0 820 360" role="img" aria-label="图表语义描述" xmlns="http://www.w3.org/2000/svg">
  <style>
    .dg1 { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif; }
    .dg1 .t-head { font-size: 15px; font-weight: 700; fill: rgb(var(--color-neutral-800)); }
    .dg1 .t-sub  { font-size: 12px; fill: rgb(var(--color-neutral-500)); }
    .dg1 .t-lbl  { font-size: 13.5px; font-weight: 500; fill: rgb(var(--color-neutral-800)); }
    .dg1 .t-dim  { font-size: 13px; fill: rgb(var(--color-neutral-500)); }
    .dg1 .t-b    { font-size: 12px; font-weight: 600; fill: #2563eb; }
    .dg1 .t-g    { font-size: 12px; font-weight: 600; fill: #059669; }
    .dg1 .t-r    { font-size: 12px; font-weight: 600; fill: #dc2626; }
    .dg1 .c-blue   { fill: rgba(59, 130, 246, 0.14); stroke: #2563eb; stroke-width: 1.5; }
    .dg1 .c-green  { fill: rgba(16, 185, 129, 0.14); stroke: #059669; stroke-width: 1.5; }
    .dg1 .c-violet { fill: rgba(139, 92, 246, 0.14); stroke: #7c3aed; stroke-width: 1.5; }
    .dg1 .c-red    { fill: rgba(239, 68, 68, 0.13);  stroke: #dc2626; stroke-width: 1.5; }
    .dg1 .c-amber  { fill: rgba(245, 158, 11, 0.16); stroke: #d97706; stroke-width: 1.6; }
    .dg1 .c-idle   { fill: rgba(var(--color-neutral-300), 0.35); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; stroke-dasharray: 4 3; }
    .dg1 .c-idx    { fill: rgba(var(--color-neutral-200), 0.75); stroke: rgb(var(--color-neutral-400)); stroke-width: 1.2; }
    .dg1 .line-n   { stroke: rgb(var(--color-neutral-500)); stroke-width: 1.6; fill: none; }
    .dg1 .line-b   { stroke: #2563eb; stroke-width: 1.8; fill: none; }
    .dg1 .line-g   { stroke: #059669; stroke-width: 1.8; fill: none; }
    .dg1 .line-v   { stroke: #7c3aed; stroke-width: 1.8; fill: none; }
    .dg1 .line-r   { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 6 4; fill: none; }
    html.dark .dg1 .t-head { fill: rgb(var(--color-neutral-100)); }
    html.dark .dg1 .t-sub  { fill: rgb(var(--color-neutral-400)); }
    html.dark .dg1 .t-lbl  { fill: rgb(var(--color-neutral-100)); }
    html.dark .dg1 .t-dim  { fill: rgb(var(--color-neutral-400)); }
    html.dark .dg1 .t-b    { fill: #60a5fa; }
    html.dark .dg1 .t-g    { fill: #34d399; }
    html.dark .dg1 .t-r    { fill: #f87171; }
    html.dark .dg1 .c-blue   { fill: rgba(59, 130, 246, 0.22); stroke: #60a5fa; }
    html.dark .dg1 .c-green  { fill: rgba(16, 185, 129, 0.22); stroke: #34d399; }
    html.dark .dg1 .c-violet { fill: rgba(139, 92, 246, 0.24); stroke: #a78bfa; }
    html.dark .dg1 .c-red    { fill: rgba(239, 68, 68, 0.22);  stroke: #f87171; }
    html.dark .dg1 .c-amber  { fill: rgba(245, 158, 11, 0.22); stroke: #fbbf24; }
    html.dark .dg1 .c-idle   { fill: rgba(var(--color-neutral-700), 0.35); stroke: rgb(var(--color-neutral-600)); }
    html.dark .dg1 .c-idx    { fill: rgba(var(--color-neutral-700), 0.7); stroke: rgb(var(--color-neutral-500)); }
    html.dark .dg1 .line-n   { stroke: rgb(var(--color-neutral-400)); }
    html.dark .dg1 .line-b   { stroke: #60a5fa; }
    html.dark .dg1 .line-g   { stroke: #34d399; }
    html.dark .dg1 .line-v   { stroke: #a78bfa; }
    html.dark .dg1 .line-r   { stroke: #f87171; }
  </style>
  <defs>
    <marker id="dg1-arr-n" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="rgb(var(--color-neutral-400))"/></marker>
    <marker id="dg1-arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#3b82f6"/></marker>
    <marker id="dg1-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#10b981"/></marker>
    <marker id="dg1-arr-v" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#8b5cf6"/></marker>
    <marker id="dg1-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#ef4444"/></marker>
  </defs>
  <g class="dg1">
    <!-- 无空行放置图形元素 -->
  </g>
</svg>
</figure>
```

---

## 4. 三种高频技术图布局蓝图

1. **三栏映射对照图**（如虚拟内存 ↔ 页表 ↔ 物理内存、哈希桶 ↔ 冲突链表；实景见 [cpp-memory-management/index.md](../../../../content/posts/cpp-memory-management/index.md) 的 `pm1`）：
   - 左栏 `x: 20..150`（连续逻辑块），中栏 `x: 228..414`（外置下标列 `36px` + 表项列 `148px`，下方虚线挂接控制单元），右栏 `x: 556..796`（物理存储块含 `c-idle` 空闲间隙）；
   - 异常 / 未命中项放最底行，折线绕下方进入独立处理框，与上方贝塞尔曲线零交叉。
2. **拆解定位与偏移括弧图**（如虚拟地址拆页号与偏移、结构体对齐与 Padding；实景见 `pm2`）：
   - 左上：入口 → 总结构 → 两条竖直虚线展开为左右切分子段；
   - 中下：索引查表模块；右侧：高到低地址柱状内存块；
   - 偏移量括弧路径：`M582,y1 C574,y1 574,ym-2 568,ym C574,ym+2 574,y2 582,y2` 搭配左侧小圆角徽章。
3. **对象内存模型与指针指向图**（适用于 `shared_ptr` 控制块、`vptr`/`vtable`、多继承、`deque` 中控数组）：
   - 左侧栈区对象（`x: 24..220`）：用垂直拼接字段盒列出指针成员（如 `ptr`、`ctrl_block` 或 `vptr`、`member_a`），并用外框标注 `栈上对象 (sizeof = 16 B)`；
   - 右侧堆区 / 只读段目标结构（`x: 360..790`）：上下或左右并排放置「控制块（强计数 / 弱计数 / deleter）」与「对象本体」（或 `vtable` 函数指针数组），用不同色正交折线从各字段右侧中点出发指向目标块左侧边界。

---

## 5. 纵向 Mermaid 模板（主题安全 `stroke` 高亮）

```markdown
{{< mermaid >}}
flowchart TB
    Entry(["入口 / 硬件节点"]) --> Check{"条件判断"}
    Check -->|命中 / 正常| Ok["目标结果"]
    Check -->|未命中| Next["次级处理步骤"]
    Next -->|成功| Ok
    Next -->|异常 / 越权| Err["异常处理路径"]

    classDef hw stroke:#f59e0b,stroke-width:2px
    classDef idx stroke:#2563eb,stroke-width:2px
    classDef ok stroke:#10b981,stroke-width:2px
    classDef fault stroke:#ef4444,stroke-width:2px
    class Entry,Check hw
    class Next idx
    class Ok ok
    class Err fault
{{< /mermaid >}}
```
