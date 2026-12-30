# Branding & UI System

Careti’s branding/UI layer is a standalone design system that gives Careti a distinct visual identity while remaining switchable with Cline when needed.

## 📋 Highlights
- **Assets**: careti logo (`^` symbol), dedicated palette, welcome/about/announcement pages, persona illustrations.
- **Separation**: Independent from Cline; can toggle branding per user setting.
- **Consistency**: Shortcut catalog in `webview-ui/src/careti/shortcuts/shortcuts.json` with labels such as “Cancel (Esc)” driven by brand utils + i18n.

## 🏗️ Architecture

### Asset Layout
```
assets/
├── icons/                # app & terminal icons
├── careti-main-banner.webp
├── agent_profile.png
└── template_characters/  # persona images

webview-ui/src/assets/
└── careti-logo.png, CaretLogoWhite.tsx
```

### Component Layout
```
webview-ui/src/careti/components/
├── CaretWelcome.tsx
├── CaretWelcomeSection.tsx
├── CaretAnnouncement.tsx
├── CaretFooter.tsx
├── CaretApiSetup.tsx
└── __tests__/ (UI tests for the above)

webview-ui/src/careti/styles/
└── CaretWelcome.css
```

## 👓 Chat Readability

- **Font size**: chat body text (assistant markdown, user messages) follows the editor font size (`editor.fontSize`). The value lives in one place: `CHAT_FONT_SIZE` in `webview-ui/src/careti/utils/chat-typography.ts`. It falls back to the UI font size, then 13px. Tool headers, buttons and the task header keep the UI font size. There is no separate chat font size setting (issue #13).
- **Code block colors**: `webview-ui/src/components/common/codeblock-parser.css` picks syntax colors from VS Code color variables (`--vscode-*`). A webview does not receive the theme's token colors, so code blocks cannot match the editor exactly (issue #10).
- **Contrast test**: `webview-ui/src/careti/utils/__tests__/code-block-contrast.test.ts` computes the contrast of every token color against the background in four default themes and requires 3:1 or more. A color variable the test does not know fails it; add the value to the theme table in the test.
- **Diff lines**: added/removed lines color the background only and keep the editor foreground for text. Using a translucent background variable as the text color makes the text invisible.

## 📐 Brand-Name Usage Guidelines

Branding depends on the target audience:

| Message | Audience | Rule | Example |
| --- | --- | --- | --- |
| OS notification | User | `getCurrentBrandName()` | “Careti wants to…” |
| Chat UI (normal) | User | `getCurrentBrandName()` | “Careti has completed…” |
| Chat UI (error) | User | Brand-neutral | “Missing required parameter…” |
| Tool response | AI model | Brand-neutral | “Tool execution failed…” |
| Logger | Developer | Brand-neutral | “[Task] Error executing…” |

**Backend/CLI**: Use `common.BrandDisplayName()` from `cli/pkg/common/branding.go` for any user-facing CLI labels; do not hardcode brand strings.

**Do/Don’t examples**
```typescript
// ✅ User notification
showSystemNotification({
  subtitle: `${getCurrentBrandName()} wants to execute command`,
  message: `${getCurrentBrandName()} is requesting approval`,
})

// ✅ Brand-neutral errors/tool responses
await this.say("error", `Missing required parameter '${paramName}'. Retrying...`)
return formatResponse.toolError(`Invalid parameter: ${paramName}`)

// ❌ Hardcoded brands or missing subject
await this.say("error", `Careti attempted to use ${toolName}...`)
await this.say("error", `Attempted to use ${toolName}...`)
```

**`getCurrentBrandName()`** (in `careti-src/utils/brand-utils.ts`) reads `package.json` `displayName`, caches it, and falls back to `"Cline"` on error.

## 🎨 Design System

### Color Palette (excerpt)
```css
:root {
  --careti-primary: #6366f1;
  --careti-secondary: #8b5cf6;
  --careti-accent: #10b981;
  --careti-bg-primary: #f8fafc;
  --careti-text-primary: #1e293b;
}
[data-theme="dark"] {
  --careti-primary: #818cf8;
  --careti-secondary: #a78bfa;
  --careti-bg-primary: #0f172a;
  --careti-text-primary: #f1f5f9;
}
```

### Typography & Components
- Inter-based title/subtitle/body styles defined in `CaretWelcome.css`.
- Welcome cards, CTAs, and banners use gradients, shadowed logos, and responsive layouts.

## 🏠 Key Pages/Components
- **CaretWelcome.tsx**: Branded hero, feature cards (persona, i18n, rules), CTA.
- **CaretAnnouncement.tsx**: Announcement list with counters.
- **CaretFooter.tsx**: Footer links (About/Docs/Support) and version badge.
- **CaretApiSetup.tsx**: API setup UI with Careti branding.

## 🧪 Tests
- Coverage target: ✅ 100% for core branding components.
- Files: `webview-ui/src/careti/components/__tests__/CaretWelcome.test.tsx`, `CaretWelcomeSection.test.tsx`, `CaretAnnouncement.test.tsx`, `CaretFooter.test.tsx`.
- Cases: render checks, i18n updates, image load, interactions, responsive layout, dark mode, accessibility, performance.
- Run: `npm run test:frontend -- branding`.

## 🔧 Merge & Porting Guide
- **Priority**: 🟡 Medium (visual identity), **Risk**: 🟢 Low (isolated assets/components).
- **Phases (summary)**
  1) Bring over UI tests and confirm they pass.
  2) Copy assets (`assets/`, `webview-ui/src/assets/`) and Careti styles.
  3) Copy components (`CaretWelcome.tsx`, `CaretAnnouncement.tsx`, `CaretFooter.tsx`, `CaretLogoWhite.tsx`).
  4) Wire routing/nav links and ensure branding toggles work.
  5) Verify alt text, dark/light themes, responsive layout; run UI/a11y/visual checks.
- **Completion**: All branding components render; Careti colors/logos visible; multilingual text shows; dark/light supported; tests at 100%.

## 🔄 Branding Switch System
- Supports **Cline ↔ Careti** and **Careti ↔ CodeCenter**, with headroom for more brands.
- Automates:
  - VS Code extension metadata (42+ fields in `package.json`)
  - Icon/banner swaps and terminal branding (name, extension ID)
  - Rule file paths now standardize via `getBrandRulesFileName()` → `.agents/context` (brand-agnostic)
- **VS Code command namespace fix**: converted `cline.*` → `careti.*` to avoid conflicts when both extensions are installed; command titles use `getCurrentBrandDisplayName()`.
- **Add-to chat pipeline**: webview always subscribes to `subscribeToAddToInput` with `EmptyRequest` so “Add to Careti” context flows even after brand switches, while streams stay Careti-only (no Cline cross-talk when both extensions are present).
- Ignore file branding: UI copy now surfaces `.caretignore` as the primary name while honoring legacy `.clineignore` for compatibility.
- Changelog separation: Careti release notes stay in `CHANGELOG.md`; upstream Cline release notes are mirrored in `CHANGELOG-CLINE.md` and referenced from localized changelogs.

## 🏢 B2B & Consumer Branding
- B2B: CodeCenter/private branding via the automated switcher.
- Consumer: Quick Careti ↔ Cline toggles without UI conflicts.

## 📊 Impact & Roadmap
- **Current**: Distinct brand recognition, consistent UX across light/dark, persona-aware visuals, aligned terminal/command branding.
- **Next**:
  - Add checks so notifications/UI strings always use brand utils.
  - Expand visual regression coverage and asset optimization.
  - Keep errors/tool responses brand-neutral while user-facing messages stay branded.
