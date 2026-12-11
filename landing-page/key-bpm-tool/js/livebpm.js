(function () {
  'use strict';

  const FRAME_SIZE = 4096;
  const MIN_ANALYSIS_SECONDS = 19;
  const MAX_ANALYSIS_SECONDS = 24;
  const ANALYZE_INTERVAL_MS = 1000;
  const MIN_BPM = 60;
  const MAX_BPM = 180;
  const MIN_AUDIO_RMS = 0.001;

  const btn = document.getElementById('liveBpmBtn');
  const labelEl = btn && btn.querySelector('.live-bpm-label');
  const statusEl = document.getElementById('liveBpmStatus');
  const bpmEl = document.getElementById('liveBpmResult');
  if (!btn || !labelEl || !statusEl || !bpmEl) return;

  let listening = false;
  let starting = false;
  let analyzing = false;
  let mediaStream = null;
  let audioContext = null;
  let sourceNode = null;
  let processorNode = null;
  let silentGain = null;
  let analysisTimer = null;
  let sessionId = 0;
  let audioChunks = [];
  let capturedSamples = 0;
  let totalCapturedSamples = 0;
  let recentBpms = [];
  let lastBpm = null;

  function setStatus(message, isError) {
    statusEl.textContent = message || '';
    statusEl.classList.toggle('is-error', Boolean(isError));
  }

  function setListening(on) {
    btn.classList.toggle('is-listening', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    labelEl.textContent = on ? 'Stop' : 'Detect Live BPM';
  }

  function captureSamples(samples) {
    const copy = new Float32Array(samples);
    audioChunks.push(copy);
    capturedSamples += copy.length;
    totalCapturedSamples += copy.length;

    const maxSamples = Math.ceil(MAX_ANALYSIS_SECONDS * audioContext.sampleRate);
    while (capturedSamples > maxSamples && audioChunks.length) {
      const excess = capturedSamples - maxSamples;
      if (excess >= audioChunks[0].length) {
        capturedSamples -= audioChunks.shift().length;
      } else {
        audioChunks[0] = audioChunks[0].subarray(excess);
        capturedSamples -= excess;
      }
    }
  }

  function createAnalysisBuffer() {
    const buffer = audioContext.createBuffer(1, capturedSamples, audioContext.sampleRate);
    const channel = buffer.getChannelData(0);
    let offset = 0;
    for (const chunk of audioChunks) {
      channel.set(chunk, offset);
      offset += chunk.length;
    }
    return buffer;
  }

  function releaseCapture() {
    if (analysisTimer) {
      clearInterval(analysisTimer);
      analysisTimer = null;
    }
    if (processorNode) {
      processorNode.onaudioprocess = null;
      try { processorNode.disconnect(); } catch {}
    }
    if (silentGain) {
      try { silentGain.disconnect(); } catch {}
    }
    if (sourceNode) {
      try { sourceNode.disconnect(); } catch {}
    }
    if (mediaStream) mediaStream.getTracks().forEach((track) => track.stop());
    if (audioContext) void audioContext.close().catch(() => {});
    processorNode = silentGain = sourceNode = mediaStream = audioContext = null;
    audioChunks = [];
    capturedSamples = 0;
    totalCapturedSamples = 0;
    recentBpms = [];
    sessionId++;
  }

  function stop(message) {
    listening = false;
    releaseCapture();
    setListening(false);
    setStatus(message || (lastBpm === null
      ? 'Stopped. No steady tempo was detected.'
      : 'Stopped. Last detected tempo is shown above.'));
  }

  async function analyzeWindow(activeSession) {
    if (analyzing || !listening || activeSession !== sessionId) return;
    const capturedSeconds = totalCapturedSamples / audioContext.sampleRate;
    if (capturedSeconds < MIN_ANALYSIS_SECONDS) {
      setStatus('Listening… capturing enough audio for a reliable estimate');
      return;
    }

    analyzing = true;
    try {
      const buffer = createAnalysisBuffer();
      const samples = buffer.getChannelData(0);
      let energy = 0;
      for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
      const rms = Math.sqrt(energy / samples.length);
      if (rms < MIN_AUDIO_RMS) {
        recentBpms = [];
        if (capturedSeconds >= MAX_ANALYSIS_SECONDS) {
          bpmEl.textContent = '—';
          lastBpm = null;
          stop('No clear audio was detected. Play the track near the microphone and try again.');
        } else {
          setStatus('Listening… no clear audio yet. Play the track near the microphone.');
        }
        return;
      }

      const bpm = await window.dabzAnalysis.estimateBPM(buffer);
      if (!listening || activeSession !== sessionId) return;
      if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
        recentBpms = [];
        if (capturedSeconds >= MAX_ANALYSIS_SECONDS) {
          bpmEl.textContent = '—';
          lastBpm = null;
          stop('Could not lock a reliable BPM. Try again or analyze the full track.');
        } else {
          setStatus('Listening… waiting for a consistent tempo');
        }
        return;
      }

      recentBpms.push({ bpm, seconds: capturedSeconds });
      if (recentBpms.length > 3) recentBpms.shift();
      lastBpm = bpm;
      bpmEl.textContent = String(bpm);

      const previous = recentBpms[recentBpms.length - 2];
      if (previous && Math.abs(previous.bpm - bpm) <= 1) {
        const lockedBpm = Math.round((previous.bpm + bpm) / 2);
        lastBpm = lockedBpm;
        bpmEl.textContent = String(lockedBpm);
        stop(`Locked at ${lockedBpm} BPM. Microphone stopped.`);
        return;
      }

      if (capturedSeconds >= MAX_ANALYSIS_SECONDS) {
        bpmEl.textContent = '—';
        lastBpm = null;
        stop('Could not lock a reliable BPM. Try again or analyze the full track.');
        return;
      }
      setStatus(`Checking ${bpm} BPM against a longer sample…`);
    } catch (error) {
      if (listening && activeSession === sessionId) {
        console.error('Live BPM analysis failed:', error);
        setStatus('Live BPM analysis hit an error. Stop and try again.', true);
      }
    } finally {
      analyzing = false;
    }
  }

  async function start() {
    if (listening || starting) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('Microphone access is not supported in this browser.', true);
      return;
    }
    if (!window.dabzAnalysis || typeof window.dabzAnalysis.estimateBPM !== 'function') {
      setStatus('The shared BPM analyzer is unavailable. Reload the page and try again.', true);
      return;
    }

    starting = true;
    btn.disabled = true;
    setStatus('Requesting microphone…');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Audio analysis is not supported in this browser.');

      audioContext = new AudioContextClass();
      if (audioContext.state === 'suspended') await audioContext.resume();
      const activeSession = ++sessionId;
      lastBpm = null;
      bpmEl.textContent = '—';

      sourceNode = audioContext.createMediaStreamSource(mediaStream);
      processorNode = audioContext.createScriptProcessor(FRAME_SIZE, 1, 1);
      silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      processorNode.onaudioprocess = (event) => {
        if (listening && activeSession === sessionId) {
          captureSamples(event.inputBuffer.getChannelData(0));
        }
      };
      sourceNode.connect(processorNode);
      processorNode.connect(silentGain);
      silentGain.connect(audioContext.destination);

      starting = false;
      btn.disabled = false;
      listening = true;
      setListening(true);
      setStatus('Listening… capturing about 19 seconds for an accurate estimate');
      analysisTimer = setInterval(() => { void analyzeWindow(activeSession); }, ANALYZE_INTERVAL_MS);
    } catch (error) {
      const denied = error && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError');
      releaseCapture();
      starting = false;
      btn.disabled = false;
      listening = false;
      setListening(false);
      setStatus(denied
        ? 'Microphone access denied. Allow mic access and try again.'
        : error.message || 'Could not start live BPM analysis. Check microphone permissions and try again.',
      true);
    }
  }

  btn.addEventListener('click', () => {
    if (listening) stop();
    else void start();
  });
  window.addEventListener('beforeunload', () => {
    if (listening) stop();
  });
})();
