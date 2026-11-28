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
      return w.replace(/^([^a-z]*)([a-z])/, function (a, pre, c) { return pre + c.toUpperCase(); });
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

  // SA CFS/MFS pages that are not a *CFSRES INC dispatch: aircraft dispatches,
  // AIR OPS / SIG INC info, and follow-ups ("ADDITIONAL INFO FOR INC091", "STOP FOR INC064").
  var SA_INFO_RE = /^(MFS|CFS|SES)\s*:\s*(.*)$/i;
  var AIR_RE = /^\*?CFSRES\s+(.*?);?\s+RESPOND\s+(.*)$/i;

  function parseSaInfo(text) {
    var m = text.match(SA_INFO_RE);
    if (!m) return null;
    var service = m[1].toUpperCase(), body = m[2];
    var am = body.match(AIR_RE);
    if (am) {
      return { kind: 'fire', service: service, headline: 'Aircraft Response', priority: '', alarm: '',
        location: '', mapRef: '', unit: clean(am[1]), ref: '', dispatched: '', notes: clean(am[2]) };
    }
    var inc = body.match(/\bINC\s*:?\s*(\d+)/i);
    var label = body.match(/^([A-Z ]{3,20}):\s*(.*)$/);
    return {
      kind: inc ? 'update' : 'info',
      service: service,
      headline: label ? titleCase(label[1]) : service + ' Message',
      priority: '', alarm: '', location: '', mapRef: '', unit: '',
      ref: inc ? 'INC' + inc[1] : '',
      dispatched: '',
      notes: clean(label ? label[2] : body)
    };
  }

  // Vic EMV (SES/CFA) event: "S261153268 NAWA - TREE DOWN - RESTRICTING ACCESS ONLY - details -
  //   8 SUMMERLEA RD NARRE WARREN /CORAL GUM CT //FERNWOOD RD - MAP: M110 D2 (508915) PS CALLER: ... [NAWA]"
  var VIC_EVENT_RE = /^(?:RDO:\s*)?([SFEJ]\d{9,})\s+([A-Z0-9_]{2,8})\s+-\s+(.*)$/;
  var VIC_MAP_RE = /\s*-?\s*MAP:\s*(.+?)\s*\(\d+\).*$/i;

  // "8 SUMMERLEA RD NARRE WARREN /CORAL GUM CT //FERNWOOD RD" -> "8 SUMMERLEA RD NARRE WARREN (CORAL GUM CT / FERNWOOD RD)"
  function vicAddress(s) {
    s = clean(String(s || '').replace(/\*\*APPROXIMATE\*\*/i, ''));
    var i = s.indexOf(' /');
    if (i < 0) return s;
    var cross = s.slice(i).split(/\s\/{1,2}/).map(clean).filter(Boolean);
    return s.slice(0, i) + (cross.length ? ' (' + cross.join(' / ') + ')' : '');
  }

  function bracketUnit(s) {
    var m = s.match(/\s*\[([A-Z0-9_]+)\]\s*$/);
    return m ? { text: s.slice(0, m.index), unit: m[1].replace(/_+$/, '') } : { text: s, unit: '' };
  }

  function parseVicEvent(text) {
    var m = text.match(VIC_EVENT_RE);
    if (!m) return null;
    var body = bracketUnit(m[3]).text;
    var mapRef = '';
    var mm = body.match(VIC_MAP_RE);
    if (mm) { mapRef = clean(mm[1]); body = body.slice(0, mm.index); }
    var priority = '';
    var pm = body.match(/^PRI\s*(\d)\s*:\s*/i);
    if (pm) { priority = pm[1]; body = body.slice(pm[0].length); }
    var segs = body.split(/\s+-\s+/).map(clean).filter(Boolean);
    var type = segs.shift() || '', location = '', notes;
    if (mapRef && segs.length) location = vicAddress(segs.pop());
    // a lone remaining segment is a subtype if short ("TRAFFIC HAZARD"), otherwise a description
    var sub = (segs.length > 1 || (segs.length === 1 && segs[0].length <= 30)) ? segs.shift() : '';
    notes = segs.join(' - ');
    return {
      kind: 'vic',
      headline: titleCase(type) + (sub ? ' – ' + titleCase(sub) : ''),
      priority: priority, alarm: '',
      location: location, mapRef: mapRef,
      unit: m[2], ref: m[1], dispatched: '', notes: notes
    };
  }

  // Vic follow-ups: "RE: EVENT S261153262 - text [KMRE]", "ALERT RE: S26... - text", "F261132264 13:37 FGD09 P20A"
  var VIC_UPDATE_RE = /^(?:ALERT\s+)?RE:\s*(?:EVENT\s*:?\s*)?([SFEJ]\d{9,})\s*-?\s*(.*)$/i;
  var VIC_RESP_RE = /^(F\d{9,})\s+(\d{1,2}:\d{2})\s+([A-Z0-9 ]+)$/;

  function parseVicUpdate(text) {
    var m = text.match(VIC_UPDATE_RE);
    if (m) {
      var b = bracketUnit(m[2]);
      return { kind: 'update', headline: 'Update', priority: '', alarm: '', location: '', mapRef: '',
        unit: b.unit, ref: m[1], dispatched: '', notes: clean(b.text) };
    }
    m = text.match(VIC_RESP_RE);
    if (m) {
      return { kind: 'update', headline: 'Responding', priority: '', alarm: '', location: '', mapRef: '',
        unit: '', ref: m[1], dispatched: m[2], notes: 'Responding: ' + clean(m[3]) };
    }
    return null;
  }

  // Vic fire CAD (CFA/FRV): "ALERT 03406 AAFIP 1A INPUT - FOYER APARTMENTS 8 GARFIELD ST CHELTENHAM /MAY ST
  //   M 77 H12 (289968) F FGD10 P34A PT33 F261132266 [FS33_]"
  var VIC_FIRE_RE = /^(?:ALERT\s+)?([A-Z0-9]{3,8})\s+([A-Z&]{2,6}?)(\d)?\s+(?:(\d[A-Z])\s+)?(.*?)\s+((?:M\s*\d+[A-Z]?|SV[A-Z]{1,2}\s+\d+)\s+[A-Z]\d{1,2})\s+\(\d{6}\)\s*(.*)$/;
  var VIC_FIRE_CODES = {
    AAFIP: 'Alarm (FIP)', ALARC: 'Alarm', STRUC: 'Structure Fire', SF: 'Structure Fire',
    NOSTC: 'Non-Structure Fire', NS: 'Non-Structure Fire', STCOC: 'Structure Collapse',
    IN: 'Incident', INCI: 'Incident', INCIC: 'Incident', MR: 'Medical Response', AFEM: 'Medical Response',
    'G&S': 'Grass & Scrub Fire', GS: 'Grass & Scrub Fire', GRASS: 'Grass Fire',
    RESC: 'Rescue', RESCC: 'Rescue', HZ: 'Hazmat', HAZ: 'Hazmat', HAZMAT: 'Hazmat', FIRE: 'Fire'
  };
  var STREET = '(?:RD|ST|AV|AVE|DR|CT|PDE|HWY|CR|CRES|CCT|PL|LANE|LN|BVD|BLVD|WAY|GR|GROVE|TCE|CL|SQ|FWY|ESP|RISE|TRK|TRL)';
  var ADDR_RE = new RegExp('(?:^|\\s)((?:(?:\\d+[A-Z]?\\s*\\/\\s*)?\\d+[A-Z]?(?:-\\d+[A-Z]?)?|LOT\\s+\\d+)\\s+(?:[A-Z\'-]+\\s+){1,4}?' + STREET + '\\b.*|CNR\\s.*)$');
  // no house number: take the word before the street type ("... MANNINGHAM RD BULLEEN")
  var ROAD_RE = new RegExp('(?:^|\\s)([A-Z\'-]+\\s+' + STREET + '\\b(?!\\s*$).*)$');

  function parseVicFire(text) {
    var m = text.match(VIC_FIRE_RE);
    if (!m) return null;
    var tail = m[7];
    var refM = tail.match(/\b(F\d{9,})\b/);
    if (!refM) return null;
    var codeName = VIC_FIRE_CODES[m[2]] || m[2];
    var isAlarm = /^(AAFIP|ALARC)$/.test(m[2]);

    var pre = clean(m[5].replace(/^\*\s*/, '').replace(/^AFEM\s+/, '')), desc = '', location = pre;
    var am = pre.match(ADDR_RE) || pre.match(ROAD_RE);
    if (am) { location = am[1]; desc = clean(pre.slice(0, pre.length - am[1].length)); }
    else { var ci = pre.indexOf(' /'); if (ci < 0) { desc = pre; location = ''; } }

    var tb = bracketUnit(tail);
    var notesParts = [];
    var rest = tb.text.replace(/\*\s*([^*]+?)\s*\*/g, function (all, n) { notesParts.push(n); return ' '; });
    var units = clean(rest).split(/\s+/).filter(function (t, i) {
      if (!t) return false;
      if (i === 0 && /^[AFPEJMRS]{1,5}$/.test(t)) return false;   // response flags (F, AFP, AFPE, AFPR...)
      return !/^[FESJ]\d{6,}$/.test(t);                             // event numbers
    });
    var seen = {};
    units = units.filter(function (u) { if (seen[u]) return false; seen[u] = true; return true; });

    var headline = codeName;
    if (desc && !isAlarm && desc.length <= 40) { headline = titleCase(desc); desc = ''; }
    if (desc) notesParts.unshift(desc);
    return {
      kind: 'vic',
      headline: headline,
      category: codeName,
      priority: '', alarm: '',
      code: m[3] || (m[4] ? m[4].charAt(0) : ''),
      location: vicAddress(location),
      mapRef: m[6],
      unit: units.join(' '),
      ref: refM[1],
      dispatched: '',
      notes: notesParts.join(' · ')
    };
  }

  // Strip the junk some paging systems put in front of the text ("Hb", "QD", "@@").
  function normalize(text) {
    return text.replace(/^(?:Hb|QD|@@)(?=[A-Z0-9*(])/, '');
  }

  // Search text that finds every page for a job. The search index splits on spaces, so
  // "HbS261153262" is one word, and SA incidents are written INC0019, INC019 or INC19.
  function refQuery(p) {
    if (!p.ref) return '';
    var inc = p.ref.match(/^INC[:\s]*0*(\d+)$/i);
    if (inc) {
      var n = inc[1], forms = ['INC' + ('0000' + n).slice(-4), 'INC' + ('000' + n).slice(-3), 'INC' + n];
      return forms.filter(function (f, i) { return forms.indexOf(f) === i; }).join(' OR ');
    }
    if (/^[SFEJ]\d{9,}$/.test(p.ref)) return p.ref + ' OR Hb' + p.ref;
    // SAAS dispatch numbers restart each day: pair it with the unit
    if (p.kind === 'saas' && p.unit) return p.ref + ' ' + p.unit;
    return p.ref;
  }

  // Address for a maps search: drop cross streets and place markers, add the state.
  function mapQuery(p) {
    var loc = clean(String(p.location || '').replace(/\([^)]*\)/g, ' ').replace(/[@#]/g, ' '));
    if (!/\s/.test(loc)) return '';   // a single word is a place code ("@MOHO"), not an address
    return loc + (p.kind === 'vic' ? ', VIC' : ', SA') + ', Australia';
  }

  function parse(raw) {
    var text = normalize(clean(decode(raw)));
    var p = parseSaas(text) || parseFire(text) || parseVicEvent(text) || parseVicUpdate(text) ||
            parseVicFire(text) || parseSaInfo(text);
    if (p) { p.parsed = true; p.search = refQuery(p); return p; }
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

  // One key per job, so repeats of the same page and its follow-ups find each other.
  // SA incident numbers come as INC0077, INC 077 or INC77: compare them as numbers.
  function jobKey(p) {
    if (!p.ref) return '';
    var inc = p.ref.match(/^INC[:\s]*0*(\d+)$/i);
    return 'ref:' + (inc ? 'INC' + inc[1] : p.ref.toUpperCase());
  }

  function addMember(g, msg) {
    if (g.memberKeys[memberKey(msg)]) return;
    g.memberKeys[memberKey(msg)] = true;
    g.members.push(msg);
    addToAgency(g, msg);
  }

  // Long pages are sent as "...(Part 1 of 2)" + "...(Part 2 of 2)", one pair per capcode, a few
  // seconds apart and in either order. Stitch each Part 1 together with the closest matching
  // later parts from the same capcode (alias when capcodes are hidden) into one message.
  // SA: "...(Part 1 of 2)"; Vic: "...(1 of 2) [FS10_]". Decoding sometimes drops the spaces.
  var PART_RE = /\s*\((?:Part\s*)?(\d)\s*of\s*(\d)\)\s*(\[[A-Z0-9_]+\])?\s*$/i;
  var PART_WINDOW = 120; // seconds

  // Join two parts, dropping words repeated across the split ("...750 M SOUTH OF" + "M SOUTH OF SEAFORD...").
  function joinText(a, b) {
    var aw = a.split(' '), bw = b.split(' ');
    for (var k = Math.min(8, aw.length, bw.length); k >= 2; k--) {
      if (aw.slice(-k).join(' ') === bw.slice(0, k).join(' ')) return a + ' ' + bw.slice(k).join(' ');
    }
    return a + ' ' + b;
  }

  function joinParts(messages) {
    var parts = [];
    (messages || []).forEach(function (msg, i) {
      var m = msg && String(msg.message).match(PART_RE);
      if (!m) return;
      parts.push({ i: i, k: +m[1], n: +m[2], msg: msg, used: false, unit: m[3] || '',
        src: msg.address || (msg.alias_id ? 'a' + msg.alias_id : 's' + (msg.source || '')),
        text: m[1] === '1' ? String(msg.message).slice(0, m.index)
                           : normalize(clean(String(msg.message).slice(0, m.index))) });   // later parts carry their own "Hb" prefix
    });
    if (!parts.length) return messages;

    var replace = {}, drop = {};
    parts.forEach(function (p1) {
      if (p1.k !== 1 || p1.n < 2) return;
      var found = [p1];
      for (var k = 2; k <= p1.n; k++) {
        var best = null;
        parts.forEach(function (q) {
          if (q.used || q.k !== k || q.n !== p1.n || q.src !== p1.src) return;
          var d = Math.abs((q.msg.epoch || 0) - (p1.msg.epoch || 0));
          if (d <= PART_WINDOW && (!best || d < best.d)) best = { q: q, d: d };
        });
        if (best) { best.q.used = true; found.push(best.q); }
      }
      if (found.length < 2) return;
      p1.used = true;
      var joined = {};
      for (var key in p1.msg) joined[key] = p1.msg[key];
      joined.message = found.map(function (f) { return clean(f.text); }).reduce(joinText) + (p1.unit ? ' ' + p1.unit : '');
      found.forEach(function (f) {
        if ((f.msg.epoch || 0) < (joined.epoch || 0)) joined.epoch = f.msg.epoch;
        if (f.msg.isNew) joined.isNew = true;
        if (f !== p1) drop[f.i] = true;
      });
      replace[p1.i] = joined;
    });
    // a leftover later part that is already inside a joined message nearby is a repeat: hide it
    var joinedList = Object.keys(replace).map(function (i) { return replace[i]; });
    parts.forEach(function (q) {
      if (q.used || q.k < 2) return;
      var t = clean(q.text);
      if (joinedList.some(function (j) {
        return Math.abs((j.epoch || 0) - (q.msg.epoch || 0)) <= PART_WINDOW * 5 && j.message.indexOf(t) >= 0;
      })) drop[q.i] = true;
    });
    var out = [];
    messages.forEach(function (msg, i) { if (!drop[i]) out.push(replace[i] || msg); });
    return out;
  }

  // Build the display list: duplicate pages merged into one card, follow-ups ("RE: S2611...",
  // "ADDITIONAL INFO FOR INC091") listed on their job's card, with day dividers.
  // Messages arrive newest-first.
  function build(messages, nowMs) {
    var now = moment(nowMs);
    var items = [];
    var open = {};     // dedupe key -> group
    var pending = {};  // job key -> follow-ups seen before (newer than) the job itself
    var lastDay = null;

    var rows = [], jobs = {};
    joinParts(messages).forEach(function (msg) {
      if (!msg) return;
      var text = clean(decode(msg.message)).replace(/^NOTIFICATION\s+/i, '');
      var p = parse(text);
      var jk = jobKey(p);
      if (jk && p.kind !== 'update' && p.kind !== 'info') jobs[jk] = true;
      rows.push({ msg: msg, text: text, p: p, jk: jk });
    });

    rows.forEach(function (r) {
      var msg = r.msg, text = r.text, p = r.p;
      var epoch = msg.epoch || 0;
      var m = moment.unix(epoch);

      if (p.kind === 'update' && jobs[r.jk]) {
        var u = { key: 'u:' + msg.id, time: m.format('HH:mm'), date: m.format('YYYY-MM-DD HH:mm:ss'),
                  text: p.notes, unit: p.unit, msg: msg };
        var jg = open[r.jk];
        if (jg) {
          jg.updates.unshift(u);
          addMember(jg, msg);
          if (msg.isNew) jg.isNew = true;
        } else {
          (pending[r.jk] = pending[r.jk] || []).push(u);
        }
        return;
      }

      var key, windowSec;
      if (p.kind === 'saas') { key = 'job:' + p.unit + ':' + p.ref; windowSec = 300; }
      else if (r.jk && p.kind !== 'update' && p.kind !== 'info') { key = r.jk; windowSec = 1800; }
      else { key = 'txt:' + normalize(text).toUpperCase(); windowSec = 120; }

      var g = open[key];
      if (g && Math.abs(g.epoch - epoch) <= windowSec) {
        addMember(g, msg);
        // fire updates add notes over time: keep the most detailed version
        if (text.length > g.text.length) { g.text = text; g.p = p; g.raw = msg.message; }
        if (msg.isNew) g.isNew = true;
        return;
      }

      var label = dayLabel(m, now);
      if (label !== lastDay) {
        // "Today" gets no visible separator; the empty row just holds the toolbar buttons
        items.push({ type: 'day', key: 'day:' + m.format('YYYY-MM-DD'), label: label === 'Today' ? '' : label, date: m.format('ddd D MMM YYYY') });
        lastDay = label;
      }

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
        members: [],
        memberKeys: {},
        agencies: [],
        updates: [],
        isNew: !!msg.isNew
      };
      addMember(g, msg);
      // follow-ups that arrived after this job: oldest first under the job
      var pend = (r.jk && pending[r.jk]) || [];
      delete pending[r.jk];
      for (var i = pend.length - 1; i >= 0; i--) {
        g.updates.push(pend[i]);
        addMember(g, pend[i].msg);
        if (pend[i].msg.isNew) g.isNew = true;
      }
      var pr = parseInt(p.priority, 10);
      g.urgency = (pr === 1 || pr === 2) ? 'urgent-' + pr : (pr >= 5 ? 'routine' : '');
      open[key] = g;
      if (r.jk) open[r.jk] = g;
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

  var api = { parse: parse, build: build, ago: ago, mapQuery: mapQuery, joinParts: joinParts };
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
