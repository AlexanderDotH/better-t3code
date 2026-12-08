# Messages and context

Give the agent a task in the composer. Add files, quote a previous response, or
include a skill when the task needs more context.

Messages can contain up to 120,000 characters. Longer drafts stay in the composer
so you can shorten them or split them into several messages.

Pasting 32 KiB or more of text adds that fragment as a text-file attachment so
the agent can inspect it without filling the model context. A smaller paste also
becomes an attachment when inserting it would exceed the message limit. On a
hardware keyboard, use `Cmd+Shift+V` on Apple devices or `Ctrl+Shift+V` elsewhere
to keep a large paste editable in the composer instead.

## Formatting

The composer writes Markdown and shows it styled as you type. Markers such as
`**` stay in the text and show beside the styled words when your cursor is on
them. Lines starting with `- `, `1. `, `- [ ] `, `> `, `# ` or `---` become lists,
task lists, quotes, headings and rules; ` ``` ` followed by Enter opens a code
block. What you typed is what the agent receives, markers and numbering
included, and `#1234` without a space still looks up a pull request.

Enter sends. In a list or quote, **Shift+Enter** continues it, and Shift+Enter
on an empty line moves out one level, then leaves it; **Tab** nests a list item
under the one above and **Shift+Tab** moves it back out. In a code block, Enter
starts a new line at the current indentation, **Tab** and **Shift+Tab** indent
the selected lines, and a closing ` ``` ` followed by Enter, or two blank lines
at the end, leave the block. **Backspace** at the start of a code block turns it
back into plain lines. Choose the language in a code block's corner to change
it. Very large code blocks are shown without syntax highlighting.

## Attach files

Attach up to 100 files per message. Each image can be up to 10 MiB, with at most
80 MiB of images in one message. Other files, including videos, can be up to
50 MiB each, subject to the environment's upload support and limit. The agent
receives them on the environment's machine. Provider and model limits still
apply, including images already in the conversation. A video attachment gives
the agent a file path; only [Antigravity](./providers-antigravity.md#skills-and-attachments)
sends supported videos to Gemini models as video.

Uploads begin when you add an attachment. All uploads must finish before the
message can send. Retry or remove a failed upload. On web and desktop, reloading
before an upload finishes requires you to attach that file again.

You can drag or paste images into the web or desktop composer. HEIC and HEIF
photos are converted to JPEG there and when selected from the mobile photo
library; photos over the image limit are also resized to fit. On mobile, you can
also send files to T3 Code through another app's system share sheet.
On Android, you can also drag images from another app into the message input
in split screen.

See [images and videos](#images-and-videos-in-messages) for previewing and saving media.

## Send while the agent is working

On web and desktop, choose **Settings → Chat → Follow-up behavior** to queue
new messages for a later turn or steer the running turn immediately. The setting
applies to this client; already queued messages keep their place. Queued messages
are saved on the server and can be edited or removed before they send.
When Enter sends, `Cmd+Enter` on macOS or `Ctrl+Enter` on Windows and Linux uses
the opposite action: it steers when your default is Queue and queues when your
default is Steer.
If your **Send shortcut** requires `Cmd+Enter` or `Ctrl+Enter`, that shortcut uses
your default follow-up behavior; add **Shift** to use the opposite action. This
applies only to multiline messages when you choose the multiline send option.

Use `Cmd+Shift+Enter` on macOS or `Ctrl+Shift+Enter` on Windows and Linux to send
the oldest queued message as a steer. This leaves the current draft intact and
requires an active turn that supports steering. If that shortcut sends the opposite
action for your draft, move focus outside the composer to steer the queued message. Change
`thread.steerQueuedMessage` in **Settings → Keybindings** to use another shortcut.

Press `Option+Up` on macOS or `Alt+Up` on Windows and Linux with the cursor at the
start of the composer to edit the most recently queued message. Change
`thread.editQueuedMessage` to use another shortcut.

Mobile has the same choice under **Settings → Chat**. While a turn is
running the send button shows which action it will take. Long-press it to use the
other action for a single message, or hold `Cmd` while sending from a hardware
keyboard. The button only offers Steer when the running agent supports it.

## Queue messages offline on mobile

Mobile keeps local copies of draft attachments, so you can preview them and queue
messages while disconnected. Uploads resume when you reconnect. Drafts and queued
messages survive app restarts. Signing out of T3 Connect keeps that work on your
device until you sign back into the same account.

## Custom models

On web and desktop, use Settings → Providers → **Models** to add an unlisted model with a custom
name and options. Only options supported by the provider integration affect turns. Antigravity
uses its account catalog and does not support custom models.

To rename a built-in model on every client, edit the server's `settings.json` in its `userdata`
directory. Add a custom model entry with the built-in model ID and a new name under that provider
instance:

```json
{
  "providerInstances": {
    "codex": {
      "driver": "codex",
      "config": { "customModels": [{ "slug": "gpt-5.5", "name": "Team GPT" }] }
    }
  }
}
```

## New thread defaults

New threads remember the last provider, model and model options, permissions, and
planning mode you used for that project in the current environment. Changing a
composer choice or sending a message remembers these choices; opening an older
thread does not. They survive restarts and are shared across web, desktop, and
mobile connected to that environment.

Remembered choices take precedence over initial defaults. Changing or resetting
the project's model or permission default makes that setting apply again. Branch
and worktree choices still use the project's workspace defaults.

A new thread starts with empty history. Attachments, message context, chats
selected for Deep Plan, and agent sessions do not carry over.

Leaving reasoning level or service tier unset uses the provider's own configuration.

On web and desktop, a Codex model that advertises context choices offers **Context window** in the
composer's model controls. Choose from that model's supported sizes, or return to its default.
On mobile, tap the model name in the composer to change **Context window**.
The choice is remembered with the project's other model options.

## Quote an assistant response

On web and desktop, select text within one assistant response and choose
**Cite in composer**. You can add a comment about the quote and write instructions
around it.

Select the quote in a draft or sent message to return to its source. If the source
is unavailable or has changed, the saved quote remains readable.

The chip shows your comment when it has one, or a short quote preview otherwise. Use the pencil
button to add or change the comment. To remove the citation, place the caret beside its chip and
delete it like other inline context. Copying, reloading, and restoring a
[stashed prompt](#prompt-stash) keep each comment
with its quote, and sending tells the agent which words were quoted and which comment you wrote.
The quoted text and comment count toward the message limit.

Mobile displays saved quotes and comments, but does not create citations or
navigate to their sources.

## Recall a sent prompt

Press `ArrowUp` in an empty composer to bring back the last prompt you sent in this thread. Press
`ArrowUp` again to go further back, and `ArrowDown` to come forward. Moving forward past the newest
prompt clears the composer. Recall walks the prompts loaded in the thread. Attachments, terminal
context, and other extras from the original message are not restored, only the text you typed. A
composer that holds an attachment or a picked element does not count as empty.

When the composer has text, the arrow keys move the caret as usual. Recall takes over only while
the text is an unedited recalled prompt, with the caret on the first visual line for `ArrowUp` or
the last visual line for `ArrowDown`, counting wrapped lines. Editing a recalled prompt turns it
into a normal draft.

## Edit an earlier prompt

On web and desktop, choose **Edit from here** beneath a sent message to rewind
the conversation to before that message. Choose **Revert and keep changes** to
leave workspace files as they are, or **Revert files too** to put the workspace back
to its checkpoint from before that message. That also undoes edits you made yourself.
File restore is only offered for threads running in a worktree, and it is
refused when another thread or agent session also uses that directory, a folder
inside it, or a folder that contains it, since
restoring would erase their changes. A thread that works in the project directory
rewinds the conversation only. The selected prompt and its attachments return to the composer for editing and
resending. Any unsent draft stays above the restored prompt.

This removes the selected message and later conversation from the active thread
and provider history. It does not undo external actions or separate provider
memory. The action is available only when the provider supports rewind.

## Prompt stash

On web and desktop, press `Cmd+S` on macOS or `Ctrl+S` on Windows and Linux to save
the current prompt and its attachments for later. Wait for uploads to finish first.
With an empty composer, the same shortcut restores a single stash or opens the
stash menu when there are several.

Stashes containing uploaded files must be restored in their original environment.
Those files are retained for 24 hours. After an upload expires, restore the prompt
and use **Attach again** or remove the missing file before sending.

## Dictate and refine a prompt

On web and desktop, open **Settings → Better T3 → Voice**, select the environment, enable dictation,
and add an AssemblyAI key. On mobile, configure AssemblyAI under **Settings → Agents & Servers**.
Start the microphone in the composer to see the live transcript. After you stop, AssemblyAI cleans
up the whole dictation, including corrections you made after a pause. It removes filler, repetition,
retracted statements, and unrelated digressions while preserving requirements, details, and negations.
Choose **Send** during recording or processing to finish dictation, apply the configured processing
and send the result. To review or edit the transcript first, stop the recording on its own.
**Restore original** returns the dictated section to its uncleaned transcript. Canceling restores the
draft you had before recording, including while processing is underway. Errors retain the original
transcript.

On web and desktop, dictation belongs to the chat where you started it and continues when you open
another one. A message you already sent still goes out. While the microphone is on, a notice lets you
stop it or return to that chat. Starting dictation in another chat finishes the first one.

Voice input prefers the device's built-in microphone when it can identify one, so Bluetooth
headphones can keep playing music in their high-quality mode. Speak toward the computer or phone.
If no built-in microphone is available, web and desktop use the system's default input.
In a browser, playback may briefly change during the first microphone permission request.

Voice settings let you choose separate speech-recognition and cleanup models, tune language hints
and pauses, add vocabulary, or turn cleanup off. Environment defaults apply to each project until you
customize it. **Use environment defaults** removes a project's override. Options unavailable for the
selected recognition model are hidden or disabled.
Choose a configured T3 model for cleanup, or an AssemblyAI Gateway model if your AssemblyAI
account has Gateway access. Speech recognition still uses AssemblyAI. If cleanup is unavailable,
turn it off to keep dictation without post-processing.

Enable **Advanced mode** in the same settings when recognition is inaccurate. Speak once:
the recording is transcribed three times, then the **Interpretation model** reconciles the results
before cleanup. Choose a configured T3 model or an AssemblyAI Gateway model; the default is
Haiku 4.5. Each recording costs three transcriptions plus one interpretation call, in addition to
cleanup, and takes longer to finish. Recordings are limited to five minutes. T3 Code keeps audio only
in memory until processing finishes or is canceled. If an extra pass or interpretation fails, the live transcript
continues through normal cleanup.

When automatic file references are enabled, recognized files become chips showing only the filename
and extension. If several files share that name, the first match supplies the preview. The agent receives
all matching candidates to choose the right one for your task. Removing a chip also removes its extra
context. The project index stays local; selected names and relative paths accompany the transcript
to the chosen cleanup model. The index refreshes in the background during dictation. You can also
re-index it manually in voice settings.

**Use project vocabulary** also learns confirmed project terms from dictation. Frequently used and
recent terms get priority. Learning keeps up to 256 terms per project, with counts and last-use times;
it does not keep transcripts. View the terms under the project in voice settings and choose
**Clear learned terms** to reset them. Learning starts again with your next dictation. Turn off
**Use project vocabulary** to stop learning and using project terms.

Choose **Spoken language** to preserve the transcript's language or **English** to translate the
finished transcript with the configured translation model. Project speech profiles in the same
settings section improve recognition of repository names and terminology and refresh automatically
as you use voice input. English translation runs
after cleanup with your separately selected translation model.

**Prompt improvement** under **Settings → Better T3 → Composer** uses the selected text-generation model to refine a prompt.
It is separate from transcription and can be turned off independently. Server dictation sends audio
through the connected environment to AssemblyAI; translation and prompt improvement use the
configured provider. Mobile uses server dictation when it is configured and otherwise retains its
supported native recording flow.

## Native voice input on iPhone

On supported iPhones with iOS 26 or later, use the composer's microphone to record,
then confirm to transcribe. Text is inserted where your selection was when
recording started, ready for you to review and edit before sending. Choose **Send** during recording
to transcribe and send in one step.

Voice input depends on Apple's on-device speech transcription. On a device without
it, the composer has no microphone button and **Settings → Microphone** says voice
input isn't available.

The first use may download Apple's speech model and needs a network connection.
Later transcription works offline for that language. Recordings can be up to five
minutes long. Canceling, leaving the screen, or an audio interruption discards the
recording and preserves your existing draft. While recording, the screen stays
awake; it can sleep normally once recording stops.

Voice input records from the first connected microphone in **Settings → Microphone**.
The list mixes kinds (built-in, other wired, other Bluetooth, CarPlay) with wired and
Bluetooth devices you have dictated with, listed by name. Drag to rank them together:
for example, put **Other Bluetooth** above your AirPods so a new headset is preferred
while the AirPods microphone stays low. By default, CarPlay comes after the built-in
microphone. Swipe a device left to forget it.

Transcription runs on your device. T3 Code deletes the temporary audio after
transcription or cancellation; only the message text is sent when you submit.

## Queued messages

On web and desktop, the composer shows **Interrupt** while the agent is working and the draft is
empty. Adding text or attachments replaces it with a send button that shows your
[Follow-up behavior](#send-while-the-agent-is-working): a queue icon for Queue or a steer arrow for
Steer. Click it or press your send shortcut to use that action. Hold `Cmd` on macOS or `Ctrl` on
Windows and Linux to switch the button to the opposite action, then click, or use the opposite-action
shortcut described above.

On web and desktop, queued messages appear at the end of the thread as dashed messages that have
not been sent yet. On mobile they appear above the composer. Each shows its text and any attached
images. **Send now** sends a message right away, into the running turn if there is one. You can
also edit or remove it.

If you stop the agent or the server restarts, queued messages keep their order and are held.
Press **Resume** in an empty composer to continue. **Resume** also continues a stopped
run or one that hit a usage limit, even with nothing queued. Sending a new message also resumes the queue, unless it steers a turn that is already
running. You can edit or remove held messages without starting them.

The pencil on a queued message opens it in the composer for editing. The original message
stays in the queue until you save, and it is highlighted while you edit. The message's
attachments appear above the text with a remove control, and new images can be added the usual way.
The checkmark saves the queued message in place; **Cancel** next to it leaves it unchanged. Whatever
you had typed in the composer before starting the edit is restored afterwards. If the queued
message starts or is removed while you are editing, the edit ends: changed content moves into the
composer when it is empty, and is discarded otherwise.

## Commands and skills

Type `/` for commands or `$` to add a skill from the selected environment and
provider. On mobile, both are also available before starting a thread on
**New task**.

The slash menu also includes skills unless you turn off **Settings → Chat →
Show skills in slash menu**, under Advanced. Only skills enabled for the provider are listed.

After you add or change skills, plugins, or MCP servers, use **Restart agent
session** in the command palette on web and desktop. The conversation continues,
and your next message starts the agent again with the new setup.

Provider commands must start the message to run. T3 Code commands such as
`/model` and `/plan`, and skill mentions, work on any line.

Send `/compact` in an existing conversation to reduce context usage when the
provider supports it, even with the context meter turned off.

On web and desktop, turn on **Settings → Labs → Legacy → Context
window indicator (legacy)** to see context usage. The meter is off by default
and appears once the provider reports usage. Open it for usage details and
**Compact context** when the provider supports compaction.

Claude instances can also compact idle threads for you. See
[compact long conversations](./providers-claude.md#compact-long-conversations).

## Goals

With Codex and Claude, send `/goal` followed by what "done" means, for example
`/goal all tests in packages/api pass`. The agent keeps working across turns
until it judges the goal met. The thread shows **Goal** while it works, and a
line at the end of the thread (above the composer on mobile) shows the goal and
its progress.

- `/goal` alone shows the current goal. `/goal clear` removes it.
- Codex also supports `/goal pause` and `/goal resume`. Stopping a Codex goal
  pauses it, and so does Codex ending its work without meeting the goal.
- Stopping Claude ends the current turn, but the goal stays set. Claude checks it
  again at the end of your next message.
- Sending a new goal, or `/goal resume`, while the agent works stops the current
  turn and starts the goal, unless you queue it. `/goal clear` and `/goal pause`
  stop the turn only when it is working on the goal. Other goal commands wait for
  the turn to end.

## Choose a context compaction engine

In **Settings → Better T3 → Agents**, choose the **Context compaction engine** for
Codex chats in the selected environment:

- **Codex** uses Codex's built-in compaction.
- **Better T3 Code** prepares summaries in the background and uses them for later
  turns. Codex's own compaction remains the fallback when no prepared summary can
  be used.

Both options keep the full visible chat history. The choice applies to every
client connected to that environment. Switching to Codex preserves your selected
**Context compaction model** for when you switch back.

With **Better T3 Code**, a regular model selects relevant content and summarizes
it. Optionally choose a Decision Model to select the excerpts; an automatic
regular model still summarizes them. **Automatic** prefers an available Luna
model, then your text-generation model. If selection fails, the regular model
summarizes the complete segment. Conversation content goes to the chosen providers.

## Context in your message

Context you attach lands where your cursor is, as a chip inside your text: a terminal excerpt,
a review comment from a diff or file, a preview annotation, or a file. You can type before and
after a chip, move it by cutting and pasting, and delete it like a character. Hover a chip for
its brief details. Select a terminal excerpt to open its captured output, or select a review
comment, picked element, or preview annotation to open its full details. Chips read as "Terminal
excerpt, Terminal 1 lines 3-4" and similar to screen readers.

A pull request appears as its icon and number. Its color reflects whether it was open, draft,
merged, or closed when it was attached. Select it to inspect the captured title and branches,
then choose **Open pull request** to visit the pull request. On web and desktop, type `#` to browse the newest
pull requests in the current project's repository. Pull requests linked to the thread are included
from any repository and listed first, after any exact number match. Continue typing digits to filter the recent list
by any part of its pull request numbers. A complete number is also resolved directly, even when that
pull request is older than the recent list. Type a single word after `#` to search pull requests in
the repository by text. Choose a result to insert it as a chip.

Another thread can be context too. Type `@` followed by part of its title to pick one from
the same server, or from a machine it links to while the Linked environments beta is on; those
show the machine's name. On web and desktop you can also drag a thread out of the sidebar and
drop it on the composer; a multi-selection drops together. On any client, **Copy thread** puts a
thread on the clipboard that pastes into a composer as its chip. The chip shows the thread's
current title and opens it when selected. Your prompt only carries a reference: the agent reads the thread's
history on demand, so attaching a long thread costs nothing until the agent looks. Attaching a
thread does not change it, and the agent cannot send messages to it unless you ask.

A thread from a linked machine, picked, pasted or dropped, stays a reference that the agent reads
on that machine. Dropping a thread from any other environment attaches a saved transcript file. The source
environment must be connected and up to date. The transcript includes the visible history and
saved text context at the time of the drop; later messages and the contents of attached files
are not copied. The agent can read the saved transcript after the source disconnects. Normal
file attachment limits apply.

Images keep their thumbnail shelf above the text and also get a chip at your cursor, so you can
say exactly which image you mean. Deleting an image chip leaves the image on the shelf; removing
the thumbnail asks first when the image is still mentioned in your text, then removes both. Files
exist only as chips: deleting a file's last chip removes the file from the message.

Copy text that holds chips and paste it into another draft, in the same thread or another one,
and the chips come along with what they point to. Images and files are fetched again from the
environment they came from; while that happens the chip shows a dashed outline, and if it cannot
complete T3 Code tells you and leaves the chip for you to remove or replace. A chip whose
context is no longer available shows the same dashed outline; hover it for what to do.

Copying a message with the copy button, or copying text out of it, gives other apps readable
Markdown with a link in place of each chip. Older messages that were sent before chips still
show their context. Stashing a prompt keeps its chips and what they point to; restoring brings
them back.

On mobile, tap a chip to inspect its content. File references open the current file; attached
files show the copy that was attached to the message.

## Attached files

Select a file chip in your draft or a sent message to preview it. Code and JSON use syntax
highlighting; Markdown, HTML, CSV, and TSV offer rendered and raw views. Audio files have
playback controls. Large text files show a limited preview; save the file to read it in full.

On web and desktop, files open beside the conversation with the same controls as a workspace
file: a header row with the view toggle, **Copy contents** and **Save file**. On mobile, documents
open in the same file screen as workspace files; its menu holds **Copy contents**, **Save or
share** and **Open in file viewer**. Pictures, videos and PDFs keep their native viewers, and
other document formats such as Word or Pages open in the device's own viewer when it has one.
If nothing on the device can show a format, save or share it to open it elsewhere. A ZIP up to
50 MB opens as a folder list on every surface; on mobile, select a file inside it to preview,
save, or add it to chat.

## Images and videos in messages

Select an image or video attachment or link to preview it. Playback support depends
on your browser or device; save an unsupported video to open it in another app.

On web and desktop, right-click media to save it or copy its path or URL. On mobile,
touch and hold an image or video thumbnail and choose **Save or share**. On iOS,
return to the thumbnail to open this menu after watching a full-screen video.

File links refer to the environment's machine, including when you connect remotely.
Previews use the original file, even outside the workspace. Moving or deleting it
can break the preview, so save a copy if you need to keep it.

## Files outside the workspace

Follow an agent's file link to read a report or other file outside the workspace.
These files open read-only. An HTML file outside the workspace cannot load scripts,
styles, or images from neighboring files.

## HTML and PDF files in the file viewer

On web and desktop, HTML and PDF files open as rendered pages. Switch an HTML
file to source view to read its markup; a link to a specific line opens source
automatically. HTML previews cannot access your T3 Code session.

The file viewer recognizes images, HTML, and PDF files by their filename extension,
including filenames or folders containing `#` or `?`.

On mobile, select a PDF attachment or link to open it. iOS uses the native viewer;
Android opens a compatible installed file viewer.

## Chat without starting work

Choose **Chat** in the composer's mode control to ask questions and discuss ideas.
The agent can read and search the project. Providers with read-only web tools can also
search the web or fetch a page. Pi and Muse do not support read-only Chat.
Switch to **Build** to make changes.
Use **Shift+Tab** in the composer to cycle through the available modes.

Each message keeps the mode selected when you send it, including while it waits in the
queue. If you switch modes during a turn, your next message starts a separate turn.
Choose **Stop** to interrupt the current turn. Claude and ACP providers may need to
finish background work before switching into or out of Chat. An ACP provider must
support resuming its session to make that switch in the same thread.

## Create a deep plan

Choose **Deep Plan** in the composer’s mode menu or use `/deep-plan`. Explorer
agents read the codebase in parallel. To give them more context, use **Add chats**
to select chats from this environment or environments linked to it. Turn on
**Include all chats from this project** to let explorers read the current
project’s chats, including archived ones. Deep Plan starts from your request and
the codebase by default and reads any chats you include as they are needed.

Review the proposed steps and their acceptance criteria. Send feedback to revise
the plan, or use the **Implement** menu to choose one to four parallel lanes in
the current thread or a new one. Deep Plan suggests as many lanes as steps that can
run at the same time, so a plan whose steps form a single chain runs in one lane.
Lanes share a worktree. A revised plan needs your approval again before
implementation continues.

After approval, an independent agent reviews each step before Deep Plan marks it
verified. Use **Open review** on a step to read its findings. After all steps are
verified, a final reviewer checks the work as a whole. You can close the client
and check back later.

Use **Pause**, **Resume**, or **Cancel** to control the run. Deep Plan pauses when
it hits a blocker or when a step or final review still has findings after three
rounds. It also pauses when a turn fails or a thread it works in becomes
unavailable; check that thread and its provider, then choose **Resume**. If a
review reaches its limit, **Resume** gives it three more rounds. To choose the
review model, go to **Settings → Better T3 → Agents → Deep Plan review model**.
The default uses the implementation model in a separate review thread.

## Implement a proposed plan

Enable **Plan Mode** in **Better T3** settings to let supported agents switch from
**Build** to **Plan**. The agent explains why it wants to plan first, then starts a
planning turn in the same thread. In **Chat**, only the user can change modes.

On web and desktop, enable **Parallel plan implementation** under
**Settings → Better T3 → Agents** to offer delegated implementation for supported providers.
Choose a review model there if you want a particular model to assess the proposed split.

When a settled plan is eligible, wait for its review before choosing **Implement**. The main
action uses the suggested strategy. Its menu lets you choose standard implementation or an explicit
subagent count, in the current thread or a new thread. If review fails, the interface identifies
that its recommendation uses a fallback estimate.

Analysis and implementation actions remain available for an unimplemented plan when you switch
to Build mode. In Plan mode, Enter with an empty composer follows the plan's implementation action;
type feedback to refine it. In Build mode, typed text sends a normal message; choose **Implement**
to start the plan. A provider or model change can make a previously offered parallel strategy
unavailable; choose a supported strategy before continuing.
