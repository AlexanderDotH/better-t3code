import { CHAT_VISUAL_MODES } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { msg } from "gt-react";

import type { SettingsSearchItem } from "../../components/settings/settingsSearch";

/** Voice has no page of its own: its settings are a category of the Better T3 page. */
export const BETTER_T3_VOICE_SETTINGS = {
  to: "/settings/better-t3",
  category: msg("Voice"),
} as const;

const VOICE_SETTINGS = BETTER_T3_VOICE_SETTINGS;

// Each group follows the upstream entry it names, so equally ranked results keep their order.
const BETTER_T3_SETTINGS_SEARCH_GROUPS = [
  {
    after: null,
    items: [
      {
        id: "chat-presentation",
        title: msg("Chat presentation"),
        to: "/settings/better-t3",
        targetId: "chat.presentation",
        searchTerms: [
          "Chat-Darstellung Présentation conversation transcript",
          ...(["en", "de", "fr"] as const).flatMap((language) => {
            const translate = createInterfaceTranslator({ language, locale: language }).message;
            return CHAT_VISUAL_MODES.map((mode) => translate(`settings.chatVisuals.${mode}`));
          }),
        ],
      },
      {
        id: "chat-presentation-motion",
        title: msg("Message animation"),
        to: "/settings/better-t3",
        targetId: "chat.presentationMotion",
        searchTerms: [
          "Nachrichten-Animation Animation des messages Better T3 transitions Better-T3-Übergänge motion fade reduced movement speed Tempo Geschwindigkeit Animationsgeschwindigkeit vitesse",
        ],
      },
      {
        id: "chat-micro-animations",
        title: msg("Micro-animations"),
        to: "/settings/better-t3",
        targetId: "chat.microAnimations",
        searchTerms: [
          "Mikroanimationen Micro animations motion menus lists tabs icons counters hover reduced movement speed Tempo Geschwindigkeit Animationsgeschwindigkeit vitesse",
        ],
      },
      {
        id: "chat-large-transitions",
        title: msg("Large transitions"),
        to: "/settings/better-t3",
        targetId: "chat.largeTransitions",
        searchTerms: [
          "Große Übergänge Grandes transitions large motion animation images messages settings theme reveal files reduced movement speed Tempo Geschwindigkeit Animationsgeschwindigkeit vitesse Sendeanimation senden bestehender Chat sending in an existing chat",
        ],
      },
      {
        id: "chat-first-message-transition",
        title: msg("First message transition"),
        to: "/settings/better-t3",
        targetId: "chat.largeTransitions",
        searchTerms: [
          "Erste Nachricht Übergang Abheben Falten Wortwelle Lift off Fold Word wave animation new chat erster Chat",
        ],
      },
      {
        id: "chat-smooth-scrollbar",
        title: msg("Smooth scrollbar"),
        to: "/settings/better-t3",
        targetId: "chat.smoothScrollbar",
        searchTerms: [
          "Weiche Scrollleiste Barre de défilement fluide smooth scrollbar scroll thumb glide animation reduced movement speed Tempo Geschwindigkeit Animationsgeschwindigkeit vitesse",
        ],
      },
      {
        id: "chat-thread-search-key",
        title: msg("Thread search key"),
        to: "/settings/better-t3",
        targetId: "chat.threadSearchKey",
        searchTerms: [
          "Thread-Suche per Tastendruck super key spotlight command control ctrl meta AI search threads shortcut",
        ],
      },
      {
        id: "chat-visualizations",
        title: msg("Diagrams & data visualization"),
        to: "/settings/better-t3",
        targetId: "chat.visualizations",
        searchTerms: [
          "Diagramme Datenvisualisierung Lernen Auswertung UML Mermaid PlantUML Graphviz Vega charts learning management",
        ],
      },
      {
        id: "chat-agent-ui",
        title: msg("Agent UI"),
        to: "/settings/better-t3",
        targetId: "chat.agentUi",
        searchTerms: [
          "OpenUI interactive forms tables dashboards apps Formulare Oberfläche generative UI",
        ],
      },
      {
        id: "better-t3",
        title: msg("Better T3"),
        to: "/settings/better-t3",
        searchTerms: ["features presets workflow chat visual workspace cards provider switching"],
      },
      {
        id: "macos-window-transparency",
        title: msg("macOS window transparency"),
        to: "/settings/better-t3",
        targetId: "macos-window-transparency",
        searchTerms: ["vibrancy glass translucent background"],
        desktopOnly: true,
        macOnly: true,
      },
      {
        id: "response-metrics",
        title: msg("Response details"),
        to: "/settings/better-t3",
        category: "Chat",
        searchTerms: [
          "tokens per second speed throughput latency TTFT time to first token context response usage",
          "Antwortdetails Token Geschwindigkeit Kontext Zeit erster Token",
        ],
      },
      {
        id: "show-reasoning",
        title: msg("Thinking trace display"),
        to: "/settings/better-t3",
        targetId: "agent.reasoningVisibility",
        searchTerms: [
          "reasoning visibility summary show reasoning thinking traces Gedanken Denkprozess Begründung anzeigen ausblenden none no thinking traces classic chat working dialog overlay lyrics scroller",
        ],
      },
      {
        id: "message-editing",
        title: msg("Edit chat messages"),
        to: "/settings/better-t3",
        targetId: "chat.messageEditing",
        searchTerms: [
          "edit messages assistant user inline save correction Nachrichten bearbeiten Agent Antwort Korrektur speichern",
        ],
      },
      {
        id: "harness-chat-sync",
        title: msg("Harness chat synchronization"),
        to: "/settings/better-t3",
        targetId: "workspace.chatPortability",
        searchTerms: ["Codex Claude Cursor sessions import history sync"],
        environmentOnly: true,
      },
      {
        id: "better-t3-mcp-workspace",
        title: msg("MCP servers and skills"),
        to: "/settings/better-t3",
        searchTerms: [
          msg(
            "tools permissions authorization workspace servers install skill instructions providers",
          ),
        ],
        environmentOnly: true,
      },
      {
        id: "import-chats",
        title: msg("Import Chats"),
        to: "/settings/import-chats",
        searchTerms: ["conversation history migration"],
      },
      {
        id: "voice-input",
        title: msg("Voice input"),
        ...VOICE_SETTINGS,
        targetId: "better-t3-group-voice",
        searchTerms: [
          "AssemblyAI chat provider fallback dictation transcript speech translation Spracheingabe Anbieter",
        ],
      },
      {
        id: "voice-credentials",
        title: msg("AssemblyAI API key"),
        to: "/settings/better-t3",
        targetId: "voice.credentials",
        searchTerms: ["voice speech credentials token Sprachzugangsdaten"],
      },
      {
        id: "voice-translation-model",
        secondary: true,
        title: msg("Voice translation model"),
        to: "/settings/better-t3",
        searchTerms: ["dictation translation English Sprache Übersetzung"],
      },
      {
        id: "voice-cleanup-mode",
        title: msg("Transcript cleanup"),
        to: "/settings/better-t3",
        searchTerms: ["voice cleanup mode Nachbearbeitung Sprachausgabe nettoyage"],
      },
      {
        id: "voice-cleanup-model",
        title: msg("Transcript cleanup model"),
        to: "/settings/better-t3",
        searchTerms: ["voice cleanup model Nachbearbeitungsmodell"],
      },
      {
        id: "voice-cleanup-instructions",
        title: msg("Transcript cleanup instructions"),
        to: "/settings/better-t3",
        searchTerms: ["voice custom cleanup prompt Anweisungen"],
      },
      {
        id: "voice-recording-options",
        title: msg("Voice recording and cleanup"),
        to: "/settings/better-t3",
        searchTerms: [
          "AssemblyAI speech model latency VAD vocabulary file references advanced interpretation three transcripts erweiterter Modus Interpretationsmodell mode avancé interprétation Nachbearbeitung Bereinigung Spracherkennung",
        ],
      },
      {
        id: "project-speech-context",
        title: msg("Project keywords"),
        to: "/settings/projects",
        scope: "project",
        searchTerms: [
          "voice project speech context profile index indexing reindex keywords keyterms terminology AssemblyAI dictation vocabulary Sprachkontext Schlüsselwörter Indexierung",
        ],
      },
      {
        id: "prompt-improvement",
        title: msg("Prompt improvement"),
        to: "/settings/better-t3",
        targetId: "agent.promptImprovement",
        searchTerms: ["improve prompts before sending refine Prompt-Verbesserung"],
      },
      {
        id: "interface-language",
        title: msg("Interface language"),
        to: "/settings/general",
        targetId: "language",
        secondary: true,
        searchTerms: ["language locale English Deutsch German français French system"],
      },
    ],
  },
  {
    after: "setting-glass-opacity",
    items: [
      {
        id: "setting-chat-content-width",
        title: msg("Adjust chat width"),
        to: "/settings/better-t3",
        searchTerms: [
          "layout visual conversation messages wide narrow default percentage Chatbreite Breitenanpassung",
        ],
      },
    ],
  },
  {
    after: "project-grouping",
    items: [
      {
        id: "better-t3-sidebar-icons",
        title: msg("Sidebar icons"),
        to: "/settings/better-t3",
        searchTerms: [
          msg("hide show sidebar tabs pull requests issues usage"),
          msg("Apps"),
          msg("Extensions"),
          "icons navigation footer sidebar symbols puzzle analytics",
        ],
      },
    ],
  },
  {
    after: "project-order",
    items: [
      {
        id: "hidden-projects",
        title: msg("Hidden projects"),
        to: "/settings/better-t3",
        searchTerms: [
          "hide show unhide restore bring back projects sidebar ausgeblendete Projekte einblenden projets masqués",
        ],
      },
      {
        id: "hidden-chats",
        title: msg("Hidden chats"),
        to: "/settings/better-t3",
        searchTerms: [
          "hide show unhide restore bring back chats threads conversations sidebar ausgeblendete Chats einblenden discussions masquées",
        ],
      },
    ],
  },
  {
    after: "dictation-shortcut-mode",
    items: [
      {
        id: "voice-mode",
        title: msg("Voice mode"),
        ...VOICE_SETTINGS,
        searchTerms: [msg("live voice talk conversation speak hands-free orb agent")],
      },
      {
        id: "voice-mode-pause",
        title: msg("Pause before sending"),
        ...VOICE_SETTINGS,
        searchTerms: [msg("voice mode silence sentence delay wait")],
      },
      {
        id: "voice-mode-live-model",
        title: msg("Live model"),
        ...VOICE_SETTINGS,
        environmentOnly: true,
        searchTerms: [msg("voice mode agent model fast automatic faster service tier")],
      },
      {
        id: "voice-mode-providers",
        title: msg("Providers the live agent may delegate to"),
        ...VOICE_SETTINGS,
        environmentOnly: true,
        searchTerms: [msg("voice mode delegate subagent provider billing")],
      },
      {
        id: "voice-mode-models",
        title: msg("Voice mode model ranking"),
        ...VOICE_SETTINGS,
        environmentOnly: true,
        searchTerms: [
          msg("voice mode quality speed benchmark artificial analysis openrouter exclude"),
        ],
      },
    ],
  },
  {
    after: "skills-in-slash-menu",
    items: [
      {
        id: "composer-layout",
        title: msg("Composer layout"),
        to: "/settings/better-t3",
        searchTerms: [
          "classic current legacy composer model picker layout",
          "klassisch aktuell alter Composer Modellauswahl",
          "classique actuel composeur sélecteur modèle",
        ],
      },
    ],
  },
  {
    after: "composer-rich-text",
    items: [
      {
        id: "legacy-context-window-indicator",
        title: msg("Context usage indicator"),
        to: "/settings/better-t3",
        category: "Composer",
        searchTerms: [
          "context window composer meter usage tokens circle ring limit",
          "Kontextnutzung Kontextanzeige jetons utilisation contexte indicateur",
        ],
      },
      {
        id: "composer-collapse",
        title: msg("Collapse composer on scroll"),
        to: "/settings/better-t3",
        searchTerms: ["composer rest resting scroll wheel conversation timeline shrink minimize"],
      },
    ],
  },
  {
    after: "text-generation-model",
    items: [
      {
        id: "context-compaction-engine",
        title: msg("Context compaction engine"),
        to: "/settings/better-t3",
        targetId: "agent.contextCompaction",
        category: "Agents",
        scope: "environment",
        searchTerms: [
          "codex compact compaction custom context engine native background summaries Better T3 Code",
          "Kontextkompaktierung Kontextkomprimierung Zusammenfassung Hintergrund eigene Engine",
          "compression contexte moteur résumé",
        ],
      },
      {
        id: "context-compaction-model",
        title: msg("Context compaction model"),
        to: "/settings/better-t3",
        targetId: "agent.contextCompactionModel",
        category: "Agents",
        scope: "environment",
        searchTerms: [
          "Better T3 Code context compact compaction summary decision model automatic Luna",
          "Modell Kontextkompaktierung Kontextkomprimierung Zusammenfassung automatisch",
        ],
      },
    ],
  },
  {
    after: "mobile-app",
    items: [
      {
        id: "better-t3-tour",
        title: msg("Better T3 Code tour"),
        to: "/settings/about",
        searchTerms: [
          msg(
            "Better T3 tour demo extensions Fetch timing project knowledge Deep Plan 1Password apps Git project memory",
          ),
        ],
      },
    ],
  },
  {
    after: "provider-health-check-interval",
    items: [
      {
        id: "usage-limits-placement",
        title: msg("Usage limits in thread details"),
        to: "/settings/better-t3",
        searchTerms: [
          msg("usage limits widget banner composer thread details card panel move place quota"),
        ],
      },
      {
        id: "cursor-keychain-usage",
        title: msg("Cursor account usage"),
        to: "/settings/better-t3",
        searchTerms: [
          msg("legacy Cursor CLI login macOS Keychain Grok Build account usage limits"),
        ],
        cursorKeychainOnly: true,
      },
    ],
  },
  {
    after: "secret-providers-add",
    items: [
      {
        id: "one-password-vault",
        title: msg("1Password"),
        to: "/settings/better-t3",
        searchTerms: [
          "1password vault passwords logins one-time codes 2fa totp op cli agents Tresor Passwörter Einmalcodes coffre mots de passe",
        ],
        environmentOnly: true,
      },
    ],
  },
] as const satisfies ReadonlyArray<{
  readonly after: string | null;
  readonly items: ReadonlyArray<SettingsSearchItem>;
}>;

type BetterT3SettingsSearchItem =
  (typeof BETTER_T3_SETTINGS_SEARCH_GROUPS)[number]["items"][number];

/** Upstream's search entries with the fork's own placed among them. */
export function withBetterT3SettingsSearchItems<const T extends SettingsSearchItem>(
  upstream: ReadonlyArray<T>,
): ReadonlyArray<T | BetterT3SettingsSearchItem> {
  const upstreamIds = new Set(upstream.map((item) => item.id));
  const following = new Map<string, ReadonlyArray<BetterT3SettingsSearchItem>>();
  const leading: BetterT3SettingsSearchItem[] = [];
  // An entry whose anchor upstream dropped stays searchable at the end.
  const trailing: BetterT3SettingsSearchItem[] = [];
  for (const group of BETTER_T3_SETTINGS_SEARCH_GROUPS) {
    if (group.after === null) leading.push(...group.items);
    else if (upstreamIds.has(group.after)) following.set(group.after, group.items);
    else trailing.push(...group.items);
  }
  return [
    ...leading,
    ...upstream.flatMap((item) => [item, ...(following.get(item.id) ?? [])]),
    ...trailing,
  ];
}
