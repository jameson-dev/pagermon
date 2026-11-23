#!/usr/bin/env node
// Seed the instance-wide Pushover settings (defaults, templates) from the settings already on each alias,
// and label each alias so it keeps alerting exactly as it does now once "default" mode is switched on.
//
// Run from the server folder of an instance:
//   node scripts/pushoverMigrate.js                     dry run: show what would change, change nothing
//   node scripts/pushoverMigrate.js --apply             back up, then write (instance must be stopped)
//   node scripts/pushoverMigrate.js --apply --set-mode default
//                                                       ...and also switch the instance to "default" mode
//
// What it does:
//   - Groups aliases with Pushover enabled by identical settings (key, priority, sound).
//     The most common set becomes plugins.Pushover.defaults; each other set becomes a named template.
//     If defaults/templates already exist they are reused, so running it again changes nothing.
//   - Aliases matching the defaults get "use": "default", others "use": "template:<name>".
//   - Aliases with Pushover off or not set get "enable": false, so "default" mode will not start alerting them.
//   - Existing alias fields are never removed, so "alias" mode keeps working exactly as before.
//   - Refuses to apply unless every alias's effective settings are identical before and after, in both modes.

var fs = require('fs');
var path = require('path');
var pushoverSettings = require('../plugins/pushoverSettings');

var args = process.argv.slice(2);
var APPLY = args.indexOf('--apply') !== -1;
var FORCE_RUNNING = args.indexOf('--ignore-running') !== -1;
var modeIdx = args.indexOf('--set-mode');
var SET_MODE = modeIdx !== -1 ? args[modeIdx + 1] : null;
if (SET_MODE && ['alias', 'default'].indexOf(SET_MODE) === -1) {
  console.error('--set-mode must be "alias" or "default"');
  process.exit(2);
}

var serverDir = path.resolve(__dirname, '..');
var confFile = path.join(serverDir, 'config', 'config.json');
var confText = fs.readFileSync(confFile, 'utf8');
var config = JSON.parse(confText);
var indent = /^\{\r?\n( +)/.exec(confText);
indent = indent ? indent[1].length : 2;

if (!config.database || config.database.type !== 'sqlite3') {
  console.error('Only sqlite3 databases are supported by this script.');
  process.exit(2);
}
var dbFile = path.resolve(serverDir, config.database.file || './messages.db');

function serverRunning() {
  var target = path.join(serverDir, 'app.js');
  return fs.readdirSync('/proc').filter(function (p) { return /^\d+$/.test(p); }).some(function (pid) {
    try {
      // pm2 renames processes, so the whole command line can arrive as one string padded with NULs
      var cmd = ' ' + fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').replace(/\0/g, ' ') + ' ';
      if (cmd.indexOf(' ' + target + ' ') !== -1) return true;
      if (!/ (\.\/)?app\.js /.test(cmd)) return false;
      return fs.readlinkSync('/proc/' + pid + '/cwd') === serverDir;
    } catch (e) { return false; }
  });
}

function parse(pc) {
  if (!pc) return {};
  try { return JSON.parse(pc) || {}; } catch (e) { return {}; }
}

function val(v) { return v && typeof v === 'object' ? (v.value == null ? '' : String(v.value)) : (v == null ? '' : String(v)); }
function key(s) { return s ? [val(s.group), val(s.priority), val(s.sound)].join('|') : 'OFF'; }
function describe(s) {
  if (!s) return 'off';
  var g = val(s.group);
  return (g ? g.slice(0, 6) + '…' : '(no key)') + ' / ' + (s.priority ? (s.priority.text || val(s.priority)) : '-') +
    ' / ' + (s.sound ? (s.sound.text || val(s.sound)) || '(app default)' : '-');
}
function pick(a) {
  var out = {};
  pushoverSettings.FIELDS.forEach(function (f) { if (a[f] !== undefined) out[f] = a[f]; });
  return out;
}
function effective(row, pc, conf) {
  return pushoverSettings.resolve({ alias_id: row.id, address: row.address, agency: row.agency, pluginconf: pc }, conf).settings;
}

var knex = require('knex')({ client: 'sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });

(async function main() {
  var rows = await knex('capcodes').select('id', 'address', 'alias', 'agency', 'pluginconf').orderBy('address');
  var pConf = (config.plugins && config.plugins.Pushover) || {};
  var currentMode = pConf.mode === 'default' ? 'default' : 'alias';

  // 1. defaults and templates: reuse existing ones, otherwise build them from the enabled aliases
  var newConf = JSON.parse(JSON.stringify(pConf));
  var templates = newConf.templates || {};
  var counts = {};
  rows.forEach(function (r) {
    var a = parse(r.pluginconf).Pushover || {};
    if (a.enable === true) {
      var k = key(a);
      counts[k] = counts[k] || { n: 0, settings: pick(a), first: r };
      counts[k].n++;
    }
  });
  var sets = Object.keys(counts).sort(function (x, y) { return counts[y].n - counts[x].n; });

  if (!newConf.defaults && sets.length) newConf.defaults = counts[sets[0]].settings;
  var defaultKey = newConf.defaults ? key(newConf.defaults) : null;
  var templateByKey = {};
  Object.keys(templates).forEach(function (name) {
    templateByKey[key(pushoverSettings.overlay(newConf.defaults, templates[name]))] = name;
  });
  sets.forEach(function (k) {
    if (k === defaultKey || templateByKey[k]) return;
    var r = counts[k].first;
    var base = ((r.agency && r.agency !== 'null' ? r.agency + ' ' : '') + (r.alias || r.address)).trim();
    var name = base, i = 2;
    while (templates[name]) name = base + ' ' + i++;
    templates[name] = counts[k].settings;
    templateByKey[k] = name;
  });
  if (Object.keys(templates).length) newConf.templates = templates;
  if (SET_MODE) newConf.mode = SET_MODE;

  // 2. label each alias and check nothing changes
  var beforeConf = Object.assign({}, pConf, { mode: currentMode });
  var changes = [];
  var problems = [];
  var report = rows.map(function (r) {
    var pc = parse(r.pluginconf);
    var a = pc.Pushover || {};
    var na = Object.assign({}, a);
    var action = 'none';
    if (a.enable === true) {
      var k = key(a);
      var want = k === defaultKey ? 'default' : 'template:' + templateByKey[k];
      if (a.use !== want) { na.use = want; action = 'use ' + want; }
    } else if (a.enable !== false && newConf.defaults) {
      // only needed when there are defaults that "default" mode could start sending with
      na.enable = false;
      action = 'mark off';
    }
    var npc = Object.assign({}, pc, { Pushover: na });
    var before = effective(r, pc, beforeConf);
    var afterAlias = effective(r, npc, Object.assign({}, newConf, { mode: 'alias' }));
    var afterDefault = effective(r, npc, Object.assign({}, newConf, { mode: 'default' }));
    var ok = key(before) === key(afterAlias) && key(before) === key(afterDefault);
    if (!ok) problems.push(r.id);
    if (action !== 'none') changes.push({ id: r.id, pluginconf: JSON.stringify(npc) });
    return { r: r, action: action, before: before, afterAlias: afterAlias, afterDefault: afterDefault, ok: ok };
  });

  // 3. report
  console.log('Instance: ' + serverDir);
  console.log('Current mode: ' + currentMode + (SET_MODE ? '  ->  ' + SET_MODE : '  (unchanged)'));
  console.log('Defaults:   ' + (newConf.defaults ? describe(newConf.defaults) : '(none)') + (pConf.defaults ? '  (existing)' : '  (new)'));
  Object.keys(templates).forEach(function (n) {
    console.log('Template:   "' + n + '"  ' + describe(pushoverSettings.overlay(newConf.defaults, templates[n])) +
      ((pConf.templates || {})[n] ? '  (existing)' : '  (new)'));
  });
  console.log('');
  console.log(['ID', 'Address', 'Alias', 'Change', 'Now', 'After (alias mode)', 'After (default mode)', 'Same?'].join(' | '));
  report.forEach(function (x) {
    console.log([x.r.id, x.r.address, x.r.alias, x.action, describe(x.before), describe(x.afterAlias), describe(x.afterDefault), x.ok ? 'yes' : 'NO'].join(' | '));
  });
  console.log('');
  console.log(rows.length + ' aliases, ' + changes.length + ' to update, ' + problems.length + ' with different alerting.');

  var configChanged = JSON.stringify(newConf) !== JSON.stringify(pConf);
  if (problems.length) {
    console.error('Not applying: alerting would change for alias IDs ' + problems.join(', ') + '.');
    process.exitCode = 1;
  } else if (!changes.length && !configChanged) {
    console.log('Nothing to do.');
  } else if (!APPLY) {
    console.log('Dry run: nothing written. Re-run with --apply (instance stopped) to write these changes.');
  } else if (serverRunning() && !FORCE_RUNNING) {
    console.error('Not applying: this instance is running. Stop it first, otherwise it can overwrite config.json.');
    process.exitCode = 1;
  } else {
    var stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    fs.copyFileSync(dbFile, dbFile + '.bak-pushover-' + stamp);
    fs.copyFileSync(confFile, confFile + '.bak-pushover-' + stamp);
    await knex.transaction(async function (trx) {
      for (var c of changes) await trx('capcodes').where('id', c.id).update({ pluginconf: c.pluginconf });
    });
    if (configChanged) {
      config.plugins = config.plugins || {};
      config.plugins.Pushover = newConf;
      fs.writeFileSync(confFile, JSON.stringify(config, null, indent) + '\n');
    }
    console.log('Applied. Backups: ' + dbFile + '.bak-pushover-' + stamp + ' and ' + confFile + '.bak-pushover-' + stamp);
  }
  await knex.destroy();
})().catch(function (err) {
  console.error(err);
  knex.destroy();
  process.exit(1);
});
