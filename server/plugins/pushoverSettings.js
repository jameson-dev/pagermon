// Works out which Pushover settings apply to a message.
//
// Instance settings live in config.json under plugins.Pushover:
//   mode             "alias" (default): each alias uses only its own settings, exactly as before.
//                    "default": aliases inherit the default settings unless turned off or customised.
//   defaults         { group, priority: {value, text}, sound: {value, text} }
//   templates        { "<name>": { group?, priority?, sound? } }  - fields left out come from defaults
//   exclude          { aliasIds: [], agencies: [], addresses: [] }  - addresses accept _ and % wildcards
//   includeUnaliased false (default): messages with no alias never push in "default" mode
//   force            { enable: false, settings: { group?, priority?, sound? }, overrideOff: false }
//                    settings given here replace whatever an alias would use. With overrideOff the
//                    forced settings also apply to aliases that are off or excluded.
//
// Each alias's pluginconf.Pushover keeps its usual fields (enable, group, priority, sound) and may
// carry "use": "default" or "template:<name>". In "default" mode:
//   enable === false        -> off
//   use: "template:<name>"  -> that template, on top of the defaults
//   use: "default"          -> the defaults
//   no settings at all      -> the defaults
//   enable === true         -> the alias's own fields, blank ones taken from the defaults
// In "alias" mode "use" is ignored, so behaviour is unchanged until the mode is switched.

// Shared by the server (require) and the admin pages (served at /admin/pushoverSettings.js).
(function (root) {
var FIELDS = ['group', 'priority', 'sound'];

function isBlank(v) {
  if (v === undefined || v === null || v === '') return true;
  if (typeof v === 'object' && (v.value === undefined || v.value === null || v.value === '')) return true;
  return false;
}

// copy the non-blank Pushover fields of src over base
function overlay(base, src) {
  var out = Object.assign({}, base || {});
  if (src) {
    FIELDS.forEach(function (f) {
      if (!isBlank(src[f])) out[f] = src[f];
    });
  }
  return out;
}

// alias-mode behaviour: the alias's own fields, untouched
function own(a) {
  var out = {};
  FIELDS.forEach(function (f) { if (a[f] !== undefined) out[f] = a[f]; });
  return out;
}

// pagermon-style wildcard match: _ = one character, % = any run of characters
function addressMatches(pattern, address) {
  var re = '^' + String(pattern).split('').map(function (c) {
    if (c === '_') return '.';
    if (c === '%') return '.*';
    return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('') + '$';
  return new RegExp(re).test(String(address));
}

function isExcluded(data, ex) {
  if (!ex) return false;
  if (data.alias_id != null && (ex.aliasIds || []).map(String).indexOf(String(data.alias_id)) !== -1) return true;
  if (data.agency && (ex.agencies || []).map(function (s) { return String(s).toLowerCase(); })
    .indexOf(String(data.agency).toLowerCase()) !== -1) return true;
  return (ex.addresses || []).some(function (p) { return addressMatches(p, data.address); });
}

// Returns { settings: {group, priority, sound} | null, source: string }
function resolve(data, config) {
  config = config || {};
  var mode = config.mode === 'default' ? 'default' : 'alias';
  var defaults = config.defaults || {};
  var templates = config.templates || {};
  var force = config.force || {};
  var a = (data.pluginconf && data.pluginconf.Pushover) || {};
  var unaliased = data.alias_id === null || data.alias_id === undefined;

  var settings = null;
  var source = 'off';

  if (unaliased) {
    if (mode === 'default' && config.includeUnaliased) {
      settings = overlay({}, defaults);
      source = 'default (no alias)';
    }
  } else if (mode === 'alias') {
    if (a.enable) {
      settings = own(a);
      source = 'alias';
    }
  } else if (a.enable === false) {
    // off
  } else if (typeof a.use === 'string' && a.use.indexOf('template:') === 0) {
    var name = a.use.slice('template:'.length);
    if (templates[name]) {
      settings = overlay(defaults, templates[name]);
      source = 'template ' + name;
    } else {
      settings = overlay({}, defaults);
      source = 'default (template ' + name + ' not found)';
    }
  } else if (a.use === 'default' || a.enable === undefined) {
    settings = overlay({}, defaults);
    source = 'default';
  } else if (a.enable) {
    settings = overlay(defaults, a);
    source = 'alias';
  }

  if (settings && isExcluded(data, config.exclude)) {
    settings = null;
    source = 'excluded';
  }

  if (force.enable && force.settings) {
    if (settings) {
      settings = overlay(settings, force.settings);
      source += ' + forced';
    } else if (force.overrideOff && (!unaliased || (mode === 'default' && config.includeUnaliased))) {
      settings = overlay(defaults, force.settings);
      source = 'forced';
    }
  }

  return { settings: settings, source: source };
}

var api = {
  resolve: resolve,
  overlay: overlay,
  isBlank: isBlank,
  addressMatches: addressMatches,
  FIELDS: FIELDS
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.pushoverSettings = api;
})(this);
