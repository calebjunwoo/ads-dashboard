const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function fmt(currency) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 });
  return {
    money: v => (v == null ? "—" : money.format(v)),
    x: v => (v == null ? "—" : `${v.toFixed(2)}×`),
    num: v => (v == null ? "—" : new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(v)),
    change: v => (v == null ? "new" : Math.abs(v) < 0.005 ? "flat" : `${v > 0 ? "up" : "down"} ${Math.round(Math.abs(v) * 100)}%`),
  };
}

const day = (d, opts) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

/** The Monday summary: the week's numbers, what to look at, and the planner's suggestion. */
export function buildReport({ workspace, currency, appUrl, range, totals, change, store, findings, plan, goal = "revenue", noun = "conversion", watching = 0, planUnit = "revenue" }) {
  const f = fmt(currency);
  const span = `${day(range.startDate, { day: "numeric" })}–${day(range.endDate, { day: "numeric", month: "short" })}`;
  const sells = goal === "revenue";
  const results = sells ? "Conversions" : `${noun[0].toUpperCase()}${noun.slice(1)}s`;
  const subject = `${workspace} ads, ${span}: spend ${f.money(totals.spend)}, ${sells ? "revenue" : `${noun}s`} ${f.change(sells ? change.revenue : change.conversions)}`;
  const lines = [
    { label: "Spend", value: f.money(totals.spend), change: f.change(change.spend) },
    ...(sells ? [
      { label: "Revenue (platform-reported)", value: f.money(totals.revenue), change: f.change(change.revenue) },
      { label: "ROAS", value: f.x(totals.roas), change: f.change(change.roas) },
    ] : []),
    { label: results, value: f.num(totals.conversions), change: f.change(change.conversions) },
    { label: sells ? "CPA" : `Cost per ${noun}`, value: f.money(totals.cpa), change: f.change(change.cpa) },
  ];
  if (store) {
    lines.push({ label: "Store revenue", value: f.money(store.storeRevenue), change: f.change(store.change?.storeRevenue) });
    lines.push({ label: "MER", value: f.x(store.mer), change: f.change(store.change?.mer) });
  }
  const look = findings.slice(0, 5).map(x => ({ head: `${x.title}${x.campaignName ? ` · ${x.campaignName}` : ""}`, severity: x.severity, action: x.action }));
  let planText;
  if (!plan.ok) planText = `No plan this week: ${plan.reason}`;
  else if (!plan.confident) planText = "No budget move recommended: the range of outcomes includes a loss.";
  else planText = `Suggested moves, expected +${f.money(plan.gain.mid)} ${planUnit} a week (${f.money(plan.gain.low)} to ${f.money(plan.gain.high)}):\n${plan.moves.map(m => `• ${m.name}: ${f.money(m.from)} → ${f.money(m.to)} a day`).join("\n")}`;

  const text = [
    `${workspace}: ${day(range.startDate, { day: "numeric", month: "long" })} to ${day(range.endDate, { day: "numeric", month: "long", year: "numeric" })}, against the week before.`,
    "",
    ...lines.map(l => `${l.label}: ${l.value} (${l.change})`),
    "",
    "To look at",
    ...(look.length ? look.map(l => `• [${l.severity}] ${l.head}. ${l.action}`) : ["Nothing stands out this week."]),
    ...(watching ? [`${watching} more changed a lot on too few ${sells ? "conversions" : `${noun}s`} to call yet.`] : []),
    "Recent days include an estimate of the conversions still on their way, so this can differ a little from the platforms today.",
    "",
    "Budget planner",
    planText,
    "",
    `Details: ${appUrl}/overview · ${appUrl}/diagnosis · ${appUrl}/planner`,
  ].join("\n");

  const html = `<div style="font-family:system-ui,sans-serif;max-width:620px;color:#17231c">
<p style="color:#5b6b62">${esc(workspace)} · ${esc(span)}, against the week before</p>
<table style="border-collapse:collapse;width:100%">${lines.map(l => `<tr><td style="padding:6px 0;color:#5b6b62">${esc(l.label)}</td><td style="padding:6px 0;font-weight:700;text-align:right">${esc(l.value)}</td><td style="padding:6px 0 6px 12px;color:#5b6b62;text-align:right">${esc(l.change)}</td></tr>`).join("")}</table>
<h3>To look at</h3>${look.length ? `<ul>${look.map(l => `<li><strong>${esc(l.head)}</strong> (${esc(l.severity)}). ${esc(l.action)}</li>`).join("")}</ul>` : "<p>Nothing stands out this week.</p>"}
<h3>Budget planner</h3><p style="white-space:pre-line">${esc(planText)}</p>
<p><a href="${esc(appUrl)}/overview">Overview</a> · <a href="${esc(appUrl)}/diagnosis">Diagnosis</a> · <a href="${esc(appUrl)}/planner">Planner</a></p></div>`;

  const mrkdwn = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const slack = {
    text: subject,
    blocks: [
      { type: "header", text: { type: "plain_text", text: subject.slice(0, 150) } },
      { type: "section", fields: lines.map(l => ({ type: "mrkdwn", text: `*${mrkdwn(l.label)}*\n${mrkdwn(l.value)} (${mrkdwn(l.change)})` })).slice(0, 10) },
      { type: "section", text: { type: "mrkdwn", text: `*To look at*\n${look.length ? look.map(l => `• ${mrkdwn(l.head)}`).join("\n") : "Nothing stands out this week."}` } },
      { type: "section", text: { type: "mrkdwn", text: `*Budget planner*\n${mrkdwn(planText)}` } },
      { type: "context", elements: [{ type: "mrkdwn", text: `<${appUrl}/overview|Open the dashboard>` }] },
    ],
  };
  return { subject, text, html, slack };
}

/** ISO 8601 week of a calendar date, e.g. 2026-W51. */
export function isoWeek(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const weekday = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - weekday + 3); // Thursday of this week decides the year
  const year = d.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((d - firstThursday) / (7 * 86_400_000));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** True on Monday in the workspace's time zone, if this week's report has not gone out yet. */
export function shouldSend({ now, timeZone, lastSentWeek }) {
  const local = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(now);
  const get = t => local.find(p => p.type === t)?.value;
  if (get("weekday") !== "Mon") return false;
  return isoWeek(`${get("year")}-${get("month")}-${get("day")}`) !== lastSentWeek;
}
