# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. You can review the transcript before sending it.

## Dictate on Android

Tap the microphone in a chat. Use the checkmark to put the transcript in your draft, the arrow to send it after transcription, or the × to cancel. A line of text appears above the recording controls when live transcription is available.

To transcribe on your computer, open **Settings → Voice**, choose the connected computer under **Transcribe on**, and confirm. For local transcription, select an installed speech model on that computer or download one there. The phone sends the finished recording to the selected host, then uses the returned text in the original chat.

## Choose where audio goes

- **Web and desktop**: Choose a destination under **Settings → Better T3 → Voice → Transcribe with**. If **Use the chat’s provider for voice input** is on, turn it off to see this list.
  - **On this Mac (Apple Speech)** (macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **A connected environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter, ElevenLabs)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. For OpenRouter you can choose **Sign in with OpenRouter** instead of pasting a key. Dictation starts on a default OpenRouter model; each user can pick another from its live STT catalog in **Settings → Better T3 → Voice**, and T3 Code requests zero data retention.
- **Web and desktop, through your chat’s provider**: A Better T3 switch sends recordings to the provider your chat already talks to instead. See [Speak to the chat’s provider](#speak-to-the-chats-provider).
- **Mobile (iOS and Android)**: Transcribes on-device by default (iOS 26+ or Android 12+ with compatible Google speech services; first use may download a speech model, then works offline). To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep T3 Code open while dictating on Android.

## Speak to the chat’s provider

On web and desktop, turn on **Settings → Better T3 → Voice → Use the chat’s provider for voice input**. While it is on, it replaces the choice under **Transcribe with**, which applies again once you turn it off. Each recording goes to the provider of the chat you speak in, by the most direct way it offers:

1. **The model hears you.** If the selected model accepts audio, the recording is attached to your message and the model listens to it. You see a recording chip instead of text. This works with Codex and Gemini models that accept audio.
2. **The provider writes the text.** Otherwise the provider’s own speech service transcribes the recording. This works with a ChatGPT login (Codex or ChatGPT) and with an OpenAI API key.
3. **AssemblyAI steps in**, only if you turn on **Fall back to AssemblyAI** right below. It is off by default and needs **AssemblyAI dictation** and its key on the environment. Without it, a chat whose provider has no voice support, such as Claude, tells you so instead of recording.

Comments and other text fields without a chat use the first provider on that environment that can transcribe. Language, dictionary, filler removal, and transcript cleanup do not apply, because the provider returns finished text. Words appear after you stop; only the AssemblyAI fallback shows them while you speak.

Recordings count toward your provider’s usage and follow its data policy. OpenAI can keep audio that was sent to a model for up to 30 days.

## Better T3 AssemblyAI dictation

AssemblyAI is an additional transcription destination. Open **Settings → Better T3 → Voice** and expand **AssemblyAI**. Choose the environment, enable **AssemblyAI dictation** and enter its API key. To use it for every recording, turn off **Use the chat’s provider for voice input** and select that environment under **Transcribe with → AssemblyAI**. The environment forwards only the audio for that recording to AssemblyAI. Choose a device or another provider to change where audio goes.

Set an input language and, if needed, a different output language. Dictation puts the result in the draft where recording started, even after switching threads. Review or edit it before sending. With a cleanup model enabled, the server sends the transcript for cleanup, not the recording. **Skip** keeps the raw transcript.

On web and desktop, open **Settings → Projects**, select a project and find **Project keywords** under **Better T3**. Choose **Index** to extract names and technical terms from that checkout. **Reindex** refreshes the list. **Use basic context** replaces the index with a profile based on project metadata. Expand **Project speech context** to review keywords and learned vocabulary or customize dictation for that project. You can also reach this section from **Project keywords** on the Voice page.

On mobile, choose the environment and transcription method in **Settings → Voice**. That environment transcribes for chats on every environment; project terms and cleanup apply only to chats on that environment. Microphone and network availability still determine when a recording can start.

## Set up a local transcription model

In **Settings → Better T3 → Voice → Transcription**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (disable if live preview lags).
- **Unload now** in **Advanced** frees the loaded model from memory while the engine is idle. The model stays downloaded and selected and loads again when you next transcribe.

## Dictate and shortcuts

- Press the microphone button or `mod+shift+d` to start/stop (`Esc` discards; max recording length: **5 minutes**).
- Configure tap vs. hold behavior in **Settings → Better T3 → Voice → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- With live transcription, your words appear as normal text where the cursor is. A word that gets corrected lights up briefly. The text becomes part of your draft when you stop.
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Voice mode

Talk to a chat on web and desktop without typing or pressing Send. Each sentence you finish goes to the chat as a message, and the chat’s agent answers briefly while other agents do longer work.

- **Turn it on**: Enable **Voice mode** under **Settings → Better T3 → Voice**. The chat’s environment must support it.
- **Start and stop**: Select the voice mode button in the composer, press `mod+alt+v`, or use the command palette. Do the same again or press `Esc` to stop.
- **Pauses**: A sentence ends after one second of silence. Change this under **Pause before sending**.
- With a transcript, say **Stop** on its own to interrupt the agent. T3 sends longer sentences that start with “Stop” as usual.
- Voice mode uses the same destination as dictation and skips transcript cleanup. Changing the destination or losing the connection stops voice mode.
- With **Use the chat’s provider for voice input** on, voice mode prefers that account’s transcription service. If the provider only accepts recordings, T3 sends each sentence as an audio attachment to the selected chat model.
- For direct audio messages, tap the orb to interrupt a reply. The spoken stop command requires a transcript.
- AssemblyAI takes over only if the chat provider supports neither option and **Fall back to AssemblyAI** is enabled.
- **Who answers**: The chat’s own agent, on the chat’s model, leads the conversation. It does short things itself and hands longer work to other agents, which it picks from the model table under **Settings → Better T3 → Voice**. Code changes always go to a standard or heavy model. Under **Live model**, **Fastest model** lets a faster model answer first instead; it reacts sooner and understands less.
- **Which provider gets the work**: Every provider you have set up takes part, including ones billed per use. Within each class the provider with the most usage left comes first, and one that has reached its limit drops out until the limit resets. A provider whose limits T3 Code cannot read comes after those known to have more than a quarter left. Switch a provider off in the same settings section to keep work away from it.
- **Misheard words**: The agent reads each sentence by its meaning and matches odd words to names from the chat and the project. Names it keeps getting wrong belong in the project’s key terms.
- **While it runs**: Your spoken messages stay hidden and appear with a microphone icon once voice mode ends. You can still type, and questions and approvals show as usual. Plan mode is not offered for spoken messages.
- **Other windows and chats**: Voice mode keeps listening while you work in another window. Opening another chat pauses it until you come back.
- **Mute**: Muting turns the microphone off until you unmute.
- If T3 cannot send a sentence, it tries to keep the text or recording in your draft.
- To start voice mode, finish any dictation first. Select a single model and make sure the chosen destination supports transcription or audio messages.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Better T3 → Voice** (device-level) or scoped to a project/environment (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: On web and desktop, choose a microphone under **Settings → Better T3 → Voice**. Expand **Microphone priority** to reorder devices. T3 Code uses the first connected microphone. On mobile, open **Voice** under **Chat** in **Settings**.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
