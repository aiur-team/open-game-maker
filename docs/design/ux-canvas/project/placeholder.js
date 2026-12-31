/* The app's placeholder-gradient.ts: style and colours come from a task's id. Pass the ids of one list in order, with null
   for a row that has a picture; neighbours never share a style, and their leading colours are at least 60 degrees apart.
   `bars` holds each row's bar colour (you, work, done), which its light keeps clear of. */
window.placeholderLooks = function (ids, bars) {
  var STYLES = ['glow', 'silk', 'dawn', 'aurora', 'halo', 'beams', 'horizon', 'bokeh', 'nebula', 'dunes', 'mesh', 'eclipse'];
  var BAR = { you: [56, 45], work: [230, 45], done: [135, 50] };
  var LOW = [1, 2, 5, 6, 8, 11];
  var apart = function (a, b) { return 180 - Math.abs(Math.abs(a - b) - 180); };
  var above = null;
  return ids.map(function (id, n) {
    if (id == null) { above = null; return ''; }
    var h = 0, f = 2166136261, i;
    for (i = 0; i < id.length; i++) { h = (h * 31 + id.charCodeAt(i)) % 997; f = Math.imul(f ^ id.charCodeAt(i), 16777619); }
    f = (f ^ (f >>> 15)) >>> 0;
    var pair = h % 12, lead = pair * 30, way = pair % 2 ? -90 : 90;
    if (above && apart(lead, above.lead) < 60) { lead = (lead + way + 360) % 360; way = -way; }
    var first = f % 12, spare = (first + 1 + (Math.floor(f / 12) % 11)) % 12;
    var style = STYLES[above && STYLES[first] === above.style ? spare : first];
    above = { style: style, lead: lead };
    var bar = BAR[bars && bars[n]] || [0, 0];
    return '--ph-paint:var(--' + style + ');--ph-place:' + lead + ';--ph-way:' + way + ';--ph-bar:' + bar[0] + ';--ph-gap:' + bar[1]
      + (LOW.indexOf(pair) < 0 ? '' : ';--ph-flip:-1;--ph-turn:64deg');
  });
};
