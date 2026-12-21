# Agent UI

Agents can answer with a small interactive UI instead of plain text: a form to fill in, a list of options to pick from, a table with actions, or a small dashboard. T3 Code draws it right inside the reply, using the same buttons, fields, and colors as the rest of the app, and builds it up while the reply is still streaming.

## Ask for it

Agents use Agent UI on their own when it helps, and they skip it for plain answers. You can also ask directly:

- "Give me a form to collect the details for the release notes."
- "Show the failing tests as a table with a button to explain each one."
- "Make a small dashboard of these numbers."

Buttons that answer the agent send a normal message into the same thread, including what you typed into the form. They are disabled while the thread cannot take a message, for example in a read-only review; hover the button to see why. Links open in your browser.

What you type into a form stays while you scroll through the thread, but it is not saved when you reload the app.

Use **Expand** on a block to give it the whole window. It keeps what you typed; **Close** or Escape brings you back to the same place in the thread.

Set the map height in a reply or saved app with the fifth argument in OpenUI Lang. The call `Map(points, "Route", true, null, 560)` makes the map 560 pixels high. Pass a number from 1 to 2048. Omit it to keep the default height.

Blocks can do more than show a fixed layout: filter and sort a list as you type, add up totals, show a warning only when something is off, and save a form and then load the fresh data. They cannot run timers (other than refreshing data every few seconds), run code of their own, or read the clock.

## Apps you want to keep

Ask for an app or tool you want to reuse, such as "build me a weather board for Berlin", and the agent writes it with a name, a short description, the websites it talks to, and any keys it needs. In the reply you see a preview: anything that would load live data shows sample values until the app is saved and connected. Agents never put keys or passwords into the app itself; they only name the key the app needs.

Apps remember what you put into them. Ask for a notebook, a to-do list or a habit tracker, and the app keeps its entries on the environment that runs it, with no account or outside service. You see the same entries on every device connected to that environment. Text you typed but have not saved in the app is not kept there.

## Apps

Under an app in the reply, T3 Code asks **Save as app?** and lists the websites the app may contact and the keys it asks for. Saving is your approval: the app can send requests, with your keys, only to those websites (and their subdomains), and nowhere else. Choose **Not now** to hide the question for that reply.

On web and desktop, select the puzzle icon next to **Usage** at the bottom of the sidebar to browse saved apps. Search by name, description or environment. Previews show the saved layout with default values. Open an app to load live data.

Apps appear alphabetically within each environment. Right-click a card or open its three-dot menu and choose **Pin to sidebar**. Choose **Unpin from sidebar** to remove the shortcut. The environment saves this choice.

Choose **Source chat** to return to the conversation where you saved the app. The three-dot menu on each card lets you manage, edit or delete the app. To switch apps, select **Apps** in the page header or choose another app in the sidebar.

You can also search the command palette for an app's name, run **Open apps** or choose **Open app** in the original reply. Each app keeps what you typed while you switch to a chat and back. **Reload** runs its queries again.

Open **Manage** on an app to:

- Rename it or change its description.
- Enter its keys. They are stored on the environment that runs the app, the agent never sees them, and they are not shown again once saved. **Clear** removes a key.
- Upload files the app reads, download them, or delete them. Files can be large (up to 2 GB each); a toast shows the upload's progress and lets you cancel it.
- Allow or withdraw each permission of an app that keeps a [chat archive](#apps-that-archive-a-chat).
- Allow background jobs, and choose their project and which model works for the app. Turning off agents or changing their project cancels running jobs.
- See what the app has stored and how much space it takes. **Clear data** deletes all of it and keeps the app.
- Delete the app together with its stored data, keys and files.

Some apps start AI agents for you, for example to research a topic you type into a form. The question under such an app says so plainly, and saving allows it. Jobs run on the connected environment with the model you pick, for example from Codex, Claude, OpenAI, Gemini or OpenRouter. The picker leaves out providers that cannot run a job without tools, such as Antigravity. Only Codex and Claude search the web for a job. Jobs have no chat, shell or project file access. You can switch apps or close the view while the environment stays online. Pick another model any time from the app's title bar, for example when your usage limit is reached; the next job uses it. The same picker sets effort and speed, such as **Fast** or **Ultrafast**, as in the composer. The app itself stays free of this activity: choose **Agents** next to **Manage** to see progress, cancel a job or view recent results. While jobs run, the button shows how many. If the server stops, unfinished jobs are marked as interrupted and do not restart automatically.

Each app stores up to 100 MB of entries, separate from every other app. Updating an app keeps what it has stored.

To change an app, choose **Edit in chat**: a new thread starts with a small preview of the app and room for your request. The agent receives the app's full source with it. When the agent replies with a new version, choose **Update** under it. If the new version wants to contact other websites, T3 Code says so before you update. Buttons inside an app that talk to the agent start such a thread too.

### Export and import an app

Export an app as a ZIP file to use it on another computer, keep a copy or give it to someone else.

1. Open the three-dot menu on the app's card and choose **Export**. The button is also in **Manage**.
2. Turn on **Include stored entries** or **Include files** to take them along. Both are off at first, so the file holds only the app.
3. Choose **Export** and save the ZIP file.
4. On the other computer, open **Apps** in T3 Code on web or desktop, choose **Import app** and select the ZIP file. Select the ZIP itself, not a folder unpacked from it; Safari unpacks downloads on its own unless you turn that off in its settings.
5. Check which websites, permissions and keys the app asks for, then choose **Import**.

The import adds a new app each time and never changes one you already have. Enter its keys again under **Manage**: they are never in the file. The ZIP file is not encrypted, so anyone who has it can read the entries and files you included. It holds at most 2 GB. Both computers need a T3 Code version that has **Export**.

The messages and media of a chat archive are not part of this export. [Pass an archive on](#pass-an-archive-on) explains how to take them along.

## Apps that archive a chat

An app can take a chat you exported from WhatsApp, with its pictures, videos, voice messages and documents, keep it searchable, and have a model describe and analyze it. Ask for it, for example "build an app that archives my WhatsApp export, shows the messages and answers questions about them". Say which people are in the chat and which model should read it.

In WhatsApp, export the chat with its media and save the ZIP file. Then:

1. Save the app. The question under it lists what the app wants to read and what it sends to whom.
2. If the app transcribes recordings, open **Manage** and enter your AssemblyAI key. The model runs with the provider settings of the project you made the app in. You can choose another project or another model there.
3. Drop the ZIP file on the app, or click the field to choose it.
4. Check the preview: the number of messages and files, which sender is which person, and what goes to the model and to AssemblyAI.
5. Confirm. Until then, nothing you imported is sent. The one exception is an unknown format you ask the app to detect: the model then sees the pattern of the first lines, with every letter as an x and every digit as a 9.

The analysis runs on the connected environment, so you can close the app while it works. It can take hours for a long chat and uses your model account and your AssemblyAI credit. The app shows the progress and the files that failed, and lets you pause, cancel or retry. If T3 Code restarts in between, the analysis continues on its own.

When your usage limit is reached, the analysis waits until it resets. To go on right away, choose another model in the title bar of the app: what is left goes to that one, and finished results stay. A model that cannot look at pictures sets pictures and videos aside and still analyzes the messages. Choose one that can, and it works through them.

You can import a newer export of the same chat later. Messages and files that are already in the archive are recognized and are not analyzed again. The same goes for pictures that look alike: a photo that was sent twice, or forwarded in another size, is analyzed and shown once.

An archive app asks for up to four permissions:

| Permission                                  | What it allows                                                                                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Keep an archive of chat exports**         | Store the messages and files on the environment. Sends nothing.                                                                                                                                              |
| **Show pictures and files to the AI model** | Send pictures, frames of videos and documents to the model of the app.                                                                                                                                       |
| **Transcribe recordings**                   | Send voice messages and the sound of videos to AssemblyAI in the EU.                                                                                                                                         |
| **Analyze in the background**               | Send messages to the model of the app after you confirm an import, ask a question or have reports written again, and detect an unknown format when you ask for it. The usual limit on agents does not apply. |

Once a transcript is stored, T3 Code asks AssemblyAI to delete its copy of the recording and the text. If AssemblyAI does not confirm that, the app lists the step as failed and you can retry it.

If you withdraw one in **Manage**, only the work that needs it stops. What is already stored stays until you choose **Clear data**. When an update of the app asks for another permission, T3 Code points it out before you choose **Update**.

Answers and reports are written by a model and can be wrong. Open their sources to read the messages they are based on.

### How reports and answers read the chat

For each report, the model reads every message, not only summaries. A long chat is split into parts, each part goes to the model as a whole, and the report is written from what was found in all of them, together with the most important passages in their original wording. Of a very long chat, from roughly 50,000 messages on, the model reads the parts that matter most for the report in full and uses short summaries of the rest. After you import a newer export, only the parts with new messages are read again.

A question about a fact, such as when something was first mentioned, is answered from a search. A question about reasons, feelings or patterns makes the model read the chat in the same way, as a whole or the time you name, so the answer can take several minutes.

Both use much more of your model account than a search. To have an existing report written this way, use the app's button for writing one report or all of them again. If it has none, choose **Edit in chat** and ask for one. The old text stays until the new one is ready.

### Pass an archive on

An archive app can pack everything it holds into one ZIP file: messages, pictures and recordings, transcripts, descriptions, reports and the app itself. Use it as a backup or give it to someone else. Your conversations with the model are left out unless you include them, and your keys are never in the file.

The ZIP file is not encrypted. Whoever has it can read the whole chat.

1. Start the export in the app. If it has no button for that, choose **Edit in chat** and ask for one.
2. When the file is ready, save it to your device. It can be up to 2 GB. It also stays with the app until you delete it in **Manage**.
3. On the other computer, [import the file](#export-and-import-an-app) like any exported app.
4. Check the preview of the archive and confirm.

What was already analyzed is taken over as it is. If something was still open, the preview lists it, and it continues with the model and keys of the new environment once you confirm. An archive can only be imported into an app that has none yet. Both computers need a T3 Code version that has **Import app**.

## Show the source, copy it

Every block has a **Show source** button to switch between the UI and the code the agent wrote, and a copy button. If a block cannot be drawn, T3 Code shows its source with a short note.

## Turn it off

Open **Settings → Better T3 → Chat** and turn off **Agent UI**. Agents are then no longer told about it, and blocks in existing replies show as code. The switch applies to every client connected to that environment.

## On your phone

The mobile app draws Agent UI in the reply too, and asks **Save as app?** under an app the same way. Tap the expand button on a finished block to use it full screen; what you typed carries over both ways. A block that is already saved as an app also has an **Open app** button.

Saved apps live under **Settings → Apps**: tap one to open it with its live data, and use **Manage** to rename it, enter or clear its keys, allow or stop its agents and pick their project, see or clear its stored data, upload, download or delete its files, [export it](#export-and-import-an-app), or delete the app. Uploads show their progress and can be cancelled. Large files need an environment that runs a recent T3 Code; older ones take files up to 10 MB. To import an exported app, use web or desktop.

Some things stay on web and desktop:

- Charts show as a placeholder; **Show source** shows their data.
- You cannot drop a file on an app. Tap the upload button to choose one.
- **Edit in chat** is not on the phone, and buttons inside a saved app that talk to the agent are turned off there. **Agents** shows jobs and their results there too. In **Manage**, you can pin the app to the web and desktop sidebar.
