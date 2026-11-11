// Deletes pager messages older than messages:purgeDays, in small id-range batches so the
// SQLite database is never locked for long. Runs from the scheduled job in app.js.
var nconf = require('nconf');

var running = false;

module.exports = function runMessagePurge(db, logger) {
  nconf.load();
  if (!nconf.get('messages:purgeEnabled')) {
    logger.main.debug('PURGE: disabled, skipping');
    return false;
  }
  var days = parseInt(nconf.get('messages:purgeDays'), 10);
  if (!days || days < 7) {
    logger.main.warn('PURGE: messages:purgeDays must be 7 or more, skipping');
    return false;
  }
  if (running) {
    logger.main.info('PURGE: already running, skipping');
    return false;
  }
  running = true;
  var cutoff = Math.floor(Date.now() / 1000) - days * 86400;
  var batchSize = 5000;
  var started = Date.now();
  var deleted = 0;

  var finish = function (err) {
    running = false;
    if (err) return logger.main.error('PURGE: failed after deleting ' + deleted + ' messages: ' + err);
    logger.main.info('PURGE: deleted ' + deleted + ' messages older than ' + days + ' days in ' + Math.round((Date.now() - started) / 1000) + 's');
  };

  Promise.all([
    db('messages').min('id as minId').where('timestamp', '<', cutoff),
    db('messages').max('id as maxId').where('timestamp', '<', cutoff)
  ]).then((r) => {
    var minId = r[0] && r[0][0] && r[0][0].minId;
    var maxId = r[1] && r[1][0] && r[1][0].maxId;
    if (!minId) return finish();
    logger.main.info('PURGE: deleting messages older than ' + days + ' days (ids ' + minId + '-' + maxId + ') in batches of ' + batchSize);
    var runBatch = function (fromId) {
      if (fromId > maxId) return finish();
      db('messages').del()
        .where('id', '>', fromId)
        .andWhere('id', '<=', fromId + batchSize)
        .andWhere('timestamp', '<', cutoff)
        .then((n) => {
          deleted += n;
          // short pause so incoming pages and page loads get the database between batches
          setTimeout(runBatch, 100, fromId + batchSize);
        })
        .catch(finish);
    };
    runBatch(minId - 1);
  }).catch(finish);
  return true;
};
