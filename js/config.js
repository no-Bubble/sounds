// Settings for the sounds page. Change these for your own copy.
window.SOUNDS_CONFIG = {
  // The admin peer id. The join page looks for this id, so both pages must agree.
  // Use lowercase letters, numbers and dashes. Keep it unusual so nobody else
  // on the public signalling server takes it.
  adminPeerId: 'no-bubble-sounds-admin',

  // Shown in the admin dashboard so you can copy the link for people.
  joinUrl: 'https://no-bubble.github.io/sounds/',

  // ICE servers used to find a route between the two browsers.
  // Without a TURN server, some strict networks block the audio.
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};
