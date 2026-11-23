// Sends a test Pushover notification for the admin Settings page.
// POST body: { settings: { group, priority, sound }, label: "default settings", apiKey: "<optional>" }
// The API key from the form is used when given, so changes can be tested before saving.
var push = require('pushover-notifications');
var nconf = require('nconf');
var logger = require('../log');

function val(v) { return v && typeof v === 'object' ? v.value : v; }

module.exports = function (req, res) {
  nconf.load();
  var body = req.body || {};
  var s = body.settings || {};
  var conf = nconf.get('plugins:Pushover') || {};
  var token = (body.apiKey || conf.pushAPIKEY || '').trim();
  var user = String(s.group || '').trim();
  var label = String(body.label || 'settings').slice(0, 80);

  if (!token) return res.status(400).json({ status: 'error', error: 'No Pushover API key set.' });
  if (!user) return res.status(400).json({ status: 'error', error: 'No User/Group key set.' });

  var priority = val(s.priority);
  priority = priority === undefined || priority === null || priority === '' ? 0 : parseInt(priority, 10);
  var sound = val(s.sound) || undefined;
  var name = nconf.get('global:monitorName') || 'PagerMon';

  var msg = {
    title: name + ' - Pushover test',
    message: 'Test notification from ' + name + ' using the ' + label + '. Sent ' + new Date().toLocaleString() + '.',
    priority: priority,
    sound: sound
  };
  if (priority === 2) {
    // emergency priority needs retry/expire, the same as real pages
    msg.retry = 60;
    msg.expire = 240;
  }

  var done = false;
  function reply(code, json) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    res.status(code).json(json);
  }
  var timer = setTimeout(function () { reply(504, { status: 'error', error: 'No answer from Pushover within 15 seconds.' }); }, 15000);

  var p = new push({
    user: user,
    token: token,
    onerror: function (err) {
      logger.main.error('Pushover test: ' + err);
      reply(400, { status: 'error', error: 'Pushover: ' + err });
    }
  });
  try {
    p.send(msg, function (err, data) {
      if (err) {
        logger.main.error('Pushover test: ' + err);
        return reply(502, { status: 'error', error: String(err) });
      }
      var r = {};
      try { r = JSON.parse(data); } catch (e) { /* not JSON */ }
      if (r.status === 1) {
        logger.main.info('Pushover test sent to ' + user.slice(0, 6) + '… using the ' + label);
        reply(200, { status: 'ok' });
      } else {
        reply(400, { status: 'error', error: 'Pushover: ' + ((r.errors && r.errors.join(' ')) || data || 'unknown error') });
      }
    });
  } catch (e) {
    logger.main.error('Pushover test: ' + e);
    reply(500, { status: 'error', error: String(e.message || e) });
  }
};
