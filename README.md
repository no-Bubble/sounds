# annoy shadow

A small website. People pick a name. You, the admin, pick people in the dashboard and send
an audio file to them. The audio goes straight between the two browsers with WebRTC.

No server, no build step, no accounts. Only HTML, CSS and JavaScript.

Both pages fill one screen. Long lists scroll inside their own box.

## Files

```
index.html      join page for other people
admin.html      your dashboard
css/style.css   all styles
js/config.js    room id, public link, ICE servers
js/user.js      join page logic
js/admin.js     dashboard logic
```

## Run it

1. Open `admin.html` on your computer. A page opened from your disk works too.
2. The badge at the top says `listening on no-bubble-sounds-admin` when it is ready.
3. Send people the join link in `js/config.js` (`joinUrl`).
4. They type a name and click **Join**. They show up in your People list.
5. Add sounds with the drop zone, tick the people, then press ▶ on a sound.
6. **reload their pages** sends a reload to every page in the list. Each page comes back
   and joins again by itself.

A page also joins again by itself after any normal reload. The name stays in the browser.
The person leaves the room only when they press **Leave**.

Sort the first two steps in either order. People who join later also show up.

## Put it on GitHub Pages

```sh
git init
git add .
git commit -m "sounds"
git branch -M main
git remote add origin https://github.com/no-bubble/sounds.git
git push -u origin main
```

Then open the repository on GitHub: **Settings → Pages → Source: Deploy from a branch →
main / (root) → Save**. The join page is then at `https://no-bubble.github.io/sounds/`.

Set `joinUrl` in `js/config.js` to that address.

## How the audio moves

- `js/admin.js` decodes the file with Web Audio, sends it to a `MediaStream`.
- For each selected person the admin makes one peer connection and adds that stream.
- The admin plays the file in a hidden `<audio>` element and takes the stream from it.
  A media element keeps playing while the tab is not focused.
- The person's page plays the stream in an `<audio>` element. Volume is a local slider.
- The equalizer bars move only when the sound really plays. If the browser blocks it,
  the page shows a **Tap to start the sound** button.
- Stop, or the end of the file, closes the connections.

In the People list you see the real state of each link: `connecting`, `connected`, or
`no link`. `no link` means the two browsers could not find a route.

## Limits

- Sounds are held in the admin tab only. A reload empties the list.
- The public PeerJS cloud carries the connection setup. A shared STUN server finds the route.
  If two browsers on very strict networks cannot connect, you need a TURN server. Add one to
  `iceServers` in `js/config.js`.
- Keep `adminPeerId` unusual. It is a name on the public signalling server, so a common name
  can be taken by another app.
- Open the dashboard in one tab only. A second tab cannot take the same name. A closed tab can
  hold the name for a few seconds; the page retries by itself.
- Anyone with the join link can join. There is no password.
