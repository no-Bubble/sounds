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

  var peer = null;
  var conn = null;
  var call = null;
  var ctx = null;
  var gain = null;
  var srcNode = null;
  var joined = false;
  var retryTimer = null;
  var watchdog = null;
  var volumeValue = 0.8;

  try {
    var storedName = localStorage.getItem('sounds:name');
    if (storedName) nameInput.value = storedName;
    var storedVol = localStorage.getItem('sounds:volume');
    if (storedVol !== null) volumeValue = Math.min(1, Math.max(0, Number(storedVol) || 0));
  } catch (e) { /* storage can be blocked */ }
  volume.value = String(volumeValue);

  function setStatus(text, tone) {
    statusPill.textContent = text;
    statusPill.dataset.tone = tone || 'idle';
  }

  function setPlaying(name) {
    if (name) {
      bars.classList.add('on');
      nowText.textContent = 'Playing: ' + name;
    } else {
      bars.classList.remove('on');
      nowText.textContent = 'No sound right now.';
    }
  }

  // One AudioContext, created on the Join click so the browser lets us play sound.
  function ensureCtx() {
    if (!ctx) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctx = new Ctx();
      gain = ctx.createGain();
      gain.gain.value = volumeValue;
      gain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(function () {});
    return ctx;
  }

  function clearAudio() {
    if (srcNode) {
      try { srcNode.disconnect(); } catch (e) {}
      srcNode = null;
    }
  }

  function onCall(incoming) {
    if (!joined) return;
    if (call) {
      try { call.close(); } catch (e) {}
      call = null;
    }
    clearAudio();
    var audio = ensureCtx();
    if (!audio) {
      setPlaying(null);
      nowText.textContent = 'This browser cannot play audio.';
      return;
    }

    call = incoming;
    var label = (incoming.metadata && incoming.metadata.name) || 'a sound';
    setPlaying(label);
    setStatus('connected', 'live');

    incoming.on('stream', function (stream) {
      clearAudio();
      srcNode = audio.createMediaStreamSource(stream);
      srcNode.connect(gain);
      audio.resume().catch(function () {});
      setPlaying(label);
    });

    incoming.on('close', function () {
      if (call === incoming) {
        call = null;
        clearAudio();
        setPlaying(null);
        setStatus('waiting', 'idle');
      }
    });

    incoming.on('error', function () {
      if (call === incoming) {
        call = null;
        clearAudio();
        setPlaying(null);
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
      setStatus('online', 'live');
      try { next.send({ type: 'hello', name: nameInput.value.trim().slice(0, 24) }); } catch (e) {}
    });

    next.on('data', function (data) {
      if (data && data.type === 'ping') {
        try { next.send({ type: 'pong' }); } catch (e) {}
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

    ensureCtx();
    joined = true;
    whoName.textContent = name;
    joinPanel.hidden = true;
    stage.hidden = false;
    joinMsg.textContent = '';
    setStatus('connecting', 'wait');
    startPeer();
    if (watchdog) clearInterval(watchdog);
    watchdog = setInterval(function () {
      if (!joined) return;
      if (conn && conn.open) return;
      if (retryTimer) return;
      connectToHost();
    }, 4000);
  });

  volume.addEventListener('input', function () {
    volumeValue = Math.min(1, Math.max(0, Number(volume.value)));
    if (gain) gain.gain.value = volumeValue;
    try { localStorage.setItem('sounds:volume', String(volumeValue)); } catch (e) {}
  });

  leaveBtn.addEventListener('click', function () {
    joined = false;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
    clearAudio();
    if (call) { try { call.close(); } catch (e) {} call = null; }
    if (conn) { try { conn.close(); } catch (e) {} conn = null; }
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    setPlaying(null);
    stage.hidden = true;
    joinPanel.hidden = false;
    setStatus('starting', 'idle');
  });

  // If the tab was in the background, the audio context can pause. Resume on any tap.
  document.addEventListener('click', function () {
    if (joined && ctx && ctx.state === 'suspended') ctx.resume().catch(function () {});
  });

  setPlaying(null);
})();
