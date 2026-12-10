/* global Peer, SOUNDS_CONFIG */
(function () {
  'use strict';

  var cfg = window.SOUNDS_CONFIG || {};
  var adminPeerId = cfg.adminPeerId || 'no-bubble-sounds-admin';
  var $ = function (id) { return document.getElementById(id); };

  var linkPill = $('link-pill');
  var peopleList = $('people');
  var peopleEmpty = $('people-empty');
  var peopleCount = $('people-count');
  var selectAll = $('select-all');
  var soundList = $('sound-list');
  var soundsEmpty = $('sounds-empty');
  var dropzone = $('dropzone');
  var fileInput = $('file');
  var monitor = $('monitor');
  var statusEl = $('status');
  var player = $('player');
  var playerName = $('player-name');
  var playerMeta = $('player-meta');
  var stopBtn = $('stop');

  var joinUrlEl = $('join-url');
  joinUrlEl.textContent = cfg.joinUrl || 'index.html';

  var peer = null;
  /** @type {Map<string, {id:string,name:string,conn:any,call:any,selected:boolean}>} */
  var people = new Map();
  /** @type {{id:string,name:string,size:number,buffer:AudioBuffer}[]} */
  var sounds = [];
  var ctx = null;
  var dest = null;
  var monitorGain = null;
  var source = null;
  var current = null; // { sound, targets: string[], started: number }
  var ticker = null;
  var statusTimer = null;
  var soundSeq = 1;
  var retryPeerTimer = null;

  function setLink(text, tone) {
    linkPill.textContent = text;
    linkPill.dataset.tone = tone || 'idle';
  }

  // A quiet status line. No pop-ups.
  function notify(text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle('bad', !!isError);
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      statusEl.textContent = '';
      statusEl.classList.remove('bad');
    }, 6000);
  }

  function ensureAudio() {
    if (!ctx) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctx();
      dest = ctx.createMediaStreamDestination();
      monitorGain = ctx.createGain();
      monitorGain.gain.value = monitor.checked ? 1 : 0;
      monitorGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(function () {});
    return ctx;
  }

  // ---- people -------------------------------------------------------------

  function selectedIds() {
    var ids = [];
    people.forEach(function (p) {
      if (p.selected) ids.push(p.id);
    });
    return ids;
  }

  function syncSelectAll() {
    var all = people.size > 0;
    people.forEach(function (p) { if (!p.selected) all = false; });
    selectAll.checked = all;
    peopleCount.textContent = String(selectedIds().length) + '/' + people.size;
  }

  function renderPeople() {
    var arr = [];
    people.forEach(function (p) { arr.push(p); });
    arr.sort(function (a, b) { return a.name.localeCompare(b.name); });

    peopleList.textContent = '';
    arr.forEach(function (p) {
      var li = document.createElement('li');
      li.className = 'person' + (p.call && p.state === 'connected' ? ' receiving' : '') +
        (p.selected ? ' selected' : '') + (p.state === 'failed' ? ' failed' : '');

      var checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = p.selected;
      checkbox.setAttribute('aria-label', 'select ' + p.name);
      checkbox.addEventListener('change', function () {
        p.selected = checkbox.checked;
        li.classList.toggle('selected', p.selected);
        syncSelectAll();
      });

      var dot = document.createElement('span');
      dot.className = 'dot';

      var name = document.createElement('span');
      name.className = 'pname';
      name.textContent = p.name;

      var state = document.createElement('span');
      state.className = 'pstate';
      state.textContent = p.call ? (p.state || 'connecting') : (p.state === 'failed' ? 'no link' : 'online');

      var wrap = document.createElement('label');
      wrap.className = 'check';
      wrap.appendChild(checkbox);

      li.appendChild(wrap);
      li.appendChild(dot);
      li.appendChild(name);
      li.appendChild(state);
      peopleList.appendChild(li);
    });

    peopleEmpty.hidden = people.size > 0;
    syncSelectAll();
    updatePlayerMeta();
  }

  selectAll.addEventListener('change', function () {
    var on = selectAll.checked;
    people.forEach(function (p) { p.selected = on; });
    renderPeople();
  });

  // ---- sounds -------------------------------------------------------------

  function formatSize(bytes) {
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function formatTime(seconds) {
    var total = Math.max(0, Math.round(seconds));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function renderSounds() {
    soundList.textContent = '';
    sounds.forEach(function (sound) {
      var li = document.createElement('li');
      li.className = 'sound';

      var main = document.createElement('div');
      main.className = 'sound-main';

      var name = document.createElement('span');
      name.className = 'sname';
      name.textContent = sound.name;

      var meta = document.createElement('span');
      meta.className = 'smeta';
      meta.textContent = formatTime(sound.buffer.duration) + ' · ' + formatSize(sound.size);

      main.appendChild(name);
      main.appendChild(meta);

      var playBtn = document.createElement('button');
      playBtn.className = 'mini play';
      playBtn.type = 'button';
      playBtn.title = 'Play to selected people';
      playBtn.textContent = '▶';
      playBtn.addEventListener('click', function () { playSound(sound); });

      var delBtn = document.createElement('button');
      delBtn.className = 'mini del';
      delBtn.type = 'button';
      delBtn.title = 'Remove';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', function () {
        sounds = sounds.filter(function (s) { return s !== sound; });
        renderSounds();
        notify('Removed ' + sound.name + '.');
      });

      li.appendChild(main);
      li.appendChild(playBtn);
      li.appendChild(delBtn);
      soundList.appendChild(li);
    });
    soundsEmpty.hidden = sounds.length > 0;
  }

  function addFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    ensureAudio();
    var pending = list.length;

    list.forEach(function (file) {
      var reader = new FileReader();
      reader.onload = function () {
        var data = reader.result;
        var done = function (buffer) {
          if (buffer) {
            sounds.push({
              id: 's' + soundSeq++,
              name: file.name.replace(/\.[^.]+$/, ''),
              size: file.size,
              buffer: buffer
            });
            renderSounds();
            notify('Added ' + file.name + '.');
          } else {
            notify('Could not read ' + file.name + '.', true);
          }
          pending -= 1;
          if (pending === 0) renderSounds();
        };
        // Some browsers call the callback and return a promise. Answer only once.
        var settled = false;
        var finish = function (buffer) {
          if (settled) return;
          settled = true;
          done(buffer);
        };
        try {
          var result = ctx.decodeAudioData(data.slice(0), finish, function () { finish(null); });
          if (result && typeof result.then === 'function') {
            result.then(finish).catch(function () { finish(null); });
          }
        } catch (e) {
          finish(null);
        }
      };
      reader.onerror = function () {
        pending -= 1;
        notify('Could not read ' + file.name + '.', true);
      };
      reader.readAsArrayBuffer(file);
    });
  }

  fileInput.addEventListener('change', function () {
    addFiles(fileInput.files);
    fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      dropzone.classList.add('over');
    });
  });
  ['dragleave', 'drop'].forEach(function (type) {
    dropzone.addEventListener(type, function (event) {
      event.preventDefault();
      dropzone.classList.remove('over');
    });
  });
  dropzone.addEventListener('drop', function (event) {
    if (event.dataTransfer && event.dataTransfer.files) addFiles(event.dataTransfer.files);
  });

  // ---- play / stop --------------------------------------------------------

  function updatePlayerMeta() {
    if (!current) return;
    var elapsed = (Date.now() - current.started) / 1000;
    var total = current.sound.buffer.duration;
    var alive = 0;
    people.forEach(function (p) { if (p.call) alive += 1; });
    playerMeta.textContent =
      formatTime(Math.min(elapsed, total)) + ' / ' + formatTime(total) +
      ' · ' + alive + ' listening';
  }

  function stopAll() {
    if (source) {
      try { source.onended = null; source.stop(); } catch (e) {}
      source = null;
    }
    people.forEach(function (p) {
      if (p.call) {
        try { p.call.close(); } catch (e) {}
        p.call = null;
      }
      p.state = null;
    });
    current = null;
    if (ticker) { clearInterval(ticker); ticker = null; }
    player.hidden = true;
    renderPeople();
  }

  // Watch the real connection state, so a blocked link is visible in the list.
  function watchCall(person, mediaCall) {
    var pc = mediaCall.peerConnection;
    var timer = null;

    var onChange = function () {
      var state = pc ? pc.connectionState : 'connecting';
      person.state = state === 'connected' ? 'connected' : (state === 'failed' ? 'failed' : 'connecting');
      if (person.state === 'connected' && timer) {
        clearTimeout(timer);
        timer = null;
      }
      renderPeople();
      if (person.state === 'failed') {
        notify('No link to ' + person.name + '. Try again, or use another network.', true);
      }
    };

    if (pc) {
      pc.addEventListener('connectionstatechange', onChange);
      pc.addEventListener('iceconnectionstatechange', onChange);
    }
    person.state = 'connecting';
    renderPeople();

    timer = setTimeout(function () {
      timer = null;
      if (person.call === mediaCall && person.state !== 'connected') {
        person.state = 'failed';
        renderPeople();
        notify('No audio reached ' + person.name + ' in 15 seconds.', true);
      }
    }, 15000);
  }

  function playSound(sound) {
    var targets = selectedIds();
    if (!targets.length) {
      notify('Select at least one person first.', true);
      return;
    }
    ensureAudio();
    stopAll();

    source = ctx.createBufferSource();
    source.buffer = sound.buffer;
    source.connect(dest);
    source.connect(monitorGain);

    var stream = dest.stream;
    current = { sound: sound, targets: targets, started: Date.now() };

    targets.forEach(function (id) {
      var person = people.get(id);
      if (!person) return;
      try {
        var mediaCall = peer.call(id, stream, { metadata: { name: sound.name } });
        person.call = mediaCall;
        watchCall(person, mediaCall);
        mediaCall.on('close', function () {
          if (person.call === mediaCall) {
            person.call = null;
            person.state = null;
            renderPeople();
          }
        });
        mediaCall.on('error', function () {
          if (person.call === mediaCall) {
            person.call = null;
            person.state = 'failed';
            renderPeople();
          }
        });
      } catch (e) {
        notify('Could not reach ' + person.name + '.', true);
      }
    });

    source.onended = function () {
      current = null;
      stopAll();
      notify('Finished ' + sound.name + '.');
    };

    try {
      source.start();
    } catch (e) {
      notify('This browser cannot play that file.', true);
      stopAll();
      return;
    }

    player.hidden = false;
    playerName.textContent = sound.name;
    updatePlayerMeta();
    ticker = setInterval(updatePlayerMeta, 300);
    renderPeople();
  }

  stopBtn.addEventListener('click', function () {
    stopAll();
    notify('Stopped.');
  });

  monitor.addEventListener('change', function () {
    if (monitorGain) monitorGain.gain.value = monitor.checked ? 1 : 0;
  });

  // ---- signalling ---------------------------------------------------------

  function retryPeerLater(ms) {
    if (retryPeerTimer) clearTimeout(retryPeerTimer);
    retryPeerTimer = setTimeout(function () {
      retryPeerTimer = null;
      startPeer();
    }, ms);
  }

  function startPeer() {
    if (peer && !peer.destroyed) {
      try { peer.destroy(); } catch (e) {}
    }
    peer = new Peer(adminPeerId, {
      config: { iceServers: cfg.iceServers || [] },
      debug: 0
    });

    peer.on('open', function () {
      setLink('listening on ' + adminPeerId, 'live');
    });

    peer.on('connection', function (conn) {
      var entry = {
        id: conn.peer,
        name: 'guest',
        conn: conn,
        call: null,
        selected: true
      };
      people.set(conn.peer, entry);
      renderPeople();

      conn.on('data', function (data) {
        if (data && data.type === 'hello' && typeof data.name === 'string') {
          var clean = data.name.replace(/\s+/g, ' ').trim().slice(0, 24) || 'guest';
          entry.name = clean;
          renderPeople();
        }
      });

      conn.on('close', function () {
        var gone = people.get(conn.peer);
        if (gone && gone.call) {
          try { gone.call.close(); } catch (e) {}
        }
        people.delete(conn.peer);
        if (current) current.targets = current.targets.filter(function (id) { return id !== conn.peer; });
        renderPeople();
      });

      conn.on('error', function () {
        people.delete(conn.peer);
        renderPeople();
      });
    });

    peer.on('error', function (err) {
      var type = err && err.type;
      if (type === 'unavailable-id') {
        // A closed tab can hold the name for a while. Wait, then try again.
        setLink('name busy, retrying', 'wait');
        notify('The admin name is busy. Trying again every 5 seconds. Close other admin tabs.', true);
        retryPeerLater(5000);
        return;
      }
      if (type === 'network' || type === 'server-error' || type === 'socket-error') {
        setLink('no signal server', 'bad');
        return;
      }
      if (type === 'browser-incompatible') {
        setLink('browser not supported', 'bad');
        return;
      }
      setLink('problem: ' + (type || 'unknown'), 'bad');
    });

    peer.on('disconnected', function () {
      if (retryPeerTimer) return; // the busy retry is in charge
      setLink('reconnecting', 'wait');
      var tries = 0;
      var again = function () {
        if (!peer || peer.destroyed) return;
        if (!peer.disconnected) {
          setLink('listening on ' + adminPeerId, 'live');
          return;
        }
        tries += 1;
        if (tries > 6) {
          retryPeerLater(3000);
          return;
        }
        try { peer.reconnect(); } catch (e) {}
        setTimeout(again, 2500);
      };
      setTimeout(again, 1500);
    });
  }

  setLink('starting', 'idle');
  renderPeople();
  renderSounds();
  startPeer();
})();
