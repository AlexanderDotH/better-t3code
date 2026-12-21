# Switch from T3 Code to Better T3 Code

The [Better T3 Code desktop build](../../README.md#build-the-desktop-app) normally uses the same
data folder as T3 Code. On the same computer, keep the same account and profile. A second import
can duplicate chats. The [Welcome page](./welcome-page.md) imports selected conversations from
agent tools and leaves out attachments and tool activity.

## Prompt to copy

Use a coding agent that can work outside the running T3 Code session. If you start inside T3 Code,
save the instructions and hand off to a separate terminal before closing the app.

```text
Help me switch from T3 Code to the unofficial Better T3 Code desktop app on this computer.
Use https://github.com/AlexanderDotH/better-t3code and its current README. Keep my projects,
chats, attachments, drafts, provider and model settings, shortcuts and saved connections.

1. Check my operating system, installed version, actual T3 home, desktop profile and any remote servers.
   Check for a newer database or an existing second profile. If compatibility is unclear
   or two histories exist, stop and explain the options. Never merge databases by hand.
2. Build Better T3 Code for my platform in a separate folder. Keep the original app available.
   Tell me when to finish running tasks and close both apps and the local server myself.
   Verify that the profile is idle before backing it up.
3. Make and verify a dated, private local backup of the complete T3 home and desktop profile.
   Protect permissions. Never print or upload secrets or chats. Check available disk space.
   Keep the backup untouched. Give me the backup path and rollback steps before first launch.
4. Install the new desktop app under the same user account and use my existing data folder.
   Do not overwrite another profile or run both apps together. Leave remote servers alone.
   Let the app handle any supported upgrade. Tell me when to open it.
5. Check project and chat counts against the backup. Help me verify an older chat with
   an attachment, a draft, my providers, models and connections. Report anything missing
   and any sign-ins I need to repeat. Do not send test prompts or delete the original.
```

## Deutsch

Für den Wechsel am besten einen Agenten in einem separaten Terminal verwenden. So kann er
weiterarbeiten, wenn du T3 Code für die Sicherung schließt.

```text
Hilf mir, auf diesem Rechner von T3 Code zu Better T3 Code zu wechseln.
Verwende https://github.com/AlexanderDotH/better-t3code und die aktuelle
Bauanleitung im Repository.

Prüfe Betriebssystem, Version, Datenordner, Desktop-Profil und verbundene
Server. Bei getrennten Chatverläufen oder unklarer Kompatibilität halte
an und erkläre die Optionen. Führe keine Datenbanken von Hand zusammen.

Baue die neue Desktop-App separat. Behalte das Original. Sag mir, wann
ich laufende Aufgaben abschließen und die Apps und den lokalen Server
beenden soll. Prüfe, dass niemand mehr auf das Profil schreibt.

Erstelle und prüfe eine private lokale Sicherung des gesamten T3-Ordners
und des Desktop-Profils. Nenne mir den Sicherungspfad und den Rückweg.
Gib keine Chat-Inhalte oder Zugangsdaten aus und lade sie nirgendwo hoch.

Installiere Better T3 Code für dasselbe Benutzerkonto. Verwende das
vorhandene, kompatible Profil. Überlasse die Datenübernahme der App.
Verändere keine entfernten Server. Sag mir, wann ich die neue App
öffnen kann.

Vergleiche danach die Anzahl der Projekte und Chats mit der Sicherung.
Prüfe mit mir ältere und archivierte Chats, Anhänge, Entwürfe,
Provider und Modelle samt Einstellungen, Tastenkürzel und Verbindungen.
Melde Lücken und nötige Anmeldungen.
Lösche nichts und sende keine Testnachrichten.
```

## What to check

- The default server data folder is `~/.t3/userdata`. Check for a custom `T3CODE_HOME` or `--base-dir`.
- Development builds normally use a separate profile.
- On the first supported [V2 upgrade](./thread-migration.md), the app copies `state.sqlite` to
  `statev2.sqlite`. Never rename one database to the other.
- Some old activity stays in recovery data.
- Remote histories stay on their servers. Reconnect to those environments.
- Provider sessions, keychain entries and embedded browser sign-ins may need fresh authentication.

## Go back

Close the applications and server first. Preserve any newer data separately. Use the original
version with a working copy of the complete pre-switch backup in the original locations.
Keep the backup itself untouched. Changes made after the backup will be missing from that copy.
Workspace files and Git changes are separate from the app backup.
