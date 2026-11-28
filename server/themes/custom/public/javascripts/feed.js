/* Custom theme: turns raw PagerMon messages into a grouped, parsed card feed.
 * Pure functions (no Angular) so they can be tested in node. */
(function (root) {
  'use strict';

  var moment = root.moment || (typeof require === 'function' ? require('moment') : null);

  // SAAS truncates the job type at 10 chars; expand the common ones.
  var JOB_NAMES = {
    'SICK PERSO': 'Sick Person',
    'STROKE (CV': 'Stroke (CVA)',
    'OVERDOSE /': 'Overdose / Poisoning',
    'VEHICLE MO': 'Vehicle Motor Accident',
    'BREATHING': 'Breathing Problems',
    'ABDOMINAL': 'Abdominal Pain',
    'UNCONSCIOU': 'Unconscious',
    'HAEMORRHAG': 'Haemorrhage',
    'CONVULSION': 'Convulsions',
    'IFT': 'IFT (Inter-facility Transfer)'
  };

  var SMALL_WORDS = /^(a|an|and|as|at|by|for|in|of|on|or|the|to|with)$/;

  function titleCase(s) {
    return String(s || '').toLowerCase().split(/\s+/).map(function (w, i) {
      if (i > 0 && SMALL_WORDS.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ').replace(/\b(Eso|Saas|Mfs|Cfs|Ses|Sapol|Mva|Rta|Ift)\b/g, function (m) {
      return m.toUpperCase();
    });
  }

  function decode(s) {
    return String(s == null ? '' : s)
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }

  function clean(s) {
    return String(s || '').replace(/\s+/g, ' ').replace(/^[\s:,@-]+|[\s:,-]+$/g, '');
  }

  // SAAS: "MG71 PR: 3 - : @PLACE: NOTES TOWN MGB 4 L 4 D00846 Disp: 13:50 Sick Perso"
  var SAAS_RE = /^(\S+)\s+PR:\s*(\d+)\s*-\s*(.*?)\s*\b(D\d{4,6})\s+Disp:\s*(\d{1,2}:\d{2})\s*(.*)$/i;
  var MAPREF_RE = /\s+([A-Z]{3}\s+\d+\s+[A-Z]\s+\d+)\s*$/;

  function parseSaas(text) {
    var m = text.match(SAAS_RE);
    if (!m) return null;
    var isPlace = /^[\s:-]*@/.test(m[3]);
    var body = clean(m[3]);
    var mapRef = '', notes = '';
    var mm = body.match(MAPREF_RE);
    if (mm) { mapRef = mm[1]; body = clean(body.slice(0, mm.index)); }
    // "@PLACE: free-text notes TOWN" -> location PLACE, notes the rest
    var ci = body.indexOf(':');
    if (isPlace && ci > 0) { notes = clean(body.slice(ci + 1)); body = clean(body.slice(0, ci)); }
    var job = clean(m[6]);
    var headline = JOB_NAMES[job.toUpperCase()] || titleCase(job) || 'Job';
    return {
      kind: 'saas',
      headline: headline,
      priority: m[2],
      location: body,
      mapRef: mapRef,
      unit: m[1],
      ref: m[4],
      dispatched: m[5],
      notes: notes
    };
  }

  // CFS/MFS: "MFS: *CFSRES INC0070 11/11/26 13:46 RESPOND TYPE, ALARM LEVEL: 1, : ADDRESS,MAP:MGB 1 M11,TG ..., == NOTES :UNITS :"
  var FIRE_RE = /^(?:NOTIFICATION\s+)?(?:(MFS|CFS|SES)\s*:\s*)?\*?CFSRES\s+(INC[:\w]+)\s+\d{1,2}\/\d{1,2}\/\d{2,4}\s+(\d{1,2}:\d{2})\s+RESPOND\s+(.*)$/i;

  function parseFire(text) {
    var m = text.match(FIRE_RE);
    if (!m) return null;
    var rest = m[4];
    var notes = '', units = '';

    var um = rest.match(/\s:\s*([A-Z0-9_ ]+?)\s*:?\s*$/i);
    if (um && !/MAP/i.test(um[1])) { units = um[1]; rest = rest.slice(0, um.index); }
    var nm = rest.match(/==\s*(.*)$/);
    if (nm) { notes = clean(nm[1]); rest = rest.slice(0, nm.index); }

    var mapRef = '';
    var mapIdx = rest.search(/,?\s*MAP:/i);
    if (mapIdx > -1) {
      var mapPart = rest.slice(mapIdx).replace(/^,?\s*MAP:\s*/i, '');
      mapRef = clean(mapPart.split(',')[0]);
      rest = rest.slice(0, mapIdx);
    }

    var alarm = '', priority = '';
    var am = rest.match(/,?\s*ALARM LEVEL:\s*(\d+)\s*,?/i);
    var type, address;
    if (am) {
      alarm = am[1];
      type = rest.slice(0, am.index);
      address = rest.slice(am.index + am[0].length);
    } else {
      var pm = rest.match(/^(.*?)\s+P(\d)\s*:?\s+(.*)$/i);
      if (pm) {
        type = pm[1]; priority = pm[2]; address = pm[3];
      } else {
        var parts = rest.split(/\s+:\s+|,\s*/);
        type = parts.shift();
        address = parts.join(', ');
      }
    }
    type = clean(type);
    address = clean(address.replace(/,+\s*TG\b.*$/i, ''));

    var tp = type.match(/\s+P(\d)$/i);
    if (tp) { priority = tp[1]; type = type.slice(0, tp.index); }
    var ap = address.match(/^PRIORITY\s+(\d)\s+/i);
    if (ap) { priority = priority || ap[1]; address = address.slice(ap[0].length); }

    return {
      kind: 'fire',
      service: (m[1] || '').toUpperCase(),
      headline: titleCase(type),
      priority: priority,
      alarm: alarm,
      location: address,
      mapRef: mapRef,
      unit: units,
      ref: m[2],
      dispatched: m[3],
      notes: notes
    };
  }

  function parse(raw) {
    var text = clean(decode(raw));
    var p = parseSaas(text) || parseFire(text);
    if (p) { p.parsed = true; return p; }
    var pr = text.match(/\bPR:\s*(\d+)/i);
    return { parsed: false, kind: 'raw', priority: pr ? pr[1] : '', text: text };
  }

  function dayLabel(m, now) {
    if (m.isSame(now, 'day')) return 'Today';
    if (m.isSame(now.clone().subtract(1, 'day'), 'day')) return 'Yesterday';
    return m.format('dddd D MMMM');
  }

  function memberKey(msg) {
    return msg.alias_id ? 'a' + msg.alias_id : 'c' + msg.address;
  }

  // Members of a card grouped by agency, so one agency paging several capcodes
  // shows its name once with the aliases as chips underneath.
  function addToAgency(g, msg) {
    var name = msg.agency || '';
    for (var i = 0; i < g.agencies.length; i++) {
      if (g.agencies[i].name === name) { g.agencies[i].members.push(msg); return; }
    }
    g.agencies.push({ name: name, lead: msg, members: [msg] });
  }

  // Build the display list: duplicate pages merged into one card, with day dividers.
  // Messages arrive newest-first.
  function build(messages, nowMs) {
    var now = moment(nowMs);
    var items = [];
    var open = {}; // dedupe key -> group
    var lastDay = null;

    (messages || []).forEach(function (msg) {
      if (!msg) return;
      var epoch = msg.epoch || 0;
      var text = clean(decode(msg.message)).replace(/^NOTIFICATION\s+/i, '');
      var p = parse(text);

      var key, windowSec;
      if (p.kind === 'fire') { key = 'inc:' + p.ref; windowSec = 1800; }
      else if (p.kind === 'saas') { key = 'job:' + p.unit + ':' + p.ref; windowSec = 300; }
      else { key = 'txt:' + text.toUpperCase(); windowSec = 120; }

      var g = open[key];
      if (g && Math.abs(g.epoch - epoch) <= windowSec) {
        if (!g.memberKeys[memberKey(msg)]) {
          g.memberKeys[memberKey(msg)] = true;
          g.members.push(msg);
          addToAgency(g, msg);
        }
        // fire updates add notes over time: keep the most detailed version
        if (text.length > g.text.length) { g.text = text; g.p = p; g.raw = msg.message; }
        if (msg.isNew) g.isNew = true;
        return;
      }

      var m = moment.unix(epoch);
      var label = dayLabel(m, now);
      if (label !== lastDay) {
        // "Today" gets no visible separator; the empty row just holds the toolbar buttons
        items.push({ type: 'day', key: 'day:' + m.format('YYYY-MM-DD'), label: label === 'Today' ? '' : label, date: m.format('ddd D MMM YYYY') });
        lastDay = label;
      }

      var memberKeys = {};
      memberKeys[memberKey(msg)] = true;
      g = {
        type: 'page',
        key: 'msg:' + msg.id,
        epoch: epoch,
        time: m.format('HH:mm'),
        date: m.format('YYYY-MM-DD HH:mm:ss'),
        text: text,
        raw: msg.message,
        p: p,
        lead: msg,
        members: [msg],
        memberKeys: memberKeys,
        agencies: [],
        isNew: !!msg.isNew
      };
      addToAgency(g, msg);
      var pr = parseInt(p.priority, 10);
      g.urgency = (pr === 1 || pr === 2) ? 'urgent-' + pr : (pr >= 5 ? 'routine' : '');
      open[key] = g;
      items.push(g);
    });
    return items;
  }

  function ago(epoch, nowMs) {
    var s = Math.max(0, Math.round(nowMs / 1000 - epoch));
    if (s < 45) return 'just now';
    var mins = Math.round(s / 60);
    if (mins < 60) return mins + ' min ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) {
      var rem = mins % 60;
      return hrs + 'h' + (rem ? ' ' + rem + 'm' : '') + ' ago';
    }
    var days = Math.round(hrs / 24);
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  var api = { parse: parse, build: build, ago: ago };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PagerFeed = api;
})(this);

/* Show the feed toolbar while the mouse is over the menu arrow or the toolbar itself. */
(function () {
  if (typeof window === 'undefined' || !window.jQuery) return;
  var $ = window.jQuery, hideTimer = null;
  $(document).on('mouseenter', '.triangle-down, .feed-toolbar', function () {
    clearTimeout(hideTimer);
    $('body').addClass('show-feed-toolbar');
  });
  $(document).on('mouseleave', '.triangle-down, .feed-toolbar', function () {
    clearTimeout(hideTimer);
    // short grace period to move from the arrow down to the buttons; stay open while the limit menu is open
    hideTimer = setTimeout(function () {
      if ($('.feed-toolbar .dropdown.open, .feed-toolbar:hover, .triangle-down:hover').length) return;
      $('body').removeClass('show-feed-toolbar');
    }, 600);
  });
})();
