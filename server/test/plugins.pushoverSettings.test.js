var chai = require('chai');
var expect = chai.expect;
var ps = require('../plugins/pushoverSettings');

var NORMAL = { value: '0', text: 'Normal Priority' };
var HIGH = { value: '1', text: 'High Priority' };
var TUG = { value: 'tugboat', text: 'Tug Boat' };
var SIREN = { value: 'siren', text: 'Siren' };
var DEFAULTS = { group: 'defkey', priority: NORMAL, sound: TUG };

function msg(pushover, extra) {
  return Object.assign({ alias_id: 5, address: '001908542', agency: 'SAAS', alias: 'Penola', pluginconf: pushover === undefined ? {} : { Pushover: pushover } }, extra || {});
}
function conf(extra) {
  return Object.assign({ enable: true, pushAPIKEY: 'x', defaults: DEFAULTS, templates: { cfa: { priority: HIGH, sound: SIREN } } }, extra || {});
}

describe('pushoverSettings.resolve', function () {
  describe('alias mode (the default)', function () {
    it('uses the alias fields exactly as before', function () {
      var a = { enable: true, group: 'aliaskey', priority: NORMAL, sound: { value: '', text: '' } };
      expect(ps.resolve(msg(a), conf()).settings).to.deep.equal({ group: 'aliaskey', priority: NORMAL, sound: { value: '', text: '' } });
    });
    it('ignores "use" and the defaults', function () {
      var a = { enable: true, group: 'aliaskey', priority: NORMAL, sound: TUG, use: 'template:cfa' };
      expect(ps.resolve(msg(a), conf()).settings.group).to.equal('aliaskey');
      expect(ps.resolve(msg(a), conf()).settings.sound).to.equal(TUG);
    });
    it('sends nothing for aliases without Pushover enabled', function () {
      expect(ps.resolve(msg({}), conf()).settings).to.equal(null);
      expect(ps.resolve(msg(undefined), conf()).settings).to.equal(null);
      expect(ps.resolve(msg({ enable: false, group: 'k' }), conf()).settings).to.equal(null);
    });
    it('sends nothing for messages without an alias', function () {
      expect(ps.resolve(msg(undefined, { alias_id: null }), conf()).settings).to.equal(null);
    });
    it('treats a missing config like before', function () {
      expect(ps.resolve(msg({ enable: true, group: 'k' }), undefined).settings).to.deep.equal({ group: 'k' });
    });
  });

  describe('default mode', function () {
    var c = conf({ mode: 'default' });
    it('gives aliases with no settings the defaults', function () {
      expect(ps.resolve(msg(undefined), c).settings).to.deep.equal(DEFAULTS);
      expect(ps.resolve(msg({}), c).settings).to.deep.equal(DEFAULTS);
    });
    it('keeps aliases that are switched off, off', function () {
      expect(ps.resolve(msg({ enable: false }), c).settings).to.equal(null);
    });
    it('uses "default" over the alias own fields', function () {
      expect(ps.resolve(msg({ enable: true, group: 'old', priority: HIGH, use: 'default' }), c).settings).to.deep.equal(DEFAULTS);
    });
    it('applies a template on top of the defaults', function () {
      expect(ps.resolve(msg({ use: 'template:cfa' }), c).settings).to.deep.equal({ group: 'defkey', priority: HIGH, sound: SIREN });
    });
    it('falls back to the defaults for a missing template', function () {
      var r = ps.resolve(msg({ use: 'template:nope' }), c);
      expect(r.settings).to.deep.equal(DEFAULTS);
      expect(r.source).to.contain('not found');
    });
    it('fills blank custom fields from the defaults', function () {
      var r = ps.resolve(msg({ enable: true, group: '', priority: HIGH, sound: { value: '', text: '' } }), c);
      expect(r.settings).to.deep.equal({ group: 'defkey', priority: HIGH, sound: TUG });
    });
    it('leaves messages without an alias alone unless includeUnaliased is on', function () {
      expect(ps.resolve(msg(undefined, { alias_id: null }), c).settings).to.equal(null);
      expect(ps.resolve(msg(undefined, { alias_id: null }), conf({ mode: 'default', includeUnaliased: true })).settings).to.deep.equal(DEFAULTS);
    });
  });

  describe('exclusions', function () {
    it('excludes by alias id, agency (any case) and address pattern', function () {
      expect(ps.resolve(msg({}), conf({ mode: 'default', exclude: { aliasIds: [5] } })).settings).to.equal(null);
      expect(ps.resolve(msg({}), conf({ mode: 'default', exclude: { agencies: ['saas'] } })).settings).to.equal(null);
      expect(ps.resolve(msg({}), conf({ mode: 'default', exclude: { addresses: ['0019085__'] } })).settings).to.equal(null);
      expect(ps.resolve(msg({}), conf({ mode: 'default', exclude: { addresses: ['00190%'] } })).settings).to.equal(null);
      expect(ps.resolve(msg({}), conf({ mode: 'default', exclude: { addresses: ['001908543'] } })).settings).to.deep.equal(DEFAULTS);
    });
  });

  describe('force', function () {
    it('replaces only the forced fields of aliases that send', function () {
      var c = conf({ force: { enable: true, settings: { group: 'forced' } } });
      expect(ps.resolve(msg({ enable: true, group: 'a', priority: HIGH, sound: SIREN }), c).settings).to.deep.equal({ group: 'forced', priority: HIGH, sound: SIREN });
    });
    it('does not switch on aliases that are off unless overrideOff is set', function () {
      var c = conf({ mode: 'default', exclude: { aliasIds: [5] }, force: { enable: true, settings: { group: 'forced' } } });
      expect(ps.resolve(msg({ enable: false }), c).settings).to.equal(null);
      expect(ps.resolve(msg({}), c).settings).to.equal(null);
      c.force.overrideOff = true;
      expect(ps.resolve(msg({ enable: false }), c).settings).to.deep.equal({ group: 'forced', priority: NORMAL, sound: TUG });
      expect(ps.resolve(msg({}), c).settings.group).to.equal('forced');
    });
    it('does nothing while disabled', function () {
      var c = conf({ force: { enable: false, settings: { group: 'forced' } } });
      expect(ps.resolve(msg({ enable: true, group: 'a' }), c).settings.group).to.equal('a');
    });
  });
});
