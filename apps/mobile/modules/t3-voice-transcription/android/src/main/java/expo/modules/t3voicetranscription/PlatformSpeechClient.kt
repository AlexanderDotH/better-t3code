package expo.modules.t3voicetranscription

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.speech.ModelDownloadListener
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.annotation.RequiresApi
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerResponse
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

@RequiresApi(33)
internal class PlatformSpeechClient(
  context: Context,
  private val locale: Locale
) : VoiceAudioClient {
  private val context = context.applicationContext

  private fun intent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale.toLanguageTag())
    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)

  override suspend fun checkStatus(): Int = withContext(Dispatchers.Main.immediate) {
    if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
      return@withContext FeatureStatus.UNAVAILABLE
    }
    val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    try {
      val support = withTimeoutOrNull(10000) {
        suspendCancellableCoroutine<RecognitionSupport?> { continuation ->
          recognizer.checkRecognitionSupport(
            intent(),
            context.mainExecutor,
            object : RecognitionSupportCallback {
              override fun onSupportResult(support: RecognitionSupport) {
                if (continuation.isActive) continuation.resume(support)
              }
              override fun onError(error: Int) {
                if (continuation.isActive) continuation.resume(null)
              }
            }
          )
        }
      } ?: return@withContext FeatureStatus.UNAVAILABLE
      platformSpeechStatus(
        locale,
        support.installedOnDeviceLanguages,
        support.pendingOnDeviceLanguages,
        support.supportedOnDeviceLanguages,
        Build.VERSION.SDK_INT >= 34
      )
    } finally {
      recognizer.destroy()
    }
  }

  override suspend fun download() {
    if (Build.VERSION.SDK_INT < 34) {
      throw VoiceTranscriptionException("unavailable", "The local speech model is not installed.")
    }
    withContext(Dispatchers.Main.immediate) {
      val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      try {
        val completed = withTimeoutOrNull(180000) {
          downloadModel(recognizer)
          true
        }
        if (completed != true) {
          throw VoiceTranscriptionException(
            "download-failed",
            "The local speech model did not finish downloading."
          )
        }
      } finally {
        recognizer.destroy()
      }
    }
  }

  @RequiresApi(34)
  private suspend fun downloadModel(recognizer: SpeechRecognizer) =
    suspendCancellableCoroutine<Unit> { continuation ->
      recognizer.triggerModelDownload(
        intent(),
        context.mainExecutor,
        object : ModelDownloadListener {
          override fun onProgress(completedPercent: Int) = Unit
          override fun onSuccess() {
            if (continuation.isActive) continuation.resume(Unit)
          }
          override fun onScheduled() {
            if (continuation.isActive) {
              continuation.resumeWithException(
                VoiceTranscriptionException(
                  "download-failed",
                  "The local speech model download was scheduled. Retry after it completes."
                )
              )
            }
          }
          override fun onError(error: Int) {
            if (continuation.isActive) {
              continuation.resumeWithException(
                VoiceTranscriptionException(
                  "download-failed",
                  "The local speech model download failed."
                )
              )
            }
          }
        }
      )
    }

  override suspend fun transcribe(uri: String): String = withRecordedPcm(context, uri) { pcm ->
    PcmPipe.open().use { pipe ->
      collectGoogleVoiceTranscript(pacedRecordedResponses(pcm, pipe) { responses(pipe) })
    }
  }

  override suspend fun transcribeLive(capture: LivePcmCapture, pipe: PcmPipe): String = pipe.use {
    collectGoogleVoiceTranscript(livePcmResponses(capture, pipe) { responses(pipe) })
  }

  private fun responses(pipe: PcmPipe): Flow<SpeechRecognizerResponse> = callbackFlow {
    val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    val reader = pipe.duplicateReader()
    try {
      val request = intent()
        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, reader)
        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000)
        .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
      recognizer.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          pipe.markReady()
        }
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onPartialResults(partialResults: Bundle?) = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
        override fun onError(error: Int) {
          close(platformRecognitionError(error))
        }
        override fun onResults(results: Bundle?) {
          // Only a segmented session can confirm that the recognizer reached the end of the pipe.
          close(
            VoiceTranscriptionException(
              "incomplete-audio",
              "On-device speech did not complete the segmented recording."
            )
          )
        }
        override fun onSegmentResults(segmentResults: Bundle) {
          val text = segmentResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            ?.firstOrNull()?.trim().orEmpty()
          if (text.isNotEmpty()) {
            val sent = trySend(SpeechRecognizerResponse.FinalTextResponse("$text ", emptyList()))
            if (sent.isFailure) {
              close(
                VoiceTranscriptionException(
                  "incomplete-audio",
                  "On-device speech results could not be collected."
                )
              )
            }
          }
        }
        override fun onEndOfSegmentedSession() {
          trySend(SpeechRecognizerResponse.CompletedResponse)
          close()
        }
      })
      recognizer.startListening(request)
      awaitClose()
    } finally {
      try {
        recognizer.destroy()
      } finally {
        reader.close()
      }
    }
  }.flowOn(Dispatchers.Main.immediate)

  override fun close() = Unit
}

internal fun platformSpeechStatus(
  locale: Locale,
  installed: List<String>,
  pending: List<String>,
  supported: List<String>,
  canDownload: Boolean
): Int {
  fun List<String>.containsLocale() = any { speechLocale(Locale.forLanguageTag(it)) == locale }
  return when {
    installed.containsLocale() -> FeatureStatus.AVAILABLE
    canDownload && pending.containsLocale() -> FeatureStatus.DOWNLOADING
    canDownload && supported.containsLocale() -> FeatureStatus.DOWNLOADABLE
    else -> FeatureStatus.UNAVAILABLE
  }
}

private fun platformRecognitionError(error: Int) = VoiceTranscriptionException(
  when (error) {
    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
    SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "unavailable"
    else -> "transcription-failed"
  },
  "On-device speech recognition failed (Android error $error)."
)
