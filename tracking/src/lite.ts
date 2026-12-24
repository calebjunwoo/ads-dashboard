/**
 * The cookie-free browser script, served at /lite.js:
 *   <script src="https://track.example.com/lite.js" data-key="WRITE_KEY" defer></script>
 * It sends one page event, and lite.track(name, properties) sends more. Nothing is written to
 * the visitor's device: the visit ID lives in memory and is gone on the next page load, so two
 * page loads by one person are two visits. Global Privacy Control and Do Not Track turn it off.
 */
export const LITE_JS = `(function () {
  if (window.lite) return;
  var script = document.currentScript;
  if (!script || navigator.globalPrivacyControl || navigator.doNotTrack === "1") {
    window.lite = { track: function () {} };
    return;
  }
  var base = script.src.replace(/\\/lite\\.js(\\?.*)?$/, "/v1/");
  var key = script.getAttribute("data-key");
  function id() {
    return window.crypto && window.crypto.randomUUID
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  var visit = id();
  function send(call, message) {
    var now = new Date().toISOString();
    message.writeKey = key;
    message.messageId = id();
    message.anonymousId = visit;
    message.timestamp = now;
    message.sentAt = now;
    message.context = {
      library: { name: "lite", version: "1" },
      locale: document.documentElement.lang || undefined,
      page: { url: location.href, referrer: document.referrer || undefined, title: document.title }
    };
    // text/plain keeps this a simple request, so there is no preflight before each event.
    window.fetch(base + call, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(message),
      keepalive: true,
      credentials: "omit"
    }).catch(function () {});
  }
  window.lite = {
    track: function (name, properties) {
      send("track", { event: name, properties: properties || {} });
    }
  };
  send("page", { properties: {} });
})();
`;
