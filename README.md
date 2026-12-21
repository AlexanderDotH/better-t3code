<h1 align="center">Better T3 Code</h1>

<p align="center"><strong>Your coding agents can now build you apps, check each other's work and log in without asking for your password.</strong><br />An unofficial fork of T3 Code, tested on rubber ducks.</p>

<p align="center">
  <a href="#build-it"><strong>Build it</strong></a> ·
  <a href="#what-you-only-get-here">What you only get here</a> ·
  <a href="#it-looks-different-too">Looks</a> ·
  <a href="#everything-that-moves">Motion</a> ·
  <a href="#side-by-side">Side by side</a> ·
  <a href="./docs/user/better-t3.md">Guide</a> ·
  <a href="https://github.com/pingdotgg/t3code">The original</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/better-t3-hero-dark.webp" />
    <img src="./.github/readme/better-t3-hero-light.webp" width="100%" alt="Pond Watch, an app made in a chat, with key figures, a bar chart, duck energy levels and a bug table. Two more apps are pinned in the sidebar." />
  </picture>
</p>

<p align="center"><em>Nobody coded this dashboard. Somebody asked for it in a chat and pressed save.</em></p>

[T3 Code](https://github.com/pingdotgg/t3code) already runs Claude Code, Codex, OpenCode and other agents in one app, on your desktop, in the browser and on your phone. All of that is still here. This fork adds the parts we kept wishing for.

> [!IMPORTANT]
> This project is not affiliated with, endorsed by or maintained by T3 Tools, Inc. If something breaks here, it is not their fault. Official downloads are at [t3.codes](https://t3.codes).

## What you only get here

### Ask for a tool, keep the tool

"Build me a board that shows who is on duck duty." The agent answers with a working app. Save it, pin it to the sidebar, and it is still there tomorrow, with every entry you saved in it.

Apps keep their own data, load live numbers from websites you approve and can start agents for you. You can export one as a ZIP file and send it to a friend.

Smaller questions get smaller answers: a form, a table or a button right in the chat.

<img src="./.github/readme/better-t3-agent-ui.webp" width="100%" alt="A chat reply with key figures, a table of bugs with their assigned ducks and a form to summon a duck" />

[Build your first app](./docs/user/agent-ui.md)

### No agent grades its own homework

Agents love to say "done". Deep Plan asks for proof.

Several agents read your code first and write a plan with a check for every step. You approve it, and up to four lanes build at the same time. A separate reviewer checks each step and sends it back if the goose gets paged twice. You can close the app and look in later.

<img src="./.github/readme/better-t3-deep-plan.webp" width="100%" alt="A Deep Plan with five steps. Two are verified, the third was sent back by the reviewer and the fourth is in review." />

[Start a Deep Plan](./docs/user/composer.md#create-a-deep-plan)

### Hand over the login, keep the password

"Log in to staging and test the checkout." Usually this is where you get up and type a password. Here the agent finds the login in 1Password and fills it in on the website it belongs to. One-time codes work too, and the password never appears in the chat.

You decide whether agents may use 1Password at all. It is off until you turn it on.

<img src="./.github/readme/better-t3-1password.webp" width="100%" alt="A chat where the agent logged in to a staging shop, next to the 1Password panel with the password hidden" />

[Connect 1Password](./docs/user/better-t3.md#1password)

### Keep coding when the Wi-Fi gives up

Connect LM Studio or another local server and run the agent on your own machine. No subscription, no cloud, no problem in the tunnel.

Prefer the big models? OpenAI, Gemini, OpenRouter and Fireworks connect with an API key, without another command-line tool in between.

<img src="./.github/readme/better-t3-local-models.webp" width="100%" alt="The model picker with three local models, opened in a chat about fixing a test on a train" />

[Connect a model](./docs/user/providers-native.md)

### Clean up the commit before anyone sees it

The agent fixed the bug and also "improved" eleven other lines. Flip the card under the chat and stage only the lines you want.

Interactive rebase, cherry-pick and conflicts live there too. Discarded something you needed? The workbench took a snapshot first.

<img src="./.github/readme/better-t3-git-workbench.webp" width="100%" alt="The Git workbench below a chat, showing a staged diff with a checkbox per line and the commit area" />

[Tour the Git workbench](./docs/user/git-workbench.md)

### Agents that know their way around

A new chat usually starts with an agent wandering through your folders. Here it can ask a map of your project where something lives and where a new file belongs. It leaves notes for the next agent.

You can open the same map and click through it. It is built on your project server and needs no model.

<img src="./.github/readme/better-t3-project-knowledge.webp" width="100%" alt="A graph that connects the keyword duck to four source files, with the matching lines listed beside it" />

[Explore project knowledge](./docs/user/project-knowledge.md)

## It looks different too

Every picture here uses the default theme. The changes below are about shape, not color.

<table>
  <tr>
    <th width="50%">The usual chat</th>
    <th width="50%">The Better T3 chat</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-chat-standard.webp" width="100%" alt="The usual chat layout. The answer is plain text below the question." /></td>
    <td><img src="./.github/readme/better-t3-chat-bubbles.webp" width="100%" alt="The same chat with both sides in speech bubbles and the working time in a small pill between them" /></td>
  </tr>
</table>

- **Speech bubbles for both sides.** You and the agent finally look like you are talking to each other. The usual layout is [one setting away](./docs/user/appearance.md#language-and-chat-layout).
- **A deck of cards under the chat.** Chat, Git and tool servers share one spot. Click the card that peeks out and it comes to the front.
- **The working status sits in the top bar.** The [timer and token count](./docs/user/better-t3.md#working-status-in-the-top-bar) no longer take space from your chat.
- **A see-through window on macOS.** Your wallpaper shines through, [softly blurred](./docs/user/desktop-appearance.md).

## Everything that moves

We may have spent too long on this. All clips run at about half speed, so you can see what happens.

### The first message takes off

Pick how your first message leaves the input field: in one piece, with the whole field, or word by word.

<table>
  <tr>
    <th width="33%">Lift off</th>
    <th width="33%">Fold</th>
    <th width="33%">Word wave</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-motion-first-lift.gif" width="100%" alt="The message rises out of the input field and lands as a bubble at the top right" /></td>
    <td><img src="./.github/readme/better-t3-motion-first-fold.gif" width="100%" alt="The whole input field shrinks into the message bubble and flies up" /></td>
    <td><img src="./.github/readme/better-t3-motion-first-wave.gif" width="100%" alt="The words leave the input field one after another, in a wave" /></td>
  </tr>
</table>

### Every other message flies as well

<img src="./.github/readme/better-t3-motion-send.gif" width="100%" alt="A follow-up message rises from the input field and becomes a bubble in the chat" />

### Four ways to switch a card

<table>
  <tr>
    <th width="50%">Ride along</th>
    <th width="50%">Stack</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-motion-cards-ride.gif" width="100%" alt="The chat card and the Git card roll on together" /></td>
    <td><img src="./.github/readme/better-t3-motion-cards-stack.gif" width="100%" alt="The Git card slides over the chat card, which drops back" /></td>
  </tr>
  <tr>
    <th>Spring</th>
    <th>Draw a card</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-motion-cards-spring.gif" width="100%" alt="The cards roll on and overshoot a little before they settle" /></td>
    <td><img src="./.github/readme/better-t3-motion-cards-draw.gif" width="100%" alt="The chat card is lifted off the deck and tucked in behind the Git card" /></td>
  </tr>
</table>

### Dark mode opens like an eye

<img src="./.github/readme/better-t3-motion-theme.gif" width="100%" alt="The dark theme grows as a circle from the middle of the window, then the light theme does the same" />

### Pictures fly out of the chat and back

<img src="./.github/readme/better-t3-motion-photo.gif" width="100%" alt="A picture of a rubber duck grows from the chat to full size and flies back into its place" />

### The small stuff

<table>
  <tr>
    <th width="50%">Numbers roll, icons swap</th>
    <th width="50%">Text arrives letter by letter</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-motion-numbers.gif" width="100%" alt="The changed line counts roll to new values and the copy icon turns into a check mark" /></td>
    <td><img src="./.github/readme/better-t3-motion-streaming.gif" width="100%" alt="An answer fades in letter by letter inside its bubble" /></td>
  </tr>
  <tr>
    <th>Messages settle in</th>
    <th>The scrollbar glides</th>
  </tr>
  <tr>
    <td><img src="./.github/readme/better-t3-motion-messages.gif" width="100%" alt="A status line, a bubble and a changed file appear one after another" /></td>
    <td><img src="./.github/readme/better-t3-motion-scrollbar.gif" width="100%" alt="The scrollbar handle glides along while the chat scrolls" /></td>
  </tr>
</table>

Too slow? Too much? Open **Settings**, then **Better T3**, then **Appearance**. You can set the [speed of each animation](./docs/user/appearance.md#motion) from 0.5× to 2×.

## Side by side

|                       | T3 Code                              | Better T3 Code                                             |
| --------------------- | ------------------------------------ | ---------------------------------------------------------- |
| **Apps from a chat**  | No                                   | Save, pin, export and share them                           |
| **Plans**             | Plan first, then build               | Also parallel lanes and a separate reviewer for every step |
| **1Password**         | Secret references for settings       | Also lets agents search, fill in logins and get codes      |
| **Local models**      | Only for small jobs like chat titles | Run the whole agent                                        |
| **Git**               | Diff, commit, push and pull request  | Also single lines, interactive rebase, conflicts and undo  |
| **Finding code**      | The agent searches your files        | The agent can ask a project map first                      |
| **Diagrams**          | Mermaid                              | Also PlantUML, Graphviz and charts with their source data  |
| **Chat look**         | Text and one bubble                  | Also bubbles for both sides and a deck of cards            |
| **Usage limits**      | Shows them                           | Can also stop new requests when your daily budget is gone  |
| **Product analytics** | On, can be turned off                | The server sends none                                      |

<sub>Compared with the T3 Code source from December 8, 2026. The original moves fast, so it may have caught up.</sub>

### Small things you will miss elsewhere

- [Reply to a single message](./docs/user/better-t3.md#reply-to-chat-messages) while the main agent keeps working.
- [Edit any message](./docs/user/better-t3.md#edit-chat-messages), including the one where the agent got it wrong.
- [Install tool servers](./docs/user/mcp-servers.md#find-and-install-servers) and [skills](./docs/user/skills.md) from a built-in catalog.
- [Add extensions](./docs/user/better-t3.md#chat-extensions) from npm, a Git repository or a local file, per project.
- [Keep decisions and known pitfalls](./docs/user/project-memory.md) for the next chat.
- [Turn everything lavender](./docs/user/appearance.md#pastel-theme) with the built-in Pastel theme.

Some features are off at first. Open **Settings**, then **Better T3** to pick yours.

## Build it

Already using T3 Code? Keep your chats, projects and provider settings with the migration prompt in [English](./docs/user/switch-to-better-t3.md#prompt-to-copy) or [Deutsch](./docs/user/switch-to-better-t3.md#deutsch).

There are no ready-made downloads yet, so you get to compile. First install [Vite+](https://viteplus.dev/guide/), which brings the right Node version:

```sh
curl -fsSL https://vite.plus | bash
git clone https://github.com/AlexanderDotH/better-t3code.git
cd better-t3code
vp i
```

### Try it in the browser

```sh
vp run dev
```

Open the pairing URL from the terminal. The plain address does not sign you in. In a normal clone, this keeps its data in `~/.t3/dev`, away from an installed T3 Code.

### Build the desktop app

Install the [build tools for your system](./docs/operations/00_development.md#desktop-artifacts) first. All three need Rust.

| System  | Command                     |
| ------- | --------------------------- |
| macOS   | `vp run dist:desktop:dmg`   |
| Linux   | `vp run dist:desktop:linux` |
| Windows | `vp run dist:desktop:win`   |

The unsigned build lands in `release/`.

> [!WARNING]
> The desktop app uses the same `~/.t3` folder as the official T3 Code. Back it up before the first start, and do not run both at once.

### Wake an agent

You need at least one agent that is installed and signed in. For Claude Code, run `claude auth login`. For Codex, run `codex login`. [Provider setup](./docs/user/install.md#providers) covers the others.

## When something quacks

- Bugs that also happen in the official app belong in the [original project](https://github.com/pingdotgg/t3code).
- Bugs that only happen here are ours. Issues are switched off in this repository, so send a pull request.
- The [development runbook](./docs/operations/00_development.md) and the [architecture overview](./docs/internals/01_architecture.md) explain how the code works.

## License and credits

The source code is available under the [MIT License](./LICENSE). Most of it comes from the T3 Code team and its contributors. Thank you for making it open enough to fork.

T3 Code, its name and its logos belong to T3 Tools, Inc. The MIT License does not cover them. If you publish your own fork, read the [trademark policy](./TRADEMARK.md) first.

<sub>All pictures and clips show the real interface with invented data. No ducks were paged.</sub>
