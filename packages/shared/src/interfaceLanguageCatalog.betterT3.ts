import {
  BETTER_T3_FEATURE_REGISTRY,
  type BetterT3FeatureControlKind,
  type BetterT3FeatureId,
} from "@t3tools/contracts";

import {
  defineLocalizedInterfaceCatalog,
  type InterfaceCatalogLanguage,
  type InterfaceMessageTemplate,
  type LocalizedInterfaceCatalog,
} from "./interfaceLanguageCatalog.types.ts";

const betterT3SettingsCatalog = defineLocalizedInterfaceCatalog({
  "settings.betterT3.title": ["Better T3", "Better T3", "Better T3"],
  "settings.betterT3.description": [
    "Control Better T3 features without weakening correctness or data-safety guarantees.",
    "Better-T3-Funktionen steuern, ohne Korrektheits- oder Datensicherheitsgarantien abzuschwächen.",
    "Contrôlez les fonctions Better T3 sans affaiblir les garanties de fiabilité ou de sécurité des données.",
  ],
  "settings.betterT3.chatAppearanceSaveFailed": [
    "Couldn’t save chat appearance.",
    "Chat-Darstellung konnte nicht gespeichert werden.",
    "Impossible d’enregistrer l’apparence du chat.",
  ],
  "settings.betterT3.deviceScope": ["This device", "Dieses Gerät", "Cet appareil"],
  "settings.betterT3.environmentScope": [
    "Selected environment",
    "Ausgewählte Umgebung",
    "Environnement sélectionné",
  ],
  "settings.betterT3.selectEnvironment": [
    "Select an environment",
    "Umgebung auswählen",
    "Sélectionner un environnement",
  ],
  "settings.betterT3.noEnvironment": [
    "Connect an environment to change this setting.",
    "Eine Umgebung verbinden, um diese Einstellung zu ändern.",
    "Connectez un environnement pour modifier ce réglage.",
  ],
  "settings.betterT3.deviceLoading": [
    "Device preferences are still loading.",
    "Geräteeinstellungen werden noch geladen.",
    "Les préférences de l’appareil sont encore en cours de chargement.",
  ],
  "settings.betterT3.subgroup.language": ["Language", "Sprache", "Langue"],
  "settings.betterT3.subgroup.shortcuts": [
    "Keyboard shortcuts",
    "Tastenkürzel",
    "Raccourcis clavier",
  ],
  "settings.betterT3.subgroup.warnings": [
    "Errors and warnings",
    "Fehler und Warnungen",
    "Erreurs et avertissements",
  ],
  "settings.betterT3.subgroup.glass": [
    "Glass and transparency",
    "Glasdarstellung und Transparenz",
    "Verre et transparence",
  ],
  "settings.betterT3.subgroup.animations": ["Animations", "Animationen", "Animations"],
  "settings.betterT3.subgroup.chat-display": ["Display", "Darstellung", "Affichage"],
  "settings.betterT3.subgroup.messages": [
    "Editing and replies",
    "Bearbeiten und Antworten",
    "Modification et réponses",
  ],
  "settings.betterT3.subgroup.reasoning": [
    "Reasoning display",
    "Reasoning-Anzeige",
    "Affichage du raisonnement",
  ],
  "settings.betterT3.subgroup.response-metrics": [
    "Response metrics",
    "Antwortmetriken",
    "Mesures des réponses",
  ],
  "settings.betterT3.subgroup.chat-width": ["Chat width", "Chatbreite", "Largeur du chat"],
  "settings.betterT3.subgroup.composer-input": [
    "Input assistance",
    "Eingabehilfen",
    "Aide à la saisie",
  ],
  "settings.betterT3.subgroup.context-display": [
    "Context display",
    "Kontextanzeige",
    "Affichage du contexte",
  ],
  "settings.betterT3.subgroup.composer-cards": [
    "Cards and layout",
    "Karten und Layout",
    "Cartes et disposition",
  ],
  "settings.betterT3.subgroup.sidebar-layout": [
    "Layout and position",
    "Layout und Position",
    "Disposition et position",
  ],
  "settings.betterT3.subgroup.sidebar-previews": [
    "Previews and drafts",
    "Vorschauen und Entwürfe",
    "Aperçus et brouillons",
  ],
  "settings.betterT3.subgroup.sidebar-sorting": ["Sorting", "Sortierung", "Tri"],
  "settings.betterT3.subgroup.sidebar-cleanup": [
    "Automatic cleanup",
    "Automatisches Aufräumen",
    "Nettoyage automatique",
  ],
  "settings.betterT3.subgroup.sidebar-hidden": ["Hidden", "Ausgeblendet", "Masqués"],
  "settings.betterT3.subgroup.usage-display": [
    "Usage display",
    "Nutzungsanzeige",
    "Affichage de l’utilisation",
  ],
  "settings.betterT3.subgroup.daily-budget": ["Daily budget", "Tagesbudget", "Budget quotidien"],
  "settings.betterT3.subgroup.workday": ["Workday", "Arbeitstag", "Journée de travail"],
  "settings.betterT3.subgroup.usage-accounts": ["Accounts", "Konten", "Comptes"],
  "settings.betterT3.subgroup.plan-mode": ["Plan mode", "Planmodus", "Mode Plan"],
  "settings.betterT3.subgroup.fetch": ["Fetch", "Fetch", "Fetch"],
  "settings.betterT3.subgroup.context-compaction": [
    "Context compaction",
    "Kontextkompaktierung",
    "Compression du contexte",
  ],
  "settings.betterT3.subgroup.auto-reasoning": [
    "Auto Reasoning",
    "Auto Reasoning",
    "Raisonnement automatique",
  ],
  "settings.betterT3.subgroup.agent-collaboration": [
    "Collaboration",
    "Zusammenarbeit",
    "Collaboration",
  ],
  "settings.betterT3.subgroup.git": ["Git", "Git", "Git"],
  "settings.betterT3.subgroup.checkpoints": ["Checkpoints", "Checkpoints", "Points de contrôle"],
  "settings.betterT3.subgroup.chat-transfer": [
    "Chat transfer",
    "Chatübertragung",
    "Transfert des discussions",
  ],
  "settings.betterT3.subgroup.voice-access": [
    "Voice input and access",
    "Spracheingabe und Zugang",
    "Saisie vocale et accès",
  ],
  "settings.betterT3.subgroup.voice-translation": [
    "Output language and model",
    "Ausgabesprache und Modell",
    "Langue de sortie et modèle",
  ],
  "settings.betterT3.subgroup.voice-recording": [
    "Recording options",
    "Aufnahmeoptionen",
    "Options d’enregistrement",
  ],
  "settings.betterT3.subgroup.voice-cleanup": [
    "Text cleanup",
    "Textnachbearbeitung",
    "Retouche du texte",
  ],
  "settings.betterT3.subgroup.voice-project-context": [
    "Project context",
    "Projektkontext",
    "Contexte du projet",
  ],
  "settings.betterT3.subgroup.voice-transcript-transfer": [
    "Transcript transfer",
    "Transkriptübertragung",
    "Transfert des transcriptions",
  ],
  "settings.betterT3.subgroup.knowledge-graph": [
    "Project knowledge",
    "Projektwissen",
    "Connaissance du projet",
  ],
  "settings.betterT3.subgroup.resources": [
    "Resource control",
    "Ressourcensteuerung",
    "Gestion des ressources",
  ],
  "settings.betterT3.subgroup.diagnostics": ["Diagnostics", "Diagnose", "Diagnostic"],
  "settings.betterT3.subgroup.connection": [
    "Connection and compatibility",
    "Verbindung und Kompatibilität",
    "Connexion et compatibilité",
  ],
  "settings.betterT3.subgroup.mcp-skills": [
    "MCP and skills",
    "MCP und Skills",
    "MCP et compétences",
  ],
  "settings.betterT3.subgroup.privacy": ["Privacy", "Datenschutz", "Confidentialité"],
  "settings.betterT3.subgroup.one-password": ["1Password", "1Password", "1Password"],
  "settings.betterT3.project.description": [
    "What Better T3 adds to this project.",
    "Was Better T3 bei diesem Projekt ergänzt.",
    "Ce que Better T3 ajoute à ce projet.",
  ],
  "settings.betterT3.summary.on": ["On", "An", "Activé"],
  "settings.betterT3.summary.off": ["Off", "Aus", "Désactivé"],
  "settings.betterT3.category.general.description": [
    "Language and how Better T3 reports problems.",
    "Sprache und wie Better T3 Probleme meldet.",
    "Langue et signalement des problèmes.",
  ],
  "settings.betterT3.category.appearance.description": [
    "Glass, transparency, animations and the look of the window.",
    "Glas, Transparenz, Animationen und das Aussehen des Fensters.",
    "Verre, transparence, animations et apparence de la fenêtre.",
  ],
  "settings.betterT3.category.chat.description": [
    "How conversations, messages and thinking appear.",
    "Wie Unterhaltungen, Nachrichten und Denkprozesse erscheinen.",
    "Apparence des conversations, des messages et de la réflexion.",
  ],
  "settings.betterT3.category.composer.description": [
    "The input box, its controls and context cards.",
    "Das Eingabefeld, seine Bedienelemente und Kontextkarten.",
    "La zone de saisie, ses commandes et ses cartes de contexte.",
  ],
  "settings.betterT3.category.sidebar.description": [
    "Sidebar style, previews, sorting, cleanup and hidden items.",
    "Stil der Seitenleiste, Vorschauen, Sortierung, Aufräumen und Ausgeblendetes.",
    "Style de la barre latérale, aperçus, tri, nettoyage et éléments masqués.",
  ],
  "settings.betterT3.category.usage.description": [
    "Token pacing, daily budget, your workday and account usage.",
    "Token-Tempo, Tagesbudget, dein Arbeitstag und Kontonutzung.",
    "Rythme des tokens, budget quotidien, journée de travail et utilisation des comptes.",
  ],
  "settings.betterT3.category.agents.description": [
    "Fetch, planning, compaction and how agents work together.",
    "Fetch, Planung, Kompaktierung und die Zusammenarbeit der Agenten.",
    "Fetch, planification, compaction et collaboration des agents.",
  ],
  "settings.betterT3.category.workspace.description": [
    "Git workbench, checkpoints and moving chats.",
    "Git-Werkbank, Checkpoints und Chat-Übertragung.",
    "Atelier Git, points de contrôle et transfert de discussions.",
  ],
  "settings.betterT3.category.voice.description": [
    "Dictation, translation and transcript cleanup.",
    "Diktat, Übersetzung und Nachbearbeitung von Transkripten.",
    "Dictée, traduction et nettoyage des transcriptions.",
  ],
  "settings.betterT3.category.knowledge.description": [
    "Project knowledge and notes.",
    "Projektwissen und Notizen.",
    "Connaissance du projet et notes.",
  ],
  "settings.betterT3.category.system.description": [
    "Resource limits, diagnostics and connection health.",
    "Ressourcenlimits, Diagnose und Verbindungszustand.",
    "Limites de ressources, diagnostic et état de la connexion.",
  ],
  "settings.betterT3.category.integrations.description": [
    "MCP, skills and compatibility with other tools.",
    "MCP, Skills und Kompatibilität mit anderen Tools.",
    "MCP, skills et compatibilité avec d’autres outils.",
  ],
  "settings.betterT3.tab.general": ["General", "Allgemein", "Général"],
  "settings.betterT3.tab.appearance": ["Appearance", "Darstellung", "Apparence"],
  "settings.betterT3.chatWidth.label": [
    "Adjust chat width",
    "Chatbreite anpassen",
    "Ajuster la largeur du chat",
  ],
  "settings.betterT3.chatWidth.description": [
    "At 0%, the chat uses T3 Code’s default width. −100% halves it; +100% uses the full available chat area.",
    "Bei 0 % nutzt der Chat die Standardbreite von T3 Code. −100 % halbiert sie; +100 % nutzt die gesamte verfügbare Chatfläche.",
    "À 0 %, le chat utilise la largeur par défaut de T3 Code. −100 % la réduit de moitié ; +100 % utilise tout l’espace disponible.",
  ],
  "settings.betterT3.chatWidth.adjustment": [
    "Width adjustment",
    "Breitenanpassung",
    "Ajustement de la largeur",
  ],
  "settings.betterT3.chatWidth.preview.example": [
    "Example conversation",
    "Beispiel-Unterhaltung",
    "Exemple de conversation",
  ],
  "settings.betterT3.chatWidth.preview.default": [
    "T3 Code default",
    "T3-Code-Standard",
    "Largeur par défaut",
  ],
  "settings.betterT3.chatWidth.preview.request": [
    "Show me how this looks.",
    "Zeig mir, wie das aussieht.",
    "Montre-moi le résultat.",
  ],
  "settings.betterT3.chatWidth.preview.response": [
    "Your conversation stays centered. Adjust the slider to see how messages wrap and the space for your next prompt changes.",
    "Deine Unterhaltung bleibt zentriert. Bewege den Regler und sieh, wie sich die Zeilenumbrüche und der Platz für deinen nächsten Prompt verändern.",
    "Votre conversation reste centrée. Déplacez le curseur pour voir les retours à la ligne et l’espace de saisie s’adapter.",
  ],
  "settings.betterT3.tab.chat": ["Chat", "Chat", "Discussion"],
  "settings.betterT3.tab.composer": ["Composer", "Eingabe", "Rédaction"],
  "settings.betterT3.tab.sidebar": ["Sidebar", "Seitenleiste", "Barre latérale"],
  "settings.betterT3.tab.usage": ["Usage", "Nutzung", "Utilisation"],
  "settings.betterT3.tab.agents": ["Agents", "Agenten", "Agents"],
  "settings.betterT3.tab.visual": ["Visual", "Darstellung", "Visuel"],
  "settings.betterT3.reasoning.working": [
    "In Working dialog",
    "Im Working-Dialog",
    "Dans la bulle de travail",
  ],
  "settings.betterT3.reasoning.none": [
    "No thinking traces",
    "Keine Thinking-Traces",
    "Aucune trace de raisonnement",
  ],
  "settings.betterT3.reasoning.chat": ["In chat", "Im Chat", "Dans la discussion"],
  "settings.betterT3.reasoning.message": ["In message", "In der Nachricht", "Dans le message"],
  "settings.betterT3.preview.reasoning.previous": [
    "Reading the relevant files",
    "Relevante Dateien lesen",
    "Lecture des fichiers concernés",
  ],
  "settings.betterT3.preview.reasoning.current": [
    "Checking how the pieces fit together",
    "Zusammenspiel der Komponenten prüfen",
    "Vérification des interactions",
  ],
  "settings.betterT3.tab.workspace": ["Workspace", "Workspace", "Espace de travail"],
  "settings.betterT3.tab.voice": ["Voice", "Spracheingabe", "Voix"],
  "settings.betterT3.tab.knowledge": ["Knowledge", "Wissen", "Connaissances"],
  "settings.betterT3.tab.system": ["System", "System", "Système"],
  "settings.betterT3.tab.integrations": ["Integrations", "Integrationen", "Intégrations"],
  "settings.betterT3.advancedSettings": [
    "Advanced settings",
    "Erweiterte Einstellungen",
    "Réglages avancés",
  ],
  "settings.betterT3.section.agent-workflows": [
    "Agent workflows",
    "Agenten-Workflows",
    "Flux de travail des agents",
  ],
  "settings.betterT3.section.chat-layout": [
    "Chat and layout",
    "Chat und Layout",
    "Discussion et mise en page",
  ],
  "settings.betterT3.section.composer": ["Composer", "Eingabe", "Rédaction"],
  "settings.betterT3.section.workspace-source-control": [
    "Workspace and source control",
    "Workspace und Versionsverwaltung",
    "Espace de travail et gestion de sources",
  ],
  "settings.betterT3.section.voice-synchronization": [
    "Voice and synchronization",
    "Spracheingabe und Synchronisierung",
    "Voix et synchronisation",
  ],
  "settings.betterT3.section.knowledge-automation": [
    "Knowledge and automation",
    "Wissen und Automatisierung",
    "Connaissances et automatisation",
  ],
  "settings.betterT3.section.resource-protection": [
    "Resource protection",
    "Ressourcenschutz",
    "Protection des ressources",
  ],
  "settings.betterT3.section.integration-status": [
    "Integration status",
    "Integrationsstatus",
    "État des intégrations",
  ],
  "settings.betterT3.section.interface": ["Interface", "Oberfläche", "Interface"],
  "settings.betterT3.preview.live": ["Live preview", "Live-Vorschau", "Aperçu en direct"],
  "settings.betterT3.preview.agent.title": [
    "Agent workflow preview",
    "Vorschau der Agenten-Workflows",
    "Aperçu des flux d’agents",
  ],
  "settings.betterT3.preview.agent.description": [
    "Updates as you change the workflow settings below.",
    "Aktualisiert sich, wenn du die Workflow-Einstellungen unten änderst.",
    "Se met à jour lorsque vous modifiez les réglages ci-dessous.",
  ],
  "settings.betterT3.preview.agent.prompt": ["Your request", "Deine Anfrage", "Votre demande"],
  "settings.betterT3.preview.agent.plan": ["Plan", "Plan", "Plan"],
  "settings.betterT3.preview.agent.build": ["Build", "Umsetzen", "Construire"],
  "settings.betterT3.preview.agent.improved": [
    "Prompt improved",
    "Prompt verbessert",
    "Prompt amélioré",
  ],
  "settings.betterT3.preview.promptImprovement.original": [
    "Send as written",
    "Unverändert senden",
    "Envoyer tel quel",
  ],
  "settings.betterT3.preview.promptImprovement.improved": [
    "Improve wording",
    "Formulierung verbessern",
    "Améliorer la formulation",
  ],
  "settings.betterT3.preview.answer": ["Answer", "Antwort", "Réponse"],
  "settings.betterT3.preview.check": ["Review", "Prüfung", "Vérification"],
  "settings.betterT3.preview.agent.fetch.on": [
    "Example with two helpers reading files in parallel",
    "Beispiel mit zwei Helfern, die gleichzeitig Dateien lesen",
    "Exemple avec deux assistants qui lisent les fichiers en parallèle",
  ],
  "settings.betterT3.preview.agent.fetch.off": [
    "The agent searches without Fetch.",
    "Der Agent sucht ohne Fetch.",
    "L’agent effectue la recherche sans Fetch.",
  ],
  "settings.betterT3.preview.agent.parallelPlanImplementation.on": [
    "Example after you accept a suggestion to use two subagents",
    "Beispiel nach deiner Zusage für zwei Subagenten",
    "Exemple après acceptation de la suggestion de deux sous-agents",
  ],
  "settings.betterT3.preview.agent.parallelPlanImplementation.off": [
    "T3 skips the suggestion. Here the agent works alone.",
    "T3 macht keinen Vorschlag. Hier setzt der Agent den Plan allein um.",
    "T3 ne fait pas de suggestion. Ici, l’agent travaille seul.",
  ],
  "settings.betterT3.preview.agent.projectCoordination.on": [
    "Both chats want to edit login.ts. Chat B agrees to write the test.",
    "Beide Chats wollen login.ts ändern. Chat B übernimmt nach Absprache den Test.",
    "Les deux discussions visent login.ts. Après concertation, la seconde prend en charge le test.",
  ],
  "settings.betterT3.preview.agent.projectCoordination.off": [
    "Both chats can edit the same file without a warning.",
    "Beide Chats können dieselbe Datei ohne Hinweis bearbeiten.",
    "Les deux discussions peuvent modifier le même fichier sans avertissement.",
  ],
  "settings.betterT3.preview.example": ["Example", "Beispiel", "Exemple"],
  "settings.betterT3.preview.examples.agents.panel": [
    "Thread details on the right",
    "Chatdetails rechts",
    "Détails de la discussion à droite",
  ],
  "settings.betterT3.preview.examples.agents.floating": [
    "Floating list on the left",
    "Schwebende Liste links",
    "Liste flottante à gauche",
  ],
  "settings.betterT3.preview.examples.context.title": [
    "Model context",
    "Modellkontext",
    "Contexte du modèle",
  ],
  "settings.betterT3.preview.examples.context.summary": ["Checkpoint", "Zusammenfassung", "Résumé"],
  "settings.betterT3.preview.examples.context.preserved": [
    "The full chat stays available.",
    "Der vollständige Chat bleibt erhalten.",
    "L’historique complet est conservé.",
  ],
  "settings.betterT3.preview.examples.context.background": [
    "Better T3 Code",
    "Better T3 Code",
    "Better T3 Code",
  ],
  "settings.betterT3.preview.examples.context.native": ["Codex", "Codex", "Codex"],
  "settings.betterT3.compaction.codexDescription": [
    "Uses Codex’s built-in context compaction.",
    "Nutzt die integrierte Kontextkompaktierung von Codex.",
    "Utilise la compression du contexte intégrée à Codex.",
  ],
  "settings.betterT3.compaction.betterT3Description": [
    "Prepares summaries in the background. Codex takes over when no summary is ready.",
    "Bereitet Zusammenfassungen im Hintergrund vor. Falls keine Zusammenfassung bereitsteht, übernimmt Codex.",
    "Prépare des résumés en arrière-plan. Codex prend le relais si aucun résumé n’est prêt.",
  ],
  "settings.betterT3.preview.examples.git.compact": [
    "Compact Git actions",
    "Kompakte Git-Aktionen",
    "Actions Git compactes",
  ],
  "settings.betterT3.preview.examples.divider.hidden": [
    "Hide the divider",
    "Trennlinie ausblenden",
    "Masquer le séparateur",
  ],
  "settings.betterT3.preview.examples.divider.visible": [
    "Show the divider",
    "Trennlinie anzeigen",
    "Afficher le séparateur",
  ],
  "settings.betterT3.preview.examples.chat.request": [
    "Add login tests.",
    "Ergänze Login-Tests.",
    "Ajoute des tests de connexion.",
  ],
  "settings.betterT3.preview.examples.chat.reply": [
    "Cover the error case too.",
    "Prüfe auch den Fehlerfall.",
    "Couvre aussi le cas d’erreur.",
  ],
  "settings.betterT3.preview.examples.flow.code": ["Code", "Code", "Code"],
  "settings.betterT3.preview.examples.flow.tests": ["Tests", "Tests", "Tests"],
  "settings.betterT3.preview.examples.voice.title": [
    "Example: German dictation",
    "Beispiel: deutsches Diktat",
    "Exemple : dictée en allemand",
  ],
  "settings.betterT3.preview.examples.sidebar.title": [
    "Sidebar preview",
    "Sidebar-Vorschau",
    "Aperçu de la barre latérale",
  ],
  "settings.betterT3.preview.examples.sidebar.recent": [
    "Recently active",
    "Kürzlich aktiv",
    "Activité récente",
  ],
  "settings.betterT3.preview.examples.sidebar.earlier": [
    "Created recently",
    "Kürzlich erstellt",
    "Créée récemment",
  ],
  "settings.betterT3.preview.examples.sidebar.inactive": [
    "Inactive for 30 days",
    "Seit 30 Tagen inaktiv",
    "Inactive depuis 30 jours",
  ],
  "settings.betterT3.preview.examples.sidebar.merged": [
    "Branch merged",
    "Branch gemergt",
    "Branche fusionnée",
  ],
  "settings.betterT3.preview.examples.sidebar.more": [
    "{{count}} more",
    "{{count}} weitere",
    "{{count}} de plus",
  ],
  "settings.betterT3.preview.examples.sidebar.settled": [
    "Settled: {{count}}",
    "Abgelegt: {{count}}",
    "Classées : {{count}}",
  ],
  "settings.betterT3.preview.examples.sidebar.description": [
    "Example projects with up to {{count}} chat previews each. Updates with preview count, sorting, draft indicators, and settling settings.",
    "Beispielprojekte mit jeweils bis zu {{count}} Chat-Vorschauen. Reagiert auf Vorschauanzahl, Sortierung, Entwurfsanzeigen und Ablage.",
    "Projets fictifs avec au plus {{count}} aperçus chacun. Reflète le nombre d’aperçus, le tri, les brouillons et le classement.",
  ],

  "settings.betterT3.preview.promptImprovement.input": [
    "fix login bug dont change api",
    "mach den login fehler weg und lass api so",
    "corrige bug connexion touche pas api",
  ],
  "settings.betterT3.preview.promptImprovement.output": [
    "Fix the login bug. Keep the API unchanged.",
    "Behebe den Login-Fehler. Lass die API unverändert.",
    "Corrige le bug de connexion sans modifier l’API.",
  ],
  "settings.betterT3.preview.agent.workflow": ["Workflow", "Workflow", "Flux de travail"],
  "settings.betterT3.preview.agent.coordinated": ["Coordinated", "Koordiniert", "Coordonné"],
  "settings.betterT3.preview.agent.agent": ["Agent", "Agent", "Agent"],
  "settings.betterT3.preview.agent.planner": ["Planner", "Planer", "Planificateur"],
  "settings.betterT3.preview.agent.implementer": ["Implementer", "Umsetzungsagent", "Exécutant"],
  "settings.betterT3.preview.agent.reviewer": ["Reviewer", "Reviewer", "Réviseur"],
  "settings.betterT3.preview.agent.reasoning": [
    "Reasoning visible",
    "Reasoning sichtbar",
    "Raisonnement visible",
  ],
  "settings.betterT3.preview.chat.title": [
    "Chat and layout preview",
    "Vorschau für Chat und Layout",
    "Aperçu du chat et de la mise en page",
  ],
  "settings.betterT3.preview.chat.description": [
    "Shows the active presentation, sidebar, card deck, and motion settings.",
    "Zeigt Darstellung, Sidebar, Kartenstapel und Bewegungseinstellungen.",
    "Affiche la présentation, la barre latérale, les cartes et les animations.",
  ],
  "settings.betterT3.preview.chat.response": [
    "Here is the live response",
    "Hier ist die Live-Antwort",
    "Voici la réponse en direct",
  ],
  "settings.betterT3.preview.chat.thought": [
    "Inspecting files",
    "Dateien prüfen",
    "Examen des fichiers",
  ],
  "settings.betterT3.preview.chat.tool": [
    "Read settings.ts",
    "settings.ts gelesen",
    "Lecture de settings.ts",
  ],
  "settings.betterT3.preview.chat.toolGroup": [
    "Read 2 files",
    "2 Dateien gelesen",
    "2 fichiers lus",
  ],
  "settings.betterT3.preview.chat.moreTools": [
    "Show 1 more",
    "1 weiteren anzeigen",
    "Afficher 1 autre",
  ],
  "settings.betterT3.preview.chat.instant": [
    "Without animation",
    "Ohne Animation",
    "Sans animation",
  ],
  "settings.betterT3.preview.chat.smooth": [
    "Smooth character reveal",
    "Sanftes Einblenden der Zeichen",
    "Apparition fluide des caractères",
  ],
  "settings.betterT3.preview.chat.mcp": ["MCP", "MCP", "MCP"],
  "settings.betterT3.preview.chat.git": ["Git", "Git", "Git"],
  "settings.betterT3.preview.chat.prompt": ["Type a prompt", "Prompt eingeben", "Saisir un prompt"],
  "settings.betterT3.value.planBubble": [
    "Blue plan bubble",
    "Blaue Plan-Bubble",
    "Bulle de plan bleue",
  ],
  "settings.betterT3.availability.available": ["Available", "Verfügbar", "Disponible"],
  "settings.betterT3.availability.unavailable": [
    "Unavailable in the current environment",
    "In der aktuellen Umgebung nicht verfügbar",
    "Indisponible dans l’environnement actuel",
  ],
  "settings.betterT3.availability.blocked": [
    "Enable the required feature first",
    "Zuerst die erforderliche Funktion aktivieren",
    "Activez d’abord la fonction requise",
  ],
  "settings.betterT3.availability.requires": [
    "Turn on “{{feature}}” first",
    "Zuerst „{{feature}}“ einschalten",
    "Activez d’abord « {{feature}} »",
  ],
  "settings.betterT3.availability.requiresOnPage": [
    "Turn on “{{feature}}” on the {{page}} page first",
    "Zuerst „{{feature}}“ auf der Seite {{page}} einschalten",
    "Activez d’abord « {{feature}} » sur la page {{page}}",
  ],
  "settings.betterT3.availability.unsupported": [
    "Unsupported by this client or environment",
    "Von diesem Client oder dieser Umgebung nicht unterstützt",
    "Non pris en charge par ce client ou cet environnement",
  ],
  "settings.betterT3.control.configure": ["Configure", "Konfigurieren", "Configurer"],
  "settings.betterT3.control.open": ["Open", "Öffnen", "Ouvrir"],
  "settings.betterT3.control.statusEnabled": ["Enabled", "Aktiviert", "Activé"],
  "settings.betterT3.control.statusDisabled": ["Disabled", "Deaktiviert", "Désactivé"],
  "settings.betterT3.status.remoteReady": [
    "Remote ready",
    "Remote bereit",
    "Prêt pour l’accès à distance",
  ],
  "settings.betterT3.status.remoteLimited": [
    "Remote context limited",
    "Remote-Kontext eingeschränkt",
    "Contexte distant limité",
  ],
  "settings.betterT3.status.analyticsRemoved": [
    "Outbound analytics removed",
    "Ausgehende Analytics entfernt",
    "Analyse sortante supprimée",
  ],
  "settings.betterT3.status.lifecycleHealthy": [
    "Lifecycle healthy",
    "Lifecycle fehlerfrei",
    "Cycle de vie opérationnel",
  ],
  "settings.betterT3.status.lifecycleReconnecting": [
    "Reconnecting",
    "Verbindung wird wiederhergestellt",
    "Reconnexion en cours",
  ],
  "settings.betterT3.status.lifecycleAttention": [
    "Needs attention",
    "Eingriff erforderlich",
    "Nécessite votre attention",
  ],
  "settings.betterT3.status.supported": ["Supported", "Unterstützt", "Pris en charge"],
  "settings.betterT3.status.compatibilityCurrent": [
    "Current capabilities",
    "Aktuelle Funktionen",
    "Fonctionnalités actuelles",
  ],
  "settings.betterT3.status.compatibilityLimited": [
    "Limited by server version",
    "Durch Serverversion eingeschränkt",
    "Limité par la version du serveur",
  ],
  "settings.betterT3.status.unknown": ["Unknown", "Unbekannt", "Inconnu"],
  "settings.betterT3.status.unsupported": [
    "Unsupported",
    "Nicht unterstützt",
    "Non pris en charge",
  ],
  "settings.betterT3.status.projectRequired": [
    "Select a project",
    "Projekt auswählen",
    "Sélectionner un projet",
  ],
  "settings.betterT3.status.loading": ["Loading…", "Wird geladen…", "Chargement…"],
  "settings.betterT3.status.mcpRuntime": [
    "{{connected}}/{{runtime}} connected · {{attention}} need attention · {{authRequired}} need authentication",
    "{{connected}}/{{runtime}} verbunden · {{attention}} benötigen Aufmerksamkeit · {{authRequired}} benötigen Authentifizierung",
    "{{connected}}/{{runtime}} connectés · {{attention}} nécessitent une attention · {{authRequired}} nécessitent une authentification",
  ],
  "settings.betterT3.status.mcpConfiguredCount": [
    "{{status}} · {{count}} configured in T3 Code",
    "{{status}} · {{count}} in T3 Code konfiguriert",
    "{{status}} · {{count}} configurés dans T3 Code",
  ],
  "settings.betterT3.status.skillsLoaded": [
    "{{enabled}}/{{total}} enabled",
    "{{enabled}}/{{total}} aktiviert",
    "{{enabled}}/{{total}} activés",
  ],
  "settings.betterT3.status.skillsAdvertised": [
    "{{enabled}}/{{total}} advertised enabled · loaded status unknown",
    "{{enabled}}/{{total}} angekündigt aktiviert · Ladestatus unbekannt",
    "{{enabled}}/{{total}} annoncés activés · état de chargement inconnu",
  ],
  "settings.betterT3.status.skillsSummary": [
    "{{advertised}} advertised · {{loaded}} loaded",
    "{{advertised}} angekündigt · {{loaded}} geladen",
    "{{advertised}} annoncés · {{loaded}} chargés",
  ],
  "settings.betterT3.status.compatibilityCount": [
    "{{status}} · {{supported}}/{{total}} supported",
    "{{status}} · {{supported}}/{{total}} unterstützt",
    "{{status}} · {{supported}}/{{total}} pris en charge",
  ],
  "settings.betterT3.providers.additionalHeading": [
    "Additional Better T3 providers",
    "Zusätzliche Better-T3-Provider",
    "Fournisseurs Better T3 supplémentaires",
  ],
  "settings.betterT3.initialization.clean": [
    "Defaults for this new installation",
    "Standardwerte für diese neue Installation",
    "Valeurs par défaut de cette nouvelle installation",
  ],
  "settings.betterT3.initialization.existing": [
    "Existing behavior preserved",
    "Bestehendes Verhalten beibehalten",
    "Comportement existant conservé",
  ],
  "settings.betterT3.value.automatic": ["Automatic", "Automatisch", "Automatique"],
  "settings.betterT3.value.chooseModel": ["Choose model", "Modell auswählen", "Choisir un modèle"],
  "settings.betterT3.deepPlanReviewModel.default": [
    "Same as implementation",
    "Wie bei der Umsetzung",
    "Même modèle que pour l’implémentation",
  ],
  "chat.model.decision.native": ["Native decision", "Native Entscheidung", "Décision native"],
  "chat.model.decision.prompted": ["Prompted", "Prompt-basiert", "Guidé par prompt"],
  "settings.betterT3.value.unavailable": ["Unavailable", "Nicht verfügbar", "Indisponible"],
  "settings.betterT3.value.current": ["Current", "Aktuell", "Actuel"],
  "settings.betterT3.replyPresentation.inline": ["In chat", "Im Chat", "Dans le chat"],
  "settings.betterT3.replyPresentation.side-chat": [
    "In side chat",
    "Im Side-Chat",
    "Dans un chat annexe",
  ],
  "settings.betterT3.value.native": ["Native T3 Code", "Natives T3 Code", "T3 Code natif"],
  "settings.betterT3.value.better-t3": ["Better T3", "Better T3", "Better T3"],
  "settings.betterT3.value.classic": ["Classic", "Klassisch", "Classique"],
  "settings.betterT3.value.updated": [
    "Recently updated",
    "Zuletzt aktualisiert",
    "Mis à jour récemment",
  ],
  "settings.betterT3.value.created": ["Recently created", "Zuletzt erstellt", "Créé récemment"],
  "settings.betterT3.value.manual": ["Manual", "Manuell", "Manuel"],
  "settings.betterT3.value.nativeLanguage": [
    "Native language",
    "Originalsprache",
    "Langue d'origine",
  ],
  "settings.betterT3.value.english": ["English", "Englisch", "Anglais"],
  "settings.betterT3.value.off": ["Off", "Aus", "Désactivé"],
  "settings.betterT3.value.days": [
    { one: "{{count}} day", other: "{{count}} days" },
    { one: "{{count}} Tag", other: "{{count}} Tage" },
    { one: "{{count}} jour", other: "{{count}} jours" },
  ],
  "settings.betterT3.value.settleOnMerge": [
    "Settle after merge",
    "Nach dem Zusammenführen ablegen",
    "Classer après la fusion",
  ],
  "settings.betterT3.value.projectSort": [
    "Project sorting",
    "Projektsortierung",
    "Tri des projets",
  ],
  "settings.betterT3.value.threadSort": [
    "Thread sorting",
    "Chat-Sortierung",
    "Tri des discussions",
  ],
  "settings.betterT3.value.pauseAll": [
    "Pause all indexing",
    "Alle Indexierungen pausieren",
    "Suspendre toute l'indexation",
  ],
  "settings.betterT3.value.resumeAll": [
    "Resume all indexing",
    "Alle Indexierungen fortsetzen",
    "Reprendre toute l'indexation",
  ],
  "settings.betterT3.value.projectCount": [
    { one: "{{count}} project", other: "{{count}} projects" },
    { one: "{{count}} Projekt", other: "{{count}} Projekte" },
    { one: "{{count}} projet", other: "{{count}} projets" },
  ],
  "settings.betterT3.sidebarPosition.label": [
    "Sidebar position",
    "Position der Seitenleiste",
    "Position de la barre latérale",
  ],
  "settings.betterT3.sidebarStyle.title": [
    "Sidebar style",
    "Seitenleisten-Stil",
    "Style de la barre latérale",
  ],
  "settings.betterT3.sidebarStyle.description": [
    "Choose how chats are arranged in the sidebar. Boring groups them into project folders and uses the same setting as Labs.",
    "Wähle, wie Chats in der Seitenleiste angeordnet sind. Boring gruppiert sie in Projektordnern und nutzt dieselbe Einstellung wie Labs.",
    "Choisissez la disposition des discussions dans la barre latérale. Boring les regroupe par dossiers de projet et utilise le même réglage que Labs.",
  ],
  "settings.betterT3.sidebarStyle.standard": ["Standard", "Standard", "Standard"],
  "settings.betterT3.sidebarStyle.classic": ["Classic", "Klassisch", "Classique"],
  "settings.betterT3.sidebarStyle.boring": ["Boring", "Boring", "Boring"],
  "settings.betterT3.sidebarPosition.left": ["Left", "Links", "À gauche"],
  "settings.betterT3.sidebarPosition.right": ["Right", "Rechts", "À droite"],
  "settings.betterT3.mobile.transcript.title": [
    "Transcript portability",
    "Transkript-Portabilität",
    "Portabilité des transcriptions",
  ],

  "settings.betterT3.transcript.selectThread": [
    "Select a thread",
    "Chat auswählen",
    "Sélectionner une discussion",
  ],
  "settings.betterT3.transcript.empty": [
    "No active threads are available from a connected, compatible environment.",
    "Keine aktiven Chats aus einer verbundenen, kompatiblen Umgebung verfügbar.",
    "Aucune discussion active n’est disponible depuis un environnement connecté et compatible.",
  ],
  "settings.betterT3.mobile.transcript.description": [
    "Select a thread before copying its complete Markdown transcript.",
    "Wähle einen Chat aus, bevor du sein vollständiges Markdown-Transkript kopierst.",
    "Sélectionnez une discussion avant de copier sa transcription Markdown complète.",
  ],
  "settings.betterT3.mobile.transcript.selectThread": [
    "Select a thread",
    "Chat auswählen",
    "Sélectionner une discussion",
  ],
  "settings.betterT3.mobile.transcript.empty": [
    "No active threads are available in this environment.",
    "In dieser Umgebung sind keine aktiven Chats verfügbar.",
    "Aucune discussion active n’est disponible dans cet environnement.",
  ],
  "settings.betterT3.mobile.transcript.unsupported": [
    "Transcript export is not supported by this environment.",
    "Diese Umgebung unterstützt keinen Transkript-Export.",
    "Cet environnement ne prend pas en charge l’exportation des transcriptions.",
  ],
  "settings.betterT3.mobile.transcript.copy": [
    "Copy selected transcript",
    "Ausgewähltes Transkript kopieren",
    "Copier la transcription sélectionnée",
  ],
  "settings.betterT3.mobile.transcript.copying": [
    "Copying transcript…",
    "Transkript wird kopiert…",
    "Copie de la transcription…",
  ],
  "settings.betterT3.mobile.transcript.copiedTitle": [
    "Transcript copied",
    "Transkript kopiert",
    "Transcription copiée",
  ],
  "settings.betterT3.mobile.transcript.copiedDescription": [
    "The complete Markdown transcript is now on your clipboard.",
    "Das vollständige Markdown-Transkript befindet sich jetzt in der Zwischenablage.",
    "La transcription Markdown complète se trouve maintenant dans le presse-papiers.",
  ],
  "settings.betterT3.mobile.transcript.failedTitle": [
    "Could not copy transcript",
    "Transkript konnte nicht kopiert werden",
    "Impossible de copier la transcription",
  ],
  "settings.betterT3.mobile.transcript.failedDescription": [
    "Transcript export failed: {{message}}",
    "Transkript-Export fehlgeschlagen: {{message}}",
    "Échec de l’exportation de la transcription : {{message}}",
  ],
  "settings.betterT3.mobile.transcript.clipboardFailed": [
    "The clipboard could not be updated.",
    "Die Zwischenablage konnte nicht aktualisiert werden.",
    "Le presse-papiers n’a pas pu être mis à jour.",
  ],
  "settings.betterT3.mobile.diagnostics.title": [
    "Resource diagnostics",
    "Ressourcendiagnose",
    "Diagnostic des ressources",
  ],
  "settings.betterT3.mobile.diagnostics.description": [
    "Read-only resource-protection status for the selected environment.",
    "Schreibgeschützter Ressourcenschutz-Status für die ausgewählte Umgebung.",
    "État en lecture seule de la protection des ressources pour l’environnement sélectionné.",
  ],
  "settings.betterT3.mobile.diagnostics.unsupported": [
    "Resource diagnostics are not supported by this environment.",
    "Diese Umgebung unterstützt keine Ressourcendiagnose.",
    "Cet environnement ne prend pas en charge le diagnostic des ressources.",
  ],
  "settings.betterT3.mobile.diagnostics.loading": [
    "Loading resource status…",
    "Ressourcenstatus wird geladen…",
    "Chargement de l’état des ressources…",
  ],
  "settings.betterT3.mobile.diagnostics.state": [
    "Protection state",
    "Schutzstatus",
    "État de protection",
  ],
  "settings.betterT3.mobile.diagnostics.memory": ["Memory", "Arbeitsspeicher", "Mémoire"],
  "settings.betterT3.mobile.diagnostics.memoryValue": [
    "{{available}} available of {{total}}",
    "{{available}} von {{total}} verfügbar",
    "{{available}} disponibles sur {{total}}",
  ],
  "settings.betterT3.mobile.diagnostics.reserved": [
    "Reserved for agents",
    "Für Agents reserviert",
    "Réservée aux agents",
  ],
  "settings.betterT3.mobile.diagnostics.coreReserve": [
    "Core reserve",
    "Core-Reserve",
    "Réserve principale",
  ],
  "settings.betterT3.mobile.diagnostics.waitingStarts": [
    "Waiting starts",
    "Wartende Starts",
    "Démarrages en attente",
  ],
  "settings.betterT3.mobile.diagnostics.state.normal": ["Normal", "Normal", "Normal"],
  "settings.betterT3.mobile.diagnostics.state.waiting": ["Waiting", "Wartend", "En attente"],
  "settings.betterT3.mobile.diagnostics.state.throttled": ["Throttled", "Gedrosselt", "Limité"],
  "settings.betterT3.mobile.diagnostics.state.recovering": [
    "Recovering",
    "Wiederherstellung",
    "Récupération",
  ],
  "settings.betterT3.mobile.diagnostics.state.unavailable": [
    "Unavailable",
    "Nicht verfügbar",
    "Indisponible",
  ],
});

type FeatureLabel = readonly [en: string, de: string, fr: string];

const featureLabels = {
  "agent.contextCompaction": [
    "Context compaction engine",
    "Engine für Kontextkompaktierung",
    "Moteur de compression du contexte",
  ],
  "agent.contextCompactionModel": [
    "Context compaction model",
    "Modell für Kontextkomprimierung",
    "Modèle de compression du contexte",
  ],
  "chat.visualizations": [
    "Diagrams & data visualization",
    "Diagramme & Datenvisualisierung",
    "Diagrammes et visualisation des données",
  ],
  "chat.agentUi": ["Agent UI", "Agent-UI", "Interface d’agent"],
  "agent.fetch": ["Fetch", "Fetch", "Fetch"],
  "agent.fetchModel": ["Fetch model", "Fetch-Modell", "Modèle Fetch"],
  "agent.parallelPlanImplementation": [
    "Parallel plan implementation",
    "Parallele Planumsetzung",
    "Implémentation parallèle du plan",
  ],
  "agent.parallelPlanReviewer": [
    "Parallel plan reviewer",
    "Prüfmodell für parallele Pläne",
    "Réviseur du plan parallèle",
  ],
  "agent.deepPlanReviewModel": [
    "Deep Plan review model",
    "Review-Modell für Deep Plan",
    "Modèle de vérification pour Deep Plan",
  ],
  "agent.autoReasoningModel": [
    "Auto Reasoning evaluation model",
    "Auswertungsmodell für Auto Reasoning",
    "Modèle d’évaluation du raisonnement automatique",
  ],
  "agent.planMode": ["Plan Mode", "Planmodus", "Mode Plan"],
  "agent.promptImprovement": [
    "Prompt improvement",
    "Prompt-Verbesserung",
    "Amélioration du prompt",
  ],
  "agent.expandedComposerControls": [
    "Expanded composer controls",
    "Erweiterte Eingabesteuerung",
    "Commandes de saisie étendues",
  ],
  "agent.reasoningVisibility": [
    "Thinking trace display",
    "Darstellung der Thinking-Traces",
    "Affichage des traces de raisonnement",
  ],
  "agent.reasoningWorkingOverlay": [
    "Thinking trace display",
    "Darstellung der Thinking-Traces",
    "Affichage des traces de raisonnement",
  ],
  "agent.reasoningInMessage": [
    "Thinking traces in messages",
    "Thinking-Traces in Nachrichten",
    "Traces de raisonnement dans les messages",
  ],
  "chat.messageEditing": [
    "Edit chat messages",
    "Chatnachrichten bearbeiten",
    "Modifier les messages",
  ],
  "chat.messageReplies": [
    "Reply to chat messages",
    "Auf Chatnachrichten antworten",
    "Répondre aux messages",
  ],
  "chat.replyPresentation": ["Show replies", "Antworten anzeigen", "Afficher les réponses"],
  "agent.generalSubagents": ["General subagents", "Allgemeine Subagents", "Sous-agents généraux"],
  "agent.nativeSubagentDisplay": [
    "Subagent display",
    "Anzeige der Subagenten",
    "Affichage des sous-agents",
  ],
  "agent.projectCoordination": [
    "Project-agent coordination",
    "Projekt-Agenten-Koordination",
    "Coordination des agents du projet",
  ],
  "chat.workspaceCardDeck": [
    "Workspace card deck",
    "Workspace-Kartendeck",
    "Jeu de cartes de l’espace de travail",
  ],
  "chat.cardMorphing": ["Card morphing", "Karten-Morphing", "Morphing des cartes"],
  "chat.cardSwitchStyle": [
    "Card switch style",
    "Kartenwechsel-Stil",
    "Style de changement de carte",
  ],
  "chat.hideComposerDivider": [
    "Hide divider above the input",
    "Trennlinie über dem Eingabefeld ausblenden",
    "Masquer la ligne au-dessus de la zone de saisie",
  ],
  "chat.characterStreamingMotion": [
    "Streaming animation",
    "Streaming-Animation",
    "Animation du texte diffusé",
  ],
  "chat.presentationMotion": [
    "Message animation",
    "Nachrichten-Animation",
    "Animation des messages",
  ],
  "chat.microAnimations": ["Micro-animations", "Mikroanimationen", "Micro-animations"],
  "chat.largeTransitions": ["Large transitions", "Große Übergänge", "Grandes transitions"],
  "chat.smoothScrollbar": ["Smooth scrollbar", "Weiche Scrollleiste", "Barre de défilement fluide"],
  "chat.threadSearchKey": [
    "Thread search key",
    "Thread-Suche per Tastendruck",
    "Touche de recherche de fils",
  ],
  "chat.presentation": ["Chat presentation", "Chat-Darstellung", "Présentation de la discussion"],
  "chat.contextWindowSelector": [
    "Context window selector",
    "Kontextfenster-Auswahl",
    "Sélecteur de fenêtre de contexte",
  ],
  "chat.classicBubbleOnly": ["Plan presentation", "Plan-Darstellung", "Présentation du plan"],
  "chat.classicSidebar": ["Classic sidebar", "Klassische Seitenleiste", "Barre latérale classique"],
  "chat.workingStatusInHeader": [
    "Working status in top bar",
    "Arbeitsstatus in der oberen Leiste",
    "État d’activité dans la barre supérieure",
  ],
  "chat.previewCount": ["Preview count", "Vorschauanzahl", "Nombre d’aperçus"],
  "chat.sorting": ["Chat sorting", "Chat-Sortierung", "Tri des discussions"],
  "chat.settling": ["Chat settling", "Chat-Ablage", "Classement des discussions"],
  "chat.shiftClickShowLess": [
    "Shift-click Show More/Less",
    "Umschalt-Klick für mehr/weniger Chats",
    "Maj-clic pour afficher plus/moins",
  ],
  "chat.draftIndicators": ["Draft indicators", "Entwurfsanzeigen", "Indicateurs de brouillon"],
  "chat.sidebarPosition": [
    "Sidebar position",
    "Position der Seitenleiste",
    "Position de la barre latérale",
  ],
  "workspace.gitWorkbench": ["Git workbench", "Git-Werkbank", "Atelier Git"],
  "workspace.checkpoints": [
    "Checkpoint status",
    "Checkpoint-Status",
    "État des points de contrôle",
  ],
  "workspace.chatPortability": [
    "Chat portability",
    "Chat-Portabilität",
    "Portabilité des discussions",
  ],
  "voice.chatProvider": [
    "Use the chat’s provider for voice input",
    "Spracheingabe über den Anbieter des Chats",
    "Saisie vocale par le fournisseur de la discussion",
  ],
  "voice.liveMode": ["Voice mode", "Sprachmodus", "Mode vocal"],
  "voice.assemblyAiFallback": [
    "Fall back to AssemblyAI",
    "Auf AssemblyAI ausweichen",
    "Recourir à AssemblyAI",
  ],
  "voice.assemblyAi": ["AssemblyAI dictation", "AssemblyAI-Diktat", "Dictée AssemblyAI"],
  "voice.outputLanguage": [
    "Voice-output language",
    "Sprache der Sprachausgabe",
    "Langue de sortie vocale",
  ],
  "voice.transcriptPortability": [
    "Transcript portability",
    "Transkript-Portabilität",
    "Portabilité des transcriptions",
  ],
  "voice.credentials": ["Voice credentials", "Sprachzugangsdaten", "Identifiants vocaux"],
  "knowledge.graph": ["Project knowledge", "Projektwissen", "Connaissance du projet"],
  "resource.adaptiveAdmission": [
    "Adaptive admission",
    "Adaptive Zulassung",
    "Admission adaptative",
  ],
  "resource.processSuspension": [
    "OS-process suspension",
    "Betriebssystem-Prozesspausierung",
    "Suspension des processus système",
  ],
  "resource.diagnostics": [
    "Resource diagnostics",
    "Ressourcendiagnose",
    "Diagnostic des ressources",
  ],
  "integration.remoteReadiness": [
    "Remote readiness",
    "Remote-Bereitschaft",
    "Préparation à distance",
  ],
  "integration.suppressErrorsAndWarnings": [
    "Suppress Errors and Warnings",
    "Fehler und Warnungen unterdrücken",
    "Masquer les erreurs et avertissements",
  ],
  "integration.analyticsRemoval": [
    "Analytics removal",
    "Entfernung der Analyseübertragung",
    "Suppression des analyses",
  ],
  "integration.lifecycleHealth": ["Lifecycle health", "Lifecycle-Zustand", "Santé du cycle de vie"],
  "integration.mcp": ["MCP status", "MCP-Status", "État MCP"],
  "integration.skills": ["Skills status", "Skill-Status", "État des skills"],
  "integration.compatibility": [
    "Compatibility status",
    "Kompatibilitätsstatus",
    "État de compatibilité",
  ],
} as const satisfies Readonly<Record<BetterT3FeatureId, FeatureLabel>>;

const featureDescriptionOverrides: Partial<Record<BetterT3FeatureId, FeatureLabel>> = {
  "agent.fetch": [
    "For broad searches, the agent can ask helpers to read different parts of the project. They cannot edit files.",
    "Bei umfangreichen Suchen kann der Agent Helfer einsetzen, die verschiedene Teile des Projekts lesen. Sie können keine Dateien ändern.",
    "Pour les recherches étendues, des assistants peuvent lire différentes parties du projet sans pouvoir modifier les fichiers.",
  ],
  "agent.fetchModel": [
    "Choose the model that reads files for Fetch. Extra sessions can use more of your quota.",
    "Wähle das Modell, das für Fetch Dateien liest. Zusätzliche Sitzungen können mehr Kontingent verbrauchen.",
    "Choisissez le modèle qui lit les fichiers pour Fetch. Les sessions supplémentaires peuvent consommer davantage de quota.",
  ],
  "agent.parallelPlanImplementation": [
    "When a plan is ready, T3 suggests how many subagents could work in parallel if the provider supports them. You decide whether to start them.",
    "Beim fertigen Plan schlägt T3 eine Anzahl paralleler Subagenten vor, sofern der Anbieter sie unterstützt. Du entscheidest, ob sie starten.",
    "Quand le plan est prêt, T3 propose un nombre de sous-agents si le fournisseur les prend en charge. Vous décidez de les lancer ou non.",
  ],
  "agent.parallelPlanReviewer": [
    "This model estimates how many subagents could work on the plan in parallel.",
    "Dieses Modell schätzt, wie viele Subagenten den Plan parallel umsetzen können.",
    "Ce modèle estime le nombre de sous-agents qui peuvent exécuter le plan en parallèle.",
  ],
  "agent.projectCoordination": [
    "Agents in different chats can share tasks and flag overlapping work in the same project. Files stay editable.",
    "Agenten in verschiedenen Chats können sich im selben Projekt absprechen. T3 meldet Überschneidungen. Die Dateien bleiben bearbeitbar.",
    "Les agents de différentes discussions peuvent se coordonner dans un même projet. T3 signale les chevauchements sans verrouiller les fichiers.",
  ],
  "chat.shiftClickShowLess": [
    "Shift-click an expanded project to switch between all chats and the short list. With this off, the same click collapses the project.",
    "Mit Umschalt-Klick auf ein geöffnetes Projekt wechselst du zwischen allen Chats und der Kurzliste. Ohne diese Option klappt das Projekt zu.",
    "Maj-clic sur un projet ouvert alterne entre toutes les discussions et la liste courte. Sinon, le projet se replie.",
  ],
  "chat.draftIndicators": [
    "Show a pencil beside other chats with unsent drafts.",
    "Ein Stift markiert andere Chats mit einem ungesendeten Entwurf.",
    "Un crayon signale les autres discussions contenant un brouillon non envoyé.",
  ],
  "workspace.gitWorkbench": [
    "Show changes and history in the Git card alongside the quick actions.",
    "Zeige in der Git-Karte zusätzlich zu den Schnellaktionen die Änderungen und den Verlauf.",
    "Affichez les modifications et l’historique dans la carte Git avec les actions rapides.",
  ],
  "workspace.chatPortability": [
    "Review Codex, Claude Code, OpenCode, and other harness sessions before adding or updating T3 Code chats. Nothing syncs until you choose Sync selected.",
    "Prüfe Sitzungen von Codex, Claude Code, OpenCode und anderen Harnesses, bevor T3-Code-Chats hinzugefügt oder aktualisiert werden. Erst „Auswahl synchronisieren“ startet die Synchronisierung.",
    "Examinez les sessions Codex, Claude Code, OpenCode et autres avant d’ajouter ou de mettre à jour les discussions T3 Code. Rien n’est synchronisé avant de choisir « Synchroniser la sélection ».",
  ],
  "voice.chatProvider": [
    "Send audio to the chat model if it accepts recordings. Otherwise, its provider transcribes it. Comments use the first provider that can transcribe.",
    "Wenn das Modell Audio versteht, bekommt es die Aufnahme direkt. Sonst transkribiert der Anbieter sie. Für Kommentare übernimmt das der erste Anbieter mit Transkription.",
    "Si le modèle accepte l’audio, il reçoit l’enregistrement. Sinon, son fournisseur le transcrit. Pour les commentaires, le premier fournisseur compatible s’en charge.",
  ],
  "voice.liveMode": [
    "Talk to the chat hands-free. Each sentence is sent when you pause, and the agent answers in text.",
    "Sprich freihändig mit dem Chat. Jeder Satz geht raus, sobald du eine Pause machst, und der Agent antwortet als Text.",
    "Parlez à la discussion sans les mains. Chaque phrase est envoyée dès que vous marquez une pause, et l’agent répond par écrit.",
  ],
  "voice.assemblyAiFallback": [
    "Send recordings to AssemblyAI only when the chat’s provider has no voice input. Requires an API key.",
    "Sende Aufnahmen nur dann an AssemblyAI, wenn der Anbieter keine Spracheingabe unterstützt. Dafür brauchst du einen API-Schlüssel.",
    "Envoyer les enregistrements à AssemblyAI uniquement si le fournisseur ne prend pas en charge la saisie vocale. Une clé API est requise.",
  ],
  "voice.assemblyAi": [
    "Allow this environment to stream recordings to AssemblyAI for live transcription.",
    "Erlaube dieser Umgebung, Aufnahmen zur Live-Transkription an AssemblyAI zu senden.",
    "Autoriser cet environnement à envoyer les enregistrements à AssemblyAI pour les transcrire en direct.",
  ],
  "voice.transcriptPortability": [
    "Copy the complete Markdown transcript of one chat.",
    "Kopiere das vollständige Markdown-Transkript eines Chats.",
    "Copiez la transcription Markdown complète d’une discussion.",
  ],
  "resource.adaptiveAdmission": [
    "Hold new agent work back while memory is short and start it once enough is free.",
    "Hält neue Agentenarbeit zurück, solange der Arbeitsspeicher knapp ist, und startet sie, sobald genug frei ist.",
    "Retient le nouveau travail des agents tant que la mémoire manque et le démarre dès qu’il y en a assez.",
  ],
  "resource.processSuspension": [
    "Pause the fastest-growing provider process while memory stays critically short and resume it when memory recovers.",
    "Pausiert den am schnellsten wachsenden Provider-Prozess, solange der Arbeitsspeicher kritisch knapp bleibt, und setzt ihn fort, sobald sich der Speicher erholt.",
    "Met en pause le processus de fournisseur qui grossit le plus vite tant que la mémoire reste critique, puis le reprend quand elle se rétablit.",
  ],
  "resource.diagnostics": [
    "Open this environment's memory budget, waiting work and resource monitor status.",
    "Öffnet Speicherbudget, wartende Arbeit und den Zustand des Ressourcen-Monitors dieser Umgebung.",
    "Ouvre le budget mémoire, le travail en attente et l’état du moniteur de ressources de cet environnement.",
  ],
  "agent.deepPlanReviewModel": [
    "Model used for independent step reviews and the final review in Deep Plan.",
    "Modell für unabhängige Schritt-Reviews und das Abschlussreview in Deep Plan.",
    "Modèle utilisé pour les vérifications indépendantes de chaque étape et la vérification finale de Deep Plan.",
  ],
  "agent.promptImprovement": [
    "Improve wording, grammar, and clarity before sending your prompt. Preserve its language and requirements.",
    "Verbessert Formulierung, Grammatik und Klarheit vor dem Senden. Sprache und Anforderungen bleiben erhalten.",
    "Améliore la formulation, la grammaire et la clarté avant l’envoi. La langue et les exigences sont conservées.",
  ],
  "agent.contextCompaction": [
    "Choose the compaction engine for Codex chats in this environment. The full chat history stays available.",
    "Wähle die Kontextkompaktierung für Codex-Chats in dieser Umgebung. Der vollständige Chatverlauf bleibt erhalten.",
    "Choisissez le moteur de compression des conversations Codex dans cet environnement. L’historique complet reste disponible.",
  ],
  "agent.contextCompactionModel": [
    "Used by Better T3 Code. A regular model selects relevant content and summarizes it. Optionally choose a Decision Model for selection; a regular model still summarizes. Automatic prefers Luna, then the text-generation model. Conversation content goes to the chosen providers.",
    "Wird von Better T3 Code verwendet. Ein normales Modell wählt relevante Inhalte aus und fasst sie zusammen. Optional übernimmt ein Decision Model die Auswahl; ein normales Modell fasst weiterhin zusammen. Automatisch bevorzugt Luna, danach das Textgenerierungsmodell. Gesprächsinhalte gehen an die gewählten Provider.",
    "Utilisé par Better T3 Code. Un modèle classique sélectionne le contenu utile et le résume. Un Decision Model peut assurer la sélection ; un modèle classique produit toujours le résumé. Automatique privilégie Luna, puis le modèle de génération de texte. Le contenu est envoyé aux fournisseurs choisis.",
  ],
  "knowledge.graph": [
    "Shows you and your agents where things are handled and where new code belongs, with notes on how the project is laid out.",
    "Zeigt dir und deinen Agenten, wo etwas umgesetzt ist und wohin neuer Code gehört, mit Notizen zum Aufbau des Projekts.",
    "Montre, à vous comme à vos agents, où chaque chose est traitée et où placer le nouveau code, avec des notes sur l’organisation du projet.",
  ],
  "integration.suppressErrorsAndWarnings": [
    "Hide error and warning messages, including provider status banners and slow-request notices. Provider and connection state remain unchanged.",
    "Blendet Fehler- und Warnmeldungen aus, einschließlich Provider-Status-Bannern und Hinweisen auf langsame Anfragen. Provider- und Verbindungsstatus bleiben unverändert.",
    "Masque les messages d’erreur et d’avertissement, y compris les bannières d’état des fournisseurs et les requêtes lentes. L’état des fournisseurs et des connexions reste inchangé.",
  ],
  "chat.visualizations": [
    "Show diagrams and charts for learning and data analysis, and encourage agents to use them when helpful. Applies to all clients connected to this environment.",
    "Diagramme und Charts zum Lernen und zur Datenauswertung anzeigen und Agenten zur passenden Nutzung ermutigen. Gilt für alle Clients dieser Umgebung.",
    "Afficher des diagrammes pour apprendre et analyser les données, et encourager les agents à les utiliser lorsque cela aide. Pour tous les clients de cet environnement.",
  ],
  "chat.agentUi": [
    "Let agents answer with small interactive UI, such as forms, tables and dashboards, and render it in the chat. Off shows it as code. Applies to all clients connected to this environment.",
    "Agenten können mit kleinen interaktiven Oberflächen wie Formularen, Tabellen und Dashboards antworten, die im Chat angezeigt werden. Aus zeigt sie als Code. Gilt für alle Clients dieser Umgebung.",
    "Permet aux agents de répondre avec une petite interface interactive, comme des formulaires, des tableaux et des tableaux de bord, affichée dans le chat. Désactivé, elle s’affiche comme du code. Pour tous les clients de cet environnement.",
  ],
  "agent.autoReasoningModel": [
    "Used to select the reasoning level. Automatic uses the text-generation model.",
    "Wird zur Auswahl der Reasoning-Stufe verwendet. Automatisch verwendet das Textgenerierungsmodell.",
    "Utilisé pour sélectionner le niveau de raisonnement. Automatique utilise le modèle de génération de texte.",
  ],
  "agent.planMode": [
    "Start agent work in planning mode so it proposes a plan before changing files.",
    "Startet Agentenarbeit im Planmodus, damit vor Dateiänderungen zuerst ein Plan vorgeschlagen wird.",
    "Démarre le travail de l’agent en mode Plan afin de proposer un plan avant toute modification de fichiers.",
  ],
  "agent.expandedComposerControls": [
    "Show separate model and mode controls in the composer when there is room. Narrow layouts use the compact menu.",
    "Zeigt Modell- und Modussteuerung bei genügend Platz getrennt im Eingabefeld. Bei wenig Platz bleibt das kompakte Menü.",
    "Affiche séparément les commandes du modèle et du mode dans la zone de saisie si l’espace le permet. Les vues étroites gardent le menu compact.",
  ],
  "agent.generalSubagents": [
    "Allow the agent to delegate focused work to parallel subagents and show their progress.",
    "Erlaubt dem Agenten, fokussierte Aufgaben an parallele Subagents zu delegieren und ihren Fortschritt anzuzeigen.",
    "Permet à l’agent de déléguer des tâches ciblées à des sous-agents parallèles et d’afficher leur progression.",
  ],
  "agent.nativeSubagentDisplay": [
    "Show active and previous subagents in a floating list at the top left of the chat or in thread details at the top right.",
    "Zeige aktive und frühere Subagenten oben links in einer schwebenden Liste oder oben rechts in den Chatdetails.",
    "Affichez les sous-agents actifs et précédents dans une liste flottante en haut à gauche ou dans les détails de la discussion en haut à droite.",
  ],
  "agent.reasoningVisibility": [
    "Hide thinking traces, show them in chat or at the top of the response, or follow live thoughts in the Working dialog.",
    "Thinking-Traces ausblenden, im Chat oder oben in der Antwort anzeigen oder live im Working-Dialog verfolgen.",
    "Masquez les traces de raisonnement, affichez-les dans la discussion ou en haut de la réponse, ou suivez-les en direct dans la bulle de travail.",
  ],
  "agent.reasoningInMessage": [
    "Combine thinking traces at the top of the agent’s response. Until a response arrives, they stay visible in chat.",
    "Thinking-Traces oben in der Agentenantwort zusammenfassen. Bis eine Antwort vorliegt, bleiben sie im Chat sichtbar.",
    "Regroupez les traces de raisonnement en haut de la réponse de l’agent. En attendant une réponse, elles restent visibles dans la discussion.",
  ],
  "agent.reasoningWorkingOverlay": [
    "Follow live thoughts in the Working overlay as scrolling lyrics, or keep the full traces in chat. Uses your Streaming animation setting.",
    "Live-Gedanken im Working-Overlay als Lyrics-Scroller verfolgen oder die vollständigen Traces im Chat behalten. Nutzt deine Einstellung „Streaming-Animation“.",
    "Suivez les pensées en direct dans la bulle de travail comme des paroles défilantes, ou conservez les traces complètes dans la discussion. Utilise votre réglage « Animation du texte diffusé ».",
  ],
  "chat.messageEditing": [
    "Edit user and assistant messages directly in the chat. Your next message uses the corrected conversation.",
    "Nutzer- und Agentennachrichten direkt im Chat bearbeiten. Die nächste Nachricht verwendet den korrigierten Verlauf.",
    "Modifiez les messages utilisateur et assistant dans la discussion. Votre prochain message utilise la conversation corrigée.",
  ],
  "chat.messageReplies": [
    "Reply to a message in a separate topic while the main conversation continues. Reply topics use the same workspace.",
    "In einem eigenen Thema auf eine Nachricht antworten, während die Hauptunterhaltung weiterläuft. Antwortthemen nutzen denselben Workspace.",
    "Répondez à un message dans un sujet distinct pendant que la conversation principale continue. Les sujets partagent le même espace de travail.",
  ],
  "chat.replyPresentation": [
    "Choose where reply topics appear on this device.",
    "Wähle, wo Antwortthemen auf diesem Gerät angezeigt werden.",
    "Choisissez où afficher les sujets de réponse sur cet appareil.",
  ],
  "chat.sidebarPosition": [
    "Move project navigation and its controls to the left or right side.",
    "Verschiebt Projektnavigation und Bedienelemente auf die linke oder rechte Seite.",
    "Déplace la navigation du projet et ses commandes vers le côté gauche ou droit.",
  ],
  "chat.classicSidebar": [
    "Choose the classic project list or the current sidebar layout.",
    "Wähle zwischen der klassischen Projektliste und der aktuellen Seitenleiste.",
    "Choisissez entre la liste de projets classique et la barre latérale actuelle.",
  ],
  "chat.presentation": [
    "Choose Current, Classic, or Better T3. Current is the default; each mode keeps your other settings.",
    "Wähle Aktuell, Klassisch oder Better T3. Aktuell ist der Standard; deine anderen Einstellungen bleiben erhalten.",
    "Choisissez Actuel, Classique ou Better T3. Actuel est le réglage par défaut ; vos autres réglages sont conservés.",
  ],
  "chat.presentationMotion": [
    "New messages, changed files and status updates fade and slide into the chat. Only in the Better T3 chat presentation; follows the system setting for reduced motion.",
    "Neue Nachrichten, geänderte Dateien und Statusmeldungen gleiten sanft in den Chat. Nur in der Chat-Darstellung Better T3; richtet sich nach der Systemeinstellung für reduzierte Bewegung.",
    "Les nouveaux messages, les fichiers modifiés et les mises à jour d’état apparaissent en fondu dans la discussion. Uniquement avec la présentation Better T3 ; suit le réglage système de réduction des animations.",
  ],
  "chat.characterStreamingMotion": [
    "While the agent replies, new text fades in character by character instead of appearing in chunks. Follows the system setting for reduced motion.",
    "Während der Agent antwortet, blendet neuer Text Zeichen für Zeichen ein, statt in Blöcken zu erscheinen. Richtet sich nach der Systemeinstellung für reduzierte Bewegung.",
    "Pendant que l’agent répond, le nouveau texte apparaît caractère par caractère au lieu d’arriver par blocs. Suit le réglage système de réduction des animations.",
  ],
  "chat.microAnimations": [
    "Short transitions for menus, lists, tabs, icons and counters. Follows the system setting for reduced motion.",
    "Kurze Übergänge für Menüs, Listen, Tabs, Symbole und Zähler. Richtet sich nach der Systemeinstellung für reduzierte Bewegung.",
    "Brèves transitions pour les menus, les listes, les onglets, les icônes et les compteurs. Suit le réglage système de réduction des animations.",
  ],
  "chat.largeTransitions": [
    "Bigger one-shot transitions: images grow out of their thumbnail, sent messages rise into the conversation, Settings rises over the chat, themes spread from the click and opened files fly to their tab. Follows the system setting for reduced motion.",
    "Größere einmalige Übergänge: Bilder wachsen aus ihrer Vorschau, gesendete Nachrichten steigen in den Verlauf, die Einstellungen steigen über dem Chat ein, Themes breiten sich vom Klick aus und geöffnete Dateien fliegen zu ihrem Tab. Richtet sich nach der Systemeinstellung für reduzierte Bewegung.",
    "Transitions ponctuelles plus amples : les images s’agrandissent depuis leur miniature, les messages envoyés montent dans la conversation, les réglages s’élèvent au-dessus de la discussion, les thèmes se propagent depuis le clic et les fichiers ouverts volent vers leur onglet. Suit le réglage système de réduction des animations.",
  ],
  "chat.smoothScrollbar": [
    "The chat scrollbar glides to its new position and follows the pointer directly while you drag it. Follows the system setting for reduced motion.",
    "Die Scrollleiste im Chat gleitet an ihre neue Position und folgt beim Ziehen direkt dem Zeiger. Richtet sich nach der Systemeinstellung für reduzierte Bewegung.",
    "La barre de défilement de la discussion glisse vers sa nouvelle position et suit directement le pointeur quand vous la faites glisser. Suit le réglage système de réduction des animations.",
  ],
  "chat.threadSearchKey": [
    "Tap ⌘ and ⌃ together, without another key, to open the thread search. Ctrl and the Windows key do the same on Windows and Linux.",
    "⌘ und ⌃ gemeinsam antippen, ohne eine weitere Taste, öffnet die Thread-Suche. Unter Windows und Linux tun das Strg und die Windows-Taste.",
    "Appuyer ensemble sur ⌘ et ⌃, sans autre touche, ouvre la recherche de fils. Ctrl et la touche Windows font de même sous Windows et Linux.",
  ],
  "chat.contextWindowSelector": [
    "Use the native T3 Code menu or the Better T3 slider for Codex. Only one is shown; your selected context size is preserved.",
    "Nutzt das native T3-Code-Menü oder den Better-T3-Regler für Codex. Nur eine Auswahl wird angezeigt; die gewählte Kontextgröße bleibt erhalten.",
    "Utilise le menu natif de T3 Code ou le curseur Better T3 pour Codex. Un seul est affiché ; la taille de contexte choisie est conservée.",
  ],
  "chat.workingStatusInHeader": [
    "Show a running agent's timer and token totals compactly in the middle of the chat's top bar instead of above the composer.",
    "Zeigt Laufzeit und Token-Summen eines laufenden Agenten kompakt mittig in der oberen Chat-Leiste statt über dem Eingabefeld.",
    "Affiche la durée et le total des tokens d’un agent en cours de façon compacte au centre de la barre supérieure, au lieu d’au-dessus de la zone de saisie.",
  ],
  "chat.classicBubbleOnly": [
    "Use the native T3 Code plan, or move active plan progress into a blue bubble above the Card Deck composer. The bubble requires Card Deck.",
    "Nutze den nativen T3-Code-Plan oder verschiebe den aktiven Planfortschritt in eine blaue Bubble über dem Card-Deck-Composer. Die Bubble benötigt das Card Deck.",
    "Utilisez le plan T3 Code natif ou déplacez la progression du plan actif dans une bulle bleue au-dessus du compositeur Card Deck. La bulle nécessite Card Deck.",
  ],
  "chat.workspaceCardDeck": [
    "Stack Chat, MCP, and Git as quick-switch cards around the composer.",
    "Stapelt Chat, MCP und Git als schnell wechselbare Karten um das Eingabefeld.",
    "Empile Chat, MCP et Git sous forme de cartes accessibles rapidement autour de la zone de saisie.",
  ],
  "chat.cardMorphing": [
    "Animate the switch between Chat, Git and MCP in the workspace card deck above the composer. When off, cards switch instantly.",
    "Animiert den Wechsel zwischen Chat, Git und MCP im Workspace-Kartendeck über dem Eingabefeld. Ausgeschaltet wechseln die Karten sofort.",
    "Anime le passage entre Chat, Git et MCP dans le jeu de cartes au-dessus de la zone de saisie. Désactivé, les cartes changent instantanément.",
  ],
  "chat.cardSwitchStyle": [
    "Choose how the cards of the workspace card deck move when you switch between Chat, Git and MCP. Click the example to play it.",
    "Wähle, wie sich die Karten des Workspace-Kartendecks beim Wechsel zwischen Chat, Git und MCP bewegen. Klicke auf das Beispiel, um es abzuspielen.",
    "Choisissez comment les cartes du jeu de cartes bougent quand vous passez de Chat à Git ou MCP. Cliquez sur l’exemple pour le lire.",
  ],
  "chat.hideComposerDivider": [
    "Hide the horizontal line above the input when no status cards are shown. Status cards and requests remain visible when needed.",
    "Blendet die horizontale Linie über dem Eingabefeld aus, wenn keine Statuskarten angezeigt werden. Statuskarten und Rückfragen bleiben bei Bedarf sichtbar.",
    "Masque la ligne horizontale au-dessus de la zone de saisie lorsqu’aucune carte d’état n’est affichée. Les cartes d’état et les demandes restent visibles si nécessaire.",
  ],
};

export type BetterT3FeatureMessageKey = `betterT3.${BetterT3FeatureId}.${"label" | "description"}`;

function featureDescription(
  language: InterfaceCatalogLanguage,
  controlKind: BetterT3FeatureControlKind,
  label: string,
): string {
  const descriptions = {
    en: {
      switch: `Enable or disable ${label}.`,
      selector: `Choose the setting used for ${label}.`,
      action: `Open the controls for ${label}.`,
      link: `Open the owning settings for ${label}.`,
      "status-only": `View the current status of ${label}.`,
    },
    de: {
      switch: `${label} ein- oder ausschalten.`,
      selector: `Die Einstellung für ${label} auswählen.`,
      action: `Die Steuerung für ${label} öffnen.`,
      link: `Die zuständigen Einstellungen für ${label} öffnen.`,
      "status-only": `Den aktuellen Status von ${label} anzeigen.`,
    },
    fr: {
      switch: `Activer ou désactiver ${label}.`,
      selector: `Choisir le réglage utilisé pour ${label}.`,
      action: `Ouvrir les commandes de ${label}.`,
      link: `Ouvrir les réglages responsables de ${label}.`,
      "status-only": `Afficher l’état actuel de ${label}.`,
    },
  } as const;
  return descriptions[language][controlKind];
}

function buildFeatureCatalog(): LocalizedInterfaceCatalog<BetterT3FeatureMessageKey> {
  const messages = {
    en: {} as Record<BetterT3FeatureMessageKey, InterfaceMessageTemplate>,
    de: {} as Record<BetterT3FeatureMessageKey, InterfaceMessageTemplate>,
    fr: {} as Record<BetterT3FeatureMessageKey, InterfaceMessageTemplate>,
  };
  const keys: BetterT3FeatureMessageKey[] = [];
  for (const descriptor of BETTER_T3_FEATURE_REGISTRY) {
    const labelKey = `betterT3.${descriptor.id}.label` as const;
    const descriptionKey = `betterT3.${descriptor.id}.description` as const;
    keys.push(labelKey, descriptionKey);
    for (const [index, language] of ["en", "de", "fr"].entries()) {
      const label = featureLabels[descriptor.id][index]!;
      messages[language as InterfaceCatalogLanguage][labelKey] = label;
      messages[language as InterfaceCatalogLanguage][descriptionKey] =
        featureDescriptionOverrides[descriptor.id]?.[index] ??
        featureDescription(language as InterfaceCatalogLanguage, descriptor.controlKind, label);
    }
  }
  return { keys: Object.freeze(keys), messages };
}

const featureCatalog = buildFeatureCatalog();

export type BetterT3SettingsMessageKey = (typeof betterT3SettingsCatalog.keys)[number];
export type BetterT3InterfaceMessageKey = BetterT3SettingsMessageKey | BetterT3FeatureMessageKey;

export const betterT3InterfaceCatalog: LocalizedInterfaceCatalog<BetterT3InterfaceMessageKey> = {
  keys: Object.freeze([...betterT3SettingsCatalog.keys, ...featureCatalog.keys]),
  messages: {
    en: { ...betterT3SettingsCatalog.messages.en, ...featureCatalog.messages.en },
    de: { ...betterT3SettingsCatalog.messages.de, ...featureCatalog.messages.de },
    fr: { ...betterT3SettingsCatalog.messages.fr, ...featureCatalog.messages.fr },
  },
};
