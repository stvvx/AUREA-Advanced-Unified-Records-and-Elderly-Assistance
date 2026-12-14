
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  Linking,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';

import BlenderElder3D from '../components/assistant/BlenderElder3D';
import { speechEngine } from '../lib/speechEngine';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { Emotion } from '../types/lolo';
import {
  requestLoloTTS,
  streamLoloMessage,
} from '../services/loloApi';

interface SpeechTopic {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  desc: string;
  action: string | null;
  speechText: string;
  emotion?: Emotion;
}

// ─────────────────────────────────────────────────────────────────────────────
// VOICE TOPICS
// ─────────────────────────────────────────────────────────────────────────────

const VOICE_TOPICS: SpeechTopic[] = [
  {
    icon: 'card',
    title: 'Digital ID & QR Code',
    desc: 'Paliwanag at pagbukas ng inyong Senior ID',
    action: 'NAVIGATE_DIGITAL_ID',
    speechText:
      'Opo, Nanay at Tatay! Heto po ang inyong AUREA Digital Senior ID na may QR Code. Maaari niyo po itong ipakita sa mga botika, grocery, at kainan para sa inyong 20% discount at VAT exemption alinsunod sa batas.',
    emotion: 'happy',
  },
  {
    icon: 'gift',
    title: 'Mga Benepisyo sa Pateros',
    desc: 'Lokal na ayuda, kaarawan cash gift, at allowance',
    action: 'NAVIGATE_BENEFITS',
    speechText:
      'Sa ating Bayang Pateros, ang bawat rehistradong Senior Citizen ay may natatanggap na Birthday Cash Gift mula sa pamahalaang bayan. Dadalhin ko po kayo sa Benefit Application para sa detalye ng inyong payout.',
    emotion: 'excited',
  },
  {
    icon: 'megaphone',
    title: 'Mga Anunsyo ng Munisipyo',
    desc: 'Iskedyul ng payout, libreng bakuna, at aktibidad',
    action: 'NAVIGATE_ANNOUNCEMENTS',
    speechText:
      'Palagi pong mag-antabay sa ating mga anunsyo para sa schedule ng payout, libreng bakuna laban sa flu at pulmonya, at mga aktibidad ng OSCA Pateros.',
    emotion: 'neutral',
  },
  {
    icon: 'calendar',
    title: 'Aking Iskedyul at Appointments',
    desc: 'Iskedyul ng gamot, checkup, at claim ng ayuda',
    action: 'NAVIGATE_SCHEDULE',
    speechText:
      'Maaari ninyo pong suriin ang inyong nakatakdang appointments sa duktor at mga araw ng payout upang hindi po kayo mahuli sa inyong mga transaksyon.',
    emotion: 'thinking',
  },
  {
    icon: 'shield-checkmark',
    title: '20% Discount & RA 9994',
    desc: 'Mga karapatan ng Senior Citizen sa Pilipinas',
    action: null,
    speechText:
      'Sa ilalim ng Republic Act 9994, may karapatan po kayo sa 20 percent discount at exemption sa VAT sa mga gamot, pagkain sa restaurant, pamasahe sa jeep at bus, at 5 percent discount sa kuryente at tubig.',
    emotion: 'happy',
  },
  {
    icon: 'call',
    title: 'Emergency Hotlines',
    desc: 'Pateros Rescue, Pulis, at OSCA',
    action: 'CALL_HOTLINE',
    speechText:
      'Kung kailangan po ninyo ng agarang saklolo, heto po ang mga numero sa Pateros: Rescue (02) 8642-5159 o 911, PNP Pateros (02) 8642-2240, at OSCA Office sa Munisipyo.',
    emotion: 'neutral',
  },
  {
    icon: 'heart',
    title: 'Payong Pangkalusugan',
    desc: 'Paalala sa gamot, tubig, at kalusugan',
    action: null,
    speechText:
      'Huwag pong kakalimutang uminom ng sapat na tubig araw-araw, mag-ehersisyo ng banayad sa umaga, at inumin sa tamang oras ang inyong maintenance medicines. Mahalaga po ang inyong kalusugan!',
    emotion: 'happy',
  },
];

// Audio bars respond to the actual microphone input level (0..1).
function AudioVisualizer({ level, active, dark }: { level: number; active: boolean; dark: boolean }) {
  const styles = dark ? darkStyles : lightStyles;
  const barFactors = [0.55, 0.82, 1, 0.68, 0.92, 0.62, 0.88, 0.7, 0.5];

  return (
    <View
      style={styles.visualizerBars}
      accessibilityLabel={active ? 'Live microphone audio level' : 'Microphone idle'}
    >
      {barFactors.map((factor, index) => {
        const voiceHeight = 7 + Math.max(0, Math.min(1, level)) * factor * 36;
        return (
          <View
            key={index}
            style={[
              styles.visualizerBar,
              dark && { backgroundColor: DARK_SURFACES.accent },
              {
                height: active ? voiceHeight : 7,
                opacity: active ? 0.55 + Math.min(1, level) * 0.45 : 0.35,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

function takeSpeechUnit(
  buffer: string,
  flush = false
): { text: string; rest: string } {
  const sentenceEnd = /[.!?](?:["')\]]*)\s+/.exec(buffer);
  if (sentenceEnd) {
    const splitAt = sentenceEnd.index + sentenceEnd[0].length;
    return {
      text: buffer.slice(0, splitAt).trim(),
      rest: buffer.slice(splitAt),
    };
  }

  if (buffer.length > 180) {
    const splitAt = buffer.lastIndexOf(' ', 160);
    if (splitAt > 0) {
      return {
        text: buffer.slice(0, splitAt).trim(),
        rest: buffer.slice(splitAt + 1),
      };
    }
  }

  return flush
    ? { text: buffer.trim(), rest: '' }
    : { text: '', rest: buffer };
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN
// ─────────────────────────────────────────────────────────────────────────────

export default function AssistantScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const dark = useSettings().colorScheme === 'dark';
  const styles = dark ? darkStyles : lightStyles;
  const { width } = useWindowDimensions();

  const isWebDesktop =
    Platform.OS === 'web' && width > 768;

  const handsFreeRef = useRef(true);   // false when the user mutes the mic
  const busyRef = useRef(false);       // true while waiting for an AI answer
  const responseAbortRef = useRef<AbortController | null>(null);
  const responseGenerationRef = useRef(0);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [handsFree, setHandsFree] = useState(true);

   const resumeListening = () => {
    if (!handsFreeRef.current || busyRef.current) return;

    // cancel any earlier pending start so we never start twice
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);

    // small gap so the mic doesn't catch the tail of Lolo's voice
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
      if (!handsFreeRef.current || busyRef.current) return;

      setIsListening(true);

      speechEngine.startHandsFree(
        (text) => {
          setIsListening(false);
          setMicLevel(0);
          handleVoiceQuestion(text);
        },
        (err) => {
          console.warn('[Assistant] hands-free error:', err);
          setIsListening(false);
          setMicLevel(0);
          if (err?.message === 'quota_exceeded') {
            speechEngine.speak(
              'Pasensya na po, naubos na ang aming AI quota ngayon. Subukan po ulit mamaya.',
              () => setIsSpeaking(true),
              () => { setIsSpeaking(false); }
            );
            return;
          }
          // retry after a short pause so a mic error doesn't permanently kill listening
          setTimeout(() => resumeListening(), 1500);
        },
        (level) => setMicLevel(Math.max(0, Math.min(1, level)))
      );
    }, 150);
  };

  // Speak, and start listening again when finished.
  // busyRef stays true until TTS ends so the mic never starts mid-speech.
  const speakAndResume = (
    text: string,
    audioBase64?: string,
    onComplete?: () => void
  ) => {
    busyRef.current = true;
    const onStart = () => { setIsSpeaking(true); setIsListening(false); };
    const onEnd   = () => {
      setIsSpeaking(false);
      busyRef.current = false;
      onComplete?.();
      resumeListening();
    };

    speechEngine.stopHandsFree();

    if (audioBase64) {
      speechEngine.speakFromBase64(audioBase64, text, onStart, onEnd);
    } else {
      speechEngine.speak(text, onStart, onEnd);
    }
  };

  // ───────────────────────────────────────────────────────────────────────────
  // STATE
  // ───────────────────────────────────────────────────────────────────────────

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  // Browser SpeechRecognition does not expose mic amplitude, so use a parallel
  // Web Audio analyser while recognition is active. Native uses recorder metering.
  useEffect(() => {
    if (Platform.OS !== 'web' || !isListening || !handsFree) {
      if (!isListening) setMicLevel(0);
      return;
    }

    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let animationFrame = 0;
    let cancelled = false;

    const startMeter = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        const AudioContextConstructor =
          window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextConstructor) return;

        audioContext = new AudioContextConstructor();
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);

        const updateLevel = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const normalized = (samples[i] - 128) / 128;
            sum += normalized * normalized;
          }
          const rms = Math.sqrt(sum / samples.length);
          // Noise gate + gain make normal speaking visibly move the bars.
          const level = Math.max(0, Math.min(1, (rms - 0.008) * 18));
          setMicLevel(level);
          animationFrame = requestAnimationFrame(updateLevel);
        };
        updateLevel();
      } catch (error) {
        console.warn('[Assistant] Web microphone visualizer unavailable:', error);
      }
    };

    void startMeter();

    return () => {
      cancelled = true;
      cancelAnimationFrame(animationFrame);
      stream?.getTracks().forEach((track) => track.stop());
      if (audioContext && audioContext.state !== 'closed') {
        void audioContext.close();
      }
      setMicLevel(0);
    };
  }, [isListening, handsFree]);

  const [currentEmotion, setCurrentEmotion] =
    useState<Emotion>('happy');

  // In-session conversation history sent to the AI for context
  const conversationHistoryRef = useRef<{ role: string; content: string }[]>([]);

  const [currentSpeech, setCurrentSpeech] = useState(
    'Magandang araw po! Ako si Lolo Pat. Magsalita lamang po upang magtanong.'
  );

  const [activeTopicIndex, setActiveTopicIndex] =
    useState<number | null>(null);

  // ───────────────────────────────────────────────────────────────────────────
  // INITIAL GREETING
  // ───────────────────────────────────────────────────────────────────────────

   useEffect(() => {
    if (!user) {
      router.replace('/login');
      return;
    }

    const fullName = user?.firstName
      ? `${user.firstName} ${user.lastName || ''}`.trim()
      : '';

    const greetingText = `Magandang araw po${
      fullName ? `, ${fullName}` : ''
    }! Ako po si Lolo Pat, ang inyong companion sa AUREA. Nandito po ako upang ipaliwanag ang mga serbisyo sa Pateros. Magsalita lamang po kayo, nakikinig po ako.`;

    setCurrentSpeech(greetingText);

    const timer = setTimeout(() => {
      speakAndResume(greetingText);
    }, 600);

    return () => {
      clearTimeout(timer);
      responseAbortRef.current?.abort();
      handsFreeRef.current = false;
      speechEngine.stopHandsFree();
      speechEngine.stop();
    };
  }, [user]);
  // ───────────────────────────────────────────────────────────────────────────
  // SYSTEM ACTIONS
  // ───────────────────────────────────────────────────────────────────────────

  const handleSystemAction = (action?: string | null) => {
    if (!action) return;

    setTimeout(() => {
      switch (action) {
        case 'NAVIGATE_DIGITAL_ID':
          router.push('/digital-id' as any);
          break;

        case 'NAVIGATE_BENEFITS':
          router.push('/benefit-application' as any);
          break;

        case 'NAVIGATE_FACE_VERIFICATION':
          router.push('/face-verification' as any);
          break;

        case 'NAVIGATE_PROFILE':
          router.push('/profile' as any);
          break;

        case 'CALL_HOTLINE':
          if (Platform.OS === 'web') {
            window.open('tel:0286425159');
          } else {
            Linking.openURL('tel:0286425159');
          }
          break;

        default:
          break;
      }
    }, 2800);
  };

  // ───────────────────────────────────────────────────────────────────────────
  // SELECT TOPIC
  // ───────────────────────────────────────────────────────────────────────────
  const handleSelectTopic = (
    topic: SpeechTopic,
    index: number
  ) => {
    busyRef.current = true;
    speechEngine.stopHandsFree();
    speechEngine.stop();

    setIsListening(false);
    setIsSpeaking(false);
    setActiveTopicIndex(index);
    setCurrentEmotion(topic.emotion || 'happy');
    setCurrentSpeech(topic.speechText);
    speakAndResume(topic.speechText);
    handleSystemAction(topic.action);
  };
  // ───────────────────────────────────────────────────────────────────────────
  // VOICE QUESTION HANDLER
  // ───────────────────────────────────────────────────────────────────────────

  const handleVoiceQuestion = async (queryText: string) => {
    const textToSend = queryText.trim();
    if (!textToSend) return;

    const responseId = ++responseGenerationRef.current;
    responseAbortRef.current?.abort();
    const abortController = new AbortController();
    responseAbortRef.current = abortController;

    busyRef.current = true;
    speechEngine.stopHandsFree();
    speechEngine.stop();

    setIsListening(false);
    setIsSpeaking(false);
    setIsLoading(true);
    setCurrentEmotion('thinking');

    setCurrentSpeech(
      'Sandali lang po, iniisip ni Lolo Pat ang inyong tanong...'
    );

    const requestStartedAt = Date.now();
    const audioQueue: { audioBase64: string; text: string }[] = [];
    let responseText = '';
    let pendingSpeech = '';
    let audioPlaybackActive = false;
    let hasPlayedAudio = false;
    let firstAudioChunk = true;
    let streamFinished = false;
    let fallbackStarted = false;
    let receivedCompleteEvent = false;
    let emotion: Emotion = 'neutral';

    const finishPlayback = () => {
      if (responseId !== responseGenerationRef.current) return;
      console.log(
        `[LATENCY] total_response_time=${Date.now() - requestStartedAt}ms`
      );
      setIsSpeaking(false);
      busyRef.current = false;
      resumeListening();
    };

    const playNextAudio = () => {
      if (responseId !== responseGenerationRef.current || audioPlaybackActive) {
        return;
      }

      const next = audioQueue.shift();
      if (next) {
        audioPlaybackActive = true;
        const onStart = () => {
          hasPlayedAudio = true;
          if (firstAudioChunk) {
            firstAudioChunk = false;
            console.log(
              `[LATENCY] frontend_audio_playback_start=${Date.now() - requestStartedAt}ms`
            );
            setIsSpeaking(true);
            setIsListening(false);
          }
        };
        speechEngine.stopHandsFree();
        speechEngine.speakFromBase64(
          next.audioBase64,
          next.text,
          onStart,
          () => {
            audioPlaybackActive = false;
            playNextAudio();
          }
        );
        return;
      }

      if (!streamFinished) return;
      if (!hasPlayedAudio && responseText.trim() && !fallbackStarted) {
        fallbackStarted = true;
        speakAndResume(responseText, undefined, () => {
          console.log(
            `[LATENCY] total_response_time=${Date.now() - requestStartedAt}ms`
          );
        });
        return;
      }
      finishPlayback();
    };

        let ttsQueue = Promise.resolve();
          let firstSentenceSent = false;
    let firstSentenceDone: Promise<unknown> = Promise.resolve();

    const enqueueSpeech = (rawSentence: string) => {
      const sentence = rawSentence.replace(/\[ACTION:[A-Z_]+\]/g, '').trim();
      if (!/[A-Za-zÀ-ÿ0-9]/.test(sentence)) return;

      const isFirst = !firstSentenceSent;
      firstSentenceSent = true;

      // First sentence goes out alone; the others wait for it, then run together
      const request = isFirst
        ? requestLoloTTS({ text: sentence, language: 'fil' }, abortController.signal)
        : firstSentenceDone.then(() =>
            requestLoloTTS({ text: sentence, language: 'fil' }, abortController.signal)
          );
      if (isFirst) firstSentenceDone = request.catch(() => undefined);
      request.catch(() => {});

      ttsQueue = ttsQueue.then(async () => {
        if (abortController.signal.aborted || responseId !== responseGenerationRef.current) {
          return;
        }
        const tts = await request;
        if (!tts.success || !tts.audioBase64) {
          throw new Error(tts.error || 'TTS returned no audio.');
        }
        if (!hasPlayedAudio && audioQueue.length === 0) {
          console.log(
            `[LATENCY] frontend_first_audio_received=${Date.now() - requestStartedAt}ms`
          );
        }
        audioQueue.push({ audioBase64: tts.audioBase64, text: sentence });
        playNextAudio();
      }).catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          console.error('[LOLO TTS] Sentence synthesis failed:', error);
        }
      });
    };

    const queueCompleteSentences = (flush = false) => {
      let next = takeSpeechUnit(pendingSpeech, flush);
      while (next.text) {
        enqueueSpeech(next.text);
        pendingSpeech = next.rest;
        next = takeSpeechUnit(pendingSpeech, flush);
      }
      pendingSpeech = next.rest;
    };

    try {
      await streamLoloMessage({
        userId: Number((user as any)?.id || 0),
        message: textToSend,
        language: 'fil',
        history: conversationHistoryRef.current.slice(-6),
        userProfile: user
          ? {
              firstName: user.firstName,
              lastName: user.lastName,
              barangay: (user as any).barangay || 'Pateros',
            }
          : undefined,
      }, (event) => {
        if (responseId !== responseGenerationRef.current) return;
        if (event.type === 'token') {
          responseText += event.text;
          pendingSpeech += event.text;
          queueCompleteSentences();
          if (event.text.includes('.') || event.text.includes('!') || event.text.includes('?')) {
            setCurrentSpeech(responseText.trim());
          }
          return;
        }
        if (event.type === 'complete') {
          receivedCompleteEvent = true;
          responseText = event.message || responseText;
          emotion = event.emotion || 'neutral';
          conversationHistoryRef.current = [
            ...conversationHistoryRef.current,
            { role: 'user', content: textToSend },
            { role: 'assistant', content: responseText },
          ].slice(-20);
          setCurrentEmotion(emotion);
          setCurrentSpeech(responseText);
          if (event.action) handleSystemAction(event.action);
        }
      }, abortController.signal);

      if (responseId !== responseGenerationRef.current) return;
      queueCompleteSentences(true);

      if (!receivedCompleteEvent && !responseText.trim()) {
        throw new Error('The response stream ended without a reply.');
      }
      await ttsQueue;
      streamFinished = true;
      playNextAudio();
    } catch (error) {
      if (abortController.signal.aborted || responseId !== responseGenerationRef.current) {
        return;
      }
      console.error('[LOLO AI] Response stream failed:', error);
      if (responseText.trim()) {
        queueCompleteSentences(true);
        await ttsQueue;
        streamFinished = true;
        setCurrentSpeech(responseText.trim());
        setCurrentEmotion(emotion);
        playNextAudio();
      } else {
        const fallbackText =
          'Pasensya na po, medyo mahina ang signal. Subukan po nating muli o magtanong ulit.';
        setCurrentSpeech(fallbackText);
        speakAndResume(fallbackText, undefined, () => {
          console.log(
            `[LATENCY] total_response_time=${Date.now() - requestStartedAt}ms`
          );
        });
      }
    } finally {
      if (responseId === responseGenerationRef.current) {
        responseAbortRef.current = null;
        setIsLoading(false);
      }
    }
  };
  // ───────────────────────────────────────────────────────────────────────────
  // MICROPHONE
  // ───────────────────────────────────────────────────────────────────────────

    const handleToggleListening = () => {
    if (handsFreeRef.current) {
      // mute
      handsFreeRef.current = false;
      setHandsFree(false);
      setIsListening(false);
      setMicLevel(0);
      speechEngine.stopHandsFree();
    } else {
      // unmute
      handsFreeRef.current = true;
      setHandsFree(true);
      resumeListening();
    }
  };
  // ───────────────────────────────────────────────────────────────────────────
  // REPLAY
  // ───────────────────────────────────────────────────────────────────────────

  const handleReplayVoice = () => {
    if (!currentSpeech) return;

    speechEngine.speak(
      currentSpeech,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  // ───────────────────────────────────────────────────────────────────────────
  // STOP
  // ───────────────────────────────────────────────────────────────────────────

  const handleStopVoice = () => {
    speechEngine.stop();
    setIsSpeaking(false);
  };

  // ───────────────────────────────────────────────────────────────────────────
  // UI
  // ───────────────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={['top', 'left', 'right']}
    >
        <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
        <ScrollView
          style={styles.scrollBody}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* HEADER                                                              */}
          {/* ═══════════════════════════════════════════════════════════════════ */}

          <View style={styles.headerArea}>
            <View style={styles.headerButtonRow}>
              <TouchableOpacity
                style={styles.backButton}
                onPress={() => router.back()}
                accessibilityLabel="Bumalik"
              >
                <Ionicons name="arrow-back" size={18} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} />
                <Text style={styles.backButtonText}>Bumalik</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.memoriesBtn}
                onPress={() => {
                  speechEngine.stop();
                  router.push('/memories' as any);
                }}
                accessibilityLabel="Tingnan ang mga Alaala ni Lolo"
              >
                <Ionicons
                  name="book-outline"
                  size={20}
                  color={dark ? DARK_SURFACES.accent : '#1F5C3E'}
                />
                <Text style={styles.memoriesBtnText}>
                  Alaala
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.headerCard}>
              <View style={styles.headerCopy}>
                <Text style={styles.headerEyebrow}>
                  3D AI SENIOR COMPANION
                </Text>
                <Text style={styles.headerTitle}>
                  Lolo Pat
                </Text>
                <Text style={styles.headerSubtitle}>
                  Pasalitang gabay para sa senior citizens ng Pateros.
                </Text>
              </View>
            </View>
          </View>

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* BODY                                                                */}
          {/* ═══════════════════════════════════════════════════════════════════ */}

          <View
            style={[
              styles.mainLayout,
              isWebDesktop &&
                styles.mainLayoutDesktop,
            ]}
          >

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* CLEAN 3D TALKING HEAD STAGE                                    */}
            {/* ═══════════════════════════════════════════════════════════════ */}

            <View style={styles.avatarStage}>

              <LinearGradient
                colors={
                  dark
                    ? [DARK_SURFACES.bg, DARK_SURFACES.card, DARK_SURFACES.bg] as const
                    : ['#F1F7F1', '#FAF8F1', '#EAF3EC'] as const
                }
                style={styles.avatarBackground}
              >

                <View style={styles.avatarGlow} />

                <View style={styles.avatarContainer}>

                  <BlenderElder3D
                    isSpeaking={isSpeaking}
                    height={
                      isWebDesktop
                        ? 470
                        : 430
                    }
                  />

                </View>

                {/* Small voice status only */}
                {isSpeaking && (
                  <View style={styles.speakingPill}>
                    <View
                      style={
                        styles.speakingDot
                      }
                    />

                    <Ionicons
                      name="volume-high"
                      size={16}
                      color={dark ? DARK_SURFACES.accent : '#1F5C3E'}
                    />

                    <Text
                      style={
                        styles.speakingPillText
                      }
                    >
                      Lolo Aurea is speaking...
                    </Text>
                  </View>
                )}

                {isListening && (
                  <View
                    style={[
                      styles.speakingPill,
                      styles.listeningPill,
                    ]}
                  >
                    <View
                      style={[
                        styles.speakingDot,
                        styles.listeningDot,
                      ]}
                    />

                    <Ionicons
                      name="mic"
                      size={16}
                      color={dark ? DARK_SURFACES.accent : '#1F5C3E'}
                    />

                    <Text
                      style={
                        styles.speakingPillText
                      }
                    >
                      Nakikinig si Lolo Aurea...
                    </Text>
                  </View>
                )}

              </LinearGradient>

            </View>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* TOPICS                                                           */}
            {/* ═══════════════════════════════════════════════════════════════ */}

            <View style={styles.topicsSection}>

              <View
                style={styles.sectionHeaderRow}
              >

                <View
                  style={styles.sectionIconPill}
                >
                  <Ionicons
                    name="sparkles"
                    size={16}
                    color={dark ? DARK_SURFACES.goldDark : '#C4892E'}
                  />
                </View>

                <Text style={styles.sectionTitle}>
                  Mga Karaniwang Tanong sa Serbisyo
                </Text>

              </View>

              <Text
                style={styles.sectionSubtitle}
              >
                Pindutin ang alinmang kard upang ipaliwanag ito ni Lolo Aurea.
              </Text>

              <View style={styles.topicGrid}>

                {VOICE_TOPICS.map(
                  (topic, idx) => {
                    const isActive =
                      activeTopicIndex === idx &&
                      isSpeaking;

                    return (
                      <TouchableOpacity
                        key={idx}
                        style={[
                          styles.topicCard,

                          isWebDesktop &&
                            styles.topicCardDesktop,

                          isActive &&
                            styles.topicCardActive,
                        ]}
                        onPress={() =>
                          handleSelectTopic(
                            topic,
                            idx
                          )
                        }
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel={`Pakinggan ang paliwanag sa ${topic.title}`}
                      >

                        <View
                          style={[
                            styles.topicIconCircle,

                            isActive && {
                              backgroundColor:
                                dark ? DARK_SURFACES.accent : '#1F5C3E',
                            },
                          ]}
                        >

                          <Ionicons
                            name={
                              topic.icon as any
                            }
                            size={24}
                            color={
                              isActive
                                ? dark ? DARK_SURFACES.bg : '#FFFFFF'
                                : dark ? DARK_SURFACES.accent : '#1F5C3E'
                            }
                          />

                        </View>

                        <View
                          style={
                            styles.topicTextCol
                          }
                        >

                          <Text
                            style={[
                              styles.topicTitle,

                              isActive && {
                                color:
                                  dark ? DARK_SURFACES.accent : '#1F5C3E',
                                fontWeight:
                                  '800',
                              },
                            ]}
                          >
                            {topic.title}
                          </Text>

                          <Text
                            style={
                              styles.topicDesc
                            }
                          >
                            {topic.desc}
                          </Text>

                        </View>

                        <View
                          style={[
                            styles.speakerMiniIcon,

                            isActive && {
                              backgroundColor:
                                dark ? DARK_SURFACES.goldDark : '#C4892E',
                            },
                          ]}
                        >

                          <Ionicons
                            name="volume-high"
                            size={16}
                            color={
                              isActive
                                ? '#FFFFFF'
                                : dark ? DARK_SURFACES.goldDark : '#C4892E'
                            }
                          />

                        </View>

                      </TouchableOpacity>
                    );
                  }
                )}

              </View>

            </View>

          </View>

        </ScrollView>

        {/* VOICE-ONLY CONTROLS: no text input or send/chat controls. */}
        <View style={styles.voiceDock}>
          <TouchableOpacity
            style={[
              styles.micButton,
              !handsFree && styles.micButtonActive,
            ]}
            onPress={handleToggleListening}
            accessibilityRole="button"
            accessibilityLabel={
              handsFree
                ? 'I-mute ang mikropono'
                : 'I-unmute ang mikropono'
            }
          >
            <Ionicons
              name={handsFree ? 'mic' : 'mic-off'}
              size={26}
              color="#FFFFFF"
            />
          </TouchableOpacity>

          <View style={styles.visualizerContent}>
            <AudioVisualizer level={micLevel} active={isListening && handsFree} dark={dark} />
          </View>
        </View>
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────────────────

const lightStyles = StyleSheet.create({

  safeArea: {
    flex: 1,
    backgroundColor: '#F6F8F2',
  },

  // ─────────────────────────────────────────────────────────────────────────
  // HEADER
  // ─────────────────────────────────────────────────────────────────────────

  headerArea: {
    width: '100%',
    maxWidth: 980,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    alignSelf: 'center',
  },

  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#DDF3E4',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
  },

  headerButtonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },

  backButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1F5C3E',
  },

  headerCard: {
    width: '100%',
    minHeight: 190,
    flexDirection: 'column',
    alignItems: 'stretch',
    paddingHorizontal: 24,
    paddingVertical: 24,
    backgroundColor: '#1F5C3E',
    borderRadius: 28,
  },

  headerCopy: {
    width: '100%',
    flexShrink: 1,
  },

  headerEyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: '#CDEBD5',
    marginBottom: 10,
  },

  headerTitle: {
    fontFamily: 'FraunTitle',
    fontSize: 38,
    lineHeight: 44,
    color: '#FFFFFF',
  },

  headerSubtitle: {
    fontFamily: 'InterBody',
    fontSize: 17,
    lineHeight: 24,
    color: '#CDEBD5',
    marginTop: 7,
    width: '100%',
    flexShrink: 1,
    maxWidth: 520,
  },

  memoriesBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#DDF3E4',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
  },

  memoriesBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1F5C3E',
  },

  // ─────────────────────────────────────────────────────────────────────────
  // SCROLL
  // ─────────────────────────────────────────────────────────────────────────

  scrollBody: {
    flex: 1,
  },

  scrollContent: {
    paddingBottom: 24,
  },

  mainLayout: {
    width: '100%',
    paddingHorizontal: 16,
    paddingTop: 14,
    alignSelf: 'center',
  },

  mainLayoutDesktop: {
    maxWidth: 980,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // NEW CLEAN AVATAR AREA
  // ─────────────────────────────────────────────────────────────────────────

  avatarStage: {
    width: '100%',
    height: 450,
    borderRadius: 30,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#DCEFE3',

    ...Platform.select({
      ios: {
        shadowColor: '#1F5C3E',
        shadowOpacity: 0.10,
        shadowRadius: 14,
        shadowOffset: {
          width: 0,
          height: 6,
        },
      },

      android: {
        elevation: 4,
      },

      web: {
        boxShadow:
          '0 8px 30px rgba(31, 92, 62, 0.08)',
      },
    }),
  },

  avatarBackground: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    position: 'relative',
  },

  avatarGlow: {
    position: 'absolute',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor:
      'rgba(255,255,255,0.58)',
    top: 65,
  },

  avatarContainer: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 2,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // SPEAKING STATUS
  // ─────────────────────────────────────────────────────────────────────────

  speakingPill: {
    position: 'absolute',
    bottom: 16,
    alignSelf: 'center',

    flexDirection: 'row',
    alignItems: 'center',

    backgroundColor:
      'rgba(255,255,255,0.92)',

    paddingHorizontal: 14,
    paddingVertical: 8,

    borderRadius: 22,

    borderWidth: 1,
    borderColor: '#DDE9DF',

    gap: 7,

    zIndex: 10,

    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 6,
      },

      android: {
        elevation: 3,
      },

      web: {
        boxShadow:
          '0 3px 12px rgba(0,0,0,0.08)',
      },
    }),
  },

  listeningPill: {
    backgroundColor:
      'rgba(239,248,241,0.96)',
    borderColor: '#BBDCC5',
  },

  speakingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#1F5C3E',
  },

  listeningDot: {
    backgroundColor: '#C4892E',
  },

  speakingPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1F5C3E',
  },

  // ─────────────────────────────────────────────────────────────────────────
  // LOADING
  // ─────────────────────────────────────────────────────────────────────────

  // ─────────────────────────────────────────────────────────────────────────
  // TOPICS
  // ─────────────────────────────────────────────────────────────────────────

  topicsSection: {
    marginTop: 20,
  },

  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },

  sectionIconPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FDF7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },

  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#132018',
  },

  sectionSubtitle: {
    fontSize: 13.5,
    color: '#5B7064',
    marginBottom: 12,
    lineHeight: 19,
  },

  topicGrid: {
    gap: 10,
  },

  topicCard: {
    flexDirection: 'row',
    alignItems: 'center',

    backgroundColor: '#FFFFFF',

    borderRadius: 18,

    padding: 16,

    borderWidth: 1,
    borderColor: '#E4EAE0',

    gap: 14,

    minHeight: 68,

    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOpacity: 0.03,
        shadowRadius: 6,
      },

      android: {
        elevation: 1,
      },

      web: {
        boxShadow:
          '0 2px 10px rgba(0,0,0,0.03)',
      },
    }),
  },

  topicCardDesktop: {
    padding: 18,
  },

  topicCardActive: {
    borderColor: '#1F5C3E',
    backgroundColor: '#F3FAF5',
    borderWidth: 1.5,
  },

  topicIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#EEF6F0',
    alignItems: 'center',
    justifyContent: 'center',
  },

  topicTextCol: {
    flex: 1,
  },

  topicTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#132018',
    marginBottom: 3,
  },

  topicDesc: {
    fontSize: 13,
    color: '#5B7064',
    lineHeight: 18,
  },

  speakerMiniIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FDF7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // ─────────────────────────────────────────────────────────────────────────
  // VOICE-ONLY DOCK
  // ─────────────────────────────────────────────────────────────────────────

  voiceDock: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#E4EAE0',
    gap: 16,
    ...Platform.select({
      ios: { shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 10 },
      android: { elevation: 8 },
      web: { boxShadow: '0 -4px 20px rgba(0,0,0,0.06)' },
    }),
  },

  visualizerContent: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },

  visualizerBars: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },

  visualizerBar: {
    width: 5,
    minHeight: 7,
    borderRadius: 5,
    backgroundColor: '#1F5C3E',
  },

  micButton: {
    width: 52,
    height: 52,
    borderRadius: 26,

    backgroundColor: '#1F5C3E',

    alignItems: 'center',
    justifyContent: 'center',

    ...Platform.select({
      ios: {
        shadowColor: '#1F5C3E',
        shadowOpacity: 0.3,
        shadowRadius: 6,
      },

      android: {
        elevation: 4,
      },

      web: {
        boxShadow:
          '0 4px 14px rgba(31,92,62,0.3)',
      },
    }),
  },

  micButtonActive: {
    backgroundColor: '#DC2626',
  },

});

const darkStyles = StyleSheet.create({
  ...lightStyles,
  safeArea: { ...lightStyles.safeArea, backgroundColor: DARK_SURFACES.bg },
  backButton: { ...lightStyles.backButton, backgroundColor: DARK_SURFACES.primarySoft },
  backButtonText: { ...lightStyles.backButtonText, color: DARK_SURFACES.accent },
  memoriesBtn: { ...lightStyles.memoriesBtn, backgroundColor: DARK_SURFACES.primarySoft },
  memoriesBtnText: { ...lightStyles.memoriesBtnText, color: DARK_SURFACES.accent },
  avatarStage: { ...lightStyles.avatarStage, borderColor: DARK_SURFACES.line },
  avatarGlow: { ...lightStyles.avatarGlow, backgroundColor: 'rgba(139,211,166,0.12)' },
  speakingPill: {
    ...lightStyles.speakingPill,
    backgroundColor: 'rgba(25,35,29,0.96)',
    borderColor: DARK_SURFACES.line,
  },
  listeningPill: { ...lightStyles.listeningPill, backgroundColor: '#20352A', borderColor: DARK_SURFACES.line },
  speakingDot: { ...lightStyles.speakingDot, backgroundColor: DARK_SURFACES.accent },
  listeningDot: { ...lightStyles.listeningDot, backgroundColor: DARK_SURFACES.goldDark },
  speakingPillText: { ...lightStyles.speakingPillText, color: DARK_SURFACES.ink },
  sectionIconPill: { ...lightStyles.sectionIconPill, backgroundColor: DARK_SURFACES.goldSoft },
  sectionTitle: { ...lightStyles.sectionTitle, color: DARK_SURFACES.ink },
  sectionSubtitle: { ...lightStyles.sectionSubtitle, color: DARK_SURFACES.inkSoft },
  topicCard: { ...lightStyles.topicCard, backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line },
  topicCardActive: {
    ...lightStyles.topicCardActive,
    borderColor: DARK_SURFACES.accent,
    backgroundColor: DARK_SURFACES.primarySoft,
  },
  topicIconCircle: { ...lightStyles.topicIconCircle, backgroundColor: DARK_SURFACES.primarySoft },
  topicTitle: { ...lightStyles.topicTitle, color: DARK_SURFACES.ink },
  topicDesc: { ...lightStyles.topicDesc, color: DARK_SURFACES.inkSoft },
  speakerMiniIcon: { ...lightStyles.speakerMiniIcon, backgroundColor: DARK_SURFACES.goldSoft },
  voiceDock: {
    ...lightStyles.voiceDock,
    backgroundColor: DARK_SURFACES.card,
    borderTopColor: DARK_SURFACES.line,
  },
  visualizerBar: { ...lightStyles.visualizerBar, backgroundColor: DARK_SURFACES.accent },
  micButton: { ...lightStyles.micButton, backgroundColor: DARK_SURFACES.accent },
});
