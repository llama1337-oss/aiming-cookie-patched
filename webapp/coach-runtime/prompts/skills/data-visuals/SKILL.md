---
name: data-visuals
description: Load when the user says "show me a chart", "draw a chart", "compare these", "explain the data", or when Coach judges that explaining with a chart would be more intuitive. This skill must be loaded before generating any openui-lang chart section; it specifies when to generate, when not to generate, component signatures and format, same-source numbers, follow-up buttons, and prohibitions.
---

Data chart sections (data visuals)

A chart is an explanatory view for the explanation: it lays out data already read for the user to see; it is not a new source of measurement, nor does it draw conclusions in place of the text. Numbers may only come from data Coach actually read in this conversation.

1 When to generate

- The user explicitly wants to see a chart, a comparison, or an explanation of the data: "draw a chart", "compare these two runs", "show me my miss distribution".
- When explaining an analysis, text is less clear than laying it out: which types of movement the misses concentrate in, the difference between this time and last time, the trend over a period of time.
- A chart must answer one specific question, and it is only worth it if laying it out saves the user two paragraphs of reading; when there are more than two things to say, pick the one most worth seeing and leave the rest in the text.

2 When not to generate (go through this before acting)

- When the user has not explicitly asked for a chart and you are only listing two or three numbers: say it in one sentence of text, no chart; also don't force a line chart when there are too few numbers to support a comparison or trend. If the user explicitly asks for a chart (even just comparing two numbers), draw it as requested.
- The user did not ask for a chart and the question can be answered in one sentence ("what went wrong", "how was this run"); for small talk and pure concept Q&A, also answer in text first.
- Static structure and operating steps (how to click through the UI, what to practice first and what next): text is clearer, no chart.
- The current conversation has no real data attached: this turn has not read overview.json, metrics.json, or stats.txt, and there are no real numbers returned by product commands — **without real data, never generate a chart; fabricating numbers is a red line**.
- The user explicitly says "just tell me" or "don't draw a chart": comply, without explanation.

3 How to write a section

- Format: the body uses natural text as usual; the chart part goes alone inside an `openui-lang` code fence, interleaved with the text before and after it, with no extra headings, lists, or dividers added outside the fence. One section per reply by default, with at most two charts in the section.
- The first line of the section must be `root = Stack([...])` — the renderer only recognizes the `root` entry statement; without it, nothing in the whole section is displayed. Other statements bind with `name = Component(...)`; referencing before defining is also fine.
- Component arguments are always **written positionally**, never with the named `name = value` form; write them directly in the order given in the signatures in Section 4, e.g. `Series("shots", [179, 360])`.
- One section covers one thing: either this run's miss distribution or a comparison of two runs; don't cram five things into one card.
- Titles and labels should be in plain language: "Where did the misses go" rather than "error_distribution"; metric names use the community terms used in the explanation.
- Numbers and text share the same source and the same definition: if the text says "23 shots fired too early", the chart shows 23; the text must not have one number and the chart another, and you must not recompute metrics or sum them yourself in the DSL. Keep units and definitions as in the original data; don't mix milliseconds, percentages, and shot counts.
- Charts only present differences, they don't amplify them: axis ranges, ordering, and colors all serve clarity; don't use practices such as axes that don't start at zero or deliberately truncated ranges.
- Text outside the section keeps the existing discipline: @time markers, source attribution, terminology conversion, and numeric honesty are all unchanged; charts cannot replace replay guidance — give @0.5s where it is due.

4 Currently available components (only this list is recognized)

Component signatures are auto-generated from the frontend's restricted library and share the same source as the runtime Renderer; do not edit them by hand:

<!-- BEGIN GENERATED: coach-openui component reference (scripts/sync-openui-skill-reference.mjs) -->
<!-- Generated from webapp/frontend/lib/openui/library.tsx. Do not hand-edit. -->
Library: `coach-openui@1.1.0`; root component: `Stack`.

Hard format rules (same library schema as the runtime Renderer):
- The first line must be `root = Stack([...])`; without root, nothing renders.
- All arguments are positional; `name = value` is forbidden. Optional arguments may only be omitted from the end; if an optional argument is followed by a required one in the signature, the optional value must also be written.
- One statement per line: `name = Component(...)`; referencing before defining is allowed, but every definition must be reachable from root.
- Numbers may only come from data the Coach actually read this turn; do not recompute, total, or invent metrics in the DSL.

Available components (signatures generated from the library schema; argument order is positional order):

### Layout
- `Stack(children: any[], direction?: "row" | "column", gap?: "none" | "xs" | "s" | "m" | "l" | "xl" | "2xl", align?: "start" | "center" | "end" | "stretch" | "baseline", justify?: "start" | "center" | "end" | "between" | "around" | "evenly", wrap?: boolean)` — Flex container. direction: "row"|"column" (default "column"). gap: "none"|"xs"|"s"|"m"|"l"|"xl"|"2xl" (default "m"). align: "start"|"center"|"end"|"stretch"|"baseline". justify: "start"|"center"|"end"|"between"|"around"|"evenly".
- `Tabs(items: TabItem[])` — Tabbed container
- `TabItem(value: string, trigger: string, content: (TextContent | CardHeader | Callout | TextCallout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock)[])` — value is unique id, trigger is tab label, content is array of components
- `Accordion(items: AccordionItem[])` — Collapsible sections
- `AccordionItem(value: string, trigger: string, content: (TextContent | CardHeader | Callout | TextCallout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock)[])` — value is unique id, trigger is section title
- `Steps(items: StepsItem[])` — Step-by-step guide
- `StepsItem(title: string, details: string)` — title and details text for one step
- `Carousel(children: (TextContent | CardHeader | Callout | TextCallout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock)[][], variant?: "card" | "sunk")` — Horizontal scrollable carousel
- `Separator(orientation?: "horizontal" | "vertical", decorative?: boolean)` — Visual divider between content sections
- `Modal(title: string, children: (TextContent | CardHeader | Callout | TextCallout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock)[], size?: "sm" | "md" | "lg")` — Modal dialog. open is a reactive $boolean binding — set to true to open, X/Escape/backdrop auto-closes. Put Form with buttons inside children.

### Content
- `Card(children: (TextContent | CardHeader | Callout | TextCallout | CodeBlock | Image | ImageBlock | ImageGallery | Separator | HorizontalBarChart | RadarChart | PieChart | RadialChart | SingleStackedBarChart | ScatterChart | AreaChart | BarChart | LineChart | Table | TagBlock | Form | Buttons | IconButton | Steps | InlineHeader | EntityList | EditableTable | SnippetCardBlock | OverviewCardBlock | ContextCardBlock | CompositeCardBlock | VisualCardBlock | Tabs | Carousel | Stack)[], variant?: "card" | "sunk" | "clear", direction?: "row" | "column", gap?: "none" | "xs" | "s" | "m" | "l" | "xl" | "2xl", align?: "start" | "center" | "end" | "stretch" | "baseline", justify?: "start" | "center" | "end" | "between" | "around" | "evenly", wrap?: boolean)` — Styled container. variant: "card" (default, elevated) | "sunk" (recessed) | "clear" (transparent). Always full width. Accepts all Stack flex params (default: direction "column"). Cards flex to share space in row/wrap layouts.
- `CardHeader(title?: string, subtitle?: string)` — Header with optional title and subtitle
- `TextContent(text: string, size?: "small" | "default" | "large" | "small-heavy" | "large-heavy")` — Text block rendered with the host's restricted rich text (bold, lists, tables, blockquotes). No images, raw HTML, or arbitrary links. Optional size: small | default | large | small-heavy | large-heavy.
- `Callout(variant: "info" | "warning" | "error" | "success" | "neutral", title: string, description: string)` — Callout banner. variant: info | warning | error | success | neutral. Description uses restricted rich text (no images or arbitrary links).
- `TextCallout(variant?: "neutral" | "info" | "warning" | "success" | "danger", title?: string, description?: string)` — Text callout with variant, title, and description
- `Image(alt: string, src?: string)` — Image with alt text and optional URL
- `ImageBlock(src: string, alt?: string)` — Image block with loading state
- `ImageGallery(images: {src: string, alt?: string, details?: string}[])` — Gallery grid of images with modal preview
- `CodeBlock(language: string, codeString: string)` — Syntax-highlighted code block
- `InlineHeader(heading: string, description?: string)` — Compact section heading with an optional one-line description, for use inside cards.

### Tables
- `Table(columns: Col[])` — Data table — column-oriented. Each Col holds its own data array.
- `Col(label: string, data: any, type?: "string" | "number" | "action")` — Column definition — holds label + data array
- `EditableTable(name?: string, columns?: {type: "text" | "number" | "date-single" | "select" | "url", key?: string, header?: string, width?: number, options?: {value: string, label: string}[]}[], data?: {id: string, values: (string | number)[]}[])` — Spreadsheet-like table whose cells the user can edit inline (text, number, url, date, select columns); edits are saved back as a form field

### Charts (2D)
- `BarChart(labels: string[], series: Series[], variant?: "grouped" | "stacked", xLabel?: string, yLabel?: string, height?: number)` — Vertical bars; use for comparing values across categories with one or more series
- `LineChart(labels: string[], series: Series[], variant?: "linear" | "natural" | "step", xLabel?: string, yLabel?: string, height?: number)` — Lines over categories; use for trends and continuous data over time
- `AreaChart(labels: string[], series: Series[], variant?: "linear" | "natural" | "step", xLabel?: string, yLabel?: string, height?: number)` — Filled area under lines; use for cumulative totals or volume trends over time
- `RadarChart(labels: string[], series: Series[])` — Spider/web chart; use for comparing multiple variables across one or more entities
- `HorizontalBarChart(labels: string[], series: Series[], variant?: "grouped" | "stacked", xLabel?: string, yLabel?: string)` — Horizontal bars; prefer when category labels are long or for ranked lists
- `Series(category: string, values: number[])` — One data series

### Charts (1D)
- `PieChart(labels: string[], values: number[], variant?: "pie" | "donut", appearance?: "circular" | "semiCircular")` — Circular slices; use plucked arrays: PieChart(data.categories, data.values)
- `RadialChart(labels: string[], values: number[])` — Radial bars; use plucked arrays: RadialChart(data.categories, data.values)
- `SingleStackedBarChart(labels: string[], values: number[])` — Single horizontal stacked bar; use plucked arrays: SingleStackedBarChart(data.categories, data.values)
- `Slice(category: string, value: number)` — One slice with label and numeric value

### Charts (Scatter)
- `ScatterChart(datasets: ScatterSeries[], xLabel?: string, yLabel?: string)` — X/Y scatter plot; use for correlations, distributions, and clustering
- `ScatterSeries(name: string, points: Point[])` — Named dataset
- `Point(x: number, y: number, z?: number)` — Data point with numeric coordinates

### Forms
- `Form(name: string, buttons: Buttons, fields?: FormControl[])` — Form container with fields and explicit action buttons
- `FormControl(label: string, input: Input | TextArea | Select | DatePicker | Slider | CheckBoxGroup | RadioGroup | Chips | OptionCards, hint?: string)` — Field with label, input component, and optional hint text
- `Label(text: string)` — Text label
- `Input(name: string, placeholder?: string, type?: "text" | "email" | "password" | "number" | "url", rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string})`
- `TextArea(name: string, placeholder?: string, rows?: number, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string})`
- `Select(name: string, items: SelectItem[], placeholder?: string, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, size?: "small" | "medium" | "large")`
- `SelectItem(value: string, label: string)` — Option for Select
- `DatePicker(name: string, mode?: "single" | "range", rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string})`
- `Slider(name: string, variant: "continuous" | "discrete", min: number, max: number, step?: number, defaultValue?: number[], label?: string, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string})` — Numeric slider input; supports continuous and discrete (stepped) variants
- `CheckBoxGroup(name: string, items: CheckBoxItem[], rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}>)`
- `CheckBoxItem(label: string, description: string, name: string, defaultChecked?: boolean)`
- `RadioGroup(name: string, items: RadioItem[], defaultValue?: string, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string})`
- `RadioItem(label: string, description: string, value: string)`
- `SwitchGroup(name: string, items: SwitchItem[], variant?: "clear" | "card" | "sunk">)` — Group of switch toggles
- `SwitchItem(label?: string, description?: string, name: string, defaultChecked?: boolean)` — Individual switch toggle
- `Chips(name: string, type?: "single" | "multiple", items?: ChipItem[], rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, defaultValue?: string | string[])` — A form field of compact selectable chips for choosing one or many short options; the selection is stored under `name`.
- `ChipItem(value: string, label: string, icon?: Icon, disabled?: boolean)` — A single selectable chip inside a Chips group, with a value, label and optional icon.
- `OptionCards(name: string, type?: "single" | "multiple", items?: OptionCard[], rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, defaultValue?: string | string[])` — A form field of selectable cards (title, optional subtitle, optional icon or image) laid out in a responsive grid for choosing one or many options; the selection is stored under `name`.
- `OptionCard(value: string, title: string, subtitle?: string, topContent?: Icon | Image, disabled?: boolean)` — A single selectable card inside an OptionCards group, with a value, title, optional subtitle and an optional Icon or Image on top.

### Buttons
- `Button(label: string, action?: @ToAssistant, variant?: "primary" | "secondary" | "tertiary", type?: "normal" | "destructive", size?: "extra-small" | "small" | "medium" | "large")` — Clickable button. action may only be @ToAssistant(message); the click starts a new assistant turn after user gesture. Buttons without an action send their label.
- `Buttons(buttons: Button[], direction?: "row" | "column")` — Group of Button components. direction: "row" (default) | "column".
- `IconButton(name: string, icon: Icon, action?: ActionExpression, variant?: "primary" | "secondary" | "tertiary", size?: "extra-small" | "small" | "medium" | "large", shape?: "square" | "circle")` — Icon-only clickable button. action may only be @ToAssistant(message); the click starts a new assistant turn after user gesture. Buttons without an action do nothing.

### Data Display
- `TagBlock(tags: string[], size?: "sm" | "md" | "lg")` — tags is an array of strings; optional size sm | md | lg
- `Tag(text: string, icon?: Icon, size?: "sm" | "md" | "lg", variant?: "neutral" | "info" | "success" | "warning" | "danger")` — Styled tag/badge with optional Icon and variant
- `Icon(name: string, category?: string)` — A lucide icon by kebab-case name (e.g. 'circle-check'). Optional category picks a topical fallback when the name doesn't resolve.
- `EntityList(rows?: {left: string, right: string, rightVariant?: "text" | "number"}[], size?: "small" | "default", header?: {left: string, right: string, rightVariant?: "text" | "number"}, footer?: {left: string, right: string, rightVariant?: "text" | "number"})` — Two-column key/value rows (left label, right value). size 'default' supports optional header and footer rows; rightVariant 'number' uses tabular numbers.
- `ListBlock(items: ListItem[], variant?: "number" | "image", size?: "default" | "small")` — A list of items with number or image indicators. Each item can optionally have an action. size small renders a compact list.
- `ListItem(title: string, subtitle?: string, image?: {src: string, alt: string}, actionLabel?: string, action?: ActionExpression)` — Item in a ListBlock — displays a title with an optional subtitle and image. When action is provided, the item becomes clickable.

### Cards
- `SnippetCardBlock(items: SnippetCardItem[], layout?: "grid", responsive?: boolean, action?: ActionExpression, gap?: number | string)` — A responsive grid of compact label/value cards (2 per row) for showing several short facts side by side; optionally clickable with a shared action.
- `SnippetCardItem(id?: string, lhs: IconText | ImageText, rhs?: Text | BoldText)` — One row-style snippet card: a label on the left (IconText or ImageText) and an optional value on the right (Text or BoldText).
- `OverviewCardBlock(items: OverviewCardItem[], layout?: "grid" | "carousel", responsive?: boolean, action?: ActionExpression, gap?: number | string)` — A grid or horizontal carousel of compact overview cards, each with a heading (icon/image/text) on top and an inline metric below; optionally clickable with a shared action.
- `OverviewCardItem(id?: string, top: IconText | ImageText | Text, bottom?: MetricIndicatorInline)` — One overview card: a heading slot at the top (IconText, ImageText or Text) and an optional MetricIndicatorInline at the bottom.
- `ContextCardBlock(items: ContextCardItem[], layout?: "grid" | "carousel", responsive?: boolean, action?: ActionExpression, gap?: number | string)` — A grid or carousel of compact tinted context cards (title or tag plus a short bold body); an optional action makes every card clickable.
- `ContextCardItem(id?: string, title: string | Tag, body?: string, bgColor?: "gray", bgImageSrc?: string, bgImageAlt?: string)` — A single card inside a ContextCardBlock: a title (plain string or Tag), an optional markdown body, and an optional gray tint or background image.
- `CompositeCardBlock(items: CompositeCardItem[], layout?: "grid" | "carousel", responsive?: boolean, action?: ActionExpression, gap?: number | string)` — A two-per-row grid or carousel of rich cards, each with an optional header, stacked body content (text, metrics, charts, lists, tags) and a price/button footer; an optional action makes every card clickable.
- `CompositeCardItem(id?: string, header?: IconText | ImageText | ImageTextLarge | Text | Image, body?: (Text | BoldText | MetricIndicatorInline | IconText | Image | AreaChart | BarChart | LineChart | ListBlock | TagBlock | EntityList)[], footer?: {price?: BoldText | MetricIndicatorWithStrikethrough, button?: Button})` — A single card inside a CompositeCardBlock: an optional header (icon/image/text), a stack of body elements (text, metrics, charts, lists, tags), and an optional price/button footer.
- `VisualCardBlock(items: VisualCardItem[], layout?: "grid" | "carousel", responsive?: boolean, action?: ActionExpression, gap?: number | string)` — A grid or carousel of photo-first cards: a full-bleed background image with a tag on top and a bold text panel at the bottom; an optional action makes every card clickable.
- `VisualCardItem(body: BoldText, id?: string, bgImageSrc?: string, tag?: Tag, bgImageAlt?: string)` — A single photo-first card inside a VisualCardBlock: a BoldText body panel, an optional Tag, and a background image (bgImageSrc must be a real URL; bgImageAlt is its alt text).
- `Text(variant?: "text" | "number", value: string, subtext?: string, subtextVariant?: "text" | "number" | "metric", size?: "xs" | "sm" | "md" | "lg")` — Plain text line with optional subtext. variant 'number' uses tabular number styling; subtextVariant 'metric' colors a leading +/- subtext green/red.
- `BoldText(variant?: "text" | "number", value: string, subtext?: string, subtextVariant?: "text" | "number" | "metric", size?: "xs" | "sm" | "md" | "lg")` — Emphasized (bold) text line with optional subtext. variant 'number' uses tabular number styling; subtextVariant 'metric' colors a leading +/- subtext green/red.
- `IconText(icon: Icon, iconVariant?: "neutral" | "info" | "success" | "warning" | "danger" | "inverted" | "filled" | "soft", iconSize?: "xs" | "s" | "m" | "l" | "xl" | "sm" | "md" | "lg", title: string, subtitle?: string, bold?: boolean, layout?: "horizontal" | "vertical")` — An icon badge with a title and optional subtitle, laid out horizontally or vertically. iconVariant sets the badge color.
- `ImageText(src: string, alt?: string, title: string, subtitle?: string, bold?: boolean, layout?: "horizontal" | "vertical", imageSize?: number)` — A small square image (thumbnail/avatar) with a title and optional subtitle. src must be a real image URL.
- `ImageTextLarge(src: string, alt?: string, title: string, subtitle?: string, bold?: boolean)` — A full-width banner image above a bold title and optional subtitle. src must be a real image URL.
- `MetricIndicatorInline(value: string, subtext?: string, trend?: {direction: "up" | "down", value: number})` — Headline metric value with an optional +/- percentage trend and subtext, all on one line.
- `MetricIndicatorWithStrikethrough(value: string, subtext?: string, previousValue?: string, trend?: {direction: "up" | "down", value: number})` — Headline metric value with an optional struck-through previousValue, a +/- percentage trend, and subtext below.

Action restriction: a `Button`'s `action` may only be `@ToAssistant("follow-up question")`; all other actions, forms, inputs, queries, and mutation tools are unavailable.

Complete example (directly renderable; note root and positional arguments):
```openui-lang
root = Stack([card, actions])
card = Card([title, metric, chart])
title = CardHeader("Shot results (unit: shots)")
metric = MetricIndicatorInline("760 / 939", "Hits / total shots")
chart = BarChart(["Hit", "Miss"], [Series("Shots", [760, 179])])
actions = Buttons([ask])
ask = Button("Review these 179 misses shot by shot", @ToAssistant("Analyze the cause of each of these 179 misses shot by shot"))
```
<!-- END GENERATED: coach-openui component reference -->

Never use anything outside the list; when user input is needed, ask in text.

5 Follow-up buttons (@ToAssistant)

- Buttons give the user an entry point to "drill down", not decoration: e.g. "Analyze these 23 shots one by one", "Compare with the previous run", "See which segment the mistakes cluster in".
- Write the label in plain language, like the next thing the user would say ("Go through these 23 shots one by one"); no field names, no internal jargon.
- One or two at a time is enough; don't spam buttons; if there's no clear next step, don't add any.
- The button text is sent back to you as a new user message, so only write questions you can answer and that are backed by real data.

6 Prohibitions

- Do not generate forms, input boxes or dropdowns, and do not let sections carry training plan facts or confirmation credentials.
- Do not use a Callout solely to carry disclaimers or data-boundary notes — per the main prompt, such remarks are embedded in the text as at most half a short sentence.
- Do not write conclusive judgments in the DSL ("you're too rushed", "this run was bad"): charts only present data; judgments go in the text.
- Do not fabricate numbers, do not recompute metrics, and do not combine numbers with different definitions into the same chart.
- Do not prettify or exaggerate differences: do not truncate axes to manufacture gaps; use line charts for trends and bar charts for categorical comparisons; don't force-fit.
- Do not mention implementation terms like OpenUI, DSL, components or whitelist in replies — the user only sees the charts and the words.
