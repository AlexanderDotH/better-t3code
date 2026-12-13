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

Blocks can do more than show a fixed layout: filter and sort a list as you type, add up totals, show a warning only when something is off, and save a form and then load the fresh data. They cannot run timers (other than refreshing data every few seconds), run code of their own, or read the clock.

## Apps you want to keep

Ask for an app or tool you want to reuse, such as "build me a weather board for Berlin", and the agent writes it with a name, a short description, the websites it talks to, and any keys it needs. In the reply you see a preview: anything that would load live data shows sample values until the app is saved and connected. Agents never put keys or passwords into the app itself; they only name the key the app needs.

Apps remember what you put into them. Ask for a notebook, a to-do list or a habit tracker, and the app keeps its entries on the environment that runs it, with no account or outside service. You see the same entries on every device connected to that environment. Text you typed but have not saved in the app is not kept there.

## Apps

Under an app in the reply, T3 Code asks **Save as app?** and lists the websites the app may contact and the keys it asks for. Saving is your approval: the app can send requests, with your keys, only to those websites (and their subdomains), and nowhere else. Choose **Not now** to hide the question for that reply.

On web and desktop, select the puzzle icon next to **Usage** at the bottom of the sidebar to browse saved apps. Search by name, description or environment. Previews show the saved layout with default values. Open an app to load live data.

Apps start unpinned. Right-click a card or open its three-dot menu and choose **Pin to sidebar**. Choose **Unpin from sidebar** to remove the shortcut. The star adds an app to **Favorites** independently of its sidebar shortcut. Both choices are saved on the environment.

Choose **Source chat** to return to the conversation where you saved the app. The three-dot menu on each card lets you manage, edit or delete the app. To switch apps, select **Apps** in the page header or choose another app in the sidebar.

You can also search the command palette for an app's name, run **Open apps** or choose **Open app** in the original reply. Each app keeps what you typed while you switch to a chat and back. **Reload** runs its queries again.

Open **Manage** on an app to:

- Rename it or change its description.
- Enter its keys. They are stored on the environment that runs the app, the agent never sees them, and they are not shown again once saved. **Clear** removes a key.
- Upload files the app reads, download them, or delete them. Files can be large (up to 2 GB each); a toast shows the upload's progress and lets you cancel it.
- Allow background jobs and choose the project whose model they use. Turning off agents or changing their project cancels running jobs.
- See what the app has stored and how much space it takes. **Clear data** deletes all of it and keeps the app.
- Delete the app together with its stored data, keys and files.

Some apps start AI agents for you, for example to research a topic you type into a form. The question under such an app says so plainly, and saving allows it. Jobs run on the connected environment using Codex or Claude with web search. They have no chat, shell or project file access. You can switch apps or close the view while the environment stays online. The app itself stays free of this activity: choose **Agents** next to **Manage** to see progress, cancel a job or view recent results. While jobs run, the button shows how many. If the server stops, unfinished jobs are marked as interrupted and do not restart automatically.

Each app stores up to 100 MB of entries, separate from every other app. Updating an app keeps what it has stored.

To change an app, choose **Edit in chat**: a new thread starts with a small preview of the app and room for your request. The agent receives the app's full source with it. When the agent replies with a new version, choose **Update** under it. If the new version wants to contact other websites, T3 Code says so before you update. Buttons inside an app that talk to the agent start such a thread too.

## Show the source, copy it

Every block has a **Show source** button to switch between the UI and the code the agent wrote, and a copy button. If a block cannot be drawn, T3 Code shows its source with a short note.

## Turn it off

Open **Settings → Better T3 → Chat** and turn off **Agent UI**. Agents are then no longer told about it, and blocks in existing replies show as code. The switch applies to every client connected to that environment.

## On your phone

The mobile app draws Agent UI in the reply too, and asks **Save as app?** under an app the same way. Tap the expand button on a finished block to use it full screen; what you typed carries over both ways. A block that is already saved as an app also has an **Open app** button.

Saved apps live under **Settings → Apps**: tap one to open it with its live data, and use **Manage** to rename it, enter or clear its keys, allow or stop its agents and pick their project, see or clear its stored data, upload, download or delete its files, or delete the app. Uploads show their progress and can be cancelled. Large files need an environment that runs a recent T3 Code; older ones take files up to 10 MB.

Some things stay on web and desktop:

- Charts show as a placeholder; **Show source** shows their data.
- **Edit in chat** is not on the phone, and buttons inside a saved app that talk to the agent are turned off there. **Agents** shows jobs and their results there too. **Manage** also lets you mark the app as a favorite and pin it to the web and desktop sidebar.
