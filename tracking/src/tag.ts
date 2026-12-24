/**
 * The browser tag, served at /tag.js. Load it from this server:
 *   <script src="https://track.example.com/tag.js" async></script>
 * then call sst.track(name, data, consent). It returns the event ID so the Meta pixel can send
 * the same one: fbq("track", "Lead", {}, { eventID: id }).
 * sst.idea(consent) returns the campaign idea (PL014) that first brought this visitor, from the
 * link's idea_id, utm_campaign or utm_content, and puts it in every hidden input named idea_id.
 * The page decides consent (usually from its consent banner). Missing consent counts as denied.
 */
export const TAG_JS = `(function () {
  var script = document.currentScript;
  var endpoint = script && script.src ? script.src.replace(/\\/tag\\.js(\\?.*)?$/, "/events") : "/events";
  function cookie(name) {
    var parts = document.cookie ? document.cookie.split(/;\\s*/) : [];
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=");
      if (parts[i].slice(0, eq) === name) return decodeURIComponent(parts[i].slice(eq + 1));
    }
  }
  function setCookie(name, value) {
    document.cookie = name + "=" + encodeURIComponent(value) + "; Max-Age=7776000; Path=/; SameSite=Lax";
  }
  function gaClientId() {
    var ga = cookie("_ga");
    if (!ga) return;
    var p = ga.split(".");
    return p.length >= 4 ? p[2] + "." + p[3] : undefined;
  }
  function newId() {
    return window.crypto && window.crypto.randomUUID
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function ideaInLink() {
    var params = new URLSearchParams(window.location.search);
    var names = ["idea_id", "utm_campaign", "utm_content"];
    for (var i = 0; i < names.length; i++) {
      var value = params.get(names[i]) || "";
      var pattern = /(?:^|[^A-Za-z0-9])([A-Za-z]{2,4}\\d{3})(?![A-Za-z0-9])/g;
      var found, id;
      while ((found = pattern.exec(value))) {
        var next = found[1].toUpperCase();
        if (id && id !== next) return;
        id = next;
      }
      if (id) return id;
    }
  }
  function idea(consent) {
    var id = cookie("_sst_idea");
    if (!id) {
      id = ideaInLink();
      if (id && consent && consent.ad_storage === "granted") setCookie("_sst_idea", id);
    }
    if (id && document.querySelectorAll) {
      var inputs = document.querySelectorAll('input[name="idea_id"]');
      for (var i = 0; i < inputs.length; i++) inputs[i].value = id;
    }
    return id;
  }
  function track(name, data, consent) {
    data = data || {};
    var c = {
      ad_storage: consent && consent.ad_storage === "granted" ? "granted" : "denied",
      ad_user_data: consent && consent.ad_user_data === "granted" ? "granted" : "denied"
    };
    var params = new URLSearchParams(window.location.search);
    var gclid = params.get("gclid");
    var fbclid = params.get("fbclid");
    if (c.ad_storage === "granted") {
      if (gclid) setCookie("_sst_gclid", gclid);
      if (fbclid && !cookie("_fbc")) setCookie("_fbc", "fb.1." + Date.now() + "." + fbclid);
    }
    var user = {};
    var fields = ["email", "phone", "country", "external_id"];
    for (var i = 0; i < fields.length; i++) if (data[fields[i]]) user[fields[i]] = data[fields[i]];
    var g = gclid || cookie("_sst_gclid");
    if (g) user.gclid = g;
    var fbp = cookie("_fbp");
    if (fbp) user.fbp = fbp;
    var fbc = cookie("_fbc") || (fbclid ? "fb.1." + Date.now() + "." + fbclid : undefined);
    if (fbc) user.fbc = fbc;
    var cid = gaClientId();
    if (cid) user.ga_client_id = cid;
    var event = {
      schema_version: 1,
      event_id: data.event_id || newId(),
      event_name: name,
      event_time: Math.floor(Date.now() / 1000),
      source: "web",
      page_url: window.location.href,
      user: user,
      consent: c
    };
    var ideaId = idea(c);
    if (ideaId) event.idea_id = ideaId;
    if (data.value !== undefined) event.value = data.value;
    if (data.currency) event.currency = data.currency;
    window.fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      keepalive: true,
      credentials: "omit"
    });
    return event.event_id;
  }
  window.sst = { track: track, idea: idea };
})();
`;
