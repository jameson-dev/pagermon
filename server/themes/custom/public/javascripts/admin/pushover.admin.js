// Pushover settings on the admin pages: the alias page's Pushover section and the instance-wide
// defaults, templates, exclusions and force settings on the Settings page.
// Uses window.pushoverSettings (served at /admin/pushoverSettings.js), the same logic the server sends with.
(function () {
  var ps = function () { return window.pushoverSettings; };

  function pushoverConf(scope) {
    var s = scope.settings;
    return (s && s.plugins && s.plugins.Pushover) || {};
  }

  function optionsFor(plugin, name) {
    var item = ((plugin && plugin.aliasConfig) || []).filter(function (c) { return c.name === name; })[0];
    return item && item.options ? item.options.filter(function (o) { return o.value !== ''; }) : [];
  }

  function describe(s) {
    if (!s) return 'Off - no notifications';
    var key = s.group ? String(s.group) : '';
    return (key ? 'key ' + key.slice(0, 6) + '…' : 'NO KEY SET') + ', ' +
      (s.priority && s.priority.text ? s.priority.text : 'Normal Priority') + ', ' +
      (s.sound && s.sound.value ? s.sound.text : 'app default sound');
  }

  // "Send test notification" button and its result, for the settings named by key
  var testButton = function (key, args) {
    return '' +
      '<div class="form-group">' +
      '  <div class="col-xs-8 col-sm-9 col-xs-offset-4 col-sm-offset-3">' +
      '    <button type="button" class="btn btn-default btn-sm" ng-click="sendTest(' + args + ')" ng-disabled="test[' + key + '].sending">' +
      '      <i class="fa fa-paper-plane"></i> Send test notification</button>' +
      '    <span ng-if="test[' + key + '].text" ng-class="test[' + key + '].ok ? \'text-success\' : \'text-danger\'" style="margin-left: 8px;">{{test[' + key + '].text}}</span>' +
      '  </div>' +
      '</div>';
  };

  var fieldsTemplate = function (model, blankText, requiredExpr) {
    return '' +
      '<div class="form-group">' +
      '  <label class="col-xs-4 col-sm-3 control-label">User/Group Key</label>' +
      '  <div class="col-xs-8 col-sm-9">' +
      '    <input type="text" class="form-control" ng-model="' + model + '.group" placeholder="' + blankText.key + '" ng-required="' + requiredExpr + '">' +
      '  </div>' +
      '</div>' +
      '<div class="form-group">' +
      '  <label class="col-xs-4 col-sm-3 control-label">Priority</label>' +
      '  <div class="col-xs-8 col-sm-9">' +
      '    <select class="form-control" ng-model="' + model + '.priority" ng-options="o.text for o in priorityOptions track by o.value" ng-required="' + requiredExpr + '">' +
      '      <option value="">' + blankText.priority + '</option>' +
      '    </select>' +
      '  </div>' +
      '</div>' +
      '<div class="form-group">' +
      '  <label class="col-xs-4 col-sm-3 control-label">Sound</label>' +
      '  <div class="col-xs-8 col-sm-9">' +
      '    <select class="form-control" ng-model="' + model + '.sound" ng-options="o.text for o in soundOptions track by o.value">' +
      '      <option value="">' + blankText.sound + '</option>' +
      '    </select>' +
      '  </div>' +
      '</div>';
  };

  angular.module('app')

    // Alias page. Use as <div pushover-alias-settings></div> inside the plugin loop (needs alias, settings, plugin).
    .directive('pushoverAliasSettings', function () {
      return {
        restrict: 'A',
        scope: true,
        template: '' +
          // per-alias mode: the same fields as before
          '<div ng-if="!isDefaultMode()">' +
          '  <div class="form-group">' +
          '    <label class="col-xs-4 col-sm-3 control-label">Enable</label>' +
          '    <div class="col-xs-8 col-sm-9"><div class="checkbox"><label>' +
          '      <input type="checkbox" ng-model="po().enable"> Enable sending messages that match this alias via Pushover' +
          '    </label></div></div>' +
          '  </div>' +
          '  <div ng-if="po().enable">' + fieldsTemplate('po()', { key: '', priority: '', sound: '(app default sound)' }, 'true') + '</div>' +
          '</div>' +
          // default mode: pick where the settings come from
          '<div ng-if="isDefaultMode()">' +
          '  <div class="form-group">' +
          '    <label class="col-xs-4 col-sm-3 control-label">Pushover</label>' +
          '    <div class="col-xs-8 col-sm-9">' +
          '      <select class="form-control" ng-model="choice" ng-model-options="{getterSetter: true}">' +
          '        <option value="default">Use the default settings</option>' +
          '        <option ng-repeat="n in templateNames()" value="template:{{n}}">Use template: {{n}}</option>' +
          '        <option ng-if="missingTemplate()" value="{{missingTemplate()}}">{{missingTemplate().slice(9)}} (template no longer exists - using the defaults)</option>' +
          '        <option value="custom">Custom settings for this alias</option>' +
          '        <option value="off">Off - no notifications for this alias</option>' +
          '      </select>' +
          '    </div>' +
          '  </div>' +
          '  <div ng-if="choice() === \'custom\'">' +
          fieldsTemplate('po()', { key: 'Blank uses the default key', priority: '(use the default priority)', sound: '(use the default sound)' }, 'false') +
          '  </div>' +
          '</div>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Will use</label>' +
          '  <div class="col-xs-8 col-sm-9"><p class="form-control-static"><strong>{{effective()}}</strong> <em class="text-muted">{{effectiveSource()}}</em></p></div>' +
          '</div>',
        link: function (scope) {
          scope.priorityOptions = optionsFor(scope.plugin, 'priority');
          scope.soundOptions = optionsFor(scope.plugin, 'sound');
          scope.po = function () {
            scope.alias.pluginconf = scope.alias.pluginconf || {};
            if (!scope.alias.pluginconf.Pushover) scope.alias.pluginconf.Pushover = {};
            return scope.alias.pluginconf.Pushover;
          };
          scope.isDefaultMode = function () { return pushoverConf(scope).mode === 'default'; };
          var names = [];
          scope.templateNames = function () {
            var now = Object.keys(pushoverConf(scope).templates || {});
            if (now.join('\u0000') !== names.join('\u0000')) names = now;
            return names;
          };
          scope.missingTemplate = function () {
            var u = scope.po().use;
            if (typeof u === 'string' && u.indexOf('template:') === 0 && scope.templateNames().indexOf(u.slice(9)) === -1) return u;
            return null;
          };
          scope.choice = function (v) {
            var p = scope.po();
            if (arguments.length) {
              if (v === 'off') {
                p.enable = false;
              } else if (v === 'custom') {
                p.enable = true;
                delete p.use;
              } else {
                p.enable = true;
                p.use = v;
              }
              return v;
            }
            if (p.enable === false) return 'off';
            if (typeof p.use === 'string' && p.use.indexOf('template:') === 0) return p.use;
            if (p.use === 'default' || p.enable === undefined) return 'default';
            return 'custom';
          };
          function resolved() {
            var a = scope.alias || {};
            return ps().resolve({
              alias_id: a.id != null ? a.id : 'new',
              address: a.address,
              agency: a.agency,
              pluginconf: a.pluginconf || {}
            }, pushoverConf(scope));
          }
          scope.effective = function () { return describe(resolved().settings); };
          scope.effectiveSource = function () {
            var src = resolved().source;
            return src === 'off' ? '' : '(' + src + ')';
          };
        }
      };
    })

    // Settings page. Use as <div pushover-settings></div> inside the plugin loop (needs settings, plugin).
    .directive('pushoverSettings', ['$http', function ($http) {
      return {
        restrict: 'A',
        scope: true,
        template: '' +
          '<h5>Settings for all aliases</h5>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Mode</label>' +
          '  <div class="col-xs-8 col-sm-9">' +
          '    <select class="form-control" ng-model="p.mode">' +
          '      <option value="alias">Per alias - each alias uses only its own settings</option>' +
          '      <option value="default">Default - aliases use the default settings unless set otherwise</option>' +
          '    </select>' +
          '    <span class="help-block">In Default mode new aliases send with the default settings straight away. Aliases can still pick a template, use custom settings, or be turned off on their own page.</span>' +
          '  </div>' +
          '</div>' +
          '<h5>Default settings</h5>' +
          fieldsTemplate('p.defaults', { key: '', priority: '', sound: '(app default sound)' }, 'p.mode === \'default\'') +
          testButton('\'default\'', '\'default\'') +
          '<h5>Templates</h5>' +
          '<p class="help-block">Fields left blank come from the default settings. Aliases pick a template on their own page. If a template an alias uses is renamed or deleted, that alias falls back to the default settings.</p>' +
          '<div ng-repeat="t in tpl" class="well well-sm">' +
          '  <div class="form-group">' +
          '    <label class="col-xs-4 col-sm-3 control-label">Name</label>' +
          '    <div class="col-xs-6 col-sm-7"><input type="text" class="form-control" ng-model="t.name" required></div>' +
          '    <div class="col-xs-2"><button type="button" class="btn btn-danger" ng-click="removeTemplate($index)">Remove</button></div>' +
          '  </div>' +
          fieldsTemplate('t.s', { key: 'Blank uses the default key', priority: '(use the default priority)', sound: '(use the default sound)' }, 'false') +
          testButton('\'tpl\' + $index', '\'template\', $index') +
          '</div>' +
          '<p><button type="button" class="btn btn-default" ng-click="addTemplate()">Add template</button></p>' +
          '<h5>Exclusions</h5>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Alias IDs</label>' +
          '  <div class="col-xs-8 col-sm-9"><input type="text" class="form-control" ng-model="p.exclude.aliasIds" ng-list placeholder="e.g. 12, 40"></div>' +
          '</div>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Agencies</label>' +
          '  <div class="col-xs-8 col-sm-9"><input type="text" class="form-control" ng-model="p.exclude.agencies" ng-list placeholder="e.g. CFA, MFS"></div>' +
          '</div>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Addresses</label>' +
          '  <div class="col-xs-8 col-sm-9"><input type="text" class="form-control" ng-model="p.exclude.addresses" ng-list placeholder="e.g. 0561728, 00190%">' +
          '    <span class="help-block">Comma separated. In addresses, _ matches one character and % matches any number. Excluded aliases never send, whatever their own settings.</span></div>' +
          '</div>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">No alias</label>' +
          '  <div class="col-xs-8 col-sm-9"><div class="checkbox"><label>' +
          '    <input type="checkbox" ng-model="p.includeUnaliased"> In Default mode, also send messages that match no alias, using the default settings' +
          '  </label></div></div>' +
          '</div>' +
          '<h5>Force</h5>' +
          '<div class="form-group">' +
          '  <label class="col-xs-4 col-sm-3 control-label">Force</label>' +
          '  <div class="col-xs-8 col-sm-9"><div class="checkbox"><label>' +
          '    <input type="checkbox" ng-model="p.force.enable"> Apply the settings below to every alias, whatever its own settings' +
          '  </label></div>' +
          '  <span class="help-block">Only the fields filled in below are forced.</span></div>' +
          '</div>' +
          '<div ng-if="p.force.enable">' +
          fieldsTemplate('p.force.settings', { key: '(not forced)', priority: '(not forced)', sound: '(not forced)' }, 'false') +
          testButton('\'force\'', '\'force\'') +
          '  <div class="form-group">' +
          '    <label class="col-xs-4 col-sm-3 control-label">Off aliases</label>' +
          '    <div class="col-xs-8 col-sm-9"><div class="checkbox"><label>' +
          '      <input type="checkbox" ng-model="p.force.overrideOff"> Also send for aliases that are turned off or excluded' +
          '    </label></div></div>' +
          '  </div>' +
          '</div>',
        link: function (scope) {
          scope.priorityOptions = optionsFor(scope.plugin, 'priority');
          scope.soundOptions = optionsFor(scope.plugin, 'sound');
          var p = scope.settings.plugins.Pushover;
          scope.p = p;
          if (!p.mode) p.mode = 'alias';
          p.defaults = p.defaults || {};
          p.exclude = p.exclude || {};
          ['aliasIds', 'agencies', 'addresses'].forEach(function (k) { p.exclude[k] = p.exclude[k] || []; });
          p.force = p.force || { enable: false, settings: {}, overrideOff: false };
          p.force.settings = p.force.settings || {};
          p.includeUnaliased = !!p.includeUnaliased;

          scope.tpl = Object.keys(p.templates || {}).map(function (n) { return { name: n, s: p.templates[n] }; });
          scope.addTemplate = function () { scope.tpl.push({ name: '', s: {} }); };
          scope.removeTemplate = function (i) { scope.tpl.splice(i, 1); };
          // send a test with the settings as they are on the form now, saved or not
          scope.test = {};
          scope.sendTest = function (kind, index) {
            var key = kind === 'template' ? 'tpl' + index : kind;
            var settings, label;
            if (kind === 'template') {
              var t = scope.tpl[index];
              settings = ps().overlay(p.defaults, t.s);
              label = 'template "' + (t.name || 'unnamed') + '"';
            } else if (kind === 'force') {
              settings = ps().overlay(p.defaults, p.force.settings);
              label = 'forced settings';
            } else {
              settings = ps().overlay({}, p.defaults);
              label = 'default settings';
            }
            if (!settings.group) {
              scope.test[key] = { ok: false, text: 'Enter a User/Group key first.' };
              return;
            }
            scope.test[key] = { sending: true, ok: true, text: 'Sending…' };
            $http.post('/admin/pushoverTest', { settings: settings, label: label, apiKey: p.pushAPIKEY }).then(function () {
              scope.test[key] = { ok: true, text: 'Sent - check the device for the ' + label + '.' };
            }, function (r) {
              scope.test[key] = { ok: false, text: (r.data && r.data.error) || ('Failed (HTTP ' + r.status + ')') };
            });
          };

          scope.$watch('tpl', function (list) {
            var out = {};
            list.forEach(function (t) {
              var n = (t.name || '').trim();
              if (n && !out[n]) out[n] = t.s;
            });
            p.templates = out;
          }, true);
        }
      };
    }]);
})();
