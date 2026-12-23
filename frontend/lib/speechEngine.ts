

import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import {
  AudioModule,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  RecordingPresets,
  type AudioPlayer,
  type AudioRecorder,
  type AudioStatus,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import {
  API_BASE_URL,
  sendLoloAudioSTT,
} from '../services/loloApi';


const NativeAudioRecorder = AudioModule.AudioRecorder;

export type VisemeCallback = (
  amplitude: number,
  phoneme: string
) => void;

export interface SpeechOptions {
  language?: string;
  rate?: number;
  pitch?: number;
  voiceIdentifier?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: any) => void;
  onProgress?: (displayText: string) => void;
}

export interface SpeechWordBoundary {
  wordIndex: number;
  text: string;
  startSec: number;
  endSec: number;
}

// ===========================================================================
// WORD-TIMING SCHEDULE TYPES
// ===========================================================================

type WordScheduleItem = {
  startSec: number;
  endSec: number;
  text: string;
  syllables: number;
  closedStart: boolean;
};

class SpeechEngine {
  private isWeb = Platform.OS === 'web';

  private handsFreeActive = false;
  private handsFreeEnabled = true;
  private vadTimer: any = null;
  private handsFreeRecorder: AudioRecorder | null = null;
  private finishHandsFreeCapture: (() => void) | null = null;
  private handsFreeSttAbortController: AbortController | null = null;

  private handsFreeSession = 0;
  private handsFreeStopping: Promise<unknown> = Promise.resolve();
  private webFinalizeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDeliveredTranscript = '';
  private lastDeliveredTranscriptAt = 0;

  // Browser STT only
  private recognition: any = null;

  // State
  private isSpeakingActive = false;
  private isListeningActive = false;

  // Visemes
  private visemeListeners: Set<VisemeCallback> = new Set();
  private recognitionLanguage = 'fil-PH';
  private visemeTimer: any = null;

  // Word-timing lip sync state
  private lastPositionSec = 0;
  private lastDurationSec = 0;
  private wordSchedule: WordScheduleItem[] = [];
  private currentSpeechText = '';

  // Native server-generated MP3 audio
  private currentSound: AudioPlayer | null = null;

  // Web server-generated audio
  private currentWebAudio: any = null;
  private currentWebAudioUrl: string | null = null;

  // Prevent old TTS requests from playing
  private speechRequestId = 0;
  private nativePlaybackModeConfigured = false;

  // Keep repeated phrases off the network without retaining unbounded audio.
  private speechAudioCache = new Map<string, any>();
  private speechAudioCacheBytes = 0;

  // Native recording
  private nativeRecording: AudioRecorder | null = null;

  private nativeRecordingCallback:
    ((text: string, isFinal: boolean) => void) | null = null;

  private nativeErrorCallback:
    ((error: any) => void) | null = null;

  private nativeEndCallback:
    (() => void) | null = null;

  constructor() {
    console.log(`[LOLO MIC] Initial mute state muted=${!this.handsFreeEnabled}`);
    void this.initEngine();
  }

  // ===========================================================================
  // INITIALIZATION
  // ===========================================================================

  private async initEngine(): Promise<void> {
    /*
     * IMPORTANT:
     * Do NOT call expo-speech on Web.
     *
     * The Flask service handles TTS.
     * Browser SpeechRecognition is only for STT.
     */

    if (this.isWeb) {
      if (typeof window === 'undefined') {
        return;
      }

      this.initWebRecognition();
      return;
    }

    // -------------------------------------------------------------------------
    // NATIVE
    // -------------------------------------------------------------------------

    /*
     * We don't need native voice discovery for server-side TTS.
     *
     * Keep expo-speech imported because the project may still use it elsewhere,
     * but DO NOT call getAvailableVoicesAsync().
     */

    console.log('[LOLO SPEECH] Native speech engine initialized.');
  }

  private initWebRecognition(): void {
    if (typeof window === 'undefined') {
      return;
    }

    try {
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;

      if (!SpeechRecognition) {
        console.warn(
          '[LOLO STT] Browser SpeechRecognition is not available.'
        );
        this.recognition = null;
        return;
      }

      this.recognition = new SpeechRecognition();

      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = this.recognitionLanguage;

      console.log('[LOLO STT] Browser SpeechRecognition initialized.');
    } catch (error) {
      console.error(
        '[LOLO STT] Failed to initialize browser recognition:',
        error
      );

      this.recognition = null;
    }
  }

  // ===========================================================================
  // VISEME / LIP SYNC
  // ===========================================================================

  public registerVisemeListener(
    cb: VisemeCallback
  ): () => void {
    this.visemeListeners.add(cb);

    return () => {
      this.visemeListeners.delete(cb);
    };
  }

  private emitViseme(
    amplitude: number,
    phoneme: string = 'A'
  ): void {
    this.visemeListeners.forEach((cb) => {
      try {
        cb(amplitude, phoneme);
      } catch {}
    });
  }

  private async configureNativePlaybackMode(): Promise<void> {
    
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
    });
    this.nativePlaybackModeConfigured = true;
  }

  private deliverHandsFreeTranscript(
    text: string,
    onTranscript: (text: string) => void
  ): boolean {
    const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const now = Date.now();
    if (
      !normalized ||
      (normalized === this.lastDeliveredTranscript && now - this.lastDeliveredTranscriptAt < 2000)
    ) {
      console.log('[LOLO STT] Suppressed duplicate/empty transcript.');
      return false;
    }
    this.lastDeliveredTranscript = normalized;
    this.lastDeliveredTranscriptAt = now;
    onTranscript(text.trim());
    return true;
  }

  private waitForNativeAudioLoaded(
    sound: AudioPlayer,
    timeoutMs = 8000
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | null = null;
      let subscription: { remove: () => void } | null = null;

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        subscription?.remove();
        if (error) reject(error);
        else resolve();
      };

      subscription = sound.addListener('playbackStatusUpdate', (status: any) => {
        if (status?.error) {
          finish(new Error(`Native audio player error: ${status.error}`));
        } else if (status?.isLoaded) {
          finish();
        }
      });

      if (sound.isLoaded) {
        finish();
        return;
      }
      if (settled) return;

      timeout = setTimeout(() => {
        finish(new Error(`Native audio player did not load within ${timeoutMs}ms.`));
      }, timeoutMs);
    });
  }

  // ---------------------------------------------------------------------------
  // WORD SCHEDULE BUILDER
  //
  // Spreads the spoken text's words across the real audio duration,
  // weighted by an estimated syllable count per word. Words that end
  // in punctuation (. , ! ? ; :) reserve a small shared pause budget
  // so the mouth actually closes on natural breaks instead of
  // chattering nonstop through the whole clip.
  // ---------------------------------------------------------------------------

  private buildWordSchedule(
    text: string,
    durationSec: number,
    wordBoundaries?: SpeechWordBoundary[]
  ): void {
    const raw = (text || '').trim();

    if (!raw) {
      this.wordSchedule = [];
      return;
    }

    const tokens = raw.split(/\s+/).filter(Boolean);

    if (!tokens.length) {
      this.wordSchedule = [];
      return;
    }

    if (wordBoundaries?.length === tokens.length) {
      this.wordSchedule = tokens.map((token, index) => {
        const clean = token.replace(/[^\p{L}\p{N}]/gu, '');
        const boundary = wordBoundaries[index];
        return {
          startSec: boundary.startSec,
          endSec: Math.max(boundary.startSec + 0.01, boundary.endSec),
          text: clean,
          syllables: Math.max(1, (clean.match(/[aeiouAEIOU]/g) || []).length),
          closedStart: /^[mbp]/i.test(clean),
        };
      });
      return;
    }

    if (durationSec <= 0) {
      this.wordSchedule = [];
      return;
    }

    const vowelPattern = /[aeiouAEIOU]/g;

    const items = tokens.map((token) => {
      const clean = token.replace(
        /[^\p{L}\p{N}]/gu,
        ''
      );

      const vowelMatches = clean.match(vowelPattern);

      const syllables = Math.max(
        1,
        vowelMatches
          ? vowelMatches.length
          : Math.ceil(clean.length / 3)
      );

      const endsWithPause = /[.,!?;:]$/.test(token);
      const closedStart = /^[mbp]/i.test(clean);

      // Weight each word's share of the speaking budget by its
      // syllable count, with a floor so even one-syllable words
      // still get visible airtime.
      const weight = Math.max(1, syllables);

      return {
        clean,
        syllables,
        endsWithPause,
        closedStart,
        weight,
      };
    });

    const totalWeight =
      items.reduce((sum, i) => sum + i.weight, 0) || 1;

    // Reserve a modest pause budget for punctuation breaks, capped
    // so it can never eat more than a quarter of the clip.
    const pauseCount = items.filter(
      (i) => i.endsWithPause
    ).length;

    const pauseBudget = Math.min(
      durationSec * 0.25,
      pauseCount * 0.18
    );

    const speakingBudget = Math.max(
      0.1,
      durationSec - pauseBudget
    );

    const perPause =
      pauseCount > 0
        ? pauseBudget / pauseCount
        : 0;

    let cursor = 0;

    const schedule: WordScheduleItem[] = [];

    items.forEach((item) => {
      const wordDuration =
        (item.weight / totalWeight) *
        speakingBudget;

      const start = cursor;
      const end = start + wordDuration;

      schedule.push({
        startSec: start,
        endSec: end,
        text: item.clean,
        syllables: item.syllables,
        closedStart: item.closedStart,
      });

      cursor =
        end +
        (item.endsWithPause ? perPause : 0);
    });

    this.wordSchedule = schedule;
  }

  // ---------------------------------------------------------------------------
  // Given the current playback position, find which scheduled word
  // it falls in and produce a mouth-open pulse for that word's
  // current syllable.
  // ---------------------------------------------------------------------------

  private computeVisemeFromSchedule(
    positionSec: number
  ): { amplitude: number; phoneme: string } {
    if (!this.wordSchedule.length) {
      return { amplitude: 0, phoneme: 'neutral' };
    }

    const word = this.wordSchedule.find(
      (w) =>
        positionSec >= w.startSec &&
        positionSec <= w.endSec
    );

    if (!word) {
      // We're in a pause between words.
      return { amplitude: 0.05, phoneme: 'M' };
    }

    const span = Math.max(
      0.001,
      word.endSec - word.startSec
    );

    const localT = Math.min(
      1,
      Math.max(0, (positionSec - word.startSec) / span)
    );

    // Simulate one open/close pulse per syllable across the word.
    const pulsePosition = localT * word.syllables;
    const pulseFrac =
      pulsePosition - Math.floor(pulsePosition);

    const bump = Math.sin(pulseFrac * Math.PI);

    let amplitude = 0.15 + bump * 0.65;

    // Closed-mouth consonants (m/b/p) at the start of a word keep
    // the mouth mostly shut for the first part of that word.
    if (word.closedStart && localT < 0.25) {
      amplitude *= 0.25;
    }

    amplitude = Math.max(0.05, Math.min(1, amplitude));

    const phoneme =
      word.closedStart && localT < 0.25 ? 'M' : 'A';

    return { amplitude, phoneme };
  }

  // ---------------------------------------------------------------------------
  // Starts the lip-sync tick loop for a given spoken text. Reads the
  // real playback position (updated elsewhere via playbackStatusUpdate
  // on native / timeupdate on web) and drives the mouth from the word
  // schedule once the real audio duration is known. Before duration is
  // known, uses a brief soft idle motion so the mouth isn't frozen.
  // ---------------------------------------------------------------------------

  private startVisemeAnimation(
    text: string,
    wordBoundaries?: SpeechWordBoundary[],
    onProgress?: (displayText: string) => void
  ): void {
    this.stopVisemeAnimation();

    this.currentSpeechText = text;
    this.wordSchedule = [];
    this.lastPositionSec = 0;
    // NOTE: do not reset lastDurationSec here — on some platforms
    // duration is known slightly before play() resolves, and we
    // don't want to throw that away.

    const startedAt = Date.now();
    const displayWords = [...text.matchAll(/\S+/g)].map((match) => ({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      text: match[0],
    }));
    let lastRevealedWord = -1;
    const hasExactBoundaries = Boolean(
      wordBoundaries?.length && wordBoundaries.length === displayWords.length
    );
    let estimatedSchedule = !hasExactBoundaries;
    if (hasExactBoundaries) {
      this.buildWordSchedule(text, 0, wordBoundaries);
    } else if (displayWords.length) {
      const estimatedDuration = displayWords.reduce((total, word) => {
        const clean = word.text.replace(/[^\p{L}\p{N}]/gu, '');
        const syllables = Math.max(1, (clean.match(/[aeiou]/gi) || []).length);
        return total + syllables * 0.4 / 0.92 + (/[.!?]$/.test(word.text) ? 0.3 : /[,;:]$/.test(word.text) ? 0.16 : 0);
      }, 0);
      this.buildWordSchedule(text, Math.max(0.2, estimatedDuration));
    }

    this.visemeTimer = setInterval(() => {
      if (estimatedSchedule && this.lastDurationSec > 0.1) {
        this.buildWordSchedule(
          this.currentSpeechText,
          this.lastDurationSec,
          wordBoundaries
        );
        estimatedSchedule = false;
      }

      if (!this.wordSchedule.length) {
        // Duration not known yet — gentle idle motion so the mouth
        // isn't frozen while we wait for the first status update.
        const t = (Date.now() - startedAt) / 1000;

        const amplitude =
          0.15 +
          ((Math.sin(t * 6) + 1) / 2) * 0.25;

        this.emitViseme(amplitude, 'A');
      } else {
        const { amplitude, phoneme } =
          this.computeVisemeFromSchedule(this.lastPositionSec);
        this.emitViseme(amplitude, phoneme);
      }

      if (!onProgress || !displayWords.length) return;
      if (this.lastPositionSec < 0.02) return;

      let revealedWord = -1;
      if (wordBoundaries?.length === displayWords.length) {
        for (const boundary of wordBoundaries) {
          if (boundary.startSec <= this.lastPositionSec) {
            revealedWord = Math.max(revealedWord, boundary.wordIndex);
          } else {
            break;
          }
        }
      } else {
        for (let i = 0; i < this.wordSchedule.length; i += 1) {
          if (this.wordSchedule[i].startSec <= this.lastPositionSec) revealedWord = i;
          else break;
        }
      }
      if (revealedWord > lastRevealedWord && displayWords[revealedWord]) {
        lastRevealedWord = revealedWord;
        onProgress(text.slice(0, displayWords[revealedWord].end));
      }
    }, 40);
  }

  private stopVisemeAnimation(): void {
    if (this.visemeTimer) {
      clearInterval(this.visemeTimer);
      this.visemeTimer = null;
    }

    this.wordSchedule = [];
    this.currentSpeechText = '';
    this.lastPositionSec = 0;
    this.lastDurationSec = 0;

    this.emitViseme(
      0,
      'neutral'
    );
  }

  // ===========================================================================
  // TEXT TO SPEECH
  // ===========================================================================

  public speak(
    text: string,
    onStart?: () => void,
    onEnd?: () => void,
    options?: SpeechOptions
  ): void {
    const cleanText = text
      .replace(/\[ACTION:[A-Z_]+\]/g, '')
      .trim();

    if (!cleanText) {
      onEnd?.();
      return;
    }

    console.log(
      '[LOLO TTS] Speaking:',
      cleanText
    );

    // Stop previous audio
    this.stop();
    this.stopHandsFree();

    this.isSpeakingActive = true;

    const rate =
      options?.rate ?? 0.92;

    const language =
      options?.language ?? 'fil-PH';

    const pitch =
      options?.pitch ?? 0.95;

    void this.playServerTTSAudio(
      cleanText,
      rate,
      pitch,
      language,
      onStart,
      onEnd,
      options?.onError,
      options?.onProgress
    );
  }

  /**
   * Play pre-fetched base64 audio directly without another TTS request.
   */
  public speakFromBase64(
    audioBase64: string,
    text: string,
    onStart?: () => void,
    onEnd?: () => void,
    language: string = 'fil-PH',
    wordBoundaries?: SpeechWordBoundary[],
    onProgress?: (displayText: string) => void,
    speechText?: string,
  ): void {
    if (!audioBase64) {
      onEnd?.();
      return;
    }
    this.stop();
    this.stopHandsFree();
    this.isSpeakingActive = true;
    const requestId = ++this.speechRequestId;
    void this.playServerTTSAudioFromBase64(
      audioBase64, text, requestId, onStart, onEnd, language, wordBoundaries, onProgress, speechText
    );
  }

  private async playServerTTSAudioFromBase64(
    audioBase64: string,
    text: string,
    requestId: number,
    onStart?: () => void,
    onEnd?: () => void,
    language: string = 'fil-PH',
    wordBoundaries?: SpeechWordBoundary[],
    onProgress?: (displayText: string) => void,
    speechText?: string,
  ): Promise<void> {
    if (requestId !== this.speechRequestId) return;
    const playbackInitStartedAt = Date.now();
    console.log('[LATENCY] audio_playback_initialization_start=0ms');

    if (this.isWeb) {
      await this.playWebAudio(
        audioBase64,
        text,
        requestId,
        onStart,
        onEnd,
        playbackInitStartedAt,
        wordBoundaries,
        onProgress
      );
      return;
    }

    let fileUri: string | null = null;
    try {
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error('No cache dir');

      fileUri = `${cacheDirectory}lolo_${Date.now()}.mp3`;
      await FileSystem.writeAsStringAsync(fileUri, audioBase64, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (requestId !== this.speechRequestId) {
        await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
        return;
      }
      await this.handsFreeStopping;
      await this.configureNativePlaybackMode();

      const sound = createAudioPlayer({ uri: fileUri });
      this.currentSound = sound;

      await this.waitForNativeAudioLoaded(sound);

      sound.volume = 1.0;
      let playbackStarted = false;

      sound.addListener('playbackStatusUpdate', (s: any) => {
        if (requestId !== this.speechRequestId) return;
        if (!s.isLoaded) return;
        if (s.playing && !playbackStarted) {
          playbackStarted = true;
          console.log(
            `[LATENCY] audio_playback_started_since_init=${Date.now() - playbackInitStartedAt}ms`
          );
          onStart?.();
        }
        if (typeof s.currentTime === 'number') this.lastPositionSec = s.currentTime;
        if (typeof s.duration === 'number' && s.duration > 0) this.lastDurationSec = s.duration;
      });

      sound.addListener('playbackStatusUpdate', (s: any) => {
        if (requestId !== this.speechRequestId) return;
        if (!s.isLoaded || !s.didJustFinish) return;
        this.isSpeakingActive = false;
        this.stopVisemeAnimation();
        if (this.currentSound === sound) this.currentSound = null;
        sound.remove();
        if (fileUri) FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
        onEnd?.();
      });

      if (requestId !== this.speechRequestId) { sound.remove(); return; }

      this.startVisemeAnimation(text, wordBoundaries, onProgress);
      sound.play();
      console.log(
        `[LATENCY] audio_playback_initialization=${Date.now() - playbackInitStartedAt}ms`
      );
    } catch (error: any) {
      console.error('[LOLO TTS] Native MP3 playback failed:', error);
      if (requestId !== this.speechRequestId) {
        if (fileUri) FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
        return;
      }
      this.isSpeakingActive = false;
      this.stopVisemeAnimation();
      if (this.currentSound) { try { this.currentSound.pause(); } catch {} this.currentSound.remove(); this.currentSound = null; }
      if (fileUri) FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
      if (/MediaCodecAudioRenderer|DecoderInitializationException/i.test(String(error?.message || error))) {
        console.warn('[LOLO TTS] Falling back to device speech after MP3 decoder failure.');
        this.speakInstant(speechText || text, onStart, onEnd, language, onProgress, text);
        return;
      }
      onEnd?.();
    }
  }

  public speakInstant(
    text: string,
    onStart?: () => void,
    onEnd?: () => void,
    language: string = 'fil-PH',
    onProgress?: (displayText: string) => void,
    displayText: string = text
  ): void {
    if (!text.trim()) return;

    const requestId = ++this.speechRequestId;
    this.isSpeakingActive = true;
    let finished = false;
    const progressTimers: ReturnType<typeof setTimeout>[] = [];
    const finish = () => {
      if (finished) return;
      finished = true;
      progressTimers.forEach(clearTimeout);
      if (requestId !== this.speechRequestId) return;
      this.isSpeakingActive = false;
      onEnd?.();
    };
    const start = () => {
      if (requestId !== this.speechRequestId) return;
      onStart?.();
      if (!onProgress) return;
      const words = [...displayText.matchAll(/\S+/g)];
      let elapsedMs = 0;
      words.forEach((word) => {
        const clean = word[0].replace(/[^\p{L}\p{N}]/gu, '');
        const syllables = Math.max(1, (clean.match(/[aeiou]/gi) || []).length);
        progressTimers.push(setTimeout(() => {
          if (requestId !== this.speechRequestId) return;
          onProgress(displayText.slice(0, (word.index ?? 0) + word[0].length));
        }, elapsedMs));
        elapsedMs += syllables * (0.4 / 0.96) * 1000;
        if (/[,.!?;:]$/.test(word[0])) elapsedMs += /[.!?]$/.test(word[0]) ? 280 : 150;
      });
    };
    void Speech.stop();
    Speech.speak(text, {
      language,
      rate: 0.96,
      pitch: 0.95,
      onStart: start,
      onDone: finish,
      onStopped: finish,
      onError: finish,
    });
  }

  // ===========================================================================
  // SERVER-GENERATED AUDIO PLAYBACK
  // ===========================================================================

  private async playServerTTSAudio(
    text: string,
    rate: number,
    pitch: number,
    language: string,
    onStart?: () => void,
    onEnd?: () => void,
    onError?: (error: any) => void,
    onProgress?: (displayText: string) => void
  ): Promise<void> {
    const requestId =
      ++this.speechRequestId;

    let fileUri: string | null = null;
    let pronunciationText = text;

    try {
      console.log(
        '[LOLO TTS] Requesting server-generated audio...'
      );

      // -----------------------------------------------------------------------
      // BACKEND
      // -----------------------------------------------------------------------

      const backendUrl = API_BASE_URL;

      console.log(
        '[LOLO TTS] Backend:',
        backendUrl
      );

      const cacheKey = JSON.stringify([backendUrl, text, rate, pitch, language]);
      let result = this.speechAudioCache.get(cacheKey);
      if (!result) {
        const response = await fetch(
          `${backendUrl}/api/lolo/speech/tts`,
          {
            method: 'POST',

            headers: {
              'Content-Type':
                'application/json',
            },

            body: JSON.stringify({
              text,

              language:
                language || 'fil',

              speechRate:
                rate,

              speechPitch:
                pitch,
            }),
          }
        );

        console.log(
          '[LOLO TTS] Flask status:',
          response.status
        );

        try {
          result =
            await response.json();
        } catch {
          throw new Error(
            'Flask returned invalid JSON.'
          );
        }

        if (
          !response.ok ||
          !result.success
        ) {
          throw new Error(
            result.error ||
              `TTS request failed: ${response.status}`
          );
        }

        if (
          !result.audioBase64 ||
          typeof result.audioBase64 !==
            'string'
        ) {
          throw new Error(
            'The TTS service returned no audio.'
          );
        }
        pronunciationText = result.speechText || text;
        const bytes = result.audioBase64.length;
        const maxBytes = 4 * 1024 * 1024;
        if (bytes <= maxBytes) {
          while (this.speechAudioCache.size >= 8 || this.speechAudioCacheBytes + bytes > maxBytes) {
            const oldest = this.speechAudioCache.keys().next().value;
            if (oldest === undefined) break;
            this.speechAudioCacheBytes -= this.speechAudioCache.get(oldest).audioBase64.length;
            this.speechAudioCache.delete(oldest);
          }
          this.speechAudioCache.set(cacheKey, result);
          this.speechAudioCacheBytes += bytes;
        }
      }

      console.log(
        '[LOLO TTS] Audio received.',
        'Base64 length:',
        result.audioBase64.length,
        'Voice:',
        result.voiceId
      );

      // -----------------------------------------------------------------------
      // CANCEL CHECK
      // -----------------------------------------------------------------------

      if (
        requestId !==
        this.speechRequestId
      ) {
        console.log(
          '[LOLO TTS] Request cancelled before playback.'
        );

        return;
      }

      // =========================================================================
      // WEB PLAYBACK
      // =========================================================================

      if (this.isWeb) {
        await this.playWebAudio(
          result.audioBase64,
          text,
          requestId,
          onStart,
          onEnd,
          undefined,
          result.wordBoundaries,
          onProgress
        );

        return;
      }

      // =========================================================================
      // NATIVE PLAYBACK
      // =========================================================================

      const cacheDirectory =
        FileSystem.cacheDirectory;

      if (!cacheDirectory) {
        throw new Error(
          'Expo cache directory is unavailable.'
        );
      }

      fileUri =
        `${cacheDirectory}lolo_${Date.now()}.mp3`;

      console.log(
        '[LOLO TTS] Writing MP3:',
        fileUri
      );

      await FileSystem.writeAsStringAsync(
        fileUri,
        result.audioBase64,
        {
          encoding:
            FileSystem.EncodingType.Base64,
        }
      );

      if (
        requestId !==
        this.speechRequestId
      ) {
        try {
          await FileSystem.deleteAsync(
            fileUri,
            {
              idempotent: true,
            }
          );
        } catch {}

        return;
      }

      console.log(
        '[LOLO TTS] MP3 written successfully.'
      );

      // -----------------------------------------------------------------------
      // NATIVE AUDIO MODE
      // -----------------------------------------------------------------------
      await this.handsFreeStopping;
      await this.configureNativePlaybackMode();

      // -----------------------------------------------------------------------
// CREATE SOUND
// -----------------------------------------------------------------------

console.log('[LOLO TTS] Loading MP3...');

const fileInfo = await FileSystem.getInfoAsync(fileUri);

console.log(
  '[LOLO TTS] File check:',
  fileUri,
  fileInfo
);

if (!fileInfo.exists) {
  throw new Error(
    `[LOLO TTS] MP3 file does not exist: ${fileUri}`
  );
}

const sound = createAudioPlayer({
  uri: fileUri,
});
this.currentSound = sound;

await this.waitForNativeAudioLoaded(sound);
      sound.volume = 1.0;
      sound.setPlaybackRate(1.0);

      // -----------------------------------------------------------------------
      // LIP-SYNC POSITION TRACKING
      //
      // Keeps lastPositionSec / lastDurationSec up to date from the
      // real player status, independent of the finish-detection
      // listener below, so the word-timing tick loop always has an
      // accurate read on where playback actually is.
      // -----------------------------------------------------------------------

      sound.addListener(
        'playbackStatusUpdate',
        (status: AudioStatus) => {
          if (requestId !== this.speechRequestId) return;
          if (!status.isLoaded) {
            return;
          }

          if (typeof (status as any).currentTime === 'number') {
            this.lastPositionSec = (status as any).currentTime;
          }

          if (
            typeof (status as any).duration === 'number' &&
            (status as any).duration > 0
          ) {
            this.lastDurationSec = (status as any).duration;
          }
        }
      );

      // -----------------------------------------------------------------------
      // PLAYBACK CALLBACK
      // -----------------------------------------------------------------------

      sound.addListener(
        'playbackStatusUpdate',
        (playbackStatus: AudioStatus) => {
          if (requestId !== this.speechRequestId) return;
          if (!playbackStatus.isLoaded) {
  console.error(
    '[LOLO TTS] Playback error: Audio is not loaded.'
  );

  return;
}

          if (
            playbackStatus.didJustFinish
          ) {
            console.log(
              '[LOLO TTS] Audio finished.'
            );

            this.isSpeakingActive =
              false;

            this.stopVisemeAnimation();

            if (
              this.currentSound ===
              sound
            ) {
              this.currentSound =
                null;
            }

            sound.remove();

            if (fileUri) {
              void FileSystem
                .deleteAsync(
                  fileUri,
                  {
                    idempotent: true,
                  }
                )
                .catch(() => {});
            }

            onEnd?.();
          }
        }
      );

      // -----------------------------------------------------------------------
      // START NATIVE AUDIO
      // -----------------------------------------------------------------------

      if (
        requestId !==
        this.speechRequestId
      ) {
        try {
          sound.remove();
        } catch {}

        return;
      }

      console.log(
        '[LOLO TTS] STARTING NATIVE AUDIO'
      );

      onStart?.();

      this.startVisemeAnimation(text, result.wordBoundaries, onProgress);

      sound.play();

      console.log(
        '[LOLO TTS] NATIVE AUDIO PLAYING'
      );
    } catch (error: any) {
      if (requestId !== this.speechRequestId) {
        if (fileUri) {
          await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
        }
        return;
      }
      console.error(
        '[LOLO TTS] ERROR:',
        error
      );

      this.isSpeakingActive =
        false;

      this.stopVisemeAnimation();

      if (this.currentSound) {
        const sound =
          this.currentSound;

        this.currentSound =
          null;

        try {
          sound.pause();
        } catch {}

        try {
          sound.remove();
        } catch {}
      }

      if (fileUri) {
        try {
          await FileSystem.deleteAsync(
            fileUri,
            {
              idempotent: true,
            }
          );
        } catch {}
      }

      if (!this.isWeb && /MediaCodecAudioRenderer|DecoderInitializationException/i.test(String(error?.message || error))) {
        console.warn('[LOLO TTS] Falling back to device speech after MP3 decoder failure.');
        this.speakInstant(
          pronunciationText,
          onStart,
          onEnd,
          /^en(?:-|$)/i.test(language) ? 'en-US' : 'fil-PH',
          onProgress,
          text
        );
        return;
      }

      onError?.(error);
      onEnd?.();
    }
  }

  // ===========================================================================
  // WEB AUDIO
  // ===========================================================================

  private async playWebAudio(
    audioBase64: string,
    text: string,
    requestId: number,
    onStart?: () => void,
    onEnd?: () => void,
    playbackInitStartedAt?: number,
    wordBoundaries?: SpeechWordBoundary[],
    onProgress?: (displayText: string) => void
  ): Promise<void> {
    if (
      typeof window ===
      'undefined'
    ) {
      throw new Error(
        'Browser window is unavailable.'
      );
    }

    console.log(
      '[LOLO TTS] Preparing browser audio...'
    );

    // Stop previous browser audio
    this.stopWebAudio();

    /*
     * Convert Base64 → binary → Blob.
     *
     * Blob URL is more reliable than putting
     * a large Base64 string directly in src.
     */

    const binaryString =
      window.atob(audioBase64);

    const len =
      binaryString.length;

    const bytes =
      new Uint8Array(len);

    for (
      let i = 0;
      i < len;
      i++
    ) {
      bytes[i] =
        binaryString.charCodeAt(i);
    }

    const blob =
      new Blob(
        [bytes],
        {
          type: 'audio/mpeg',
        }
      );

    const audioUrl =
      URL.createObjectURL(blob);

    const audio =
      new window.Audio();

    audio.src =
      audioUrl;

    audio.volume =
      1.0;

    this.currentWebAudio =
      audio;

    this.currentWebAudioUrl =
      audioUrl;

    // -----------------------------------------------------------------------
    // LIP-SYNC POSITION TRACKING (WEB)
    // -----------------------------------------------------------------------

    audio.onloadedmetadata = () => {
      if (requestId !== this.speechRequestId) return;
      this.lastDurationSec = audio.duration || 0;
    };

    audio.ontimeupdate = () => {
      if (requestId !== this.speechRequestId) return;
      this.lastPositionSec = audio.currentTime || 0;

      if (audio.duration && audio.duration > 0) {
        this.lastDurationSec = audio.duration;
      }
    };

    audio.onplay = () => {
      if (
        requestId !==
        this.speechRequestId
      ) {
        return;
      }

      console.log(
        '[LOLO TTS] BROWSER AUDIO PLAYING'
      );

      this.isSpeakingActive =
        true;

      this.startVisemeAnimation(text, wordBoundaries, onProgress);

      onStart?.();
    };

    audio.onended = () => {
      if (requestId !== this.speechRequestId) {
        URL.revokeObjectURL(audioUrl);
        return;
      }
      console.log(
        '[LOLO TTS] BROWSER AUDIO FINISHED'
      );

      this.isSpeakingActive =
        false;

      this.stopVisemeAnimation();

      if (
        this.currentWebAudio ===
        audio
      ) {
        this.currentWebAudio =
          null;
      }

      if (
        this.currentWebAudioUrl ===
        audioUrl
      ) {
        this.currentWebAudioUrl =
          null;
      }

      URL.revokeObjectURL(
        audioUrl
      );

      onEnd?.();
    };

    audio.onerror = () => {
      if (requestId !== this.speechRequestId) {
        URL.revokeObjectURL(audioUrl);
        return;
      }
      console.error(
        '[LOLO TTS] BROWSER AUDIO ERROR'
      );

      this.isSpeakingActive =
        false;

      this.stopVisemeAnimation();

      if (
        this.currentWebAudio ===
        audio
      ) {
        this.currentWebAudio =
          null;
      }

      if (
        this.currentWebAudioUrl ===
        audioUrl
      ) {
        this.currentWebAudioUrl =
          null;
      }

      URL.revokeObjectURL(
        audioUrl
      );

      onEnd?.();
    };

    console.log(
      '[LOLO TTS] STARTING BROWSER AUDIO'
    );

    try {
      await audio.play();
      if (playbackInitStartedAt !== undefined) {
        console.log(
          `[LATENCY] audio_playback_initialization=${Date.now() - playbackInitStartedAt}ms`
        );
        console.log(
          `[LATENCY] audio_playback_started_since_init=${Date.now() - playbackInitStartedAt}ms`
        );
      }

      console.log(
        '[LOLO TTS] Browser audio.play() succeeded.'
      );
    } catch (error: any) {
      console.error(
        '[LOLO TTS] Browser audio.play() FAILED:',
        error
      );

      if (requestId !== this.speechRequestId) return;

      this.isSpeakingActive =
        false;

      this.stopVisemeAnimation();

      this.stopWebAudio();

      /*
       * Chrome/Edge may block audio if it was
       * started without a user interaction.
       */

      if (
        error?.name ===
        'NotAllowedError'
      ) {
        throw new Error(
          'Browser blocked audio playback. Click/tap the page first, then try LOLO again.'
        );
      }

      throw error;
    }
  }

  private stopWebAudio(): void {
    if (
      this.currentWebAudio
    ) {
      try {
        this.currentWebAudio.pause();
      } catch {}

      try {
        this.currentWebAudio.currentTime =
          0;
      } catch {}

      this.currentWebAudio =
        null;
    }

    if (
      this.currentWebAudioUrl
    ) {
      try {
        URL.revokeObjectURL(
          this.currentWebAudioUrl
        );
      } catch {}

      this.currentWebAudioUrl =
        null;
    }
  }

  // ===========================================================================
  // STOP TTS
  // ===========================================================================

  public stop(): void {
    // Invalidate pending TTS
    this.speechRequestId++;

    void Speech.stop();

    this.isSpeakingActive =
      false;

    // Stop native audio
    if (this.currentSound) {
      const sound =
        this.currentSound;

      this.currentSound =
        null;

      try {
        sound.pause();
      } catch {}

      sound.remove();
    }

    // Stop Web audio
    this.stopWebAudio();

    this.stopVisemeAnimation();
  }

  public async isSpeaking(): Promise<boolean> {
    return this.isSpeakingActive;
  }

  // ===========================================================================
  // SPEECH TO TEXT
  // ===========================================================================

  public isSTTAvailable(): boolean {
    if (this.isWeb) {
      return !!this.recognition;
    }

    return true;
  }

  public setRecognitionLanguage(language: string): void {
    this.recognitionLanguage = language || 'fil-PH';
    if (this.recognition) this.recognition.lang = this.recognitionLanguage;
  }

    // ===========================================================================
  // HANDS-FREE LISTENING
  // ===========================================================================
  public async startHandsFree(
    onTranscript: (text: string) => void,
    onError?: (e: any) => void,
    onVolume?: (level: number) => void
  ): Promise<boolean> {
    if (!this.handsFreeEnabled) {
      console.warn('[LOLO MIC] Start blocked because the user has muted the microphone.');
      return false;
    }
    if (this.handsFreeActive) {
      console.log('[LOLO MIC] Duplicate start ignored; hands-free session is already active.');
      return true;
    }
    this.stop();            // never listen while speaking
    this.stopHandsFree('replace_before_start');   // close any earlier recorder/timer first
    const session = ++this.handsFreeSession;
    this.handsFreeActive = true;
    console.log(`[LOLO MIC] Hands-free session started session=${session} platform=${this.isWeb ? 'web' : 'native'}`);

    return this.isWeb
      ? this.handsFreeWeb(onTranscript, onError, session)
      : this.handsFreeNative(onTranscript, onError, session, onVolume);
  }

  public isHandsFreeEnabled(): boolean {
    return this.handsFreeEnabled;
  }

  public finishHandsFree(): boolean {
    if (!this.handsFreeActive || !this.finishHandsFreeCapture) return false;
    this.finishHandsFreeCapture();
    return true;
  }

  public setHandsFreeEnabled(enabled: boolean, reason: string): void {
    if (this.handsFreeEnabled === enabled) {
      console.log(`[LOLO MIC] Mute state unchanged muted=${!enabled} reason=${reason}`);
      if (!enabled) this.stopHandsFree('mute_reasserted');
      return;
    }
    this.handsFreeEnabled = enabled;
    console.log(`[LOLO MIC] Mute state changed muted=${!enabled} reason=${reason}`);
    if (!enabled) this.stopHandsFree('user_muted');
  }

  public stopHandsFree(reason = 'stop_requested'): void {
    const wasListening = this.isListeningActive;
    this.handsFreeSession++;   // cancels any running or pending recording cycle
    this.handsFreeActive = false;
    this.isListeningActive = false;
    this.finishHandsFreeCapture = null;
    console.log(`[LOLO MIC] Hands-free stop requested reason=${reason} wasListening=${wasListening}`);

    this.handsFreeSttAbortController?.abort();
    this.handsFreeSttAbortController = null;

    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (this.webFinalizeTimer) {
      clearTimeout(this.webFinalizeTimer);
      this.webFinalizeTimer = null;
    }

    if (this.isWeb) {
      if (wasListening) {
        console.log('[LOLO STT] Browser hands-free listening stopped.');
      }
      try { this.recognition?.stop(); } catch {}
    } else if (this.handsFreeRecorder) {
      const r = this.handsFreeRecorder;
      this.handsFreeRecorder = null;
      console.log(`[LOLO MIC] Native recording stop reason=${reason}`);
      this.handsFreeStopping = Promise.resolve(r.stop()).catch(() => {});
    }
  }

  // ---------------- WEB ----------------
  private async handsFreeWeb(
    onTranscript: (t: string) => void,
    onError: ((e: any) => void) | undefined,
    session: number
  ): Promise<boolean> {
    if (!this.recognition) {
      onError?.(new Error('No SpeechRecognition'));
      return false;
    }

    let delivered = false;
    let finalTranscript = '';
    let interimTranscript = '';
    let lastResultAt = 0;
    let lastResultWasFinal = false;
    let firstBrowserResultLogged = false;
    let manualFinishRequested = false;
    const FINAL_RESULT_PAUSE_MS = 450;
    const INTERIM_RESULT_PAUSE_MS = 850;

    const isCurrentSession = () =>
      this.handsFreeEnabled && this.handsFreeActive && session === this.handsFreeSession;

    const scheduleDelivery = () => {
      if (this.webFinalizeTimer) {
        clearTimeout(this.webFinalizeTimer);
      }

      const silenceMs = lastResultWasFinal ? FINAL_RESULT_PAUSE_MS : INTERIM_RESULT_PAUSE_MS;
      const delay = Math.max(0, lastResultAt + silenceMs - Date.now());
      this.webFinalizeTimer = setTimeout(() => {
        this.webFinalizeTimer = null;
        if (!isCurrentSession() || delivered || !lastResultAt) return;

        if (Date.now() - lastResultAt < silenceMs) {
          scheduleDelivery();
          return;
        }

        const transcript = [finalTranscript, interimTranscript]
          .filter(Boolean)
          .join(' ')
          .trim();
        if (!transcript) return;

        delivered = true;
        this.isListeningActive = false;
        console.log(`[LATENCY] browser_transcript_finalize_wait=${Date.now() - lastResultAt}ms`);
        this.stopHandsFree();
        this.deliverHandsFreeTranscript(transcript, onTranscript);
      }, delay);
    };

    this.recognition.onresult = (event: any) => {
      if (!isCurrentSession() || delivered) return;
      interimTranscript = '';
      let sawFinalResult = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript.trim();
        if (!transcript) continue;
        if (event.results[i].isFinal) {
          finalTranscript = [finalTranscript, transcript].filter(Boolean).join(' ');
          sawFinalResult = true;
        } else {
          interimTranscript = [interimTranscript, transcript].filter(Boolean).join(' ');
        }
      }

      if (finalTranscript || interimTranscript) {
        if (!firstBrowserResultLogged) {
          firstBrowserResultLogged = true;
          console.log('[LATENCY] browser_first_result_received');
        }
        lastResultWasFinal = sawFinalResult && !interimTranscript;
        lastResultAt = Date.now();
        scheduleDelivery();
      }
    };

    this.recognition.onerror = (e: any) => {
      if (
        isCurrentSession() &&
        e.error !== 'no-speech' &&
        e.error !== 'aborted'
      ) {
        this.handsFreeActive = false;
        this.isListeningActive = false;
        onError?.(e.error);
      }
    };

    this.recognition.onend = () => {
      if (isCurrentSession() && !delivered) {
        if (interimTranscript) {
          finalTranscript = [finalTranscript, interimTranscript]
            .filter(Boolean)
            .join(' ');
          interimTranscript = '';
        }
        if (manualFinishRequested) {
          const transcript = finalTranscript.trim();
          delivered = true;
          this.isListeningActive = false;
          this.stopHandsFree('manual_finish');
          if (!this.deliverHandsFreeTranscript(transcript, onTranscript)) {
            onError?.(new Error('No speech detected. Please try again.'));
          }
          return;
        }
        setTimeout(() => {
          if (isCurrentSession() && !delivered) {
            try {
              this.recognition.start();
              this.isListeningActive = true;
              console.log('[LOLO STT] Browser recognition resumed.');
            } catch (error) {
              console.warn('[LOLO STT] Browser recognition restart failed:', error);
            }
          }
        }, 150);
      }
    };

    this.finishHandsFreeCapture = () => {
      if (!isCurrentSession() || delivered) return;
      manualFinishRequested = true;
      if (this.webFinalizeTimer) {
        clearTimeout(this.webFinalizeTimer);
        this.webFinalizeTimer = null;
      }
      try {
        this.recognition?.stop();
      } catch (error) {
        delivered = true;
        this.stopHandsFree('manual_finish_error');
        onError?.(error);
      }
    };

    try {
      this.recognition.lang = this.recognitionLanguage;
      this.recognition.continuous = true;
      this.recognition.start();
      this.isListeningActive = true;
      console.log('[LOLO STT] Browser hands-free listening started.');
      return true;
    } catch (e) {
      onError?.(e);
      return false;
    }
  }

  // ---------------- NATIVE ----------------
   private async handsFreeNative(
    onTranscript: (t: string) => void,
    onError: ((e: any) => void) | undefined,
    session: number,
    onVolume?: (level: number) => void
  ): Promise<boolean> {
    if (!this.handsFreeEnabled || session !== this.handsFreeSession) return false;
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      onError?.(new Error('Mic permission denied'));
      return false;
    }

    await this.handsFreeStopping; // let the previous recorder finish closing
    if (!this.handsFreeEnabled || session !== this.handsFreeSession) return false;

    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
    });
    this.nativePlaybackModeConfigured = false;
    if (!this.handsFreeEnabled || session !== this.handsFreeSession) return false;

    this.isListeningActive = true;

    const MIN_VOICED_MS    = 350;
    const SILENCE_END_MS   = 600;
    const IDLE_RESTART_MS  = 12000;
    const POLL_MS          = 60;
    const WARMUP_MS        = 400;
    const MARGIN_DB        = 12;

    const cycle = async () => {
      if (!this.handsFreeEnabled) {
        console.warn(`[LOLO MIC] Recording restart blocked while muted reason=vad_cycle session=${session}`);
        return;
      }
      if (!this.handsFreeActive || session !== this.handsFreeSession) return;

      try {
        const options = {
          ...RecordingPresets.HIGH_QUALITY,
          isMeteringEnabled: true,
        } as any;

        const rec = new NativeAudioRecorder(options);
        await rec.prepareToRecordAsync(options);

        // stopHandsFree()/startHandsFree() may have run while we were preparing
        if (!this.handsFreeEnabled || !this.handsFreeActive || session !== this.handsFreeSession) {
          // Muting can happen while prepareToRecordAsync is pending, before
          // this recorder is assigned to handsFreeRecorder. Close that local
          // recorder here so it cannot keep capturing outside the session.
          try { await rec.stop(); } catch {}
          return;
        }

        rec.record();
        this.handsFreeRecorder = rec;
        console.log(`[LOLO MIC] Native recording started reason=vad_cycle session=${session} at=${Date.now()}`);

        const startedAt = Date.now();
        let floorDb: number | null = null;
        let voicedMs = 0;
        let speechDetected = false;
        let firstVoiceAt: number | null = null;
        let lastVoiceAt = startedAt;
        let lastTickAt = startedAt;
        let lastLogAt = startedAt;
        let finished = false;
        let sub: any = null;
        let timer: any = null;
        let lastEventMeteringAt = 0;
        let manualFinishRequested = false;
        let finishCapture: (() => void) | null = null;

        const cleanup = () => {
          if (timer) {
            clearInterval(timer);
            if (this.vadTimer === timer) this.vadTimer = null;
            timer = null;
          }
          try { sub?.remove(); } catch {}
          sub = null;
          if (this.finishHandsFreeCapture === finishCapture) {
            this.finishHandsFreeCapture = null;
          }
        };

        const finish = async (fromIdle: boolean) => {
          if (finished) return;
          finished = true;
          cleanup();
          onVolume?.(0);
          if (this.handsFreeRecorder === rec) this.handsFreeRecorder = null;

          try { await rec.stop(); } catch {}

          if (!this.handsFreeEnabled || session !== this.handsFreeSession || !this.handsFreeActive) {
            if (!this.handsFreeEnabled) {
              console.log(`[LOLO MIC] VAD restart/STT submission suppressed while muted session=${session}`);
            }
            return;
          }
          if (fromIdle) {
            if (!this.handsFreeEnabled || session !== this.handsFreeSession || !this.handsFreeActive) {
              console.log(`[LOLO MIC] No-speech restart blocked reason=session_cancelled session=${session}`);
              return;
            }
            console.log(`[LOLO MIC] Recording restart reason=no_speech_idle session=${session}`);
            void cycle();
            return;
          }

          try {
            const uri: string | null = (rec as any).uri ?? null;
            const captureEndedAt = Date.now();
            console.log(`[LATENCY] native_capture_ms=${captureEndedAt - startedAt} voiced_ms=${firstVoiceAt ? captureEndedAt - firstVoiceAt : 0}`);
            console.log('[LOLO STT] Native recording stopped; submitting utterance.');
            if (!uri) throw new Error('No recording URI after stop');

            const audioReadStartedAt = Date.now();
            const b64 = await FileSystem.readAsStringAsync(uri, {
              encoding: FileSystem.EncodingType.Base64,
            });
            console.log(`[LATENCY] native_audio_base64_read_ms=${Date.now() - audioReadStartedAt} bytes=${b64.length}`);

            if (!this.handsFreeEnabled || session !== this.handsFreeSession || !this.handsFreeActive) {
              console.log(`[LOLO MIC] STT submission suppressed after mute session=${session}`);
              return;
            }

            const transcriptionStartedAt = Date.now();
            const sttController = new AbortController();
            this.handsFreeSttAbortController = sttController;
            let sttResponse: Response;
            try {
              sttResponse = await fetch(`${API_BASE_URL}/api/lolo/speech/stt`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ audio: b64, mimeType: 'audio/m4a', language: 'auto' }),
                signal: sttController.signal,
              });
            } catch (netErr) {
              if (sttController.signal.aborted) return;
              throw new Error(`Network error reaching STT endpoint: ${netErr instanceof Error ? netErr.message : String(netErr)}`);
            } finally {
              if (this.handsFreeSttAbortController === sttController) {
                this.handsFreeSttAbortController = null;
              }
            }

            let res: any;
            try {
              res = await sttResponse.json();
            } catch {
              throw new Error(`STT HTTP ${sttResponse.status} — response was not JSON`);
            }

            if (!sttResponse.ok) {
              throw new Error(`STT HTTP ${sttResponse.status}: ${res?.error || res?.message || 'unknown'}`);
            }

            // cancelled while waiting for STT (user typed, muted, etc.)
            if (!this.handsFreeEnabled || session !== this.handsFreeSession) return;

            console.log(
              `[LATENCY] stt_http_roundtrip_ms=${Date.now() - transcriptionStartedAt} success=${Boolean(res.success)}.`
            );

            const text = (res.text || '').trim();
            if (res.success && text) {
              this.handsFreeActive   = false;
              this.isListeningActive = false;
              console.log(`[LATENCY] stt_text_ready chars=${text.length}`);
              if (!this.deliverHandsFreeTranscript(text, onTranscript) && manualFinishRequested) {
                onError?.(new Error('No new speech detected. Please try again.'));
              }
            } else if (res.error === 'quota_exceeded') {
              this.handsFreeActive   = false;
              this.isListeningActive = false;
              onError?.(new Error('quota_exceeded'));
            } else if (manualFinishRequested) {
              this.handsFreeActive = false;
              this.isListeningActive = false;
              onError?.(new Error('No speech detected. Please try again.'));
            } else {
              void cycle();
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.warn('[LOLO STT] STT error:', msg);
            if (session === this.handsFreeSession) {
              this.handsFreeActive = false;
              this.isListeningActive = false;
            }
            onError?.(e instanceof Error ? e : new Error(msg));
          }
        };

        finishCapture = () => {
          if (
            finished ||
            !this.handsFreeEnabled ||
            !this.handsFreeActive ||
            session !== this.handsFreeSession
          ) {
            return;
          }
          manualFinishRequested = true;
          void finish(false);
        };
        this.finishHandsFreeCapture = finishCapture;

        const tick = (db: number | null) => {
          if (finished) return;
          if (!this.handsFreeEnabled || !this.handsFreeActive || session !== this.handsFreeSession) {
            finished = true;
            cleanup();
            onVolume?.(0);
            return;
          }

          // Send the real microphone level to the voice visualizer.
          // expo-audio metering is in dB; normalize it to the 0..1 range.
          const micLevel =
            db === null || db <= -55
              ? 0
              : Math.max(0, Math.min(1, (db + 60) / 60));
          onVolume?.(micLevel);

          const now = Date.now();
          const dt = Math.min(now - lastTickAt, 250);
          lastTickAt = now;
          const elapsed = now - startedAt;
          let voiceActive = false;

          if (db !== null && db > -155) {
            if (floorDb === null) {
              floorDb = db;
            } else if (!speechDetected) {
              // Calibrate below the gate so sustained speech cannot raise the noise floor.
              if (db < floorDb) {
                floorDb = db;
              } else if (db <= Math.max(floorDb + MARGIN_DB, -42)) {
                floorDb += dt * 0.0017;
              }
            }
            const currentFloorDb = floorDb;
            const threshold = Math.max(currentFloorDb + MARGIN_DB, -42);

            if (elapsed >= WARMUP_MS && db > threshold) {
              voiceActive = true;
              if (firstVoiceAt === null) firstVoiceAt = now;
              voicedMs += dt;
              lastVoiceAt = now;
              if (voicedMs >= MIN_VOICED_MS) speechDetected = true;
            }

            if (now - lastLogAt > 1000) {
              lastLogAt = now;
              console.log(
                `[LOLO VAD] db=${db.toFixed(0)} floor=${currentFloorDb.toFixed(0)} thr=${threshold.toFixed(0)} active=${voiceActive} speech=${speechDetected} silence_ms=${speechDetected ? now - lastVoiceAt : 0}`
              );
            }
          }

          if (!speechDetected && !voiceActive) {
            voicedMs = Math.max(0, voicedMs - dt * 2);
          }

          if (speechDetected && now - lastVoiceAt > SILENCE_END_MS) {
            console.log(
              `[LOLO VAD] End of speech detected after ${SILENCE_END_MS}ms of silence.`
            );
            void finish(false);
          } else if (!speechDetected && elapsed > IDLE_RESTART_MS) {
            void finish(true);
          }
        };

        // Event-based metering (when the platform provides it)
        sub = rec.addListener('recordingStatusUpdate', (status: any) => {
          if (typeof status?.metering === 'number') {
            lastEventMeteringAt = Date.now();
            tick(status.metering);
          }
        });

        // Polling fallback
        timer = setInterval(() => {
          if (Date.now() - lastEventMeteringAt < 250) return;
          const status = (rec as any).getStatus?.() ?? {};
          const db: number | null =
            typeof status.metering === 'number' ? status.metering :
            typeof (rec as any).metering === 'number' ? (rec as any).metering : null;
          tick(db);
        }, POLL_MS);
        this.vadTimer = timer;
      } catch (e) {
        console.warn('[LOLO STT] cycle error:', e instanceof Error ? e.message : String(e));
        onError?.(e instanceof Error ? e : new Error(String(e)));
        this.isListeningActive = false;
      }
    };

    void cycle();
    return true;
  }

  // ===========================================================================
  // START LISTENING
  // ===========================================================================

  public async startListening(
    onResult: (
      text: string,
      isFinal: boolean
    ) => void,
    onError?: (
      error: any
    ) => void,
    onEnd?: () => void
  ): Promise<boolean> {
    // Stop LOLO talking
    this.stopHandsFree();
    this.stop();

    // -------------------------------------------------------------------------
    // NATIVE MOBILE
    // -------------------------------------------------------------------------

    if (!this.isWeb) {
      try {
        const permission =
          await requestRecordingPermissionsAsync();

        if (!permission.granted) {
          onError?.(
            new Error(
              'Kailangan ng pahintulot sa mikropono upang makapagsalita.'
            )
          );

          return false;
        }

        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        this.nativePlaybackModeConfigured = false;

        if (this.nativeRecording) {
          try {
            await this.nativeRecording.stop();
          } catch {}

          this.nativeRecording =
            null;
        }

        const recording =
          new NativeAudioRecorder(RecordingPresets.HIGH_QUALITY);

        await recording
          .prepareToRecordAsync();

        recording.record();

        this.nativeRecording =
          recording;

        this.nativeRecordingCallback =
          onResult;

        this.nativeErrorCallback =
          onError || null;

        this.nativeEndCallback =
          onEnd || null;

        this.isListeningActive =
          true;

        console.log(
          '[LOLO STT] Recording started.'
        );

        return true;
      } catch (error: any) {
        console.error(
          '[LOLO STT] Recording error:',
          error
        );

        this.isListeningActive =
          false;

        onError?.(error);

        return false;
      }
    }

    // -------------------------------------------------------------------------
    // WEB
    // -------------------------------------------------------------------------

    if (!this.recognition) {
      onError?.(
        new Error(
          'Speech recognition is not available on this browser.'
        )
      );

      return false;
    }

    try {
      try {
        this.recognition.stop();
      } catch {}

      this.recognition.continuous = false;
      this.recognition.onresult =
        (event: any) => {
          let interimTranscript =
            '';

          let finalTranscript =
            '';

          for (
            let i =
              event.resultIndex;
            i <
              event.results.length;
            i++
          ) {
            const transcript =
              event.results[i][0]
                .transcript;

            if (
              event.results[i]
                .isFinal
            ) {
              finalTranscript +=
                transcript;
            } else {
              interimTranscript +=
                transcript;
            }
          }

          if (finalTranscript) {
            onResult(
              finalTranscript,
              true
            );
          } else if (
            interimTranscript
          ) {
            onResult(
              interimTranscript,
              false
            );
          }
        };

      this.recognition.onerror =
        (event: any) => {
          console.error(
            '[LOLO STT] Browser error:',
            event.error
          );

          this.isListeningActive =
            false;

          onError?.(
            event.error
          );
        };

      this.recognition.onend =
        () => {
          this.isListeningActive =
            false;

          onEnd?.();
        };

      this.recognition.lang =
        this.recognitionLanguage;

      this.recognition.start();

      this.isListeningActive =
        true;

      console.log(
        '[LOLO STT] Browser listening.'
      );

      return true;
    } catch (error: any) {
      console.error(
        '[LOLO STT] Browser start error:',
        error
      );

      this.isListeningActive =
        false;

      onError?.(error);

      return false;
    }
  }

  // ===========================================================================
  // STOP LISTENING
  // ===========================================================================

  public async stopListening(): Promise<void> {
    // -------------------------------------------------------------------------
    // NATIVE MOBILE
    // -------------------------------------------------------------------------

    if (
      !this.isWeb &&
      this.nativeRecording
    ) {
      const recording =
        this.nativeRecording;

      this.nativeRecording =
        null;

      this.isListeningActive =
        false;

      try {
        await recording.stop();

        const uri =
          recording.uri;

        if (!uri) {
          throw new Error(
            'Could not get recording URI.'
          );
        }

        console.log(
          '[LOLO STT] Recording saved:',
          uri
        );

        const base64Audio =
          await FileSystem
            .readAsStringAsync(
              uri,
              {
                encoding:
                  FileSystem.EncodingType
                    .Base64,
              }
            );

        if (!base64Audio) {
          throw new Error(
            'Recording was empty.'
          );
        }

        const sttResult =
          await sendLoloAudioSTT({
            audio: base64Audio,
            mimeType:
              'audio/m4a',
            language:
              'auto',
          });

        if (
          sttResult.success &&
          sttResult.text
        ) {
          this.nativeRecordingCallback?.(
            sttResult.text,
            true
          );
        } else {
          this.nativeErrorCallback?.(
            new Error(
              'Hindi naintindihan ang boses.'
            )
          );
        }
      } catch (error: any) {
        console.error(
          '[LOLO STT] Processing error:',
          error
        );

        this.nativeErrorCallback?.(
          error
        );
      } finally {
        this.nativeEndCallback?.();

        this.nativeRecordingCallback =
          null;

        this.nativeErrorCallback =
          null;

        this.nativeEndCallback =
          null;

        try {
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          });
          this.nativePlaybackModeConfigured = true;
        } catch {}
      }

      return;
    }

    // -------------------------------------------------------------------------
    // WEB
    // -------------------------------------------------------------------------

    if (
      this.recognition &&
      this.isListeningActive
    ) {
      try {
        this.recognition.stop();
      } catch {}

      this.isListeningActive =
        false;
    }
  }

  // ===========================================================================
  // LISTENING STATE
  // ===========================================================================

  public isListening(): boolean {
    return this.isListeningActive;
  }
}

// ===========================================================================
// SINGLETON
// ===========================================================================

export const speechEngine =
  new SpeechEngine();
