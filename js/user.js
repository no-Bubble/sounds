/* global Peer, SOUNDS_CONFIG */
(function () {
  'use strict';

  var cfg = window.SOUNDS_CONFIG || {};
  var adminPeerId = cfg.adminPeerId || 'no-bubble-sounds-admin';
  var $ = function (id) { return document.getElementById(id); };

  var joinPanel = $('join-panel');
  var stage = $('stage');
  var form = $('join-form');
  var nameInput = $('name');
  var joinMsg = $('join-msg');
  var whoName = $('who-name');
  var statusPill = $('status-pill');
  var bars = $('bars');
  var nowText = $('now-text');
  var volume = $('volume');
  var leaveBtn = $('leave');
  var audioEl = $('audio');
  var unmuteBtn = $('unmute');

  var peer = null;
  var conn = null;
  var call = null;
  var joined = false;
  var retryTimer = null;
  var watchdog = null;
  var volumeValue = 0.8;
  var currentLabel = '';
  var lastHeard = 0;

  try {
    var storedName = localStorage.getItem('sounds:name');
    if (storedName) nameInput.value = storedName;
    var storedVol = localStorage.getItem('sounds:volume');
    if (storedVol !== null) volumeValue = Math.min(1, Math.max(0, Number(storedVol) || 0));
  } catch (e) { /* storage can be blocked */ }
  volume.value = String(volumeValue);
  audioEl.volume = volumeValue;

  function setStatus(text, tone) {
    statusPill.textContent = text;
    statusPill.dataset.tone = tone || 'idle';
  }

  function showUnmute(on) {
    unmuteBtn.hidden = !on;
  }

  function stopAudio() {
    audioEl.pause();
    audioEl.srcObject = null;
    bars.classList.remove('on');
    showUnmute(false);
    currentLabel = '';
    nowText.textContent = 'No sound right now.';
  }

  function playAudio(stream) {
    audioEl.srcObject = stream;
    audioEl.volume = volumeValue;
    var attempt = audioEl.play();
    if (attempt && attempt.catch) {
      attempt.catch(function () {
        // The browser blocked the sound. One tap fixes it.
        showUnmute(true);
        nowText.textContent = 'Tap the button to hear it.';
      });
    }
  }

  audioEl.addEventListener('playing', function () {
    bars.classList.add('on');
    showUnmute(false);
    if (currentLabel) nowText.textContent = 'Playing: ' + currentLabel;
    if ('mediaSession' in navigator && window.MediaMetadata) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentLabel || 'sound',
          artist: 'annoy shadow'
        });
      } catch (e) { /* older browsers */ }
    }
  });
  audioEl.addEventListener('pause', function () {
    bars.classList.remove('on');
  });

  unmuteBtn.addEventListener('click', function () {
    if (!audioEl.srcObject) return;
    var attempt = audioEl.play();
    if (attempt && attempt.catch) {
      attempt.catch(function () { showUnmute(true); });
    }
  });

  function onCall(incoming) {
    if (!joined) return;
    if (call) {
      try { call.close(); } catch (e) {}
      call = null;
    }
    stopAudio();

    call = incoming;
    currentLabel = (incoming.metadata && incoming.metadata.name) || 'a sound';
    nowText.textContent = 'Getting ' + currentLabel + '…';
    setStatus('connected', 'live');

    incoming.on('stream', function (stream) {
      playAudio(stream);
    });

    incoming.on('close', function () {
      if (call === incoming) {
        call = null;
        stopAudio();
        setStatus('waiting', 'idle');
      }
    });

    incoming.on('error', function () {
      if (call === incoming) {
        call = null;
        stopAudio();
        setStatus('waiting', 'idle');
      }
    });

    incoming.answer();
  }

  function connectToHost() {
    if (!peer || peer.destroyed || !joined) return;
    if (conn) {
      try { conn.close(); } catch (e) {}
      conn = null;
    }
    var next = peer.connect(adminPeerId, { reliable: true });
    conn = next;
    setStatus('connecting', 'wait');

    next.on('open', function () {
      lastHeard = Date.now();
      setStatus('online', 'live');
      try { next.send({ type: 'hello', name: nameInput.value.trim().slice(0, 24) }); } catch (e) {}
    });

    next.on('data', function (data) {
      lastHeard = Date.now();
      if (!data) return;
      if (data.type === 'ping') {
        try { next.send({ type: 'pong' }); } catch (e) {}
        return;
      }
      if (data.type === 'reload') {
        location.reload();
      }
    });

    next.on('close', function () {
      if (conn === next) {
        conn = null;
        if (joined) {
          setStatus('waiting for host', 'wait');
          scheduleRetry(3000);
        }
      }
    });

    next.on('error', function () {
      if (conn === next) {
        conn = null;
        if (joined) {
          setStatus('waiting for host', 'wait');
          scheduleRetry(3000);
        }
      }
    });
  }

  function scheduleRetry(ms) {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(function () {
      retryTimer = null;
      connectToHost();
    }, ms);
  }

  function onPeerError(err) {
    var type = err && err.type;
    if (type === 'peer-unavailable') {
      setStatus('waiting for host', 'wait');
      scheduleRetry(3000);
      return;
    }
    if (type === 'network' || type === 'server-error' || type === 'socket-error') {
      setStatus('no signal server', 'bad');
      scheduleRetry(5000);
      return;
    }
    if (type === 'browser-incompatible') {
      setStatus('browser not supported', 'bad');
      return;
    }
    setStatus('problem', 'bad');
  }

  function startPeer() {
    if (peer && !peer.destroyed) return;
    peer = new Peer(undefined, {
      config: { iceServers: cfg.iceServers || [] },
      debug: 0
    });

    peer.on('open', function () {
      setStatus('connecting', 'wait');
      connectToHost();
    });
    peer.on('call', onCall);
    peer.on('error', onPeerError);
    peer.on('disconnected', function () {
      if (peer && !peer.destroyed) {
        setStatus('reconnecting', 'wait');
        try { peer.reconnect(); } catch (e) {}
      }
    });
  }

  function startJoin(name) {
    // Remember this, so a reload comes back into the room by itself.
    try { localStorage.setItem('sounds:joined', '1'); } catch (e) {}
    joined = true;
    whoName.textContent = name;
    joinPanel.hidden = true;
    stage.hidden = false;
    joinMsg.textContent = '';
    setStatus('connecting', 'wait');
    startPeer();
    if (watchdog) clearInterval(watchdog);
    // Stay in touch with the host. A silent link means the host moved or went away.
    watchdog = setInterval(function () {
      if (!joined) return;
      if (retryTimer) return;
      if (conn && conn.open) {
        if (Date.now() - lastHeard > 12000) {
          try { conn.close(); } catch (e) {}
          conn = null;
          setStatus('waiting for host', 'wait');
          connectToHost();
          return;
        }
        try { conn.send({ type: 'ping' }); } catch (e) {}
        return;
      }
      connectToHost();
    }, 4000);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      joinMsg.textContent = 'Type a name first.';
      nameInput.focus();
      return;
    }
    nameInput.value = name;
    try { localStorage.setItem('sounds:name', name); } catch (e) {}

    // A silent play on the click makes later sounds allowed by the browser.
    audioEl.srcObject = null;
    audioEl.play().catch(function () {});

    startJoin(name);
  });

  volume.addEventListener('input', function () {
    volumeValue = Math.min(1, Math.max(0, Number(volume.value)));
    audioEl.volume = volumeValue;
    try { localStorage.setItem('sounds:volume', String(volumeValue)); } catch (e) {}
  });

  leaveBtn.addEventListener('click', function () {
    try { localStorage.removeItem('sounds:joined'); } catch (e) {}
    joined = false;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
    stopAudio();
    if (call) { try { call.close(); } catch (e) {} call = null; }
    if (conn) { try { conn.close(); } catch (e) {} conn = null; }
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    stage.hidden = true;
    joinPanel.hidden = false;
    setStatus('starting', 'idle');
  });

  // Keep the sound going while this tab is in the background.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    if (audioEl.srcObject && audioEl.paused) audioEl.play().catch(function () {});
  });

  window.addEventListener('beforeunload', function () {
    if (peer) { try { peer.destroy(); } catch (e) {} }
  });

  stopAudio();

  // After any reload, come back by ourselves with the remembered name.
  (function autoJoin() {
    var name = '';
    var seen = false;
    try {
      seen = localStorage.getItem('sounds:joined') === '1';
      name = localStorage.getItem('sounds:name') || '';
    } catch (e) { return; }
    if (!seen) return;
    name = name.replace(/\s+/g, ' ').trim();
    if (!name) return;
    nameInput.value = name;
    startJoin(name);
  })();
})();
