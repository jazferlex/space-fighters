// Direct browser-to-browser link (WebRTC). api/room.js only swaps the two handshakes.
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];
// ponytail: no TURN relay, so two strict networks may fail to connect. Add a TURN server to ICE if that happens.
const POLL_MS = 2000, OPEN_TIMEOUT = 15000, SILENT_MS = 8000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(query, body) {
  const res = await fetch(`/api/room${query}`, body && { method: "POST", body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: "The room service is unavailable." }));
  return { status: res.status, ...data };
}

// Wait for network addresses, but not forever: some take ages and aren't needed.
const gathered = (pc) => Promise.race([sleep(2500), new Promise((done) => {
  const check = () => pc.iceGatheringState === "complete" && done();
  pc.addEventListener("icegatheringstatechange", check);
  check();
})]);

// on: {status(text), room(code), open(), message(data), down(), fail(text)}
export function connect({ host, room, on }) {
  let channel = null, closing = false;
  const send = (data) => {
    // skip a frame rather than queue it up on a slow link
    if (channel?.readyState === "open" && channel.bufferedAmount < 65536) channel.send(JSON.stringify(data));
  };

  // Resolves once the link is dead: true if it had opened, false if it never did.
  const live = (pc, ch) => new Promise((done) => {
    let heard = 0, over = false;
    const started = Date.now();
    const finish = () => {
      if (over) return;
      over = true;
      clearInterval(beat);
      channel = null;
      pc.close();
      if (heard) on.down();
      done(heard > 0);
    };
    const opened = () => { channel = ch; heard = Date.now(); on.open(); };
    // a timer, not the draw loop, so a hidden tab still counts as connected
    const beat = setInterval(() => {
      if (heard) send({ k: "ping" });
      if (Date.now() - (heard || started) > (heard ? SILENT_MS : OPEN_TIMEOUT)) finish();
    }, 1000);
    ch.onopen = opened;
    ch.onclose = finish;
    ch.onmessage = (e) => {
      heard = Date.now();
      const data = JSON.parse(e.data);
      if (data.k === "bye") finish();
      else if (data.k !== "ping") on.message(data);
    };
    pc.onconnectionstatechange = () => pc.connectionState === "failed" && finish();
    if (ch.readyState === "open") opened();
  });

  async function hostLoop() {
    let token = (room && sessionStorage.getItem(`token:${room}`)) || undefined;
    if (!token) room = undefined;
    while (!closing) {
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const ch = pc.createDataChannel("game", { ordered: false, maxRetransmits: 0 });
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      const made = await api("", { room, token, offer: pc.localDescription.sdp });
      if (made.status === 404 && room) { room = token = undefined; pc.close(); continue; } // expired: new room
      if (made.status !== 200) { pc.close(); return on.fail(made.error); }
      ({ room, token } = made);
      sessionStorage.setItem(`token:${room}`, token);
      on.room(room);
      on.status("Waiting for the other player…");
      let answer = null;
      for (let n = 0; !answer && n < 1700; n++) { // just under the room's one-hour life
        await sleep(POLL_MS);
        ({ answer = null } = await api(`?room=${room}&id=${made.id}`).catch(() => ({})));
      }
      if (!answer) { pc.close(); return on.fail("Nobody joined, so this link expired. Reload for a new one."); }
      on.status("Connecting…");
      const ended = live(pc, ch);
      await pc.setRemoteDescription({ type: "answer", sdp: answer }).catch(console.error);
      if (!(await ended)) on.status("Couldn't connect. Trying again…");
    }
  }

  async function guestLoop() {
    let last = null, misses = 0;
    while (!closing) {
      const seen = await api(`?room=${room}`).catch(() => ({ status: 0 }));
      if (seen.status === 404 || seen.status === 400) return on.fail(seen.error);
      if (seen.status !== 200 || seen.taken || seen.id === last) {
        if (++misses > 2) on.status(seen.taken && !last ? "This game has two players. Waiting for a free spot…" : "Waiting for the host…");
        await sleep(POLL_MS);
        continue;
      }
      last = seen.id;
      misses = 0;
      on.status("Connecting…");
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const channelReady = new Promise((done) => { pc.ondatachannel = (e) => done(e.channel); });
      await pc.setRemoteDescription({ type: "offer", sdp: seen.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const sent = await api("", { room, id: seen.id, answer: pc.localDescription.sdp }).catch(() => ({ status: 0 }));
      const ch = sent.status === 200 && await Promise.race([channelReady, sleep(OPEN_TIMEOUT)]);
      if (ch) await live(pc, ch);
      else pc.close();
      on.status("Reconnecting…");
    }
  }

  // tell the other side straight away when the page closes
  addEventListener("pagehide", () => { closing = true; send({ k: "bye" }); });
  // back from the phone's page cache: the old link is gone, so start clean
  addEventListener("pageshow", (e) => e.persisted && location.reload());
  (host ? hostLoop() : guestLoop()).catch((e) => { console.error(e); on.fail("Something went wrong. Reload to try again."); });
  return { send };
}
