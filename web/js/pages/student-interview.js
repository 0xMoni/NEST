/* Student Mock Interview Studio:
   - Pre-flight Camera / Mic / Screen Calibration + Resume ATS Auto-Load
   - Full-width clean Video Stage + Contextual Collapsible Coding Task Drawer
     (opens ONLY during Stage 2 Coding or Manual Faculty Task, auto-closes on Submit!)
   - Voice recording via MediaRecorder -> Groq whisper-large-v3-turbo (typed fallback included)
   - Camera Proctoring (covered lens, FaceDetector multi-face/absence, fullscreen, tab/blur, extended screen, paste block)
   - Save & Pause Checkpoints, Bookmarked Qs, Practice Retry, Print Scorecard, and Roadmap Weak-Topic Sync */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc;
  var me = await N.requireRole('student');
  var app = N.shell(me, {
    active: 'interview',
    title: 'Mock Interview Studio',
    sub: 'Resume-driven AI & live faculty mock panels with camera integrity checks and interactive coding tasks.'
  });

  var ICO = {
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/>',
    micOff: '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12m14 0a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/>',
    code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    speaker: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    replay: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
    speed: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    clarify: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
    notes: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    cc: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    history: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
    coach: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    faculty: '<rect x="3" y="4" width="18" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    starFill: '<polygon fill="currentColor" points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
    exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    fs: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    swap: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
    play: '<polygon points="5 3 19 12 5 21 5 3"/>',
    push: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
    hint: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    cap: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>'
  };
  function ico(name, sz) {
    var s = sz || 15;
    return '<span class="iv-ico" aria-hidden="true"><svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + (ICO[name] || '') + '</svg></span>';
  }

  var ROLES = [
    'Full Stack Developer',
    'Frontend Engineer (React / Next.js)',
    'Backend Engineer (Node / Python / Java)',
    'Cloud & DevOps Engineer',
    'AI / ML & Data Science Engineer',
    'DSA & Placement Prep'
  ];

  var ROUNDS = [
    ['full_panel', 'Full Placement Panel (Resume Q&A + Live Coding)'],
    ['technical', 'Technical & Resume Deep-Dive'],
    ['hr', 'HR & Behavioral (STAR Focus)'],
    ['coding', 'Live Coding & Oral Defense']
  ];

  var state = {
    schemaMissing: false,
    view: 'setup',      // 'setup' | 'studio' | 'locked' | 'scorecard'
    sessions: [],
    slots: [],
    latestResume: null,
    active: null,
    cohort: null,
    quota: null,
    setup: {
      target_role: 'Full Stack Developer',
      round_type: 'full_panel',
      capture_mode: 'proctored', // 'proctored' | 'voice_only' | 'text_only'
      strict_mode: true,
      question_count: 4,
      resume_text: ''
    },
    media: {
      stream: null,
      audioCtx: null,
      meterTimer: null,
      probeTimer: null,
      micLevel: 0,
      camOk: false,
      micOk: false,
      micMuted: false,
      camErr: '',
      cams: [],
      mics: [],
      selectedCamId: '',
      selectedMicId: '',
      audioOnly: false,
      noMedia: false,
      virtualCamActive: false,
      liveVerified: false,
      frameReason: 'Click Test Camera & Mic to verify live webcam feed'
    },
    rec: {
      recorder: null,
      chunks: [],
      recording: false,
      transcribing: false,
      startedAt: 0,
      lastVoiceAt: 0,
      heardSpeech: false,
      autoSend: false,
      shouldSubmitOnStop: false,
      timer: null,
      vadTimer: null,
      sec: 0
    },
    ui: {
      answerText: '',
      answerDuration: 0,
      ccOn: true,
      autoCall: true,
      lastAck: '',
      slowVoice: false,
      speaking: false,
      clarifyText: '',
      notesOpen: false,
      historyOpen: false,
      coachOpen: false,
      drawerMinimized: false,
      pipMin: false,
      swapPip: false,
      thinkLeft: 2,
      qCountdown: 120,
      qTimer: null,
      hintsShown: 0,
      codeLang: 'javascript',
      codeDraft: '',
      codeTestResults: null,
      submitting: false,
      peekCode: false,
      retryOpenIdx: null,
      retryDraft: '',
      retryResult: null
    },
    proctor: {
      cleanups: [],
      pollTimer: null,
      blackFrames: 0,
      lastBlurAt: 0,
      warningBanner: ''
    },
    rtc: {
      channel: null,
      pc: null,
      poll: null,
      remoteStream: null,
      connected: false
    },
    error: ''
  };

  async function extractEdgeError(res) {
    if (res && res.data && res.data.error) return { status: 200, message: res.data.error };
    var err = res && res.error;
    if (!err) return null;
    var status = err.context && typeof err.context.status === 'number' ? err.context.status : 0;
    if (err.context && typeof err.context.clone === 'function') {
      try {
        var txt = await err.context.clone().text();
        try {
          var j = JSON.parse(txt);
          if (j && (j.error || j.message)) return { status: status, message: j.error || j.message };
        } catch (_e) {}
        if (txt && txt.trim()) return { status: status, message: txt.trim().slice(0, 300) };
      } catch (_e2) {}
    }
    return { status: status, message: err.message || 'Request failed.' };
  }

  async function invokeSession(body) {
    var res = await sb.functions.invoke('interview-session', { body: body });
    var err = await extractEdgeError(res);
    if (err && err.status === 401) {
      await sb.auth.refreshSession();
      res = await sb.functions.invoke('interview-session', { body: body });
      err = await extractEdgeError(res);
    }
    if (err) throw new Error(err.message);
    return res.data;
  }

  function maybeAutoListen() {
    if (!state.ui.autoCall || state.view !== 'studio' || !state.active) return;
    if (state.active.mode === 'manual') return; // manual uses live WebRTC voice
    if (state.active.current_stage === 'coding' || state.active.current_stage === 'done') return;
    if (!state.media.stream || !state.media.micOk || state.media.micMuted) return;
    if (state.rec.recording || state.rec.transcribing || state.ui.submitting || state.ui.speaking) return;
    startVoiceCapture(true);
  }

  function speakQuestion(txt, opts) {
    var shouldListenAfter = !(opts && opts.listenAfter === false);
    if (!txt || !('speechSynthesis' in window)) {
      if (shouldListenAfter) setTimeout(maybeAutoListen, 300);
      return;
    }
    try {
      if (state.rec.recording) stopVoiceCapture(false);
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(txt);
      u.rate = state.ui.slowVoice ? 0.85 : 1.0;
      u.lang = 'en-IN';
      state.ui.speaking = true;
      var finishSpeech = function () {
        state.ui.speaking = false;
        updateOrbDom();
        if (shouldListenAfter) setTimeout(maybeAutoListen, 380);
      };
      u.onend = finishSpeech;
      u.onerror = finishSpeech;
      window.speechSynthesis.speak(u);
      updateOrbDom();
    } catch (_e) {
      state.ui.speaking = false;
      if (shouldListenAfter) setTimeout(maybeAutoListen, 300);
    }
  }

  function updateOrbDom() {
    var orb = N.$('ivOrb');
    if (orb) orb.classList.toggle('speaking', !!state.ui.speaking);
    var lbl = N.$('ivPipStateTxt');
    if (lbl) {
      lbl.textContent = state.ui.speaking ? 'Speaking…' : state.rec.recording ? 'Listening to you…' : 'Listening Standby';
    }
  }

  function stopSpeaking() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (_e) {}
    state.ui.speaking = false;
  }

  function startVoiceCapture(autoSendOnSilence) {
    if (!state.media.stream || !state.media.micOk || state.media.micMuted) {
      return false;
    }
    if (state.rec.recording || state.rec.transcribing) return false;
    stopSpeaking();
    try {
      var audioOnlyStream = new MediaStream(state.media.stream.getAudioTracks());
      var rec = new MediaRecorder(audioOnlyStream);
      state.rec.chunks = [];
      state.rec.startedAt = Date.now();
      state.rec.lastVoiceAt = Date.now();
      state.rec.heardSpeech = false;
      state.rec.autoSend = !!autoSendOnSilence;
      state.rec.shouldSubmitOnStop = false;
      state.rec.sec = 0;

      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) state.rec.chunks.push(ev.data); };
      rec.onstop = async function () {
        clearInterval(state.rec.timer);
        clearInterval(state.rec.vadTimer);
        state.rec.timer = null;
        state.rec.vadTimer = null;
        var doAutoSubmit = !!state.rec.shouldSubmitOnStop;
        var recordedSec = Math.max(1, state.rec.sec);
        var blob = new Blob(state.rec.chunks, { type: rec.mimeType || 'audio/webm' });
        state.rec.recording = false;

        if (!state.rec.heardSpeech && !doAutoSubmit && blob.size < 4500) {
          render();
          return;
        }
        state.rec.transcribing = true;
        render();
        try {
          var sess = await sb.auth.getSession();
          var tok = sess.data && sess.data.session && sess.data.session.access_token;
          var fd = new FormData();
          fd.append('file', blob, 'answer.webm');
          var resp = await fetch(window.NEST_CONFIG.SUPABASE_URL + '/functions/v1/interview-transcribe', {
            method: 'POST',
            headers: { apikey: window.NEST_CONFIG.SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + tok },
            body: fd
          });
          var j = await resp.json();
          if (!resp.ok) throw new Error(j.error || 'Transcription error');
          var spokenText = String(j.transcript || '').trim();
          if (spokenText) {
            state.ui.answerText = (state.ui.answerText ? state.ui.answerText + ' ' : '') + spokenText;
            state.ui.answerDuration += Number(j.duration_sec || recordedSec);
            if (state.active) { try { localStorage.setItem(draftKey(state.active.id), state.ui.answerText); } catch (_e) {} }
          }
          state.rec.transcribing = false;
          render();
          if (doAutoSubmit && state.view === 'studio' && state.active && state.ui.answerText.trim().length >= 3) {
            await submitCurrentAnswer(false);
          } else if (doAutoSubmit && !spokenText) {
            N.toast('Did not catch clear speech — click Speak or type your response.');
          }
        } catch (err) {
          state.rec.transcribing = false;
          render();
          N.toast(err.message);
        }
      };

      state.rec.recorder = rec;
      state.rec.recording = true;
      rec.start();
      state.rec.timer = setInterval(function () {
        state.rec.sec++;
        var scEl = N.$('recSecLbl');
        if (scEl) scEl.textContent = state.rec.sec + 's';
      }, 1000);

      var speechFrames = 0;
      state.rec.vadTimer = setInterval(function () {
        if (!state.rec.recording) return;
        var lvl = state.media.micLevel || 0;
        var now = Date.now();
        if (lvl >= 7) {
          speechFrames++;
          if (speechFrames >= 2) {
            state.rec.heardSpeech = true;
            state.rec.lastVoiceAt = now;
            var stEl = N.$('listenStateTxt');
            if (stEl) stEl.textContent = 'Voice heard ✓ — auto-sends 2.2s after pause';
          }
        } else {
          speechFrames = 0;
        }
        if (state.rec.autoSend && state.rec.heardSpeech && (now - state.rec.lastVoiceAt >= 2200) && (now - state.rec.startedAt >= 2400)) {
          stopVoiceCapture(true);
        }
      }, 140);

      render();
      return true;
    } catch (_e) {
      state.rec.recording = false;
      return false;
    }
  }

  function stopVoiceCapture(autoSubmit) {
    clearInterval(state.rec.timer);
    clearInterval(state.rec.vadTimer);
    state.rec.timer = null;
    state.rec.vadTimer = null;
    state.rec.shouldSubmitOnStop = !!autoSubmit;
    if (state.rec.recorder && state.rec.recorder.state !== 'inactive') {
      try { state.rec.recorder.stop(); } catch (_e) {}
    } else {
      state.rec.recording = false;
    }
  }

  function isVirtualCamLabel(label) {
    return /phone\s*link|link\s*to\s*windows|virtual|obs\b|droidcam|iriun|snap\s*camera|manycam|camo\b/i.test(String(label || ''));
  }

  async function refreshMediaDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      var list = await navigator.mediaDevices.enumerateDevices();
      state.media.cams = list.filter(function (d) { return d.kind === 'videoinput'; });
      state.media.mics = list.filter(function (d) { return d.kind === 'audioinput'; });
      if (!state.media.selectedCamId && state.media.cams.length) {
        var realCam = state.media.cams.find(function (c) { return c.label && !isVirtualCamLabel(c.label); });
        state.media.selectedCamId = (realCam || state.media.cams[0]).deviceId || '';
      }
      if (!state.media.selectedMicId && state.media.mics.length) {
        state.media.selectedMicId = state.media.mics[0].deviceId || '';
      }
    } catch (_e) {}
  }

  function releaseMediaStreamOnly() {
    if (state.media.probeTimer) { clearInterval(state.media.probeTimer); state.media.probeTimer = null; }
    if (state.media.meterTimer) { clearInterval(state.media.meterTimer); state.media.meterTimer = null; }
    if (state.media.audioCtx) { try { state.media.audioCtx.close(); } catch (_e) {} state.media.audioCtx = null; }
    if (state.media.stream) {
      state.media.stream.getTracks().forEach(function (t) { t.stop(); });
      state.media.stream = null;
    }
    state.media.camOk = false;
    state.media.micOk = false;
    state.media.micMuted = false;
    state.media.micLevel = 0;
    state.media.virtualCamActive = false;
    state.media.liveVerified = false;
  }

  async function analyzeVideoElementFrame(videoEl) {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
      return { ok: false, reason: 'Waiting for camera video frames…' };
    }
    try {
      var cv = document.createElement('canvas');
      cv.width = 120; cv.height = 75;
      var ctx2d = cv.getContext('2d', { willReadFrequently: true });
      ctx2d.drawImage(videoEl, 0, 0, cv.width, cv.height);
      var px = ctx2d.getImageData(0, 0, cv.width, cv.height).data;
      var n = px.length / 4;
      var sum = 0, sq = 0, blackCnt = 0, chromaSum = 0;
      for (var i = 0; i < px.length; i += 4) {
        var r = px[i], g = px[i + 1], b = px[i + 2];
        var luma = (r + g + b) / 3;
        var chroma = Math.max(r, g, b) - Math.min(r, g, b);
        sum += luma; sq += luma * luma; chromaSum += chroma;
        if (luma < 18) blackCnt++;
      }
      var mean = sum / n;
      var std = Math.sqrt(Math.max(0, sq / n - mean * mean));
      var blackPct = blackCnt / n;
      var meanChroma = chromaSum / n;

      if (mean < 12 || std < 5) {
        return { ok: false, dark: true, reason: 'Camera feed is dark/covered — uncover webcam or switch camera.' };
      }
      if (blackPct > 0.76 && meanChroma < 8) {
        return { ok: false, dark: true, reason: 'Locked / virtual monochrome camera placeholder detected (no real face feed).' };
      }
      if ('FaceDetector' in window) {
        try {
          var fd = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
          var faces = await fd.detect(videoEl);
          if (faces.length === 0) return { ok: false, noFace: true, reason: 'Center your face inside the oval guide.' };
          if (faces.length > 1) return { ok: false, multiFace: true, reason: faces.length + ' faces detected — ensure you are alone.' };
        } catch (_fe) {}
      }
      return { ok: true, reason: 'Live face feed verified ✓' };
    } catch (_e) {
      return { ok: false, reason: 'Could not read video frame.' };
    }
  }

  async function analyzeStreamLiveFrame(stream, existingVid) {
    if (existingVid && existingVid.videoWidth > 0) return await analyzeVideoElementFrame(existingVid);
    if (!stream || !stream.getVideoTracks().length) return { ok: false, reason: 'No active video track.' };
    var v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = stream;
    try {
      await v.play();
      for (var t = 0; t < 12; t++) {
        if (v.videoWidth > 0) break;
        await new Promise(function (ok) { setTimeout(ok, 80); });
      }
      return await analyzeVideoElementFrame(v);
    } catch (_e) {
      return { ok: false, reason: 'Camera video did not start producing frames.' };
    } finally {
      try { v.pause(); v.srcObject = null; } catch (_e2) {}
    }
  }

  function updatePreFlightHudInPlace() {
    var guide = N.$('camOvalGuide');
    if (guide) guide.classList.toggle('verified', !!state.media.liveVerified);
    var hud = N.$('camHealthHud');
    if (hud) {
      hud.textContent = state.media.liveVerified ? 'Live Face Feed Verified ✓' : (state.media.frameReason || 'Checking camera…');
      hud.className = 'pill ' + (state.media.liveVerified ? 'ok' : 'warn');
    }
  }

  function startPreFlightProbe() {
    if (state.media.probeTimer) { clearInterval(state.media.probeTimer); state.media.probeTimer = null; }
    if (state.view !== 'setup' || !state.media.camOk || state.media.audioOnly || state.media.noMedia) return;
    var tick = async function () {
      var v = N.$('setupCamVid');
      if (!v || state.view !== 'setup' || !state.media.camOk) return;
      if (state.media.virtualCamActive) {
        state.media.liveVerified = false;
        state.media.frameReason = 'Virtual camera (Phone Link / OBS) blocked for Proctored mode.';
        updatePreFlightHudInPlace();
        return;
      }
      var res = await analyzeVideoElementFrame(v);
      state.media.liveVerified = !!res.ok;
      state.media.frameReason = res.reason;
      updatePreFlightHudInPlace();
    };
    tick();
    state.media.probeTimer = setInterval(tick, 1000);
  }

  async function startCameraAndMic(forceRestart) {
    state.media.camErr = '';
    if (state.media.noMedia) {
      releaseMediaStreamOnly();
      return true;
    }
    if (forceRestart) releaseMediaStreamOnly();
    if (state.media.stream) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      state.media.camErr = 'Camera/mic API unavailable in this browser. Switch to Text & Code Only mode.';
      return false;
    }
    await refreshMediaDevices();

    var micConstraint = state.media.selectedMicId ? { deviceId: { exact: state.media.selectedMicId } } : true;
    var camConstraint = state.media.audioOnly
      ? false
      : (state.media.selectedCamId
          ? { deviceId: { exact: state.media.selectedCamId }, width: { ideal: 640 }, height: { ideal: 480 } }
          : { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } });

    try {
      var stream = await navigator.mediaDevices.getUserMedia({ video: camConstraint, audio: micConstraint });
      state.media.stream = stream;
      var vTracks = stream.getVideoTracks();
      state.media.camOk = vTracks.length > 0 && !state.media.audioOnly;
      state.media.micOk = stream.getAudioTracks().length > 0;
      await refreshMediaDevices();

      if (vTracks.length) {
        var activeLabel = vTracks[0].label || '';
        var activeDev = vTracks[0].getSettings ? (vTracks[0].getSettings().deviceId || '') : '';
        if (activeDev) state.media.selectedCamId = activeDev;
        var betterCam = state.media.cams.find(function (c) { return c.label && !isVirtualCamLabel(c.label) && c.deviceId !== activeDev; });
        if (isVirtualCamLabel(activeLabel) && betterCam && !forceRestart) {
          state.media.selectedCamId = betterCam.deviceId;
          return await startCameraAndMic(true);
        }
        state.media.virtualCamActive = isVirtualCamLabel(activeLabel);
        if (state.media.virtualCamActive) {
          state.media.liveVerified = false;
          state.media.frameReason = 'Virtual / Phone Link camera active — not valid for Proctored mode.';
        } else {
          var firstCheck = await analyzeStreamLiveFrame(stream, N.$('setupCamVid'));
          state.media.liveVerified = !!firstCheck.ok;
          state.media.frameReason = firstCheck.reason;
        }
      }

      // Audio meter via Web Audio API
      try {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx && state.media.micOk) {
          var ac = new Ctx();
          var src = ac.createMediaStreamSource(stream);
          var an = ac.createAnalyser();
          an.fftSize = 256;
          src.connect(an);
          var buf = new Uint8Array(an.frequencyBinCount);
          state.media.audioCtx = ac;
          state.media.meterTimer = setInterval(function () {
            an.getByteFrequencyData(buf);
            var sum = 0;
            for (var i = 0; i < buf.length; i++) sum += buf[i];
            var lvl = Math.min(100, Math.round((sum / buf.length) * 1.8));
            state.media.micLevel = lvl;
            var bar = N.$('micBar');
            if (bar) bar.style.width = lvl + '%';
          }, 100);
        }
      } catch (_e) {}
      attachLocalStreams();
      startPreFlightProbe();
      return true;
    } catch (err) {
      state.media.camErr = 'Hardware access failed: ' + (err && err.message ? err.message : 'Device denied/unavailable.') + ' Choose Voice Only or Text & Code Only below if webcam is unavailable.';
      return false;
    }
  }

  function attachLocalStreams() {
    if (!state.media.stream) return;
    ['setupCamVid', 'selfVid'].forEach(function (id) {
      var v = N.$(id);
      if (v && v.srcObject !== state.media.stream) v.srcObject = state.media.stream;
    });
    var rv = N.$('remoteVid');
    if (rv && state.rtc.remoteStream && rv.srcObject !== state.rtc.remoteStream) {
      rv.srcObject = state.rtc.remoteStream;
    }
  }

  function stopMediaAndLocks() {
    stopSpeaking();
    stopQuestionTimer();
    stopProctoring();
    teardownManualRealtime();
    if (state.rec.recording && state.rec.recorder) {
      stopVoiceCapture(false);
    }
    if (state.media.meterTimer) { clearInterval(state.media.meterTimer); state.media.meterTimer = null; }
    if (state.media.audioCtx) { try { state.media.audioCtx.close(); } catch (_e) {} state.media.audioCtx = null; }
    releaseMediaStreamOnly();
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
  }

  function stopQuestionTimer() {
    if (state.ui.qTimer) { clearInterval(state.ui.qTimer); state.ui.qTimer = null; }
  }

  function startQuestionTimer() {
    stopQuestionTimer();
    state.ui.qCountdown = 120;
    state.ui.qTimer = setInterval(function () {
      if (state.view !== 'studio') return;
      if (state.ui.qCountdown > 0) state.ui.qCountdown--;
      var el = N.$('qClock');
      if (el) el.textContent = Math.floor(state.ui.qCountdown / 60) + ':' + String(state.ui.qCountdown % 60).padStart(2, '0');
    }, 1000);
  }

  // ---------------- Camera Vision & Proctoring Anti-Cheat ----------------
  function stopProctoring() {
    state.proctor.cleanups.forEach(function (fn) { try { fn(); } catch (_e) {} });
    state.proctor.cleanups = [];
    if (state.proctor.pollTimer) { clearInterval(state.proctor.pollTimer); state.proctor.pollTimer = null; }
  }

  async function captureViolationSnapshot() {
    try {
      var v = N.$('selfVid');
      if (!v || !v.videoWidth || !state.active) return null;
      var cv = document.createElement('canvas');
      cv.width = 320; cv.height = 200;
      cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
      var blob = await new Promise(function (ok) { cv.toBlob(ok, 'image/jpeg', 0.55); });
      if (!blob) return null;
      var path = me.id + '/' + state.active.id + '/' + Date.now() + '.jpg';
      var up = await sb.storage.from('interview-snapshots').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      return up.error ? null : path;
    } catch (_e) {
      return null;
    }
  }

  async function triggerProctorStrike(type, tier, detail) {
    var s = state.active;
    if (!s || state.view !== 'studio' || s.status !== 'in_progress') return;
    state.proctor.warningBanner = detail;
    var pb = N.$('proctorMsg');
    if (pb) { pb.textContent = 'Integrity Alert: ' + detail; pb.className = 'iv-badge risk'; }

    var snapPath = (s.strict_mode && tier >= 2) ? await captureViolationSnapshot() : null;
    try {
      if (s.mode === 'ai') {
        var res = await invokeSession({
          action: 'log_proctor_event',
          interview_id: s.id,
          type: type,
          tier: tier,
          detail: detail,
          snapshot_path: snapPath
        });
        if (res.session) state.active = res.session;
        if (res.locked) {
          stopMediaAndLocks();
          state.view = 'locked';
          render();
          return;
        }
      } else {
        var strikes = (s.integrity_events || []).filter(function (e) { return Number(e.tier) >= 2; }).length + (tier >= 2 ? 1 : 0);
        var lockNow = Boolean(s.strict_mode) && (tier >= 3 || strikes >= 3);
        var r = await sb.rpc('save_interview_checkpoint', {
          p_interview_id: s.id,
          p_action: 'log_manual_proctor',
          p_payload: { type: type, tier: tier, detail: detail, penalty: tier === 1 ? 3 : 12, lock_session: lockNow, snapshot_path: snapPath }
        });
        if (!r.error && r.data) Object.assign(state.active, r.data);
        if (lockNow) {
          stopMediaAndLocks();
          state.view = 'locked';
          render();
          return;
        }
      }
      var scoreEl = N.$('intPill');
      if (scoreEl && state.active) scoreEl.textContent = 'Integrity ' + state.active.integrity_score + '%';
    } catch (_e) {}
  }

  function startProctoring() {
    stopProctoring();
    var s = state.active;
    if (!s) return;

    var onVis = function () {
      if (document.hidden) triggerProctorStrike('tab_switch', 2, 'Switched browser tab during interview');
    };
    var blurTimer = null;
    var onBlur = function () {
      blurTimer = setTimeout(function () {
        if (!document.hasFocus()) triggerProctorStrike('window_blur', 2, 'Window lost focus (Alt+Tab or external overlay)');
      }, 2200);
    };
    var onFocus = function () { if (blurTimer) { clearTimeout(blurTimer); blurTimer = null; } };
    var onFs = function () {
      if (s.strict_mode && !document.fullscreenElement && state.view === 'studio') {
        triggerProctorStrike('fullscreen_exit', 2, 'Exited fullscreen proctored studio');
      }
    };
    var onKey = function (e) {
      if (!s.strict_mode) return;
      var mod = e.ctrlKey || e.metaKey;
      if (e.key === 'F12' || (mod && e.shiftKey && /^[ijc]$/i.test(e.key)) || (mod && /^u$/i.test(e.key))) {
        e.preventDefault();
        triggerProctorStrike('devtools_shortcut', 2, 'Blocked developer/inspect shortcut');
      }
    };
    var onCtx = function (e) { if (s.strict_mode) e.preventDefault(); };

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('keydown', onKey);
    document.addEventListener('contextmenu', onCtx);

    var vidTracks = state.media.stream ? state.media.stream.getVideoTracks() : [];
    var onTrackDead = function () {
      if (s.strict_mode && state.view === 'studio') {
        triggerProctorStrike('camera_disconnected', 2, 'Camera stream disconnected mid-interview');
      }
    };
    vidTracks.forEach(function (vt) {
      vt.addEventListener('ended', onTrackDead);
      vt.addEventListener('mute', onTrackDead);
    });

    state.proctor.cleanups.push(function () {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('contextmenu', onCtx);
      vidTracks.forEach(function (vt) {
        vt.removeEventListener('ended', onTrackDead);
        vt.removeEventListener('mute', onTrackDead);
      });
    });

    if (window.screen && window.screen.isExtended) {
      triggerProctorStrike('extended_monitor', 2, 'Multiple extended displays detected');
    }

    var faceDet = null;
    try {
      if ('FaceDetector' in window) faceDet = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 4 });
    } catch (_e) {}

    var cv = document.createElement('canvas');
    cv.width = 160; cv.height = 100;
    var ctx2d = cv.getContext('2d', { willReadFrequently: true });

    state.proctor.pollTimer = setInterval(async function () {
      var vid = N.$('selfVid');
      if (!s.strict_mode || state.media.audioOnly || state.media.noMedia) return;
      if (!state.media.camOk || !vid || !vid.videoWidth || state.view !== 'studio') {
        state.proctor.blackFrames++;
        if (state.proctor.blackFrames >= 2) {
          state.proctor.blackFrames = 0;
          triggerProctorStrike('camera_covered', 2, 'Strict mode requires active live camera video');
        }
        return;
      }
      try {
        ctx2d.drawImage(vid, 0, 0, cv.width, cv.height);
        var px = ctx2d.getImageData(0, 0, cv.width, cv.height).data;
        var sum = 0, sq = 0, n = px.length / 4, blackCnt = 0, chromaSum = 0;
        for (var i = 0; i < px.length; i += 4) {
          var r = px[i], g = px[i + 1], b = px[i + 2];
          var luma = (r + g + b) / 3;
          sum += luma; sq += luma * luma;
          chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
          if (luma < 18) blackCnt++;
        }
        var mean = sum / n;
        var std = Math.sqrt(Math.max(0, sq / n - mean * mean));
        var isMonochromeLock = (blackCnt / n) > 0.76 && (chromaSum / n) < 8;
        if (mean < 12 || std < 5 || isMonochromeLock) {
          state.proctor.blackFrames++;
          if (state.proctor.blackFrames >= 2) {
            state.proctor.blackFrames = 0;
            triggerProctorStrike('camera_covered', 2, isMonochromeLock ? 'Locked/virtual dark camera frame detected' : 'Camera appears covered or dark');
          }
          return;
        }
        state.proctor.blackFrames = 0;

        if (faceDet) {
          var faces = await faceDet.detect(vid);
          if (faces.length === 0) {
            triggerProctorStrike('face_absent', 1, 'Face not centered in camera frame');
          } else if (faces.length > 1) {
            triggerProctorStrike('multiple_faces', 2, faces.length + ' faces detected in camera frame');
          } else {
            var box = faces[0].boundingBox;
            var cx = (box.x + box.width / 2) / vid.videoWidth;
            var codingFocus = state.active && state.active.current_stage === 'coding';
            if ((cx < 0.18 || cx > 0.82) && !codingFocus) {
              triggerProctorStrike('off_screen_gaze', 1, 'Sustained side gaze away from camera');
            }
          }
        }
      } catch (_e) {}
    }, 3000);
  }

  // ---------------- Manual Mode WebRTC + Live Coding Task Sync ----------------
  function teardownManualRealtime() {
    if (state.rtc.poll) { clearInterval(state.rtc.poll); state.rtc.poll = null; }
    if (state.rtc.pc) { try { state.rtc.pc.close(); } catch (_e) {} state.rtc.pc = null; }
    if (state.rtc.channel) { try { sb.removeChannel(state.rtc.channel); } catch (_e) {} state.rtc.channel = null; }
    state.rtc.remoteStream = null;
    state.rtc.connected = false;
  }

  function setupManualRealtime() {
    teardownManualRealtime();
    var s = state.active;
    if (!s || s.mode !== 'manual') return;

    var pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    state.rtc.pc = pc;
    if (state.media.stream) {
      state.media.stream.getTracks().forEach(function (t) { pc.addTrack(t, state.media.stream); });
    }
    pc.ontrack = function (ev) {
      state.rtc.remoteStream = ev.streams[0];
      state.rtc.connected = true;
      var rv = N.$('remoteVid');
      if (rv) rv.srcObject = ev.streams[0];
    };

    var ch = sb.channel('nest-iv-' + s.id);
    pc.onicecandidate = function (ev) {
      if (ev.candidate) ch.send({ type: 'broadcast', event: 'ice', payload: { from: 'student', candidate: ev.candidate } });
    };

    ch.on('broadcast', { event: 'offer' }, async function (msg) {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
        var ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        ch.send({ type: 'broadcast', event: 'answer', payload: { from: 'student', sdp: ans } });
      } catch (_e) {}
    });
    ch.on('broadcast', { event: 'ice' }, async function (msg) {
      if (msg.payload && msg.payload.from === 'faculty' && msg.payload.candidate) {
        try { await pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate)); } catch (_e) {}
      }
    });
    ch.on('broadcast', { event: 'task_update' }, function () { refreshManualSession(); });
    ch.subscribe();
    state.rtc.channel = ch;

    state.rtc.poll = setInterval(refreshManualSession, 4000);
  }

  async function refreshManualSession() {
    if (!state.active || state.active.mode !== 'manual' || state.view !== 'studio') return;
    var r = await sb.from('mock_interviews').select('*').eq('id', state.active.id).maybeSingle();
    if (r.error || !r.data) return;
    var prevClosed = state.active.coding_task && state.active.coding_task.closed;
    var prevTask = !!state.active.coding_task;
    state.active = r.data;
    if (r.data.status === 'completed') {
      stopMediaAndLocks();
      state.view = 'scorecard';
      render();
      return;
    }
    var nowHasTask = !!r.data.coding_task && !r.data.coding_task.closed;
    if (!prevTask && nowHasTask) {
      state.ui.codeLang = r.data.coding_task.language || 'javascript';
      state.ui.codeDraft = r.data.coding_task.starter_code || '';
      state.ui.drawerMinimized = false;
      render();
    } else if ((!prevClosed && r.data.coding_task && r.data.coding_task.closed) || r.data.current_stage === 'code_followup') {
      state.ui.drawerMinimized = false;
      render();
    }
  }

  // ---------------- Sandboxed JS Web Worker Test Runner ----------------
  function runJsTestsInWorker(userCode, tests) {
    return new Promise(function (resolve) {
      if (!tests || !tests.length) {
        return resolve({ summary: 'Manual logic check only', results: [] });
      }
      var workerSrc = [
        'self.onmessage = function(e) {',
        '  var code = e.data.code, tests = e.data.tests, out = [];',
        '  for (var i = 0; i < tests.length; i++) {',
        '    var t = tests[i];',
        '    try {',
        '      var fn = new Function(code + "\\nreturn (" + t.call + ");");',
        '      var actual = fn();',
        '      var ok = JSON.stringify(actual) === JSON.stringify(t.expected);',
        '      out.push({ call: t.call, expected: t.expected, actual: actual, ok: ok });',
        '    } catch (err) {',
        '      out.push({ call: t.call, expected: t.expected, actual: String(err.message || err), ok: false });',
        '    }',
        '  }',
        '  self.postMessage(out);',
        '};'
      ].join('\n');
      var blob = new Blob([workerSrc], { type: 'application/javascript' });
      var url = URL.createObjectURL(blob);
      var w = new Worker(url);
      var timer = setTimeout(function () {
        w.terminate();
        URL.revokeObjectURL(url);
        resolve({ summary: 'Timed out (>1.8s possible infinite loop)', results: [] });
      }, 1800);
      w.onmessage = function (ev) {
        clearTimeout(timer);
        w.terminate();
        URL.revokeObjectURL(url);
        var list = ev.data || [];
        var pass = list.filter(function (x) { return x.ok; }).length;
        resolve({ summary: pass + '/' + list.length + ' JS test cases passed', results: list });
      };
    });
  }

  // ---------------- Load Data ----------------
  async function loadAll() {
    var res = await Promise.all([
      sb.from('mock_interviews').select('*').eq('student_id', me.id).order('created_at', { ascending: false }).limit(20),
      sb.from('mock_interview_slots').select('id, title, target_role, round_type, scheduled_at, duration_minutes, max_students, meeting_url, strict_mode, status, profiles:host_id(full_name)').in('status', ['open', 'live']).order('scheduled_at', { ascending: true }).limit(12),
      sb.from('ai_resume_reviews').select('id, resume_title, target_role, overall_score, created_at').eq('student_id', me.id).order('created_at', { ascending: false }).limit(1)
    ]);

    if (res[0].error) {
      if (N.isSchemaMissing(res[0].error)) { state.schemaMissing = true; return; }
      throw new Error(res[0].error.message);
    }
    state.schemaMissing = false;
    state.sessions = res[0].data || [];
    state.slots = (!res[1].error && res[1].data) || [];
    state.latestResume = (!res[2].error && res[2].data && res[2].data[0]) || null;
    if (state.latestResume && !state.active) {
      state.setup.target_role = state.latestResume.target_role || state.setup.target_role;
    }

    var cRes = await Promise.all([
      sb.rpc('get_interview_cohort_benchmarks', { p_target_role: state.setup.target_role }),
      sb.rpc('get_mock_interview_quota')
    ]);
    if (!cRes[0].error) state.cohort = cRes[0].data;
    if (!cRes[1].error) state.quota = cRes[1].data;
  }

  function draftKey(id) { return 'nest.iv.draft.' + id; }

  function closeAllFloatPanels() {
    state.ui.notesOpen = false;
    state.ui.historyOpen = false;
    state.ui.coachOpen = false;
  }

  async function submitCurrentAnswer(skipped) {
    if (!state.active || state.ui.submitting) return;
    if (!skipped && !state.ui.answerText.trim()) return N.toast('Speak or type an answer first.');
    if (state.rec.recording) stopVoiceCapture(false);

    state.ui.submitting = true;
    render();
    try {
      var rAns = await invokeSession({
        action: 'answer',
        interview_id: state.active.id,
        answer_text: state.ui.answerText.trim(),
        duration_sec: state.ui.answerDuration,
        skipped: !!skipped
      });
      try { localStorage.removeItem(draftKey(state.active.id)); } catch (_e) {}
      state.active = rAns.session;
      state.ui.answerText = '';
      state.ui.answerDuration = 0;
      state.ui.clarifyText = '';
      state.ui.lastAck = rAns.spoken_ack || '';
      if (state.active.coding_task && state.active.current_stage === 'coding' && !state.ui.codeDraft) {
        state.ui.codeLang = state.active.coding_task.language || 'javascript';
        state.ui.codeDraft = state.active.coding_task.starter_code || '';
        state.ui.drawerMinimized = false;
      }
      startQuestionTimer();
      render();
      if (rAns.transition) {
        speakQuestion((rAns.spoken_ack ? rAns.spoken_ack + ' ' : '') + rAns.transition, { listenAfter: false });
      } else {
        var ql = state.active.qa_history || [];
        var nxt = ql[ql.length - 1];
        if (nxt && !nxt.answer) {
          speakQuestion((rAns.spoken_ack ? rAns.spoken_ack + ' ' : '') + nxt.question);
        } else if (state.active.current_stage === 'done') {
          speakQuestion((rAns.spoken_ack ? rAns.spoken_ack + ' ' : '') + 'All interview stages complete. Click View Final Scorecard when ready.', { listenAfter: false });
        }
      }
    } catch (err) {
      N.toast(err.message);
    } finally {
      state.ui.submitting = false;
      render();
    }
  }

  async function enterSession(row) {
    state.active = row;
    state.ui.answerText = '';
    try { state.ui.answerText = localStorage.getItem(draftKey(row.id)) || ''; } catch (_e) {}
    state.ui.clarifyText = '';
    state.ui.lastAck = '';
    state.ui.hintsShown = 0;
    state.ui.codeTestResults = null;
    state.ui.drawerMinimized = false;
    state.ui.thinkLeft = 2;
    if (row.coding_task) {
      state.ui.codeLang = row.coding_task.language || 'javascript';
      state.ui.codeDraft = (row.code_submission && row.code_submission.code) || row.coding_task.starter_code || '';
    }

    if (row.status === 'locked_violation') {
      state.view = 'locked';
      render();
      return;
    }
    if (row.status === 'completed') {
      state.view = 'scorecard';
      render();
      return;
    }

    var capMode = (row.resume_context && row.resume_context.capture_mode) || (row.strict_mode ? 'proctored' : 'voice_only');
    state.media.audioOnly = capMode === 'voice_only';
    state.media.noMedia = capMode === 'text_only';

    if (state.media.noMedia) {
      releaseMediaStreamOnly();
    } else {
      var modeChanged = state.media.stream && (state.media.camOk === state.media.audioOnly);
      await startCameraAndMic(!!modeChanged);
      if (row.strict_mode && (!state.media.camOk || state.media.virtualCamActive || !state.media.liveVerified)) {
        state.active = null;
        state.view = 'setup';
        state.error = 'Proctored interview requires a live hardware camera feed (' + (state.media.frameReason || 'camera not active') + ').';
        render();
        return;
      }
    }

    if (row.status === 'paused_saved') {
      var r = await sb.rpc('save_interview_checkpoint', { p_interview_id: row.id, p_action: 'resume_saved' });
      if (!r.error && r.data) Object.assign(state.active, r.data);
    }
    if (state.media.probeTimer) { clearInterval(state.media.probeTimer); state.media.probeTimer = null; }
    if (state.active.strict_mode && document.documentElement.requestFullscreen) {
      try { await document.documentElement.requestFullscreen(); } catch (_e) {}
    }

    state.view = 'studio';
    render();
    attachLocalStreams();
    startQuestionTimer();
    startProctoring();
    if (state.active.mode === 'manual') setupManualRealtime();

    var qa = state.active.qa_history || [];
    var cur = qa[qa.length - 1];
    if (cur && !cur.answer) speakQuestion((cur.greeting ? cur.greeting + ' ' : '') + cur.question);
  }

  function captureBadgeLabel(s) {
    var cm = (s && s.resume_context && s.resume_context.capture_mode) || (s && s.strict_mode ? 'proctored' : 'voice_only');
    if (cm === 'text_only') return 'Text & Code Practice';
    if (cm === 'voice_only') return 'Voice Only (No Cam)';
    return 'Cam Proctored ✓';
  }

  // ---------------- Views ----------------
  function renderSetupView() {
    var cohortLine = state.cohort && state.cohort.completed_count
      ? state.cohort.completed_count + ' NEST interviews completed · Avg ' + state.cohort.avg_score + '/100 · ' + state.cohort.clean_integrity_pct + '% verified clean'
      : 'Resume-aware Q&A + collapsible coding task + Whisper voice evaluation';

    var savedOrActive = state.sessions.filter(function (s) { return s.status !== 'completed'; });
    var completed = state.sessions.filter(function (s) { return s.status === 'completed'; });
    var mode = state.setup.capture_mode;
    var camReadyCheck = mode === 'proctored'
      ? (state.media.camOk && !state.media.virtualCamActive && state.media.liveVerified)
      : true;
    var micReadyCheck = mode === 'text_only' ? true : state.media.micOk;
    var gateBlocked = (mode === 'proctored' && (!state.media.camOk || state.media.virtualCamActive || !state.media.liveVerified || !state.media.micOk))
      || (mode === 'voice_only' && !state.media.micOk);

    var quotaPill = state.quota
      ? ' · Daily AI Quota: ' + Number(state.quota.remaining) + '/' + Number(state.quota.daily_limit) + ' left'
      : '';
    var formCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Start AI Mock Interview</h2><span class="aside">' + esc(cohortLine + quotaPill) + '</span></div></div>' +
      '<div class="iv-setup-grid">' +
        '<div style="display:grid;gap:14px">' +
          (state.latestResume
            ? '<div class="banner" style="margin:0"><b>Linked ATS Resume:</b> ' + esc(state.latestResume.resume_title) +
                ' (' + Number(state.latestResume.overall_score) + '/100 · ' + esc(state.latestResume.target_role) + ')' +
              '</div>'
            : '<div class="banner" style="margin:0">No ATS resume found yet — paste key project points below or <a class="link" href="' + esc(N.url('student/resume.html')) + '">score your resume first</a>.</div>') +
          '<label class="field">Target Role<input type="text" id="ivRole" maxlength="120" value="' + esc(state.setup.target_role) + '"></label>' +
          '<div class="iv-chips">' + ROLES.map(function (r) {
            return '<button type="button" class="iv-chip ' + (state.setup.target_role === r ? 'active' : '') + '" data-role="' + esc(r) + '">' + esc(r) + '</button>';
          }).join('') + '</div>' +
          '<div style="display:grid;gap:6px"><span class="eyebrow">Interview Panel Round</span><div class="iv-chips">' + ROUNDS.map(function (r) {
            return '<button type="button" class="iv-chip ' + (state.setup.round_type === r[0] ? 'active' : '') + '" data-round="' + r[0] + '">' + esc(r[1]) + '</button>';
          }).join('') + '</div></div>' +
          '<div style="display:grid;gap:6px"><span class="eyebrow">Camera &amp; Proctoring Option</span>' +
            '<div class="iv-mode-grid">' +
              '<button type="button" class="iv-mode-card ' + (mode === 'proctored' ? 'active' : '') + '" data-capmode="proctored"><b>' + ico('shield', 15) + ' Cam Proctored</b><span>Requires live face webcam + mic; fullscreen &amp; integrity locks active.</span></button>' +
              '<button type="button" class="iv-mode-card ' + (mode === 'voice_only' ? 'active' : '') + '" data-capmode="voice_only"><b>' + ico('mic', 15) + ' Voice Only (No Cam)</b><span>Practice with mic + Whisper AI without opening camera.</span></button>' +
              '<button type="button" class="iv-mode-card ' + (mode === 'text_only' ? 'active' : '') + '" data-capmode="text_only"><b>' + ico('code', 15) + ' Text &amp; Code Only</b><span>Skip both camera &amp; mic cleanly for silent laptop/library practice.</span></button>' +
            '</div>' +
          '</div>' +
          '<details><summary style="cursor:pointer;font-size:13.5px">Optional: Paste extra project details for deeper resume grilling</summary>' +
            '<textarea id="ivResumeExtra" rows="3" maxlength="6000" style="width:100%;margin-top:8px" placeholder="Paste bullet points from your latest resume…">' + esc(state.setup.resume_text) + '</textarea>' +
          '</details>' +
          '<div class="row">' +
            '<button type="button" class="btn primary" id="startAiBtn">' + (mode === 'proctored' ? 'Verify Camera &amp; Enter Studio' : mode === 'voice_only' ? 'Start Voice Practice (No Cam)' : 'Start Text &amp; Code Practice') + '</button>' +
          '</div>' +
          '<p class="msg' + (state.error ? ' err' : '') + '" id="ivErr" role="status">' + esc(state.error) + '</p>' +
        '</div>' +
        '<div style="display:grid;gap:12px">' +
          '<span class="eyebrow">Pre-Flight System &amp; Camera Calibration</span>' +
          '<div class="iv-cam-check">' +
            (mode === 'text_only'
              ? '<div style="text-align:center;padding:18px;display:grid;gap:6px"><b style="color:#d6b05c;display:inline-flex;justify-content:center;align-items:center;gap:6px">' + ico('code', 16) + ' Text &amp; Coding Mode Ready</b><span style="font-size:12.5px">Camera and microphone are off — type responses &amp; run code directly.</span></div>'
              : mode === 'voice_only' || state.media.audioOnly
              ? '<div style="text-align:center;padding:18px;display:grid;gap:6px"><b style="color:#6be09a;display:inline-flex;justify-content:center;align-items:center;gap:6px">' + ico('mic', 16) + ' Voice Only Ready (Camera Off)</b><span style="font-size:12.5px">Webcam stays closed. Speak naturally into your microphone or type.</span></div>'
              : (state.media.camOk && state.media.stream
                  ? '<video id="setupCamVid" autoplay muted playsinline></video><div id="camOvalGuide" class="iv-oval-guide' + (state.media.liveVerified ? ' verified' : '') + '"></div>'
                  : '<span>Click <b>Test Hardware</b> or select <b>Voice Only / Text Only</b> if your webcam is off</span>')) +
          '</div>' +
          '<div class="iv-mic-meter"><i id="micBar" style="width:' + state.media.micLevel + '%"></i></div>' +
          '<div class="iv-check-strip">' +
            (mode === 'proctored'
              ? '<span id="camHealthHud" class="pill ' + (camReadyCheck ? 'ok' : 'warn') + '">' + esc(state.media.camOk ? (state.media.liveVerified ? 'Live Face Feed Verified ✓' : state.media.frameReason) : 'Camera Not Started') + '</span>'
              : '<span class="pill muted">Camera Off (Allowed in Practice)</span>') +
            '<span class="pill ' + (micReadyCheck ? 'ok' : 'warn') + '">' + (mode === 'text_only' ? 'Mic Not Needed' : state.media.micOk ? 'Mic Signal ✓' : 'Mic Not Ready') + '</span>' +
            '<span class="pill ' + (window.screen && window.screen.isExtended && mode === 'proctored' ? 'risk' : 'ok') + '">' + (window.screen && window.screen.isExtended ? '2nd Display Detected' : '1 Display ✓') + '</span>' +
          '</div>' +
          (state.media.virtualCamActive && mode === 'proctored'
            ? '<div class="banner" style="margin:0;font-size:12.5px"><b>⚠ Virtual Camera / Phone Link Locked Feed Detected:</b> Proctored mode cannot start on a padlock/virtual feed. Pick your real webcam below or switch to <b>Voice Only (No Cam)</b> / <b>Text &amp; Code Only</b>.</div>'
            : '') +
          (mode !== 'text_only' && (state.media.cams.length || state.media.mics.length)
            ? '<div style="display:grid;gap:8px">' +
                (mode === 'proctored'
                  ? '<select id="camSel" style="font-size:13px">' +
                      state.media.cams.map(function (c, i) {
                        var lbl = c.label || ('Camera ' + (i + 1));
                        return '<option value="' + esc(c.deviceId) + '"' + (state.media.selectedCamId === c.deviceId ? ' selected' : '') + '>' +
                          esc(lbl + (isVirtualCamLabel(lbl) ? ' (Virtual — Blocked in Proctored)' : '')) + '</option>';
                      }).join('') +
                    '</select>'
                  : '') +
                (state.media.mics.length
                  ? '<select id="micSel" style="font-size:13px">' +
                      state.media.mics.map(function (m, i) {
                        return '<option value="' + esc(m.deviceId) + '"' + (state.media.selectedMicId === m.deviceId ? ' selected' : '') + '>' + esc(m.label || ('Microphone ' + (i + 1))) + '</option>';
                      }).join('') +
                    '</select>'
                  : '') +
              '</div>'
            : '') +
          '<div class="row">' +
            (mode !== 'text_only' ? '<button type="button" class="btn sm" id="testMediaBtn">' + ico('mic', 14) + ' ' + (state.media.stream ? 'Retest Devices' : 'Test Camera &amp; Mic') + '</button>' : '') +
            '<button type="button" class="btn sm" id="testSpkBtn">' + ico('speaker', 14) + ' Test Speaker</button>' +
            (gateBlocked && mode === 'proctored' && state.media.stream ? '<button type="button" class="btn sm" id="switchVoiceBtn">Use Without Camera →</button>' : '') +
          '</div>' +
          (state.media.camErr ? '<p class="msg err" style="margin:0">' + esc(state.media.camErr) + '</p>' : '') +
        '</div>' +
      '</div>' +
    '</section>';

    var slotsCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Manual Faculty &amp; Mentor Mock Panels</h2><span class="aside">Book 1-on-1 mock slots published by faculty — coding tasks and rubrics sync live</span></div></div>' +
      (state.slots.length ? '<ul class="list">' + state.slots.map(function (sl) {
        var booked = state.sessions.find(function (x) { return x.slot_id === sl.id; });
        var hostName = sl.profiles && sl.profiles.full_name ? sl.profiles.full_name : 'Faculty Panelist';
        return '<li><div class="list-row"><div>' +
          '<div class="title-line">' + esc(sl.title) + ' <span class="pill ' + (sl.status === 'live' ? 'ok' : 'muted') + '">' + esc(sl.status) + '</span></div>' +
          '<div class="meta-line">' + esc(hostName) + ' · ' + esc(sl.target_role) + ' · ' + esc(N.fmtDateTime(sl.scheduled_at)) + ' (' + sl.duration_minutes + 'm)</div>' +
        '</div><div class="row">' +
          (booked
            ? (booked.status === 'completed'
                ? '<button type="button" class="btn sm" data-openscore="' + esc(booked.id) + '">View Verdict</button>'
                : '<button type="button" class="btn sm primary" data-entermanual="' + esc(booked.id) + '">Join Panel</button>')
            : '<button type="button" class="btn sm primary" data-bookslot="' + esc(sl.id) + '">Book Slot</button>') +
        '</div></div></li>';
      }).join('') + '</ul>' : '<p class="empty">No upcoming faculty mock interview drives scheduled right now.</p>') +
    '</section>';

    var savedCard = savedOrActive.length
      ? '<section class="card"><div class="card-head"><div><h2>Saved &amp; In-Progress Sessions</h2><span class="aside">Pick up right where you paused</span></div></div>' +
          '<ul class="list">' + savedOrActive.map(function (s) {
            return '<li><div class="list-row"><div>' +
              '<div class="title-line">' + esc(s.target_role) + ' · ' + esc(s.mode.toUpperCase()) + ' <span class="pill ' + (s.status === 'locked_violation' ? 'risk' : 'watch') + '">' + esc(s.status) + '</span></div>' +
              '<div class="meta-line">Stage: ' + esc(s.current_stage) + ' · Integrity ' + Number(s.integrity_score) + '% · ' + esc(N.fmtDateTime(s.updated_at)) + '</div>' +
            '</div><div class="row">' +
              '<button type="button" class="btn sm primary" data-resumesess="' + esc(s.id) + '">' + (s.status === 'locked_violation' ? 'View Lock Status' : 'Resume') + '</button>' +
              (s.mode === 'ai' && s.status !== 'locked_violation' ? '<button type="button" class="btn sm danger" data-delsess="' + esc(s.id) + '">Delete</button>' : '') +
            '</div></div></li>';
          }).join('') + '</ul></section>'
      : '';

    var pastCard = completed.length
      ? '<section class="card"><div class="card-head"><div><h2>Past Interview Scorecards</h2><span class="aside">Replay Q&As, practice weak answers, and sync to AI Roadmap</span></div></div>' +
          '<ul class="list">' + completed.map(function (s) {
            var sc = Number(s.overall_score || 0);
            return '<li><div class="list-row"><div>' +
              '<div class="title-line">' + esc(s.target_role) + ' · ' + esc(s.mode.toUpperCase()) + ' ' +
                '<span class="pill ' + (sc >= 80 ? 'ok' : sc >= 62 ? 'watch' : 'risk') + '">' + sc + '/100 · ' + esc(s.verdict || '') + '</span> ' +
                '<span class="pill muted">Integrity ' + Number(s.integrity_score) + '%</span>' +
              '</div>' +
              '<div class="meta-line">' + esc(N.fmtDateTime(s.completed_at || s.created_at)) + '</div>' +
            '</div><div class="row">' +
              '<button type="button" class="btn sm primary" data-openscore="' + esc(s.id) + '">Open Scorecard</button>' +
              (s.mode === 'ai' ? '<button type="button" class="btn sm danger" data-delsess="' + esc(s.id) + '">Delete</button>' : '') +
            '</div></div></li>';
          }).join('') + '</ul></section>'
      : '';

    return '<div class="iv-wrap">' + formCard + slotsCard + savedCard + pastCard + '</div>';
  }

  function renderStudioView() {
    var s = state.active;
    var isManual = s.mode === 'manual';
    var qa = Array.isArray(s.qa_history) ? s.qa_history : [];
    var curQ = qa[qa.length - 1] || null;
    var taskActive = s.coding_task && !s.coding_task.closed && (s.current_stage === 'coding' || isManual);
    var drawerOpen = Boolean(taskActive && !state.ui.drawerMinimized);
    var isStarred = curQ && (s.bookmarked_questions || []).indexOf(curQ.question) >= 0;

    var promptHeading = s.current_stage === 'coding'
      ? (s.coding_task ? 'Live Coding Task: ' + s.coding_task.title : 'Hands-On Coding Task')
      : curQ ? curQ.question : (isManual ? 'Connected to Faculty Panel — wait for interviewer or open Video Call controls.' : 'Session Ready — click End & Grade to view Scorecard.');

    var stageLabel = isManual
      ? ('Manual Panel · ' + (taskActive ? 'Live Task Active' : 'Face-to-Face Discussion'))
      : (s.current_stage === 'coding' ? 'Stage 2: Live Coding Task' : s.current_stage === 'code_followup' ? 'Stage 3: Oral Code Defense' : s.current_stage === 'done' ? 'Round Complete' : 'Stage 1: Resume Q&A (Q' + qa.length + ')');

    var camLive = state.media.camOk && !state.media.audioOnly && !state.media.noMedia;
    var swap = Boolean(state.ui.swapPip && isManual);

    var interviewerInner = isManual
      ? '<video id="remoteVid" autoplay playsinline></video>'
      : '<div style="display:grid;place-items:center;gap:6px;padding:10px;text-align:center">' +
          '<div class="iv-pip-orb' + (state.ui.speaking ? ' speaking' : '') + '" id="ivOrb"></div>' +
          '<span id="ivPipStateTxt" style="font-size:11.5px;color:#b8c4d6">' + (state.ui.speaking ? 'Speaking…' : state.rec.recording ? 'Listening to you…' : 'AI Panelist') + '</span>' +
        '</div>';

    var candidateInner = camLive
      ? '<video id="selfVid" class="' + (swap ? 'iv-hero-video mirrored' : 'iv-hero-video mirrored') + '" autoplay muted playsinline></video>'
      : '<div class="iv-hero-backdrop"><div style="display:grid;gap:8px;max-width:440px">' +
          '<div class="iv-pip-avatar" style="margin:0 auto">' + esc((me.full_name || 'ST').split(' ').map(function (w) { return w[0]; }).slice(0, 2).join('').toUpperCase()) + '</div>' +
          '<b style="font-size:18px;font-family:var(--head)">' + esc(me.full_name || 'Candidate') + '</b>' +
          '<span class="dim" style="font-size:13.5px">' + (state.media.micOk ? 'Voice &amp; Text Studio Active (Camera Off)' : 'Text &amp; Coding Studio Active') + '</span>' +
        '</div></div>';

    var pipInner = swap ? candidateInner : interviewerInner;
    var mainInner = swap
      ? (isManual
          ? '<video id="remoteVid" class="iv-hero-video" autoplay playsinline></video>'
          : '<div class="iv-hero-backdrop">' + interviewerInner + '</div>')
      : candidateInner;

    var pipTitle = swap
      ? ('You · ' + (camLive ? 'Cam OK' : 'Mic/Text'))
      : (isManual ? (state.rtc.connected ? 'Faculty Live' : 'Panelist Waiting…') : 'AI Interviewer');

    // Floating Popup Panels (above bottom icon dock)
    var floatPanelHtml = '';
    if (state.ui.notesOpen) {
      floatPanelHtml = '<div class="iv-float-panel">' +
        '<div style="display:flex;justify-content:space-between;align-items:center"><b style="display:inline-flex;align-items:center;gap:6px">' + ico('notes', 14) + ' Private Interview Scratchpad</b><button type="button" class="iv-pip-mini-btn" id="closeFloatBtn">✕</button></div>' +
        '<textarea id="ivScratchNotes" rows="4" maxlength="3000" placeholder="Jot STAR points, edge cases, complexity notes…">' + esc(s.scratchpad_notes || '') + '</textarea>' +
        '<div class="row"><button type="button" class="iv-dock-btn sm-pill primary" id="saveNotesBtn">Save Notes</button></div>' +
      '</div>';
    } else if (state.ui.historyOpen) {
      floatPanelHtml = '<div class="iv-float-panel">' +
        '<div style="display:flex;justify-content:space-between;align-items:center"><b style="display:inline-flex;align-items:center;gap:6px">' + ico('history', 14) + ' Transcript &amp; Code Peek</b><button type="button" class="iv-pip-mini-btn" id="closeFloatBtn">✕</button></div>' +
        (s.code_submission && s.code_submission.code
          ? '<pre style="margin:0;padding:8px;border-radius:6px;background:#070a10;overflow:auto;max-height:130px;font-size:12px">' + esc(s.code_submission.code) + '</pre>' : '') +
        (qa.filter(function (x) { return x.answer; }).map(function (x) {
          return '<div style="font-size:13px;border-top:1px solid #262e3b;padding-top:6px"><b>Q' + x.index + ':</b> ' + esc(x.question) + '<br><span style="color:#9db0c9">You: ' + esc(x.answer) + '</span></div>';
        }).join('') || '<span class="dim" style="font-size:13px">No completed Q&amp;As yet.</span>') +
      '</div>';
    } else if (state.ui.coachOpen) {
      var wordsNow = state.ui.answerText.trim() ? state.ui.answerText.trim().split(/\s+/).length : 0;
      floatPanelHtml = '<div class="iv-float-panel">' +
        '<div style="display:flex;justify-content:space-between;align-items:center"><b style="display:inline-flex;align-items:center;gap:6px">' + ico('coach', 14) + ' Live Coaching &amp; Environment HUD</b><button type="button" class="iv-pip-mini-btn" id="closeFloatBtn">✕</button></div>' +
        '<div class="iv-check-strip">' +
          '<span class="iv-badge">' + (camLive ? 'Camera Live ✓' : 'Camera Off') + '</span>' +
          '<span class="iv-badge">' + (state.media.micOk && !state.media.micMuted ? 'Mic Active ✓' : 'Mic Off/Muted') + '</span>' +
          '<span class="iv-badge">Draft Words: ' + wordsNow + '</span>' +
          '<span class="iv-badge">Proctor Alerts: ' + (s.integrity_events || []).length + '</span>' +
        '</div>' +
        '<div class="iv-mic-meter"><i id="micBar" style="width:' + state.media.micLevel + '%"></i></div>' +
        '<div style="font-size:12px;color:#9eb0c7">Shortcuts: <b>Alt+R</b> Mic Record · <b>Alt+N</b> Notes · <b>Alt+C</b> Captions · <b>Alt+F</b> Fullscreen</div>' +
      '</div>';
    }

    var drawerHtml = !drawerOpen ? '' : (function () {
      var tk = s.coding_task || {};
      var hints = Array.isArray(tk.hints) ? tk.hints : [];
      return '<aside class="iv-drawer cinema-drawer">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<div style="display:inline-flex;align-items:center;gap:8px"><span class="iv-badge warn">Live Task</span> <b>' + esc(tk.title || 'Coding Challenge') + '</b></div>' +
          '<button type="button" class="iv-dock-btn sm-pill" id="minDrawerBtn" title="Minimize drawer">Minimize</button>' +
        '</div>' +
        '<p style="margin:0;font-size:14px;line-height:1.45;color:#dbe4f0">' + esc(tk.prompt || '') + '</p>' +
        (tk.sample_io ? '<div style="font-size:12.5px;color:#9eb0c7"><b>Sample:</b> ' + esc(tk.sample_io) + '</div>' : '') +
        (tk.constraints ? '<div style="font-size:12.5px;color:#9eb0c7"><b>Target:</b> ' + esc(tk.target_complexity || tk.constraints) + '</div>' : '') +
        (state.ui.hintsShown > 0 && hints.length
          ? '<div style="padding:8px 10px;border-radius:8px;background:#1e2634;font-size:13px;color:#f6cf78"><b>Hint:</b> ' + esc(hints.slice(0, state.ui.hintsShown).join(' · ')) + '</div>' : '') +
        '<div class="row">' +
          '<select id="codeLangSel">' + ['javascript', 'python', 'java', 'cpp', 'sql'].map(function (l) {
            return '<option value="' + l + '"' + (state.ui.codeLang === l ? ' selected' : '') + '>' + l.toUpperCase() + '</option>';
          }).join('') + '</select>' +
          '<button type="button" class="iv-dock-btn sm-pill" id="runCodeBtn">' + ico('play', 13) + ' Run Logic</button>' +
          (hints.length && state.ui.hintsShown < hints.length ? '<button type="button" class="iv-dock-btn sm-pill" id="hintBtn">' + ico('hint', 13) + ' Hint</button>' : '') +
          '<button type="button" class="iv-dock-btn sm-pill" id="resetCodeBtn">Reset</button>' +
        '</div>' +
        '<textarea id="codeEditor" class="iv-code-editor" spellcheck="false">' + esc(state.ui.codeDraft) + '</textarea>' +
        (state.ui.codeTestResults
          ? '<div style="display:grid;gap:4px">' +
              '<div style="font-size:12.5px;font-weight:700">' + esc(state.ui.codeTestResults.summary) + '</div>' +
              (state.ui.codeTestResults.results || []).map(function (tr) {
                return '<div class="iv-test-row"><span>' + esc(tr.call) + '</span><span style="color:' + (tr.ok ? '#6be09a' : '#ff8e8e') + '">' + (tr.ok ? 'PASS ✓' : 'Got ' + esc(JSON.stringify(tr.actual))) + '</span></div>';
              }).join('') +
            '</div>'
          : '') +
        (s.mode === 'ai'
          ? '<button type="button" class="iv-dock-btn primary" id="submitCodeBtn"' + (state.ui.submitting ? ' disabled' : '') + '>' + ico('send', 14) + ' ' + (state.ui.submitting ? 'Reviewing code…' : 'Submit Task &amp; Close Panel') + '</button>'
          : '<div class="row"><button type="button" class="iv-dock-btn primary" id="syncCodeManualBtn">' + ico('send', 14) + ' Send Code to Evaluator</button><span style="font-size:12px;color:#9eb0c7">Auto-closes when faculty finishes</span></div>') +
      '</aside>';
    })();

    var captionAndInputHtml = !state.ui.ccOn ? '' : '<div class="iv-caption-dock">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
        '<span style="font-size:12px;color:#f4cf7a;font-weight:700">' + esc(curQ ? curQ.focus_area + ' · Probing: ' + curQ.resume_claim : stageLabel) + '</span>' +
        '<div class="row" style="gap:6px">' +
          (curQ ? '<button type="button" class="iv-dock-btn sm-pill" id="replayVoiceBtn">' + ico('replay', 12) + ' Replay</button>' : '') +
          (curQ ? '<button type="button" class="iv-dock-btn sm-pill ' + (state.ui.slowVoice ? 'active' : '') + '" id="slowVoiceBtn">' + ico('speed', 12) + (state.ui.slowVoice ? ' 0.85x' : ' Slow') + '</button>' : '') +
        '</div>' +
      '</div>' +
      (state.ui.lastAck ? '<div style="font-size:12.5px;color:#93c5fd">' + esc(state.ui.lastAck) + '</div>' : '') +
      '<p class="iv-question-text">' + esc(promptHeading) + '</p>' +
      (state.ui.clarifyText ? '<div style="font-size:13px;color:#8be2b1"><b>Clarification:</b> ' + esc(state.ui.clarifyText) + '</div>' : '') +
      (state.rec.recording
        ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:9px;background:rgba(226,72,72,.16);border:1px solid rgba(255,142,142,.35);font-size:12.5px;color:#ffdede">' +
            '<span style="display:inline-flex;align-items:center;gap:8px"><span class="iv-wave"><i></i><i></i><i></i><i></i></span><span id="listenStateTxt">' + (state.rec.heardSpeech ? 'Voice heard ✓ — auto-sends 2.2s after pause' : (state.rec.autoSend ? 'Listening live — speak now…' : 'Recording…')) + '</span> (<b id="recSecLbl">' + state.rec.sec + 's</b>)</span>' +
            '<button type="button" class="iv-dock-btn sm-pill" id="micEditBtn">Pause &amp; Edit Text</button>' +
          '</div>'
        : state.rec.transcribing
        ? '<div style="font-size:12.5px;color:#f6cf78;font-weight:600">Transcribing your voice via Whisper AI…</div>'
        : '') +
      (!isManual && s.current_stage !== 'coding' && s.current_stage !== 'done'
        ? '<div class="iv-caption-input-row">' +
            '<textarea id="ansInput" rows="1" placeholder="' + (state.media.micOk ? 'Speak naturally aloud (auto-listens) or type your answer…' : 'Type your detailed answer here…') + '">' + esc(state.ui.answerText) + '</textarea>' +
            (state.media.micOk ? '<button type="button" class="iv-dock-btn ' + (state.rec.recording ? 'rec' : 'primary') + '" id="micRecBtn"' + (state.rec.transcribing ? ' disabled' : '') + '>' + ico('mic', 15) + '<span>' + (state.rec.recording ? 'Finish &amp; Send' : state.rec.transcribing ? 'Transcribing…' : 'Speak') + '</span></button>' : '') +
            '<button type="button" class="iv-dock-btn" id="skipQBtn"' + (state.ui.submitting ? ' disabled' : '') + '>Skip</button>' +
            '<button type="button" class="iv-dock-btn primary" id="submitAnsBtn"' + (state.ui.submitting ? ' disabled' : '') + '>' + ico('send', 14) + '<span>' + (state.ui.submitting ? 'Evaluating…' : 'Send') + '</span></button>' +
          '</div>'
        : !isManual && s.current_stage === 'done'
        ? '<div class="row" style="justify-content:space-between"><span style="font-size:13px;color:#8be2b1">All stages completed cleanly!</span><button type="button" class="iv-dock-btn primary" id="finishBtn">' + ico('award', 15) + ' View Final Scorecard</button></div>'
        : '') +
    '</div>';

    return '<div class="iv-room cinema' + (s.strict_mode ? ' strict-nocopy' : '') + '">' +
      '<div class="iv-cinema-grid' + (drawerOpen ? ' drawer-open' : '') + '">' +
        '<div class="iv-hero-viewport">' +
          mainInner +
          '<div class="iv-hud-top">' +
            '<div class="iv-hud-pills iv-glass" style="padding:5px 10px">' +
              '<span class="iv-badge">' + esc(stageLabel) + '</span>' +
              '<span class="iv-badge" id="qClock">' + ico('clock', 12) + ' ' + Math.floor(state.ui.qCountdown / 60) + ':' + String(state.ui.qCountdown % 60).padStart(2, '0') + '</span>' +
              '<span class="iv-badge ' + (Number(s.integrity_score) >= 85 ? 'ok' : 'warn') + '" id="intPill">Integrity ' + Number(s.integrity_score) + '%</span>' +
              '<span class="iv-badge" id="proctorMsg">' + esc(state.proctor.warningBanner || captureBadgeLabel(s)) + '</span>' +
            '</div>' +
            '<div class="row iv-glass" style="padding:5px 7px;gap:6px">' +
              '<button type="button" class="iv-dock-btn sm-pill" id="fsToggleBtn" title="Toggle Fullscreen (Alt+F)">' + ico('fs', 14) + '</button>' +
              '<button type="button" class="iv-dock-btn sm-pill danger" id="backLobbyBtn" title="Exit Studio">' + ico('exit', 14) + '<span>Exit</span></button>' +
              (s.mode === 'ai' ? '<button type="button" class="iv-dock-btn sm-pill primary" id="finishBtn">' + ico('award', 14) + '<span>End &amp; Grade</span></button>' : '') +
            '</div>' +
          '</div>' +

          '<div class="iv-pip' + (state.ui.pipMin ? ' minimized' : '') + '">' +
            '<div class="iv-pip-head">' +
              '<span>' + esc(pipTitle) + '</span>' +
              '<div class="row" style="gap:4px">' +
                (isManual ? '<button type="button" class="iv-pip-mini-btn" id="swapPipBtn" title="Swap Main &amp; PiP Video">' + ico('swap', 12) + '</button>' : '') +
                '<button type="button" class="iv-pip-mini-btn" id="minPipBtn" title="Minimize/Expand">' + (state.ui.pipMin ? '+' : '−') + '</button>' +
              '</div>' +
            '</div>' +
            (!state.ui.pipMin ? '<div class="iv-pip-body">' + pipInner + '</div>' : '') +
          '</div>' +

          floatPanelHtml +
          captionAndInputHtml +

          '<div class="iv-dock floating">' +
            (s.mode === 'ai' ? '<button type="button" class="iv-dock-btn" id="clarifyBtn" title="Ask Clarifying Question">' + ico('clarify', 15) + '<span class="iv-lbl">Clarify</span></button>' : '') +
            '<button type="button" class="iv-dock-btn" id="thinkBtn" title="+15s Think Time"' + (state.ui.thinkLeft <= 0 ? ' disabled' : '') + '>' + ico('clock', 15) + '<span class="iv-lbl">+15s (' + state.ui.thinkLeft + ')</span></button>' +
            '<button type="button" class="iv-dock-btn ' + (state.ui.notesOpen ? 'active' : '') + '" id="notesBtn" title="Scratchpad Notes (Alt+N)">' + ico('notes', 15) + '<span class="iv-lbl">Notes</span></button>' +
            '<button type="button" class="iv-dock-btn ' + (state.ui.ccOn ? 'active' : '') + '" id="ccBtn" title="Captions &amp; Input (Alt+C)">' + ico('cc', 15) + '<span class="iv-lbl">Captions</span></button>' +
            '<button type="button" class="iv-dock-btn ' + (state.ui.historyOpen ? 'active' : '') + '" id="histBtn" title="Session History">' + ico('history', 15) + '<span class="iv-lbl">History</span></button>' +
            '<button type="button" class="iv-dock-btn ' + (state.ui.coachOpen ? 'active' : '') + '" id="coachBtn" title="Live Coaching &amp; Environment HUD">' + ico('coach', 15) + '<span class="iv-lbl">Coach</span></button>' +
            (curQ ? '<button type="button" class="iv-dock-btn ' + (isStarred ? 'active' : '') + '" id="starQBtn" title="Star Question">' + ico(isStarred ? 'starFill' : 'star', 15) + '</button>' : '') +
            (taskActive ? '<button type="button" class="iv-dock-btn active" id="toggleTaskPill" title="Toggle Coding Drawer">' + ico('code', 15) + '<span class="iv-lbl">' + (drawerOpen ? 'Hide Task' : 'Open Task') + '</span></button>' : '') +
            (state.media.micOk && s.mode === 'ai' ? '<button type="button" class="iv-dock-btn ' + (state.ui.autoCall ? 'active' : '') + '" id="autoCallBtn" title="Hands-Free Auto Voice Conversation">' + ico('speaker', 15) + '<span class="iv-lbl">' + (state.ui.autoCall ? 'Auto-Call ON' : 'Push-to-Talk') + '</span></button>' : '') +
            '<span class="iv-dock-sep" aria-hidden="true"></span>' +
            (!s.strict_mode ? '<button type="button" class="iv-dock-btn" id="toggleStudioMicBtn" title="Toggle Microphone">' + ico(state.media.micOk && !state.media.micMuted ? 'mic' : 'micOff', 15) + '</button>' : '') +
            '<button type="button" class="iv-dock-btn danger" id="savePauseBtn" title="Save Progress &amp; Pause">' + ico('save', 15) + '<span class="iv-lbl">Save &amp; Pause</span></button>' +
          '</div>' +
        '</div>' +
        drawerHtml +
      '</div>' +
    '</div>';
  }

  function renderLockedView() {
    var s = state.active;
    return '<div class="iv-wrap"><section class="card">' +
      '<div class="card-head"><h2>Interview Paused &amp; Locked</h2><button type="button" class="btn sm" id="backLobbyBtn">Back to Studio Lobby</button></div>' +
      '<p>Strict proctoring locked this session after integrity violations (Score: <b>' + Number(s.integrity_score) + '%</b>).</p>' +
      (s.retry_status === 'pending'
        ? '<div class="banner">Your unlock/retry request has been sent to your mentor/evaluator.</div>'
        : s.retry_status === 'rejected'
        ? '<p class="msg err">Retry request declined: ' + esc(s.retry_note || 'Reviewed by panel.') + '</p>'
        : '<div style="display:grid;gap:10px">' +
            '<textarea id="retryReasonInp" rows="2" maxlength="400" placeholder="Explain briefly what caused the alert (e.g. accidental notification popup)…"></textarea>' +
            '<div><button type="button" class="btn primary" id="reqRetryBtn">Request Mentor Retry Approval</button></div>' +
          '</div>') +
    '</section></div>';
  }

  function renderScorecardView() {
    var s = state.active;
    var sc = s.scorecard || {};
    var pl = sc.pillars || {};
    var overall = Number(s.overall_score != null ? s.overall_score : sc.overall_score || 0);
    var col = overall >= 80 ? 'var(--ok)' : overall >= 62 ? 'var(--gold)' : 'var(--risk)';
    var sp = sc.speech_summary || {};
    var qa = Array.isArray(s.qa_history) ? s.qa_history : [];
    var weak = Array.isArray(sc.weak_topics) ? sc.weak_topics : [];

    return '<div class="iv-wrap">' +
      '<section class="card iv-score-hero">' +
        '<div class="iv-gauge" style="background:conic-gradient(' + col + ' ' + (overall * 3.6) + 'deg, var(--surface-3) 0deg)">' +
          '<div class="iv-gauge-in"><div><b style="font-size:32px;font-family:var(--head)">' + overall + '</b><br><span class="dim" style="font-size:12px">/ 100</span></div></div>' +
        '</div>' +
        '<div style="flex:1;min-width:250px;display:grid;gap:8px">' +
          '<span class="eyebrow">' + esc(s.target_role) + ' · ' + esc(s.mode.toUpperCase()) + ' · ' + esc(captureBadgeLabel(s)) + ' · Integrity ' + Number(s.integrity_score) + '%</span>' +
          '<h2 style="margin:0;font-family:var(--head)">' + esc(s.verdict || 'Interview Evaluated') + '</h2>' +
          '<p class="dim" style="margin:0">' + esc(sc.executive_summary || sc.evaluator_notes || '') + '</p>' +
          '<div class="row no-print">' +
            (weak.length ? '<a class="btn sm primary" href="' + esc(N.url('student/roadmap.html?goal=' + encodeURIComponent(s.target_role) + '&gaps=' + encodeURIComponent(weak.join(',')))) + '">Fix Weak Topics in AI Roadmap</a>' : '') +
            '<button type="button" class="btn sm" id="printScoreBtn">Print / Save PDF</button>' +
            '<button type="button" class="btn sm" id="backLobbyBtn">All Interviews</button>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<section class="iv-bars">' +
        [['Technical Depth', pl.technical], ['Code & Problem Solving', pl.coding], ['Resume Consistency', pl.resume_fit], ['Communication & STAR', pl.communication], ['Proctoring Integrity', pl.integrity || s.integrity_score]].map(function (b) {
          var v = Number(b[1] || 0);
          return '<div class="iv-bar-card"><div class="list-row"><span>' + esc(b[0]) + '</span><b>' + v + '%</b></div>' +
            '<div class="iv-bar-track"><i style="width:' + v + '%;background:' + (v >= 75 ? 'var(--ok)' : v >= 55 ? 'var(--gold)' : 'var(--risk)') + '"></i></div></div>';
        }).join('') +
      '</section>' +
      (sp.turns_answered
        ? '<section class="card"><div class="card-head"><h2>Speech &amp; HR Coaching Telemetry</h2><span class="aside">' + esc(sc.scoring_formula || '') + '</span></div>' +
            '<div class="row"><span class="pill muted">Avg Pace: ' + (sp.avg_wpm ? sp.avg_wpm + ' WPM' : 'Typed / Untimed') + '</span>' +
            '<span class="pill ' + (sp.total_fillers <= 3 ? 'ok' : 'watch') + '">Filler Words: ' + Number(sp.total_fillers || 0) + '</span>' +
            '<span class="pill muted">Questions Answered: ' + Number(sp.turns_answered || 0) + '</span></div></section>' : '') +
      (sc.resume_consistency && sc.resume_consistency.length
        ? '<section class="card"><div class="card-head"><h2>Resume Claim Consistency Audit</h2></div>' +
            '<table class="data compact"><thead><tr><th>Claim Probed</th><th>Result</th><th>Note</th></tr></thead><tbody>' +
            sc.resume_consistency.map(function (rc) {
              return '<tr><td>' + esc(rc.claim) + '</td><td><span class="pill ' + (/well/i.test(rc.status) ? 'ok' : /contradiction/i.test(rc.status) ? 'risk' : 'watch') + '">' + esc(rc.status) + '</span></td><td class="dim">' + esc(rc.note) + '</td></tr>';
            }).join('') + '</tbody></table></section>' : '') +
      (qa.length
        ? '<section class="card"><div class="card-head"><div><h2>Q&amp;A Breakdown &amp; 1-Click Practice Retry</h2><span class="aside">Compare your answer vs top-1% model standard</span></div></div>' +
            qa.map(function (q) {
              var ev = q.evaluation || {};
              var isOpen = state.ui.retryOpenIdx === q.index;
              return '<div style="padding:14px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:12px;display:grid;gap:8px">' +
                '<div class="list-row"><b>Q' + q.index + ': ' + esc(q.question) + '</b><span class="pill muted">' + Number(ev.score || 0) + '/100</span></div>' +
                '<p style="margin:0;font-size:14px"><b>Your Answer:</b> ' + esc(q.answer || '(Not answered)') + '</p>' +
                (ev.ideal_answer ? '<p style="margin:0;font-size:14px;color:var(--ok)"><b>Ideal Standard:</b> ' + esc(ev.ideal_answer) + '</p>' : '') +
                '<div class="no-print"><button type="button" class="btn sm" data-openretry="' + q.index + '">Practice Better Answer</button></div>' +
                (isOpen
                  ? '<div style="display:grid;gap:8px"><textarea id="retryDraftInp" rows="2" placeholder="Try a tighter STAR or technical answer…">' + esc(state.ui.retryDraft) + '</textarea>' +
                      '<div class="row"><button type="button" class="btn sm primary" id="subRetryBtn">Evaluate Retry</button></div>' +
                      (state.ui.retryResult ? '<p class="msg good" style="margin:0">Retry Score ' + state.ui.retryResult.score + '/100 — ' + esc(state.ui.retryResult.feedback) + '</p>' : '') +
                    '</div>' : '') +
              '</div>';
            }).join('') + '</section>' : '') +
      ((s.integrity_events || []).length
        ? '<section class="card"><div class="card-head"><h2>Integrity &amp; Proctoring Log</h2></div>' +
            '<ul class="list">' + s.integrity_events.map(function (ev) {
              return '<li><b>' + esc(ev.type) + '</b> (Tier ' + Number(ev.tier) + ') — <span class="dim">' + esc(ev.detail) + '</span></li>';
            }).join('') + '</ul></section>' : '') +
    '</div>';
  }

  function render() {
    if (state.schemaMissing) {
      app.innerHTML = '<section class="card"><div class="card-head"><h2>Mock Interview Studio not activated yet</h2></div>' +
        '<p class="dim">Run <code>20261206030000_mock_interviews.sql</code> and deploy <code>interview-session</code> &amp; <code>interview-transcribe</code> first.</p></section>';
      return;
    }
    if (state.view === 'studio' && state.active) app.innerHTML = renderStudioView();
    else if (state.view === 'locked' && state.active) app.innerHTML = renderLockedView();
    else if (state.view === 'scorecard' && state.active) app.innerHTML = renderScorecardView();
    else app.innerHTML = renderSetupView();
    attachLocalStreams();
  }

  // ---------------- Events ----------------
  var syncDraftTimer = null;
  app.addEventListener('input', function (e) {
    var el = e.target;
    if (el.id === 'ivRole') state.setup.target_role = el.value;
    else if (el.id === 'ivResumeExtra') state.setup.resume_text = el.value;
    else if (el.id === 'retryDraftInp') state.ui.retryDraft = el.value;
    else if (el.id === 'ansInput') {
      state.ui.answerText = el.value;
      if (state.active) { try { localStorage.setItem(draftKey(state.active.id), el.value); } catch (_e) {} }
    } else if (el.id === 'codeEditor') {
      state.ui.codeDraft = el.value;
      if (state.active && state.active.mode === 'manual') {
        clearTimeout(syncDraftTimer);
        syncDraftTimer = setTimeout(function () {
          sb.rpc('save_interview_checkpoint', {
            p_interview_id: state.active.id,
            p_action: 'sync_code_draft',
            p_payload: { language: state.ui.codeLang, code: state.ui.codeDraft }
          });
        }, 1200);
      }
    }
  });

  app.addEventListener('paste', function (e) {
    if (e.target && (e.target.id === 'codeEditor' || e.target.id === 'ansInput') && state.active && state.active.strict_mode) {
      var txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (txt.length > 40) {
        e.preventDefault();
        triggerProctorStrike('paste_attempt', 2, 'Blocked external large paste (' + txt.length + ' chars)');
      }
    }
  });

  app.addEventListener('keydown', function (e) {
    if (e.target && e.target.id === 'codeEditor' && e.key === 'Tab') {
      e.preventDefault();
      var el = e.target, st = el.selectionStart, en = el.selectionEnd;
      el.value = el.value.slice(0, st) + '  ' + el.value.slice(en);
      el.selectionStart = el.selectionEnd = st + 2;
      state.ui.codeDraft = el.value;
    } else if (e.altKey && state.view === 'studio' && state.active) {
      var k = e.key.toLowerCase();
      if (k === 'r') { e.preventDefault(); var mb = N.$('micRecBtn'); if (mb) mb.click(); }
      else if (k === 'n') { e.preventDefault(); var nb = N.$('notesBtn'); if (nb) nb.click(); }
      else if (k === 'c') { e.preventDefault(); var cb = N.$('ccBtn'); if (cb) cb.click(); }
      else if (k === 'f') { e.preventDefault(); var fb = N.$('fsToggleBtn'); if (fb) fb.click(); }
    }
  });

  app.addEventListener('change', async function (e) {
    if (e.target.id === 'codeLangSel') state.ui.codeLang = e.target.value;
    else if (e.target.id === 'camSel') {
      state.media.audioOnly = false;
      state.media.noMedia = false;
      state.media.selectedCamId = e.target.value;
      await startCameraAndMic(true);
      render();
    } else if (e.target.id === 'micSel') {
      state.media.selectedMicId = e.target.value;
      await startCameraAndMic(true);
      render();
    }
  });

  app.addEventListener('click', async function (e) {
    var b;
    if ((b = e.target.closest('[data-role]'))) { state.setup.target_role = b.getAttribute('data-role'); render(); return; }
    if ((b = e.target.closest('[data-round]'))) { state.setup.round_type = b.getAttribute('data-round'); render(); return; }
    if ((b = e.target.closest('[data-capmode]'))) {
      var cm = b.getAttribute('data-capmode');
      state.setup.capture_mode = cm;
      state.setup.strict_mode = (cm === 'proctored');
      state.media.audioOnly = (cm === 'voice_only');
      state.media.noMedia = (cm === 'text_only');
      state.error = '';
      if (cm === 'text_only') {
        releaseMediaStreamOnly();
      } else {
        await startCameraAndMic(true);
      }
      render();
      return;
    }
    if (e.target.closest('#switchVoiceBtn')) {
      state.setup.capture_mode = 'voice_only';
      state.setup.strict_mode = false;
      state.media.audioOnly = true;
      state.media.noMedia = false;
      state.error = '';
      await startCameraAndMic(true);
      N.toast('Switched cleanly to Voice Only Practice (Camera Off)');
      render();
      return;
    }
    if (e.target.closest('#testSpkBtn')) {
      speakQuestion('Hello, this is your NEST AI interviewer. Audio output looks great.');
      return;
    }
    if (e.target.closest('#testMediaBtn')) { await startCameraAndMic(true); render(); return; }
    if (e.target.closest('#toggleStudioMicBtn')) {
      if (!state.media.stream || !state.media.micOk) {
        state.media.noMedia = false;
        state.media.audioOnly = !state.active.strict_mode;
        await startCameraAndMic(true);
      } else {
        state.media.micMuted = !state.media.micMuted;
        state.media.stream.getAudioTracks().forEach(function (t) { t.enabled = !state.media.micMuted; });
      }
      render();
      return;
    }

    if (e.target.closest('#startAiBtn')) {
      var btn = e.target.closest('#startAiBtn');
      state.error = '';
      await N.busy(btn, 'Checking readiness…', async function () {
        try {
          var cm = state.setup.capture_mode;
          if (cm === 'text_only') {
            releaseMediaStreamOnly();
          } else {
            await startCameraAndMic();
          }
          if (cm === 'proctored') {
            var frameCheck = state.media.camOk ? await analyzeStreamLiveFrame(state.media.stream, N.$('setupCamVid')) : { ok: false, reason: 'Webcam is not enabled or unavailable.' };
            state.media.liveVerified = !!frameCheck.ok && !state.media.virtualCamActive;
            state.media.frameReason = state.media.virtualCamActive ? 'Virtual / Phone Link camera blocked in Proctored mode.' : frameCheck.reason;
            if (!state.media.camOk || state.media.virtualCamActive || !state.media.liveVerified) {
              throw new Error('Proctored Mode blocked: ' + state.media.frameReason + ' Switch to a real laptop webcam OR pick "Voice Only (No Cam)" / "Text & Code Only".');
            }
            if (!state.media.micOk) {
              throw new Error('Proctored Mode requires a working microphone. Connect a mic or choose "Text & Code Only".');
            }
          } else if (cm === 'voice_only' && !state.media.micOk) {
            throw new Error('Voice Only Mode requires microphone permission. Allow mic access or switch to "Text & Code Only".');
          }

          var data = await invokeSession({
            action: 'start',
            target_role: state.setup.target_role.trim() || 'Full Stack Developer',
            round_type: state.setup.round_type,
            capture_mode: cm,
            strict_mode: cm === 'proctored',
            resume_text: state.setup.resume_text
          });
          await enterSession(data.session);
        } catch (err) {
          state.error = err.message;
          render();
        }
      });
      return;
    }

    if ((b = e.target.closest('[data-bookslot]'))) {
      await N.busy(b, 'Booking…', async function () {
        var r = await sb.rpc('book_mock_interview_slot', { p_slot_id: b.getAttribute('data-bookslot') });
        if (r.error) return N.toast(r.error.message);
        await refreshMediaDevices();
  await loadAll();
        render();
        N.toast('Slot booked!');
      });
      return;
    }

    if ((b = e.target.closest('[data-resumesess], [data-entermanual], [data-openscore]'))) {
      var sid = b.getAttribute('data-resumesess') || b.getAttribute('data-entermanual') || b.getAttribute('data-openscore');
      var row = state.sessions.find(function (x) { return x.id === sid; });
      if (row) await enterSession(row);
      return;
    }

    if ((b = e.target.closest('[data-delsess]'))) {
      if (!confirm('Delete this AI interview session?')) return;
      var del = await sb.from('mock_interviews').delete().eq('id', b.getAttribute('data-delsess'));
      if (del.error) return N.toast(del.error.message);
      await refreshMediaDevices();
  await loadAll();
      render();
      return;
    }

    if (e.target.closest('#backLobbyBtn')) {
      stopMediaAndLocks();
      state.active = null;
      state.view = 'setup';
      await refreshMediaDevices();
  await loadAll();
      render();
      return;
    }

    if (e.target.closest('#printScoreBtn')) { window.print(); return; }
    if (e.target.closest('#replayVoiceBtn')) {
      var qList = state.active && state.active.qa_history;
      var lq = qList && qList[qList.length - 1];
      if (lq) speakQuestion(lq.question);
      return;
    }
    if (e.target.closest('#fsToggleBtn')) {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
      else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
      return;
    }
    if (e.target.closest('#swapPipBtn')) { state.ui.swapPip = !state.ui.swapPip; render(); return; }
    if (e.target.closest('#minPipBtn')) { state.ui.pipMin = !state.ui.pipMin; render(); return; }
    if (e.target.closest('#closeFloatBtn')) { closeAllFloatPanels(); render(); return; }

    if (e.target.closest('#slowVoiceBtn')) { state.ui.slowVoice = !state.ui.slowVoice; render(); return; }
    if (e.target.closest('#ccBtn')) { state.ui.ccOn = !state.ui.ccOn; render(); return; }
    if (e.target.closest('#notesBtn')) { var wasN = state.ui.notesOpen; closeAllFloatPanels(); state.ui.notesOpen = !wasN; render(); return; }
    if (e.target.closest('#histBtn')) { var wasH = state.ui.historyOpen; closeAllFloatPanels(); state.ui.historyOpen = !wasH; render(); return; }
    if (e.target.closest('#coachBtn')) { var wasC = state.ui.coachOpen; closeAllFloatPanels(); state.ui.coachOpen = !wasC; render(); return; }
    if (e.target.closest('#minDrawerBtn') || e.target.closest('#toggleTaskPill')) {
      state.ui.drawerMinimized = !state.ui.drawerMinimized;
      render();
      return;
    }
    if (e.target.closest('#thinkBtn') && state.ui.thinkLeft > 0) {
      state.ui.thinkLeft--;
      state.ui.qCountdown += 15;
      render();
      N.toast('+15s think time added');
      return;
    }

    if (e.target.closest('#saveNotesBtn') && state.active) {
      var nt = N.$('ivScratchNotes') ? N.$('ivScratchNotes').value : '';
      var nr = await sb.rpc('save_interview_checkpoint', { p_interview_id: state.active.id, p_action: 'save_notes', p_payload: { notes: nt } });
      if (!nr.error && nr.data) Object.assign(state.active, nr.data);
      N.toast('Notes saved');
      return;
    }

    if (e.target.closest('#starQBtn') && state.active) {
      var qs = state.active.qa_history || [];
      var cq = qs[qs.length - 1];
      if (!cq) return;
      var sr = await sb.rpc('save_interview_checkpoint', { p_interview_id: state.active.id, p_action: 'toggle_bookmark', p_payload: { question: cq.question } });
      if (!sr.error && sr.data) Object.assign(state.active, sr.data);
      render();
      return;
    }

    if (e.target.closest('#savePauseBtn') && state.active) {
      var ntVal = N.$('ivScratchNotes') ? N.$('ivScratchNotes').value : (state.active.scratchpad_notes || '');
      var pr = await sb.rpc('save_interview_checkpoint', { p_interview_id: state.active.id, p_action: 'save_pause', p_payload: { notes: ntVal } });
      if (pr.error) return N.toast(pr.error.message);
      stopMediaAndLocks();
      state.active = null;
      state.view = 'setup';
      await refreshMediaDevices();
      await loadAll();
      render();
      N.toast('Interview saved! Resume anytime.');
      return;
    }

    if (e.target.closest('#clarifyBtn') && state.active) {
      try {
        var cl = await invokeSession({ action: 'clarify', interview_id: state.active.id });
        state.ui.clarifyText = cl.clarification;
        render();
        speakQuestion(cl.clarification);
      } catch (err) { N.toast(err.message); }
      return;
    }

    if (e.target.closest('#autoCallBtn')) {
      state.ui.autoCall = !state.ui.autoCall;
      N.toast(state.ui.autoCall ? 'Hands-Free Auto Voice Call ON' : 'Push-to-Talk Manual Mode ON');
      render();
      if (state.ui.autoCall && !state.ui.speaking && !state.rec.recording) maybeAutoListen();
      return;
    }

    if (e.target.closest('#micEditBtn')) {
      stopVoiceCapture(false);
      return;
    }

    if (e.target.closest('#micRecBtn')) {
      if (!state.media.stream || !state.media.micOk) {
        return N.toast('Allow microphone access or type your answer cleanly below.');
      }
      if (!state.rec.recording) {
        startVoiceCapture(false);
      } else {
        stopVoiceCapture(true);
      }
      return;
    }

    if ((e.target.closest('#submitAnsBtn') || e.target.closest('#skipQBtn')) && state.active) {
      await submitCurrentAnswer(!!e.target.closest('#skipQBtn'));
      return;
    }

    if (e.target.closest('#hintBtn')) { state.ui.hintsShown++; render(); return; }
    if (e.target.closest('#resetCodeBtn') && state.active && state.active.coding_task) {
      state.ui.codeDraft = state.active.coding_task.starter_code || '';
      state.ui.codeTestResults = null;
      render();
      return;
    }
    if (e.target.closest('#runCodeBtn') && state.active && state.active.coding_task) {
      if (state.ui.codeLang !== 'javascript') {
        state.ui.codeTestResults = { summary: 'Syntax ready — server evaluates ' + state.ui.codeLang.toUpperCase() + ' logic upon Submit.', results: [] };
        render();
        return;
      }
      state.ui.codeTestResults = await runJsTestsInWorker(state.ui.codeDraft, state.active.coding_task.js_tests || []);
      render();
      return;
    }
    if (e.target.closest('#syncCodeManualBtn') && state.active) {
      await sb.rpc('save_interview_checkpoint', {
        p_interview_id: state.active.id,
        p_action: 'sync_code_draft',
        p_payload: { language: state.ui.codeLang, code: state.ui.codeDraft }
      });
      N.toast('Code synced to evaluator');
      return;
    }
    if (e.target.closest('#submitCodeBtn') && state.active) {
      if (state.ui.codeDraft.trim().length < 15) return N.toast('Write your code before submitting.');
      state.ui.submitting = true;
      render();
      try {
        var rCode = await invokeSession({
          action: 'submit_code',
          interview_id: state.active.id,
          language: state.ui.codeLang,
          code: state.ui.codeDraft,
          test_summary: state.ui.codeTestResults ? state.ui.codeTestResults.summary : ''
        });
        state.active = rCode.session;
        state.ui.drawerMinimized = false; // Task is closed server-side so drawer auto-collapses smoothly!
        startQuestionTimer();
        render();
        var qf = (state.active.qa_history || []).slice(-1)[0];
        if (qf) speakQuestion(qf.question);
      } catch (err) {
        N.toast(err.message);
      } finally {
        state.ui.submitting = false;
        render();
      }
      return;
    }

    if (e.target.closest('#finishBtn') && state.active) {
      var fb = e.target.closest('#finishBtn');
      var qaNow = Array.isArray(state.active.qa_history) ? state.active.qa_history : [];
      var realCnt = qaNow.filter(function (q) {
        var a = String(q && q.answer || '').trim();
        return a && a !== '[Candidate skipped this question]' && a.length >= 12;
      }).length;
      var hasSubCode = Boolean(state.active.code_submission && String(state.active.code_submission.code || '').trim().length >= 25);
      if (realCnt === 0 && !hasSubCode) {
        N.toast('Answer at least 1 question or submit code before grading (use Save & Pause to pause).');
        return;
      }
      if (realCnt < 2 && state.active.current_stage !== 'done') {
        if (!confirm('You have answered only ' + realCnt + ' question(s) so far. Ending early caps your Readiness Score. Grade anyway?')) return;
      }
      await N.busy(fb, 'Grading…', async function () {
        try {
          var fin = await invokeSession({ action: 'finish', interview_id: state.active.id });
          stopMediaAndLocks();
          state.active = fin.session;
          state.view = 'scorecard';
          await refreshMediaDevices();
  await loadAll();
          render();
        } catch (err) { N.toast(err.message); }
      });
      return;
    }

    if (e.target.closest('#reqRetryBtn') && state.active) {
      var reason = N.$('retryReasonInp') ? N.$('retryReasonInp').value : '';
      var rr = await sb.rpc('save_interview_checkpoint', { p_interview_id: state.active.id, p_action: 'request_retry', p_payload: { reason: reason } });
      if (rr.error) return N.toast(rr.error.message);
      Object.assign(state.active, rr.data);
      render();
      return;
    }

    if ((b = e.target.closest('[data-openretry]'))) {
      state.ui.retryOpenIdx = Number(b.getAttribute('data-openretry'));
      state.ui.retryDraft = '';
      state.ui.retryResult = null;
      render();
      return;
    }
    if (e.target.closest('#subRetryBtn') && state.active && state.ui.retryOpenIdx != null) {
      if (!state.ui.retryDraft.trim()) return N.toast('Write or record a practice answer first.');
      var rt = await invokeSession({
        action: 'retry_answer',
        interview_id: state.active.id,
        q_index: state.ui.retryOpenIdx,
        answer_text: state.ui.retryDraft
      });
      state.ui.retryResult = rt.retry;
      render();
    }
  });

  await refreshMediaDevices();
  await loadAll();
  var paramId = N.param('id');
  if (paramId) {
    var pre = state.sessions.find(function (x) { return x.id === paramId; });
    if (pre) { await enterSession(pre); return; }
  }
  render();
})();
