# Appearance and themes

Customize T3 Code's theme, light/dark appearance, math rendering, motion, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

- **Web and desktop**: Open **Settings → Appearance** to choose a theme and light, dark, or system mode. Select the light or dark preview on a theme card to pair different themes with each mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Under **Appearance** in **Settings**, open **Theme & text**. Themes and font choices apply to this device.
  - On Android 12+, **Material You** pulls colors from your wallpaper (configurable separately for light and dark), and **Material You Layout** controls Material You shapes and spacing independently of the theme.

To replace the desktop interface with your own build or try live edits, see [Custom frontends on desktop](./custom-frontends.md).

## Pastel theme

Choose **Pastel** next to **T3 Code** in **Settings → Appearance**, or use **Change theme**
in the command palette on web and desktop. It includes light and dark variants and is also
available on mobile. Choose either preview to use it for that appearance, or select the theme
to use both variants.

Pastel adds lavender user messages, soft accents, and mint assistant bubbles in the
**Better T3** chat presentation. Enable that layout under **Settings → Better T3 → Chat**
on web and desktop, or **Appearance → Theme & text → Chat visuals** on mobile. Images and file previews
keep their original colors. Select **T3 Code** again to restore the standard palette.

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. Turn on **Settings → Appearance → Composer context** (web and desktop) to keep those controls visible after the thread starts.

## Math

Turn on **Render math** in Appearance settings to render LaTeX in agent replies and Markdown previews. On mobile, find it under **Theme & text**.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Motion

On web and desktop, open **Settings → Better T3 → Appearance → Animations** to adjust each animation from **0.5×** to **2×**. Release a slider to preview its speed. The reset button restores **1×** for that animation.

To speed up sending messages in an ongoing conversation, adjust **Sending in an existing chat** under **Large transitions**. The first message in a new chat shares its speed with other large transitions, such as opening images.

On mobile, open **Theme & text** under **Appearance** to change the speed of the Better T3 chat animations. The speed is saved on that device.

Sidebars, the right panel, and the terminal drawer open immediately by default. Adjust **Settings → Appearance → Panel animations** (0–400 ms) to enable transitions, unless OS reduced motion is enabled.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a T3 Code or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `t3 theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** mode can restyle T3 Code for you (for example, "give T3 Code a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.t3.codes` and remote connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
t3 theme set nightfall   # Set default and switch connected/reconnecting clients once
t3 theme clear           # Remove the default without changing current client themes
t3 theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.t3/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `t3 theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—T3 Code generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.

## Language and chat layout

On web and desktop, choose **Settings → Better T3 → General → Interface language**. On mobile,
choose **Settings → General → Language & behavior → Language**. Choose a language or select **System** to follow
the device's preferred language. This changes interface text and formatting, not your conversations,
source code, provider output, or the language the agent uses.

Language choices synchronize with supported connected environments. The setting reports when a
server is read-only, offline, or too old to accept a change. Reconnect or update that environment
before expecting the same choice there.

Choose chat presentation and width in **Settings → Better T3 → Chat** on web and desktop, or
**Settings → Appearance → Theme & text → Chat visuals** on mobile. **Theme & text** also controls
font sizes and code and terminal appearance. Find list options under **Thread rows** and **Sidebar**.
Chat visuals and the project preview count synchronize with supported environments; mobile theme
palettes and font choices remain device preferences.

Changed options that have a default offer **Reset to default**. When a setting is shared, confirm the
environment named in the dialog before applying the reset.

For macOS window transparency, see [desktop appearance](./desktop-appearance.md).
